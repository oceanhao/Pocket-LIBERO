import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as tf from '@tensorflow/tfjs-core'
import {setThreadsCount} from '@tensorflow/tfjs-backend-wasm'
import {createPolicy} from '../src/policy-adapter.ts'
import {Policy} from '../src/policy.ts'
import {HEAD,unpack} from '../src/weights.ts'
import {repack} from '../src/weight-edit.ts'

const manifest=JSON.parse(readFileSync('public/model.json'))
const raw=new Uint8Array(readFileSync('public/'+manifest.file))
const tasks=JSON.parse(readFileSync('public/sim/tasks.json')).map(t=>t.instruction)
const weights=unpack(raw)
tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false)
setThreadsCount(1)
assert.ok(await tf.setBackend('wasm'))

test('built-in SHA comes from the manifest, uploads still validate bytes and task coverage',()=>{
  const key=HEAD+'output_proj.bias'
  const codes=weights.layers.get(key).codes.slice()
  codes[0]=codes[0]===0?1:-codes[0]
  const edited=repack(raw,new Map([[key,codes]]))
  const expectedSha=unpack(edited).info.sha
  assert.notEqual(expectedSha,manifest.sha256)
  assert.throws(()=>createPolicy(edited,tasks,{expectedSha:manifest.sha256}),/built-in/)
  assert.throws(()=>createPolicy(raw,tasks,{}),/built-in/)
  assert.throws(()=>createPolicy(raw,[...tasks,'missing instruction'],'upload'),/Missing LIBERO/)
  for(const source of [{expectedSha},'upload']){
    const policy=createPolicy(edited,tasks,source)
    try{assert.equal(policy.info.sha,expectedSha)}
    finally{policy.dispose()}
  }
  edited[edited.length-1]^=1
  assert.throws(()=>createPolicy(edited,tasks,'upload'),/SHA-256/)
  assert.equal(tf.memory().numTensors,0)
})

test('discarding plans, committing steps and resetting match direct native inference exactly',()=>{
  const policy=createPolicy(raw,tasks,{expectedSha:manifest.sha256})
  const reference=new Policy(weights)
  const pixels=Uint8Array.from({length:720*360*4},(_,i)=>i*19%255)
  const blank=new Uint8Array(pixels.length)
  try{
    for(const instruction of [tasks[0],tasks.at(-1)]){
      policy.reset(instruction)
      reference.reset(instruction)
      for(let step=0;step<weights.info.shape.horizon+2;step++){
        const state=Float32Array.from({length:8},(_,i)=>(i+step)/30)
        policy.plan(blank,state)
        const plan=policy.plan(pixels,state)
        assert.deepEqual(plan.action,reference.step(pixels,state))
        assert.deepEqual(plan.points,reference.points)
        plan.commit()
      }
    }
  }finally{policy.dispose();reference.dispose()}
  assert.equal(tf.memory().numTensors,0)
})
