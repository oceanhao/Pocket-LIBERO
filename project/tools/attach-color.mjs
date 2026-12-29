// Add the optional white-balance network to a native L100v1 policy.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {deflateSync} from 'node:zlib'
import {readPackage} from '../src/weights.ts'

const dims={
  'color.fc1.bias':[24], 'color.fc1.weight':[24,30],
  'color.fc2.bias':[6], 'color.fc2.weight':[6,24],
}
const names=Object.keys(dims).sort()

function u32(value){
  const data=Buffer.alloc(4)
  data.writeUInt32LE(value)
  return data
}

export function attachColor(base,config){
  const raw=Buffer.from(base)
  const {weights,table,desc}=readPackage(raw)
  if(desc.groups.some(([bits])=>bits===8)||desc.shape.color)
    throw Error('基础策略已含白平衡模块或 8 位权重')
  const layers=config?.layers
  if(!layers||Object.keys(layers).length!==names.length||names.some(name=>!Object.hasOwn(layers,name)))
    throw Error('白平衡模块需要这四个张量 '+names.join(', '))

  // Table entries follow sorted layer names. L100v1 stores a signed code as code+127.
  const scales=Buffer.alloc(5*names.length),codes=[]
  for(const [i,name] of names.entries()){
    const layer=layers[name]
    if(JSON.stringify(layer?.dims)!==JSON.stringify(dims[name]))throw Error(name+' 的 dims 不匹配')
    if(layer.bits!==undefined&&layer.bits!==8)throw Error(name+' 的 bits 必须为 8')
    const count=dims[name].reduce((a,b)=>a*b)
    if(!Array.isArray(layer.codes)||layer.codes.length!==count||
       !layer.codes.every(v=>Number.isInteger(v)&&v>=-127&&v<=127))
      throw Error(name+' 的 codes 必须为 '+count+' 个 -127 至 127 的整数')
    if(!Number.isFinite(layer.scale)||Math.fround(layer.scale)<=0||Math.fround(layer.scale)>=1e4)
      throw Error(name+' 的 scale 必须是有效的正 float32')
    scales[i*5]=8
    scales.writeFloatLE(layer.scale,i*5+1)
    for(const code of layer.codes)codes.push(code+127)
  }

  const count=weights.info.parameters+codes.length
  if(count>=64000)throw Error('合并后 '+count+' 个参数，必须小于 64000')
  const next={...desc,shape:{...desc.shape,color:1},groups:[...desc.groups,[8,codes.length,codes.length,[]]]}
  const spec=Buffer.from(JSON.stringify(next))
  const header=Buffer.concat([u32(spec.length),spec,scales,table])
  if(header.length>=65536)throw Error('模型头超出 L100v1 限制')
  const packed=deflateSync(header,{level:9})
  const original=raw.subarray(42+raw.readUInt32LE(38))
  const data=Buffer.concat([u32(packed.length),packed,original,Buffer.from(codes)])
  const output=Buffer.concat([raw.subarray(0,6),createHash('sha256').update(data).digest(),data])
  if(output.length>=32000)throw Error('合并后 '+output.length+' 字节，必须小于 32000')

  // Verify through the actual browser reader before creating any file.
  const decoded=readPackage(output)
  assert.deepEqual(decoded.desc,next)
  assert.equal(decoded.weights.info.parameters,count)
  for(const [name,layer] of weights.layers)assert.deepEqual(decoded.weights.layers.get(name),layer)
  for(const name of names){
    const layer=decoded.weights.layers.get(name)
    assert.equal(layer.bits,8)
    assert.deepEqual(layer.dims,dims[name])
    assert.equal(layer.scale,Math.fround(layers[name].scale))
    assert.deepEqual(layer.codes,Int16Array.from(layers[name].codes))
  }
  return {raw:output,info:decoded.weights.info}
}

function main(args){
  const usage='node tools/attach-color.mjs base.bin color.json out.bin'
  if(args.length===1&&['--help','-h'].includes(args[0]))return console.log(usage)
  if(args.length!==3)throw Error('用法 '+usage)
  const [base,config,out]=args
  const {raw,info}=attachColor(readFileSync(base),JSON.parse(readFileSync(config,'utf8')))
  mkdirSync(dirname(out),{recursive:true})
  writeFileSync(out,raw,{flag:'wx'})
  console.log(JSON.stringify({file:out,parameters:info.parameters,bytes:info.bytes,sha256:info.sha}))
}

if(process.argv[1]===import.meta.filename){
  try{main(process.argv.slice(2))}
  catch(error){
    console.error(error.code==='EEXIST'?'目标已存在，拒绝覆盖 '+error.path:'附加白平衡模块失败 · '+error.message)
    process.exitCode=1
  }
}
