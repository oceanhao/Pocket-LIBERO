import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import loadMJ from '../src/runtime/mujoco.mjs'
import {Simulation} from '../src/physics.ts'
import {assemble} from '../src/model.ts'
import {dropPoint} from '../src/placement.ts'

// Independent projection using MuJoCo's world-space camera axes and 128/144 policy crop.
function visible(spec,{pose},cam,{x,y,z}){
  const p=pose.length-24+12*cam,dx=x-pose[p],dy=y-pose[p+1],dz=z-pose[p+2]
  const axis=k=>dx*pose[p+3+k]+dy*pose[p+6+k]+dz*pose[p+9+k]
  const half=-axis(2)*Math.tan(spec.cameras[cam].fovy*Math.PI/360)
  return Math.max(Math.abs(axis(0)),Math.abs(axis(1)))<half*128/144
}

const file=key=>readFileSync('public/'+key)
const binary=key=>gunzipSync(file(key))
const common=binary('sim/common.mjb')
const mj=await loadMJ({wasmBinary:binary('engine/mj332.bin')})
function scene(key){
  const spec=JSON.parse(binary('sim/'+key+'.scene'))
  const {physics:p}=spec
  spec.mjb=assemble(p,common,p.key?binary('sim/'+p.key+'.mjb'):new Uint8Array())
  return new Simulation(mj,spec)
}

test('quick drops target the shared camera view on all 40 work surfaces',()=>{
  for(const {key} of JSON.parse(file('sim/tasks.json'))){
    const sim=scene(key)
    try{
      const {spec}=sim,{bodies}=spec,frame=sim.reset(0)
      const h=bodies.includes('living_room_table')?.43676:bodies.includes('study_table')?.88513:bodies.includes('table')?.9:0
      const point=dropPoint(spec,frame,h,0,0),{x,y,z}=point
      assert.ok(x>-.4&&x<.23&&Math.abs(y)<.35&&z>h+.11&&z<h+.17,key)
      const base=7*bodies.indexOf('robot0_link0')
      assert.ok(Math.hypot(x-frame.pose[base],y-frame.pose[base+1])>.18,key)
      assert.ok(visible(spec,frame,0,point),key)
      for(const cam of [0,1])assert.ok(visible(spec,frame,cam,{x,y,z:h+.035}),key)
    }finally{sim.dispose()}
  }
})

test('same seed reproduces a drop, occupied slots repel it and the wrist can look away',()=>{
  const sim=scene('object-0')
  try{
    const frame=sim.reset(7),{spec}=sim,pose=frame.pose.slice()
    const point=dropPoint(spec,frame,0,7,0)
    frame.props=new Float32Array(42)
    assert.deepEqual(dropPoint(spec,frame,0,7,0),point)
    assert.notDeepEqual(dropPoint(spec,frame,0,8,0),point)
    assert.notDeepEqual(dropPoint(spec,frame,0,7,1),point)
    assert.deepEqual(frame.pose,pose)
    frame.props.set([point.x,point.y,.035,0,1,0,0],35)
    const next=dropPoint(spec,frame,0,7,0)
    assert.ok(Math.hypot(next.x-point.x,next.y-point.y)>.1)
    frame.pose.set([1,0,0,0,-1,0,0,0,-1],frame.pose.length-9)
    const fallback=dropPoint(spec,frame,0,7,0)
    assert.equal(visible(spec,frame,1,fallback),false)
    assert.ok(visible(spec,frame,0,fallback))
  }finally{sim.dispose()}
})
