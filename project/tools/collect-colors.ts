// Vite-only paired lighting data. The policy always receives the untouched
// daylight atlas, never an augmented image or any of the lighting metadata.
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import {WebGLRenderer} from 'three'
import {Assembly} from '../src/geometry.ts'
import {dropPoint} from '../src/placement.ts'
import type {Pixels} from '../src/policy.ts'
import {getScene,listTasks} from '../src/resources.ts'
import {seedIndex} from '../src/seeds.ts'
import {Sensors} from '../src/sensors.ts'
import {workArea} from '../src/studio.ts'
import {daylight,type Frame,type Lighting,type SceneSpec} from '../src/types.ts'

const side=360,n=side*side
const ranks=[1,10,25,50,75,90,99].map(p=>Math.ceil(n*p/100))

// Atlas rows are [360 front RGBA][360 wrist RGBA]. Use the entire image,
// excluding alpha. Each channel emits seven nearest ranks and population μ, σ.
// The regression target is the daylight value at the identical pixel.
export function pairedStats(current:Uint8Array,reference:Uint8Array){
  if(current.length!==8*n||reference.length!==8*n)throw Error('Bad RGB atlas size')
  const x:number[]=[],raw_rmse:number[]=[]
  const linear={gain:[] as number[],rmse:[] as number[]}
  const affine={gain:[] as number[],bias:[] as number[],rmse:[] as number[]}
  const hist=new Uint32Array(256)
  for(let view=0;view<2;view++)for(let channel=0;channel<3;channel++){
    hist.fill(0)
    let sx=0,sy=0,xx=0,xy=0,yy=0
    for(let row=0;row<side;row++){
      const start=(2*row+view)*side*4+channel
      for(let i=start;i<start+side*4;i+=4){
        const a=current[i],b=reference[i]
        hist[a]++
        sx+=a;sy+=b;xx+=a*a;xy+=a*b;yy+=b*b
      }
    }
    let count=0,value=-1
    for(const rank of ranks){
      while(count<rank)count+=hist[++value]
      x.push(value/255)
    }
    const variance=n*xx-sx*sx
    x.push(sx/(n*255),Math.sqrt(variance)/(n*255))
    // Keep integer moments in byte units. For constant inputs the affine
    // slope is unidentifiable, so use unit gain and align the two means.
    const slope=variance?(n*xy-sx*sy)/variance:1
    const offset=(sy-slope*sx)/n
    const gain=xx?xy/xx:1
    function rmse(g:number,b:number){
      const error=yy+g*g*xx+n*b*b-2*g*xy-2*b*sy+2*g*b*sx
      return Math.sqrt(Math.max(0,error)/n)/255
    }
    raw_rmse.push(rmse(1,0))
    linear.gain.push(gain);linear.rmse.push(rmse(gain,0))
    affine.gain.push(slope);affine.bias.push(offset/255);affine.rmse.push(rmse(slope,offset))
  }
  return {x,raw_rmse,linear,affine}
}

type Job={task:string;seed:number;sha:string;weights?:string;every:number;maxSteps?:number;lights:Lighting[][]
  pairs?:boolean;poses?:number;kinds?:string[];propSeed?:number}
type Snapshot={frame:Frame;points:Float32Array;action:Float32Array;rgb:Uint8Array}
const cropBytes=2*128*128*3
declare global {
  interface Window {writePairChunk:(offset:number,data:string)=>Promise<void>}
}

// Match the two real camera crops, including GL orientation and antialiasing.
export function cropRGB(transform:Pixels,rgba:Uint8Array,dst=new Uint8Array(cropBytes)){
  const values=transform.apply(rgba)
  for(let i=0;i<values.length;i++)dst[i]=Math.round(255*values[i])
  return dst
}

export function sampleSteps(length:number,every:number,poses?:number){
  if(!poses)return Array.from({length:Math.ceil(length/every)},(_,i)=>i*every)
  const count=Math.min(length,poses)
  return Array.from({length:count},(_,i)=>Math.round(i*(length-1)/Math.max(1,count-1)))
}

function visualProp(spec:SceneSpec,frame:Frame,seed:number){
  let state=seed^Math.imul(frame.steps+1,0x9e3779b1)
  const random=()=>((state=Math.imul(state,1664525)+1013904223)>>>0)/4294967296
  const slot=Math.floor(6*random()),angle=Math.PI*random()
  const height=workArea(spec.bodies).z
  const {x,y}=dropPoint(spec,frame,height,seed,frame.steps)
  const z=height+(random()<.75?[.032,.033,.044][slot%3]:.05+.08*random())
  const pose=[x,y,z,Math.cos(angle),0,0,Math.sin(angle)]
  const props=new Float32Array(42)
  props.set(pose,7*slot)
  return {props,slot,pose}
}

// Stream four poses per message. The page has no listening socket or file paths.
function base64(bytes:Uint8Array){
  const native=(bytes as Uint8Array&{toBase64?:()=>string}).toBase64
  if(native)return native.call(bytes)
  let text=''
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(text)
}

async function emitPairs(job:Job,history:Snapshot[],transform:Pixels,spec:SceneSpec,
                         sensors:Sensors,renderer:WebGLRenderer,alternate:Uint8Array<ArrayBuffer>){
  const steps=sampleSteps(history.length,job.every,job.poses)
  const kinds=job.kinds!,size=kinds.length*cropBytes
  const chunk=new Uint8Array(4*size),digest=sha256.create(),frames=[]
  let offset=0
  for(const [index,step] of steps.entries()){
    const {frame,rgb,points,action}=history[step]
    const previous=history[Math.max(0,step-1)]
    const lights=[daylight,...job.lights[step],daylight]
    const prop=visualProp(spec,frame,job.propSeed!)
    const variants=[]
    for(const [i,kind] of kinds.entries()){
      const start=(index%4)*size+i*cropBytes,light=lights[i]
      const dst=chunk.subarray(start,start+cropBytes)
      if(i===0)dst.set(rgb)
      else{
        // Props exist only in this additional sensor draw, never in MuJoCo.
        sensors.setScene(light,kind==='prop'?prop.props:undefined)
        sensors.capture(renderer,frame.pose,alternate)
        cropRGB(transform,alternate,dst)
      }
      variants.push(kind==='prop'?{kind,light,slot:prop.slot,pose:prop.pose}:{kind,light})
    }
    if(renderer.getContext().isContextLost())throw Error('Lost WebGL context')
    frames.push({step,state:Array.from(frame.state),points:Array.from(points),action:Array.from(action),
      prev_state:Array.from(previous.frame.state),prev_points:Array.from(previous.points),variants})
    if(index%4===3||index===steps.length-1){
      const payload=chunk.subarray(0,(index%4+1)*size)
      digest.update(payload)
      await window.writePairChunk(offset,base64(payload))
      offset+=payload.length
    }
  }
  sensors.setScene(daylight)
  return {shape:[steps.length,kinds.length,2,128,128,3],dtype:'uint8',frames,
    instruction:spec.instruction,bytes:offset,rgb_sha256:bytesToHex(digest.digest())}
}

export async function createCollector(){
  const {Engine}=await import('../src/engine.ts')
  const renderer=new WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'})
  const gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info')
  const driver=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)
  if(!/SwiftShader/i.test(driver))throw Error('Expected SwiftShader, got '+driver)
  const tasks=await listTasks(),engine=new Engine()
  let assembly:Assembly,sensors:Sensors,sha=''
  let clean=new Uint8Array(8*n)
  const alternate=new Uint8Array(8*n)
  let transform:Pixels|undefined
  return async(job:Job)=>{
    const task=tasks.find(t=>t.key===job.task)
    if(!task)throw Error('Unknown task '+job.task)
    const initial=seedIndex(job.seed,task.count)
    if(initial===0)throw Error('Initial state 0 is reserved for evaluation')
    if(job.pairs){
      if(initial===17||initial===31)throw Error('Reserved development initial state')
      if(!transform){
        const {Pixels}=await import('../src/policy.ts')
        transform=new Pixels([new Float32Array(3),new Float32Array(3).fill(1)])
      }
    }
    if(job.sha!==sha){
      if(!job.weights)throw Error('Missing model')
      const bytes=Uint8Array.from(atob(job.weights),ch=>ch.charCodeAt(0))
      const result=sha?await engine.model(bytes):await engine.boot(tasks,bytes,job.sha)
      if(result.info.shape.color)throw Error('Collect from the original policy without color correction')
      sha=result.info.sha
      if(sha!==job.sha)throw Error('Model SHA-256 mismatch')
    }
    const reload=assembly?.spec.key!==job.task
    if(reload){
      sensors?.dispose()
      assembly?.dispose()
      assembly=await new Assembly(await getScene(job.task)).load()
      sensors=new Sensors(assembly)
    }
    let {frame}=await engine.reset(initial,reload?assembly.spec:undefined)
    const samples=[],actions=sha256.create(),bytes=new DataView(new ArrayBuffer(28))
    const history:Snapshot[]=[]
    const limit=Math.min(job.maxSteps??task.limit,task.limit)
    while(!frame.goals.every(Boolean)&&frame.steps<limit){
      const step=frame.steps
      sensors.setScene(daylight)
      sensors.capture(renderer,frame.pose,clean)
      if(!job.pairs&&step%job.every===0){
        const lights=[daylight,...job.lights[step/job.every]]
        for(const [light_index,light] of lights.entries()){
          if(light_index){
            sensors.setScene(light)
            sensors.capture(renderer,frame.pose,alternate)
          }
          samples.push({step,light_index,light,...pairedStats(light_index?alternate:clean,clean)})
        }
      }
      if(gl.isContextLost())throw Error('Lost WebGL context')
      const {pixels,action,points}=await engine.plan(clean)
      clean=pixels
      if(action.length!==7||!action.every(Number.isFinite))throw Error('Invalid action')
      if(job.pairs){
        if(frame.state.length!==8||points.length!==92||!points.every(Number.isFinite))
          throw Error('Expected 8 state values and 92 keypoint coordinates')
        history.push({frame,points,action,rgb:cropRGB(transform!,clean)})
      }
      frame=(await engine.advance()).frame
      if(frame.steps!==step+1)throw Error('Unexpected simulator step')
      for(let i=0;i<7;i++)bytes.setFloat32(4*i,action[i],true)
      actions.update(new Uint8Array(bytes.buffer))
    }
    const success=frame.goals.every(Boolean),steps=frame.steps
    const result={initial,steps,success:success||steps>=task.limit?success:null,
      policy_sha256:sha,action_sha256:bytesToHex(actions.digest())}
    if(job.pairs)return {...result,...await emitPairs(job,history,transform!,assembly.spec,sensors,renderer,alternate)}
    return {...result,samples}
  }
}
