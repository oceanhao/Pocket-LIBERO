import {getScene,getPropsModel,modelPresets,listTasks,type ModelAsset,type Comparison} from './resources.ts'
import {Assembly} from './geometry.ts'
import {Engine,type Atlas} from './engine.ts'
import {Viewer,type Moment} from './viewer.ts'
import {daylight,type Frame,type Task,type SceneChange,type SceneEvent,type Lighting} from './types.ts'
import {dropPoint} from './placement.ts'
import {propKinds,slotForDrop} from './prop-kinds.ts'
import {DEFAULT_MODEL,MAX_FILE,OFFICIAL_HASH,type ModelInfo} from './weights.ts'
import {params,suites} from './locale.ts'
import {startSeed,seedIndex} from './seeds.ts'

export interface Result {
  task:string;episode:number;seed:number;success:boolean;steps:number;sha:string
  disturbed:boolean;events:SceneEvent[]
}
export interface Impact {
  op:SceneChange['op'];step:number;value:number
  before:[ImageData,ImageData];after:[ImageData,ImageData];pixels:[number,number]
  oldAction:Float32Array;newAction:Float32Array
  gain?:Float32Array
}
function changedPixels(a:ImageData,b:ImageData){
  // The displayed raw views always have an opaque alpha channel.
  const x=new Uint32Array(a.data.buffer),y=new Uint32Array(b.data.buffer)
  let count=0
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])count++
  return count
}

type Intervention={op:'drop';kind:number;point?:{x:number;y:number;z:number}}|{op:'clear'}|({op:'light';gesture?:symbol}&Lighting)
export class Session {
  readonly engine=new Engine()
  readonly viewer=new Viewer()
  tasks:Task[]=[]
  task!:Task
  info!:ModelInfo
  private web!:ModelAsset
  private benchmark?:ModelAsset
  sample?:Comparison
  get dual(){return !!this.benchmark}
  weights!:Atlas
  source!:Atlas
  private firstPixels!:Atlas
  baseFilename=DEFAULT_MODEL
  get edited(){return this.weights!==this.source}
  get editFilename(){return this.baseFilename.replace(/\.bin$/i,'')+'-edit.bin'}
  get filename(){return this.edited?this.editFilename:this.baseFilename}
  seed=0
  get episode(){return seedIndex(this.seed,this.task.count)}
  private light=daylight
  private drops=propKinds.map(()=>0)
  private changes:Intervention[]=[]
  events:SceneEvent[]=[]
  get disturbed(){return this.events.length>0}
  delta?:Impact
  private lightGesture?:symbol
  firstRevision=0
  sceneBusy=false
  sceneIdle:Promise<void>=Promise.resolve()
  readonly log:Result[]=[]
  tape:Moment[]=[]
  index=0
  playing=false
  loading=true
  speed=1
  private working?:Promise<void>
  private scheduled=0
  private playRevision=0
  private buffer:Atlas=new Uint8Array(720*360*4)
  private closed=false
  onchange:()=>void=()=>{}
  onerror:(e:unknown)=>void=()=>{}

  get builtin(){return this.info.sha===this.web.sha256}
  get reference(){return this.info.sha===OFFICIAL_HASH}
  get last(){return this.tape.length-1}
  get review(){return this.index<this.last}
  get moment(){return this.tape[this.index]}
  get success(){return this.moment?.frame.goals.every(Boolean)??false}
  get done(){return !this.review&&this.closed}
  get finished(){return this.closed}
  get history(){return this.log.filter(r=>r.sha===this.info.sha&&r.disturbed===this.disturbed)}

  async start(){
    const [tasks,presets]=await Promise.all([listTasks(),modelPresets()])
    this.web=presets.web
    this.benchmark=presets.reference
    this.sample=presets.sample
    const {weights,file,sha256}=params.get('policy')==='libero'&&this.benchmark?this.benchmark:this.web
    this.baseFilename=file
    this.tasks=tasks.sort((a,b)=>suites.indexOf(a.key.split('-')[0])-suites.indexOf(b.key.split('-')[0]))
    // Default demo: a bowl retrieved from the cabinet's top drawer. Shared URLs still take precedence.
    const key=params.get('task')??'spatial-4'
    this.task=tasks.find(t=>t.key===key)??tasks.find(t=>t.key==='spatial-4')??tasks[0]
    this.seed=startSeed(params,this.task.count)
    this.weights=this.source=weights
    const [engine,assembly]=await Promise.all([this.engine.boot(tasks,weights,sha256),this.loadAssembly(this.task)])
    this.info=engine.info
    await this.begin(assembly)
    this.loading=false
    this.onchange()
  }

  private async loadAssembly(task:Task){
    return new Assembly(await getScene(task.key)).load()
  }
  private async begin(assembly?:Assembly){
    const {frame}=await this.engine.reset(this.episode,assembly?.spec)
    this.closed=false
    this.events=[]
    this.light=daylight
    this.drops.fill(0)
    this.delta=undefined
    this.lightGesture=undefined
    this.tape=[];this.index=0
    if(assembly)this.viewer.load(assembly,frame)
    await this.observe(frame)
  }

  private capture(frame:Frame,light:Lighting){
    return this.viewer.capture(frame,this.buffer.byteLength?this.buffer:undefined,light)
  }
  private present(snapshot:Moment,replace:boolean){
    if(replace&&this.tape[this.last]?.frame.steps===snapshot.frame.steps)this.tape[this.last]=snapshot
    else this.tape.push(snapshot)
    this.index=this.last
    this.viewer.display(snapshot,this.buffer)
  }
  private async observe(frame:Frame,physics?:number,replace=false){
    const start=performance.now()
    const pixels=this.capture(frame,this.light)
    const render=performance.now()-start
    // Preserve the exact dual-camera input to compare candidate weights without advancing physics.
    if(!frame.steps){this.firstPixels=pixels.slice();this.firstRevision++}
    const success=frame.goals.every(Boolean)
    this.closed=success||frame.steps>=this.task.limit
    const snapshot:Moment={frame,light:this.light,physics,render}
    if(!this.closed){
      try{
        const {pixels:rgb,...prediction}=await this.engine.plan(pixels)
        this.buffer=rgb
        snapshot.prediction=prediction
      }catch(e){
        // Physics already reached this frame. The failed transfer left no
        // pending command, so display it without a prediction and retry on Run.
        this.playing=false
        this.delta=undefined
        this.buffer=this.capture(frame,this.light)
        this.present(snapshot,replace)
        throw e
      }
    }else{
      this.buffer=pixels
      this.log.push({task:this.task.key,seed:this.seed,episode:this.episode,success,steps:frame.steps,
        sha:this.info.sha,disturbed:this.disturbed,events:this.events.slice()})
      this.playing=false
    }
    this.present(snapshot,replace)
  }

  // A disturbance invalidates the unexecuted action, never the completed steps.
  // Coalesce slider input while the worker renders, preserving every physical drop.
  async perturb(input:Intervention){
    if(this.loading)return
    if(input.op==='light'&&this.changes.at(-1)?.op==='light')this.changes.pop()
    this.changes.push(input)
    if(this.sceneBusy)return this.sceneIdle
    this.sceneIdle=this.flushChanges()
    return this.sceneIdle
  }
  private async flushChanges(){
    this.sceneBusy=true
    this.playRevision++
    clearTimeout(this.scheduled)
    this.onchange()
    try{
      await this.working
      if(this.closed)await this.begin()
      else if(this.review)this.show(this.last)
      while(this.changes.length){
        const next=this.changes.shift()!
        const {frame:before,prediction,physics}=this.moment
        // A drag may trigger many worker replies. Compare the final frame
        // to the beginning of this gesture, never to a different simulation step.
        const previous=next.op==='light'&&next.gesture&&next.gesture===this.lightGesture&&
          this.delta?.step===before.steps?this.delta:undefined
        const oldViews=previous?.before??this.viewer.snapshot()
        let change:SceneChange={op:next.op==='light'?'light':'clear'}
        let bytes:Atlas|undefined
        if(next.op==='drop'){
          const {kind,point}=next
          const ordinal=this.drops.reduce((a,b)=>a+b)
          const slot=slotForDrop(kind,this.drops[kind])
          const xyz=point??dropPoint(this.viewer.spec,before,this.viewer.studio.tableHeight,this.seed,ordinal)
          change={op:'drop',slot,...xyz}
          if(kind>=3){
            // Face the person placing the toy. Its subsequent rotation is purely physical.
            const eye=this.viewer.studio.camera.position
            change.yaw=Math.atan2(eye.x-xyz.x,xyz.y-eye.y)
          }
          if(!before.props)bytes=await getPropsModel(this.viewer.spec)
        }else if(next.op==='light'){
          const {power,warmth,angle}=this.light
          if(next.power===power&&next.warmth===warmth&&next.angle===angle)continue
        }else if(!before.props)continue
        const {frame}=await this.engine.perturb(change,bytes)
        const step=frame.steps
        if(next.op==='light'){
          this.light={power:next.power,warmth:next.warmth,angle:next.angle}
          const prior=this.events.at(-1)
          if(prior?.op==='light'&&prior.step===step)this.events.pop()
          this.events.push({op:'light',...this.light,step})
        }else if(change.op!=='light'){
          if(next.op==='drop')this.drops[next.kind]++
          this.events.push({...change,step})
        }
        await this.observe(frame,physics,true)
        const action=this.moment.prediction?.action
        if(prediction&&action&&before.steps===step){
          const after=this.viewer.snapshot()
          const oldAction=previous?.oldAction??prediction.action
          this.lightGesture=next.op==='light'?next.gesture:undefined
          this.delta={step,op:change.op,oldAction,newAction:action,before:oldViews,after,
            gain:this.moment.prediction?.gain,
            pixels:[changedPixels(oldViews[0],after[0]),changedPixels(oldViews[1],after[1])],
            value:Math.hypot(...Array.from(action,(v,i)=>v-oldAction[i]))}
        }
        if(this.changes.length)this.onchange()
      }
    }catch(e){
      this.pause()
      throw e
    }finally{
      this.changes.length=0
      this.sceneBusy=false
      this.onchange()
      if(this.playing)this.scheduled=window.setTimeout(this.tick,0)
    }
  }

  pause(){
    this.playRevision++
    this.playing=false
    clearTimeout(this.scheduled)
    this.onchange()
  }
  async stop(){
    this.pause()
    await this.working
  }

  async select(task:Task,seed:number){
    if(this.loading||this.sceneBusy)return
    this.loading=true
    try{
      await this.stop()
      const assembly=this.task.key===task.key?undefined:await this.loadAssembly(task)
      this.task=task
      this.seed=seed
      await this.begin(assembly)
    }finally{this.loading=false;this.onchange()}
  }

  async replace(file?:File,reference=false){
    if(this.loading||this.sceneBusy)return
    this.loading=true
    try{
      await this.stop()
      if(file&&(!file.size||file.size>MAX_FILE))throw Error('Use a native L100v1 .bin (≤ 256 KiB)')
      const preset=reference&&this.benchmark?this.benchmark:this.web
      const raw=file?new Uint8Array(await file.arrayBuffer()):preset.weights
      const {info}=await this.engine.model(raw)
      this.info=info
      this.weights=raw
      this.source=raw
      this.baseFilename=file?.name??preset.file
      await this.begin()
    }finally{this.loading=false;this.onchange()}
  }

  async probe(raw:Atlas){
    const first=this.tape[0]
    if(raw===this.weights&&first.prediction)return first.prediction.action
    return this.engine.probe(raw,this.firstPixels,first.frame.state,this.task.instruction)
  }

  async apply(raw:Atlas){
    if(this.loading||this.sceneBusy)return
    this.loading=true
    try{
      await this.stop()
      if(raw!==this.weights){
        const {info}=await this.engine.model(raw)
        this.weights=raw
        this.info=info
      }
      await this.begin()
    }finally{this.loading=false;this.onchange()}
  }

  // Scrubbing reconstructs RGB from past poses. It never changes the simulation or policy history.
  private show(index:number){
    this.index=Math.min(Math.max(0,index),this.last)
    this.buffer=this.capture(this.moment.frame,this.moment.light)
    this.viewer.display(this.moment,this.buffer)
  }
  async seek(index:number){
    if(this.loading||this.sceneBusy)return
    const tape=this.tape
    await this.stop()
    if(this.loading||this.sceneBusy||tape!==this.tape||this.playing)return
    this.show(index)
    this.onchange()
  }

  async toggle(){
    if(this.playing){this.pause();return}
    if(this.loading)return
    if(this.sceneBusy){this.playing=true;this.onchange();return}
    const revision=++this.playRevision
    await this.working
    if(revision!==this.playRevision||this.loading||this.sceneBusy)return
    if(this.done)await this.select(this.task,this.seed)
    if(this.loading||this.sceneBusy)return
    this.playing=true
    this.onchange()
    this.tick()
  }

  private tick=()=>{
    if(!this.playing||this.loading||this.sceneBusy)return
    const start=performance.now(),revision=this.playRevision
    this.step().then(()=>{
      if(revision!==this.playRevision||!this.playing||this.loading||this.sceneBusy)return
      const wait=this.speed?Math.max(0,50/this.speed-(performance.now()-start)):0
      this.scheduled=window.setTimeout(this.tick,wait)
    }).catch(e=>{this.pause();this.onerror(e)})
  }

  async step(){
    if(this.loading||this.working||this.done||this.sceneBusy)return
    this.working=this.move()
    try{await this.working}
    finally{this.working=undefined;this.onchange()}
  }
  private async move(){
    if(this.review){
      this.show(this.index+1)
      if(!this.review)this.playing=false
    }else{
      if(!this.moment.prediction)await this.observe(this.moment.frame,this.moment.physics,true)
      const {frame,physics}=await this.engine.advance()
      await this.observe(frame,physics)
    }
  }
  dispose(){this.pause();this.engine.dispose();this.viewer.dispose()}
}
