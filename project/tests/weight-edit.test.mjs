import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DEFAULT_MODEL,HEAD,OFFICIAL_HASH,unpack} from '../src/weights.ts'
import {repack} from '../src/weight-edit.ts'

const key=HEAD+'output_proj.weight'
const raw=new Uint8Array(readFileSync('public/'+DEFAULT_MODEL))
const source=unpack(raw)
const output=source.layers.get(key)

test('exposes the exact signed grid and preserves unedited bytes',()=>{
  assert.equal(source.info.sha,OFFICIAL_HASH)
  assert.equal(source.layers.size,58)
  const unchanged=new Map()
  for(const [name,layer] of source.layers){
    assert.ok(layer.codes instanceof Int16Array)
    assert.equal(layer.codes.length,layer.data.length)
    assert.ok(layer.codes.every((v,i)=>Math.fround(v*layer.scale)===layer.data[i]))
    unchanged.set(name,layer.codes.slice())
  }
  assert.equal(repack(raw,new Map()),raw)
  assert.equal(repack(raw,unchanged),raw)
})

test('changing one coefficient preserves other tensors, shape, stats and instructions',()=>{
  const codes=output.codes.slice()
  codes[0]=codes[0]===0?1:-codes[0]
  const bytes=repack(raw,new Map([[key,codes]]))
  const edited=unpack(bytes)
  assert.notEqual(edited.info.sha,OFFICIAL_HASH)
  assert.deepEqual(edited.info.shape,source.info.shape)
  assert.deepEqual(edited.instructions,source.instructions)
  assert.deepEqual(edited.stats,source.stats)
  assert.equal(edited.info.parameters,source.info.parameters)
  assert.deepEqual(edited.layers.get(key).codes,codes)
  assert.equal(edited.layers.get(key).data[0],-output.data[0])
  for(const [name,l] of source.layers)if(name!==key)assert.deepEqual(edited.layers.get(name),l)
  assert.equal(unpack(raw).info.sha,OFFICIAL_HASH)
  bytes[bytes.length-1]^=1
  assert.throws(()=>unpack(bytes),/SHA-256/)
})

test('rebuilds all precision groups with extreme symbols and deterministic entropy encoding',()=>{
  // Include a one-symbol histogram, the largest admissible symbol, and a dense distribution.
  for(const mode of ['min','max','span']){
    const patches=new Map()
    for(const [name,layer] of source.layers){
      const limit=(1<<(layer.bits-1))-1
      patches.set(name,layer.codes.map((_,i)=>mode==='min'?-limit:mode==='max'?limit:i%(2*limit+1)-limit))
    }
    const bytes=repack(raw,patches)
    assert.deepEqual(repack(raw,patches),bytes)
    const edited=unpack(bytes)
    for(const [name,codes] of patches)assert.deepEqual(edited.layers.get(name).codes,codes)
    const original=new Map(Array.from(source.layers,([name,l])=>[name,l.codes]))
    assert.deepEqual(unpack(repack(bytes,original)).layers,source.layers)
  }
})

test('rejects invalid layers, types, counts, ranges and source corruption',()=>{
  const apply=codes=>repack(raw,new Map([[key,codes]]))
  assert.throws(()=>repack(raw,new Map([['unknown',new Int16Array()]])),/Unknown/)
  assert.throws(()=>apply(new Float32Array(output.codes)),/type/)
  assert.throws(()=>apply(output.codes.slice(1)),/count/)
  for(const sign of [-1,1]){
    const invalid=output.codes.slice()
    invalid[1]=sign*(1<<(output.bits-1))
    assert.throws(()=>apply(invalid),/range/)
  }
  const bad=raw.slice()
  bad[bad.length-1]^=1
  assert.throws(()=>repack(bad,new Map()),/SHA-256/)
})
