import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import loadMJ from '../src/runtime/mujoco.mjs'
import {propSlots} from '../src/prop-kinds.ts'
import {Simulation} from '../src/physics.ts'
import {assemble} from '../src/model.ts'

const file=key=>readFileSync('public/'+key)
const binary=key=>gunzipSync(file(key))
const index=JSON.parse(file('sim/props/index.json'))
const common=binary('sim/common.mjb')
const mj=await loadMJ({wasmBinary:binary('engine/mj332.bin')})
const still=[0,0,0,0,0,0,-1]
const close=[0,0,0,0,0,0,1]

function scene(key){
  const spec=JSON.parse(binary('sim/'+key+'.scene'))
  const {physics:p}=spec
  spec.mjb=assemble(p,common,p.key?binary('sim/'+p.key+'.mjb'):new Uint8Array())
  const extra=index[key]
  const bytes=assemble(extra,spec.mjb,binary('sim/props/'+extra.key+'.mjb'))
  return {sim:new Simulation(mj,spec),bytes}
}

test('mid-episode switch preserves original dynamics, grip command, cameras and time',()=>{
  const {sim,bytes}=scene('object-0')
  try{
    const initial=sim.reset(0)
    assert.equal(initial.props,undefined)
    sim.advance(close)
    sim.advance(close)
    const reference=sim.frame()
    sim.reset(0)
    sim.advance(close)
    const before=sim.frame(),warm=sim.data.qacc_warmstart.slice(),q=sim.data.qpos.slice()
    assert.throws(()=>sim.enableProps(sim.spec.mjb))
    assert.equal(sim.propsEnabled,false)
    sim.enableProps(bytes)
    assert.equal(sim.propsEnabled,true)
    assert.deepEqual(sim.data.qpos.slice(0,q.length),q)
    assert.deepEqual(sim.data.qacc_warmstart.slice(0,warm.length),warm)
    assert.throws(()=>sim.drop(propSlots,0,0,0))
    assert.throws(()=>sim.drop(0,0,Infinity,0))
    const frame=sim.drop(0,.27,0,.2)
    assert.deepEqual(sim.data.qacc_warmstart.slice(0,warm.length),warm)
    assert.deepEqual(frame.pose,before.pose)
    assert.deepEqual(frame.state,before.state)
    assert.equal(frame.time,before.time)
    assert.equal(frame.steps,before.steps)
    sim.advance(close)
    assert.deepEqual(sim.frame().state,reference.state)
    assert.equal(sim.frame().pose.length,reference.pose.length)
    assert.deepEqual(sim.reset(0),initial)
    assert.equal(sim.propsEnabled,false)
  }finally{sim.dispose()}
})

test('free bodies fall, collide with the table and each other, and can be removed',()=>{
  const {sim,bytes}=scene('object-0')
  try{
    sim.reset(0)
    sim.enableProps(bytes)
    const first=sim.drop(0,.27,0,.18)
    const second=sim.drop(3,.27,0,.18)
    assert.ok(second.props[23]>first.props[2]+.064)
    assert.equal(first.props[23],0)
    sim.drop(1,.27,.16,.18)
    sim.drop(2,.27,-.16,.18)
    sim.advance(still)
    assert.ok(sim.frame().props[2]<first.props[2])
    for(let i=0;i<13;i++)sim.advance(still)
    const {props}=sim.frame()
    for(const [slot,z]of [.032,.033,.044,.096].entries()){
      assert.ok(Math.abs(props[slot*7+2]-z)<.004,'settled height of slot '+slot)
    }
    assert.equal(sim.clearProps().props.some(Boolean),false)
    sim.advance(still)
    assert.equal(sim.frame().props.some(Boolean),false)
    assert.ok(sim.drop(5,.27,0,.15).props[37]>.14)
  }finally{sim.dispose()}
})

test('cans, seated dolls and ducks land upright, block new drops and can be recycled',()=>{
  const {sim,bytes}=scene('object-0')
  try{
    assert.equal(propSlots,12)
    sim.reset(0)
    sim.enableProps(bytes)
    const heights=[.056,.068,.045]
    for(let i=0;i<3;i++)sim.drop(i+6,.27,.16*(i-1),.18)
    for(let i=0;i<14;i++)sim.advance(still)
    const {props}=sim.frame()
    for(const [i,height] of heights.entries()){
      const offset=7*(i+6)
      assert.ok(Math.abs(props[offset+2]-height)<.003,'settled height of slot '+(i+6))
      assert.ok(props[offset+3]>.99,'upright slot '+(i+6))
      const other=sim.drop(i+9,.27,.16*(i-1),height)
      assert.ok(other.props[offset+21+2]>props[offset+2]+height,'spawn above occupied slot '+(i+6))
    }
    sim.advance(still)
    const moved=sim.drop(10,.25,-.08,.3)
    assert.deepEqual(moved.props.slice(70,77),Float32Array.of(.25,-.08,.3,1,0,0,0))
    assert.ok(sim.data.qvel.slice(-12,-6).every(v=>v===0))
    sim.drop(11,2.25,2.25,.3)
    sim.advance(still)
    assert.ok(sim.frame().props.slice(77).every(v=>v===0),'out-of-bounds slot recycled')
    assert.ok(sim.clearProps().props.every(v=>v===0))
    for(let slot=0;slot<propSlots;slot++){
      const q=sim.model.nq-7*(propSlots-slot)
      assert.deepEqual([...sim.data.qpos.slice(q,q+7)],[8+slot,0,4,1,0,0,0])
    }
  }finally{sim.dispose()}
})

test('initial yaw reaches the rigid body, rejects nonfinite values and resets on reuse',()=>{
  const {sim,bytes}=scene('object-0')
  try{
    sim.reset(0)
    sim.enableProps(bytes)
    for(const slot of [6,7,8]){
      const y=.16*(slot-7)
      const yaw=slot===7?-Math.PI/2:Math.PI/2
      const expected=[Math.cos(yaw/2),0,0,Math.sin(yaw/2)]
      const rotated=sim.drop(slot,.27,y,.18,yaw)
      const q=7*slot+3,b=4*(sim.spec.bodies.length+slot)
      assert.deepEqual(rotated.props.slice(q,q+4),Float32Array.from(expected))
      assert.deepEqual(Float32Array.from(sim.data.xquat.slice(b,b+4)),Float32Array.from(expected))
      for(const invalid of [NaN,Infinity,-Infinity]){
        assert.throws(()=>sim.drop(slot,.27,y,.18,invalid),/placement/)
        assert.deepEqual(sim.frame().props,rotated.props)
      }
      const again=sim.drop(slot,.27,y,.18)
      assert.deepEqual(again.props.slice(q,q+4),Float32Array.of(1,0,0,0))
    }
  }finally{sim.dispose()}
})

test('the cube, can, doll and duck each knock over a LIBERO task object',()=>{
  const {sim,bytes}=scene('object-0')
  try{
    const {pose}=sim.reset(0)
    const milk=7*sim.spec.bodies.indexOf('milk_1_main')
    assert.ok(milk>0)
    for(let i=0;i<18;i++)sim.advance(still)
    const baseline=sim.frame().pose
    for(const slot of [0,6,7,8]){
      sim.reset(0)
      sim.enableProps(bytes)
      sim.drop(slot,pose[milk]+.05,pose[milk+1],.35)
      for(let i=0;i<18;i++)sim.advance(still)
      const after=sim.frame().pose
      assert.ok(Math.abs(after[milk]-baseline[milk])>.04,'horizontal displacement by slot '+slot)
      assert.ok(after[milk+2]<baseline[milk+2]-.02,'knocked over by slot '+slot)
    }
  }finally{sim.dispose()}
})

test('all 40 physical scenes accept the extension while keeping original body order',()=>{
  const tasks=JSON.parse(file('sim/tasks.json'))
  assert.equal(Object.keys(index).length,40)
  for(const {key}of tasks){
    const {sim,bytes}=scene(key)
    try{
      const initial=sim.reset(49)
      sim.enableProps(bytes)
      assert.deepEqual(sim.frame().pose,initial.pose,key)
      assert.equal(sim.model.nbody,sim.spec.bodies.length+propSlots,key)
      const z=initial.pose[7*sim.spec.bodies.indexOf('robot0_base')+2]+.25
      for(let slot=0;slot<propSlots;slot++)sim.drop(slot,.17*(slot%3-1),.14*(Math.floor(slot/3)-1.5),z)
      sim.advance(still)
      const frame=sim.frame()
      assert.equal(frame.props.length,7*propSlots,key)
      assert.ok(frame.props.every(Number.isFinite),key)
      assert.ok(frame.state.every(Number.isFinite),key)
      assert.deepEqual(sim.reset(49),initial,key)
    }finally{sim.dispose()}
  }
})
