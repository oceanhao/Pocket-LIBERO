// Vite-only entry point. One detached WebGL canvas and one physics/policy
// worker per browser, with no viewer, animation clock or episode tape.
import {WebGLRenderer} from 'three'
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import {Engine,type Atlas} from '../src/engine.ts'
import {Assembly} from '../src/geometry.ts'
import {dropPoint} from '../src/placement.ts'
import {getPropsModel,getScene,listTasks} from '../src/resources.ts'
import {seedIndex} from '../src/seeds.ts'
import {Sensors} from '../src/sensors.ts'
import {workArea} from '../src/studio.ts'
import {daylight,type Frame,type Lighting,type SceneEvent} from '../src/types.ts'

type Job={task:string;seed:number;light?:Lighting;drop?:number;sha:string;weights?:string}

export async function createRunner(){
  const renderer=new WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'})
  const gl=renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info')
  const driver=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER) as string
  if(!/SwiftShader/i.test(driver))throw Error('Expected SwiftShader, got '+driver)
  const tasks=await listTasks()
  const engine=new Engine()
  let sha='',version='',assembly:Assembly,sensors:Sensors
  let pixels:Atlas=new Uint8Array(720*360*4)
  let propsModel:Atlas|undefined

  async function predict(frame:Frame,light:Lighting){
    sensors.setScene(light,frame.props)
    const input=sensors.capture(renderer,frame.pose,pixels)
    if(gl.isContextLost())throw Error('Lost WebGL context')
    const prediction=await engine.plan(input)
    pixels=prediction.pixels
    return prediction.action
  }

  return async(job:Job)=>{
    const started=performance.now()
    const task=tasks.find(t=>t.key===job.task)
    if(!task)throw Error('Unknown task '+job.task)
    if(job.sha!==sha){
      if(!job.weights)throw Error('Missing model')
      const bytes=Uint8Array.from(atob(job.weights),ch=>ch.charCodeAt(0))
      if(!sha){
        const result=await engine.boot(tasks,bytes,job.sha)
        version=result.version
        sha=result.info.sha
      }else sha=(await engine.model(bytes)).info.sha
      if(sha!==job.sha)throw Error('Model SHA-256 mismatch')
    }
    const reload=assembly?.spec.key!==task.key
    if(reload){
      sensors?.dispose()
      assembly?.dispose()
      propsModel=undefined
      assembly=await new Assembly(await getScene(task.key)).load()
      sensors=new Sensors(assembly)
    }
    const {spec}=assembly
    const initial=seedIndex(job.seed,task.count)
    let {frame}=await engine.reset(initial,reload?spec:undefined)
    let light=daylight
    const events:SceneEvent[]=[]
    const actions=new DataView(new ArrayBuffer(28*task.limit))
    // Match Session.observe/perturb. A change at step zero invalidates the
    // pending prediction. Only actions committed by advance() enter the hash.
    while(!frame.goals.every(Boolean)&&frame.steps<task.limit){
      const step=frame.steps
      let action=await predict(frame,light)
      if(step===0){
        const next=job.light
        if(next&&(next.power!==1||next.warmth!==0||next.angle!==0)){
          frame=(await engine.perturb({op:'light'})).frame
          light=next
          events.push({op:'light',...light,step})
          action=await predict(frame,light)
        }
        if(job.drop!==undefined){
          const point=dropPoint(spec,frame,workArea(spec.bodies).z,job.seed,0)
          const change={op:'drop' as const,slot:job.drop,...point}
          propsModel??=await getPropsModel(spec)
          frame=(await engine.perturb(change,propsModel)).frame
          events.push({...change,step})
          action=await predict(frame,light)
        }
      }
      if(action.length!==7||!action.every(Number.isFinite))throw Error('Invalid action')
      frame=(await engine.advance()).frame
      if(frame.steps!==step+1)throw Error('Unexpected simulator step')
      for(let i=0;i<7;i++)actions.setFloat32(28*step+4*i,action[i],true)
    }
    const steps=frame.steps
    return {
      initial,limit:task.limit,instruction:task.instruction,success:frame.goals.every(Boolean),steps,
      policy_sha256:sha,events,renderer:driver,mujoco:version,
      first_action:steps?Array.from({length:7},(_,i)=>actions.getFloat32(4*i,true)):null,
      action_sha256:bytesToHex(sha256(new Uint8Array(actions.buffer,0,steps*28))),
      elapsed_ms:Math.round(performance.now()-started)
    }
  }
}
