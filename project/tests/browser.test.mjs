import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import loadMJ from '../src/runtime/mujoco.mjs'
import {Simulation} from '../src/physics.ts'
import {assemble} from '../src/model.ts'
import {DEFAULT_MODEL, OFFICIAL_HASH, unpack} from '../src/weights.ts'

const file = path => readFileSync('public/'+path)
const binary = path => gunzipSync(file(path))
const tasks = JSON.parse(file('sim/tasks.json'))

test('the bundled L100v1 file matches the evaluated policy and detects damage',()=>{
  const bytes = new Uint8Array(file(DEFAULT_MODEL))
  const {info,instructions} = unpack(bytes)
  assert.equal(info.sha,OFFICIAL_HASH)
  assert.equal(info.bytes,30485)
  assert.equal(info.parameters,49591)
  assert.equal(info.scales,58)
  assert.ok(tasks.every(t=>instructions.includes(t.instruction)))
  bytes[bytes.length-1]^=1
  assert.throws(()=>unpack(bytes))
})

test('MuJoCo loads all shared models and resets at both ends of each episode list',async()=>{
  const mj=await loadMJ({wasmBinary:binary('engine/mj332.bin')})
  assert.equal(mj._version(),332)
  const common=binary('sim/common.mjb')
  assert.equal(new Set(tasks.map(t=>t.key)).size,40)
  for(const task of tasks){
    const s=JSON.parse(binary('sim/'+task.key+'.scene'))
    assert.equal(s.states.length,50)
    assert.equal(s.instruction,task.instruction)
    s.mjb=assemble(s.physics,common,s.physics.key?binary('sim/'+s.physics.key+'.mjb'):new Uint8Array())
    const simulation=new Simulation(mj,s)
    try{
      for(const episode of [0,49]){
        const frame=simulation.reset(episode)
        assert.ok(frame.state.every(Number.isFinite),task.key)
        assert.ok(!frame.goals.every(Boolean),task.key)
        if(task.key==='10-0' && episode===0){
          assert.ok(Math.abs(simulation.data.qpos[32]-0.5091798059774867)<1e-6,'settled object pose')
        }
      }
    }finally{simulation.dispose()}
  }
})

test('the downloadable browser report covers one real start per task',()=>{
  const report=JSON.parse(file('validation.json'))
  assert.equal(report.policy_sha256,OFFICIAL_HASH)
  assert.equal(report.trials,40)
  assert.equal(report.tasks.length,tasks.length)
  for(const t of tasks){
    const r=report.tasks.find(x=>x.task===t.key)
    assert.equal(r.initial,0)
    assert.equal(r.instruction,t.instruction)
    assert.ok(r.steps>0 && r.steps<=t.limit)
    assert.equal(r.first_action.length,7)
    assert.match(r.action_sha256,/^[0-9a-f]{64}$/)
  }
  assert.equal(report.tasks.filter(r=>r.success).length,report.successes)
  assert.equal(report.successes,37)
})
