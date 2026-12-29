import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readPackage, unpack} from '../src/weights.ts'
import {repack} from '../src/weight-edit.ts'
import {attachColor} from '../tools/attach-color.mjs'

const source='public/libero_native_64_time.bin'
const base=readFileSync(source)
const body=bytes=>bytes.subarray(42+bytes.readUInt32LE(38))

function fixture(){
  const layers={}
  const add=(name,dims,scale)=>{
    const count=dims.reduce((a,b)=>a*b)
    const codes=Array.from({length:count},(_,i)=>i%255-127)
    layers[name]={dims,scale,codes}
  }
  // Unordered JSON, different scales and every valid signed 8-bit code.
  add('color.fc2.weight',[6,24],.0003451)
  add('color.fc1.weight',[24,30],.004321)
  add('color.fc2.bias',[6],.000089)
  add('color.fc1.bias',[24],.00321)
  return {layers,training:{note:'Test fixture only'}}
}

test('attach four color layers without rewriting the existing scales, groups or policy',()=>{
  const config=fixture(),names=Object.keys(config.layers).sort()
  const {raw,info}=attachColor(base,config)
  const before=readPackage(base),after=readPackage(raw)
  assert.equal(info.parameters,50485)
  assert.equal(info.bytes,raw.length)
  assert.ok(raw.length<32000)
  assert.deepEqual(after.desc,{...before.desc,shape:{...before.desc.shape,color:1},
    groups:[...before.desc.groups,[8,894,894,[]]]})
  assert.deepEqual(after.table.subarray(20),before.table)
  assert.deepEqual(body(raw).subarray(0,body(base).length),body(base))
  assert.deepEqual([...body(raw).subarray(-894)],names.flatMap(k=>config.layers[k].codes.map(c=>c+127)))
  assert.deepEqual([...after.weights.layers.keys()].slice(0,4),names)
  for(const [name,old] of before.weights.layers)assert.deepEqual(after.weights.layers.get(name),old)
  for(const name of names){
    const {scale,dims,codes}=config.layers[name]
    const layer=after.weights.layers.get(name)
    assert.equal(layer.bits,8)
    assert.equal(layer.scale,Math.fround(scale))
    assert.deepEqual(layer.dims,dims)
    assert.deepEqual([...layer.codes],codes)
  }
  assert.deepEqual(attachColor(base,{layers:config.layers}).raw,raw)
  assert.deepEqual(readFileSync(source),base)
  assert.throws(()=>attachColor(raw,config),/8 位/)
})

test('the existing editor can change a color code while preserving the base tensors',()=>{
  const {raw}=attachColor(base,fixture())
  const key='color.fc2.bias',codes=unpack(raw).layers.get(key).codes.slice()
  codes[0]=127
  const updated=unpack(repack(raw,new Map([[key,codes]])))
  assert.deepEqual(updated.layers.get(key).codes,codes)
  for(const [name,layer] of unpack(base).layers)assert.deepEqual(updated.layers.get(name),layer)
})

test('reject malformed tensors, corrupted inputs and over-budget outputs',()=>{
  assert.throws(()=>attachColor(base,{}),/四个张量/)
  for(const change of [
    layers=>delete layers['color.fc2.weight'],
    layers=>layers.extra={},
    (_,layer)=>layer.dims=[30,24],
    (_,layer)=>layer.bits=7,
    (_,layer)=>layer.codes.pop(),
    ...[-128,128,.1,null,'1',[0]].map(v=>(_,layer)=>layer.codes[0]=v),
    ...[0,-1,1e-100,1e4,Infinity,NaN,'0.5'].map(v=>(_,layer)=>layer.scale=v),
  ]){
    const config=fixture()
    change(config.layers,config.layers['color.fc1.weight'])
    assert.throws(()=>attachColor(base,config),/四个张量|dims|bits|codes|scale/)
  }
  const corrupt=Buffer.from(base)
  corrupt[corrupt.length-1]^=1
  assert.throws(()=>attachColor(corrupt,fixture()),/SHA-256/)
  // A wide, flat histogram increases the entropy-coded size without changing the layout.
  const patches=new Map()
  for(const [name,{bits,codes}] of unpack(base).layers){
    const max=2**(bits-1)-1
    patches.set(name,codes.map((_,i)=>i%(2*max+1)-max))
  }
  assert.throws(()=>attachColor(repack(base,patches),fixture()),/32000/)
})

test('CLI creates only the requested new file and refuses overwrites',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pocket-color-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const config=join(dir,'color.json'),out=join(dir,'new','web.bin')
  const run=()=>spawnSync(process.execPath,['tools/attach-color.mjs',source,config,out],{encoding:'utf8'})
  writeFileSync(config,JSON.stringify(fixture()))
  const first=run()
  assert.equal(first.status,0,first.stderr)
  const bytes=readFileSync(out),{info}=unpack(bytes)
  assert.deepEqual(JSON.parse(first.stdout),{file:out,sha256:info.sha,parameters:info.parameters,bytes:bytes.length})
  assert.deepEqual(bytes,attachColor(base,fixture()).raw)
  writeFileSync(out,'existing')
  const again=run()
  assert.notEqual(again.status,0)
  assert.match(again.stderr,/拒绝覆盖/)
  assert.equal(readFileSync(out,'utf8'),'existing')
})
