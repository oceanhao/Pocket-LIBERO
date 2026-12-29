import {Policy} from './policy.ts'
import {unpack,type ModelInfo} from './weights.ts'

export type PolicySource='upload'|{expectedSha:string}

export interface PolicyAdapter {
  readonly info:ModelInfo
  reset(instruction:string):void
  // Plan from two 360×360 RGBA views and 8 state values. Discarding a plan
  // must leave history intact. Only a successful physics step calls commit.
  plan(rgba:Uint8Array,state:Float32Array):{
    action:Float32Array
    points:Float32Array
    gain?:Float32Array
    commit():void
  }
  dispose():void
}

// Only statically imported networks may run. Dispatch new native architectures
// here after validating their shape and tensor layout in weights.ts.
export function createPolicy(raw:Uint8Array,instructions:readonly string[],source:PolicySource):PolicyAdapter{
  const weights=unpack(raw)
  if(source!=='upload'&&weights.info.sha!==source.expectedSha)throw Error('Unexpected built-in weights')
  if(instructions.some(k=>!weights.instructions.includes(k)))throw Error('Missing LIBERO instruction')

  const policy=new Policy(weights)
  return {
    info:weights.info,
    reset:instruction=>policy.reset(instruction),
    plan(rgba,state){
      const plan=policy.plan(rgba,state)
      return {action:plan.action,points:plan.points,gain:plan.gain,commit:()=>policy.commit(plan)}
    },
    dispose:()=>policy.dispose()
  }
}
