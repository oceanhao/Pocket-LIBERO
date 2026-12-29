import Thread from './engine.worker.ts?worker&inline'
import {inflateFile} from './resources.ts'
import type {ModelInfo} from './weights.ts'
import type {Frame,SceneChange,SceneSpec,Task} from './types.ts'

export type Atlas=Uint8Array<ArrayBuffer>
export interface Prediction {
  action:Float32Array
  points:Float32Array
  gain?:Float32Array
  infer:number
}

export class Engine {
  private thread=new Thread()
  private next=0
  private queue=new Map<number,{resolve:(v:never)=>void;reject:(e:Error)=>void;timer:number}>()
  private failed=false
  constructor(){
    this.thread.onmessage=({data:{id,result,error}})=>{
      const callback=this.queue.get(id)
      if(!callback)return
      clearTimeout(callback.timer)
      this.queue.delete(id)
      if(error)callback.reject(new Error(error))
      else callback.resolve(result as never)
    }
    this.thread.onerror=e=>this.dispose(e.message||'Cannot start Web Worker')
  }
  private send<T>(body:object,transfers:Transferable[]=[]):Promise<T>{
    if(this.failed)return Promise.reject(Error('Worker stopped'))
    const id=++this.next
    return new Promise<T>((resolve,reject)=>{
      const timer=window.setTimeout(()=>this.dispose('Engine timed out'),60000)
      this.queue.set(id,{resolve,reject,timer})
      try{this.thread.postMessage({...body,id},transfers)}
      catch(e){clearTimeout(timer);this.queue.delete(id);reject(e)}
    })
  }
  async boot(tasks:Task[],raw:Uint8Array,expectedSha:string){
    // Same capability probe as TensorFlow.js (wasm-feature-detect).
    const simd=WebAssembly.validate(new Uint8Array([
      0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,9,1,7,0,65,0,253,15,26,11
    ]))
    const [physics,neural]=await Promise.all([
      inflateFile('engine/mj332.bin'),inflateFile(simd?'engine/model.bin':'engine/scalar.bin')
    ])
    return this.send<{version:string;info:ModelInfo}>({op:'boot',physics,neural,raw,expectedSha,
      instructions:tasks.map(t=>t.instruction)},[physics.buffer,neural.buffer])
  }
  reset(episode:number,spec?:SceneSpec){return this.send<{frame:Frame}>({op:'reset',spec,episode})}
  perturb(change:SceneChange,physics?:Uint8Array<ArrayBuffer>){
    // Keep the optional model bytes available for later episodes.
    return this.send<{frame:Frame}>({op:'perturb',change,physics})
  }
  model(raw:Uint8Array){return this.send<{info:ModelInfo}>({op:'model',raw})}
  async probe(raw:Uint8Array,pixels:Atlas,state:Float32Array,instruction:string):Promise<Float32Array>{
    // Keep the same input available to the next preview and the live policy.
    const {action}=await this.send<{action:Float32Array}>({op:'probe',raw,pixels,state,instruction})
    return action
  }
  plan(pixels:Atlas){return this.send<Prediction&{pixels:Atlas}>({op:'plan',pixels},[pixels.buffer])}
  advance(){return this.send<{frame:Frame;physics:number}>({op:'advance'})}
  dispose(msg='Engine closed'){
    this.failed=true
    this.thread.terminate()
    this.queue.forEach(c=>{clearTimeout(c.timer);c.reject(new Error(msg))})
    this.queue.clear()
  }
}
