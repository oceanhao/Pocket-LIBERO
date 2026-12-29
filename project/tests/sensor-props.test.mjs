import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {Scene} from 'three'
import {Assembly} from '../src/geometry.ts'
import {propSlots} from '../src/prop-kinds.ts'
import {PropView,SceneMaterials,Sensors,propPart} from '../src/sensors.ts'
import {daylight} from '../src/types.ts'

const spec=JSON.parse(gunzipSync(readFileSync('public/sim/object-0.scene')))
const warm={power:1.1,warmth:.92,angle:-58}
function put(poses,slot){
  poses.set([.01*slot,.02*slot,.13,.6,0,0,.8],7*slot)
}

test('the six original slots retain their colors with a legacy pose buffer',()=>{
  const scene=new Scene(),materials=new SceneMaterials(new Assembly(spec))
  const props=new PropView(scene,materials)
  const poses=new Float32Array(42)
  for(let i=0;i<6;i++)put(poses,i)
  props.update(poses)
  assert.deepEqual(scene.children.map(m=>m.material.uniforms.base.value.toArray()),[
    [.12,.48,1,1],[1,.25,.16,1],[.08,.82,.44,1],
    [.67,.29,.98,1],[1,.71,.08,1],[.05,.79,.9,1]
  ])
  assert.ok(scene.children.every(m=>m.visible&&!m.material.vertexColors))
  for(const slot of [-1,1.5,propSlots])assert.throws(()=>propPart(slot),RangeError)
  props.dispose();materials.dispose()
})

test('toy slots are lazy, independently movable, and release shared resources once',()=>{
  const scene=new Scene(),materials=new SceneMaterials(new Assembly(spec))
  const props=new PropView(scene,materials)
  const poses=new Float32Array(7*propSlots)
  props.update(poses)
  assert.equal(scene.children.length,0)
  for(const slot of [9,10,11])put(poses,slot)
  props.update(poses)
  assert.equal(scene.children.length,3)
  for(const slot of [6,7,8])put(poses,slot)
  props.update(poses)
  assert.equal(scene.children.length,6)
  let buffers=0,shaders=0
  for(const slot of [6,7,8]){
    const a=scene.getObjectByName('prop_'+slot),b=scene.getObjectByName('prop_'+(slot+3))
    assert.equal(a.geometry,b.geometry)
    assert.equal(a.material,b.material)
    assert.ok(a.castShadow&&b.castShadow&&a.material.vertexColors)
    assert.equal(a.geometry.getAttribute('color').itemSize,3)
    assert.notDeepEqual(a.position,b.position)
    assert.deepEqual(a.position.toArray(),Array.from(poses.slice(7*slot,7*slot+3)))
    assert.deepEqual(a.quaternion.toArray(),[0,0,Math.fround(.8),Math.fround(.6)])
    a.geometry.addEventListener('dispose',()=>buffers++)
    a.material.addEventListener('dispose',()=>shaders++)
  }
  props.update(new Float32Array(42))
  assert.ok(scene.children.every(m=>!m.visible))
  props.update(poses)
  assert.equal(scene.children.length,6)
  props.dispose();materials.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(buffers,3)
  assert.equal(shaders,3)
})

test('both sensor passes use the same toy pose and lamp uniforms as the orbit scene',()=>{
  const assembly=new Assembly(spec),scene=new Scene(),materials=new SceneMaterials(assembly)
  const props=new PropView(scene,materials),sensors=new Sensors(assembly)
  const poses=new Float32Array(7*propSlots)
  put(poses,11)
  props.update(poses)
  const toy=scene.children[0],lamp=toy.material.uniforms.lamps.value[0]
  const original=lamp.diffuse.clone()
  materials.light(warm)
  assert.notDeepEqual(lamp.diffuse,original)
  sensors.setScene(warm,poses)
  const cameras=new Set()
  // Inspect the two real scene submissions without requiring a WebGL context.
  const renderer={getRenderTarget(){},setRenderTarget(){},clear(){},readRenderTargetPixels(){},
    render(scene,camera){
      cameras.add(camera)
      const observed=scene.getObjectByName('prop_11')
      assert.ok(observed.visible)
      assert.deepEqual(observed.position,toy.position)
      assert.deepEqual(observed.quaternion.toArray(),toy.quaternion.toArray())
      assert.deepEqual(observed.material.uniforms.lamps.value,toy.material.uniforms.lamps.value)
      assert.equal(observed.material.vertexShader,toy.material.vertexShader)
    }}
  sensors.capture(renderer,new Float32Array(spec.bodies.length*7+24))
  assert.equal(cameras.size,2)
  materials.light(daylight)
  assert.deepEqual(lamp.diffuse,original)
  sensors.dispose();props.dispose();materials.dispose()
})
