import loadMujoco, {type MuJoCo} from './runtime/mujoco.mjs'
import * as tf from '@tensorflow/tfjs-core'
import {setThreadsCount,setWasmPaths} from '@tensorflow/tfjs-backend-wasm'
import {Simulation} from './physics.ts'
import {createPolicy,type PolicyAdapter,type PolicySource} from './policy-adapter.ts'
import type {SceneChange,SceneSpec,Frame} from './types.ts'

type Request=
  | {op:'boot';physics:Uint8Array<ArrayBuffer>;neural:Uint8Array<ArrayBuffer>;raw:Uint8Array;instructions:string[];expectedSha:string}
  | {op:'model';raw:Uint8Array}
  | {op:'probe';raw:Uint8Array;pixels:Uint8Array<ArrayBuffer>;state:Float32Array;instruction:string}
  | {op:'reset';episode:number;spec?:SceneSpec}
  | {op:'perturb';change:SceneChange;physics?:Uint8Array<ArrayBuffer>}
  | {op:'plan';pixels:Uint8Array<ArrayBuffer>}
  | {op:'advance'}

let mj:MuJoCo,sim:Simulation|undefined,policy:PolicyAdapter,frame:Frame
let tasks:string[]=[]
let pending:ReturnType<PolicyAdapter['plan']>|undefined

async function init(physics:Uint8Array<ArrayBuffer>,neural:Uint8Array<ArrayBuffer>){
  const url=URL.createObjectURL(new Blob([neural],{type:'application/wasm'}))
  try {
    tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false)
    setThreadsCount(1)
    setWasmPaths({
      'tfjs-backend-wasm.wasm':url,'tfjs-backend-wasm-simd.wasm':url,
      'tfjs-backend-wasm-threaded-simd.wasm':url
    })
    const [module,ok]=await Promise.all([loadMujoco({wasmBinary:physics}),tf.setBackend('wasm')])
    if(!ok)throw Error('TensorFlow.js WASM initialization failed')
    mj=module
    if(mj._version()!==332)throw Error('Unexpected MuJoCo version')
    await tf.ready()
  }finally{URL.revokeObjectURL(url)}
}

function replace(raw:Uint8Array,source:PolicySource){
  const next=createPolicy(raw,tasks,source)
  try{
    next.reset(sim?.spec.instruction??tasks[0])
    next.plan(new Uint8Array(720*360*4),new Float32Array(8))
  }catch(e){next.dispose();throw e}
  policy?.dispose()
  policy=next
  pending=undefined
  return next.info
}

async function handle(msg:Request){
  switch(msg.op){
    case 'boot':
      tasks=msg.instructions
      await init(msg.physics,msg.neural)
      return {version:'3.3.2',info:replace(msg.raw,{expectedSha:msg.expectedSha})}
    case 'model':return {info:replace(msg.raw,'upload')}
    case 'probe':{
      if(msg.state.length!==8||!msg.state.every(Number.isFinite))throw Error('Invalid preview state')
      // A fresh policy has its own observation history and action queue.
      const trial=createPolicy(msg.raw,[msg.instruction],'upload')
      try{
        trial.reset(msg.instruction)
        return {action:trial.plan(msg.pixels,msg.state).action}
      }finally{trial.dispose()}
    }
    case 'reset':{
      if(msg.spec){
        const next=new Simulation(mj,msg.spec)
        sim?.dispose();sim=next
      }
      if(!sim)throw Error('No scene')
      pending=undefined
      policy.reset(sim.spec.instruction)
      frame=sim.reset(msg.episode)
      return {frame}
    }
    case 'perturb':{
      if(!sim||!frame)throw Error('No scene')
      const change=msg.change
      if(change.op==='drop'){
        if(!sim.propsEnabled){
          if(!msg.physics)throw Error('Missing prop physics')
          sim.enableProps(msg.physics)
        }
        frame=sim.drop(change.slot,change.x,change.y,change.z,change.yaw)
      }else if(change.op==='clear'&&sim.propsEnabled){
        frame=sim.clearProps()
      }
      // A lighting-only change also replaces the current observation.
      pending=undefined
      return {frame}
    }
    case 'plan':{
      if(!sim||!frame||pending)throw Error('Unexpected observation')
      const t=performance.now()
      pending=policy.plan(msg.pixels,frame.state)
      return {action:pending.action,points:pending.points,gain:pending.gain,pixels:msg.pixels,infer:performance.now()-t}
    }
    case 'advance':{
      if(!sim||!pending)throw Error('No pending action')
      const t=performance.now()
      sim.advance(pending.action)
      pending.commit()
      pending=undefined
      frame=sim.frame()
      return {frame,physics:performance.now()-t}
    }
  }
}
self.onmessage=async(e:MessageEvent<Request&{id:number}>)=>{
  const {id}=e.data
  try{
    const result=await handle(e.data)
    self.postMessage({id,result},{transfer:result.pixels?[result.pixels.buffer]:[]})
  }catch(e){
    self.postMessage({id,error:e instanceof Error?e.message:String(e)})
  }
}
