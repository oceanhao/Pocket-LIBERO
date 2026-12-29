import {backend,type Tensor} from '@tensorflow/tfjs-core'
import type {BackendWasm} from '@tensorflow/tfjs-backend-wasm'
import {program} from './runtime/norm.ts'

type Kernel=(x:number,gamma:number,beta:number,skip:number,count:number,c:number)=>void

// Optional fast path for the pinned TF.js WASM backend. Only transient convolution
// results are written in place. Use the standard TF.js graph on other backends.
export function normalization(){
  const engine=backend() as BackendWasm
  const wasm=engine.wasm as unknown as {asm?:{memory?:WebAssembly.Memory}}|undefined
  const memory=wasm?.asm?.memory
  if(!memory||typeof engine.getMemoryOffset!=='function')return
  const bytes=Uint8Array.from(atob(program),c=>c.charCodeAt(0))
  if(!WebAssembly.validate(bytes))return
  const mod=new WebAssembly.Module(bytes)
  const kernel=new WebAssembly.Instance(mod,{env:{memory}}).exports.group_norm as Kernel
  const at=(t:Tensor)=>engine.getMemoryOffset(t.dataId)
  return (x:Tensor,gamma:Tensor,beta:Tensor,skip?:Tensor)=>{
    const [batch,h,w,c]=x.shape
    if(batch!==2||!c||c%8||gamma.size!==c||beta.size!==c||(skip&&skip.size!==x.size))
      throw Error('Invalid GroupNorm dimensions')
    kernel(at(x),at(gamma),at(beta),skip?at(skip):0,h*w,c)
    return x
  }
}
