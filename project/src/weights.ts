// Browser reader for the native L100v1 format produced by ../packing.py.
import {unzlibSync} from 'fflate'
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex, hexToBytes} from '@noble/hashes/utils.js'

export const MAX_FILE = 256 * 1024
export const DEFAULT_MODEL = 'libero_native_64_time.bin'
export const OFFICIAL_HASH = 'da853b1b4a1ee549cb0aa132f2585c6bea8a7c3ff68a269ac114e184b872b25b'
export const ENCODER='observation_encoder.'
export const HEAD='velocity_model.'
export const EYE=ENCODER+'eye.'

export interface Shape {
  kind:'native'
  head:'timeline'|'mixer'|'shared'
  widths:number[]
  repeats:number[]
  k:number
  hidden:number
  lang:number
  state:number
  loop:number
  horizon:number
  blocks:number
  mlp_ratio:number
  thin_from?:number
  delta:number
  mix_history?:boolean
  words?:number[]
  color?:1
}

export interface ModelInfo {
  bytes:number
  sha:string
  parameters:number
  scales:number
  shape:Shape
}

export interface Layer {
  data:Float32Array
  dims:number[]
  bits:number
  scale:number
  codes:Int16Array
}

export interface Weights {
  info:ModelInfo
  layers:Map<string,Layer>
  instructions:string[]
  stats:Float32Array[]
}

function check(x:unknown, msg='Invalid or damaged L100v1 file'):asserts x {
  if(!x)throw Error(msg)
}
function integer(n:number,max:number,min=1){return Number.isInteger(n)&&n>=min&&n<=max}
function view(bytes:Uint8Array){return new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)}

function validate(c:Shape) {
  check(c?.kind==='native'&&['timeline','mixer','shared'].includes(c.head),'Unsupported architecture · native timeline / shared / mixer')
  const keys='kind head widths k lang hidden state loop blocks mlp_ratio horizon knots repeats delta thin_from mix_history words color'.split(' ')
  for(const key of Object.keys(c))check(keys.includes(key),'Unsupported model option · '+key.slice(0,32))
  check(Array.isArray(c.widths)&&integer(c.widths.length,5,2)&&c.widths.every(n=>integer(n,192)&&n%8===0))
  check(Array.isArray(c.repeats)&&c.repeats.length===c.widths.length-1&&c.repeats.every(n=>integer(n,8,0)))
  check([c.k,c.hidden,c.lang,c.state].every(n=>integer(n,192)))
  check(integer(c.loop,12)&&integer(c.horizon,64,2)&&integer(c.blocks,5))
  check(integer(c.thin_from??0,c.widths.length-1,0)&&Number.isFinite(c.delta)&&Math.abs(c.delta)<=100)
  check(Number.isFinite(c.mlp_ratio)&&c.mlp_ratio<=8&&c.hidden*c.mlp_ratio>=1)
  check(c.mix_history===undefined||typeof c.mix_history==='boolean')
  check(c.color===undefined||c.color===1,'Unknown color network')
  if(c.words!==undefined)check(Array.isArray(c.words)&&c.words.length===3&&c.words.every(n=>integer(n,512)))
}

function layout(c:Shape){
  const layers=new Map<string,number[]>()
  const add=(name:string,...dims:number[])=>layers.set(name,dims)
  const pair=(key:string,n:number,...rest:number[])=>{
    add(key+'.weight',n,...rest);add(key+'.bias',n)
  }
  const sep=(key:string,a:number,b:number)=>{
    pair(key+'.0',a,1,3,3);pair(key+'.1',b,a,1,1)
  }
  if(c.color){
    pair('color.fc1',24,30)
    pair('color.fc2',6,24)
  }
  const {widths,lang,k,state,hidden:h,horizon:t,head}=c
  const mid=Math.floor(h*c.mlp_ratio)
  if(c.words){
    const [v,n,d]=c.words
    add(ENCODER+'task.word.weight',v+1,d)
    add(ENCODER+'task.position',n,d)
    add(ENCODER+'task.mix.weight',lang,d)
  }else add(ENCODER+'task.weight',40,lang)
  add(ENCODER+'view.weight',2,lang)
  pair(EYE+'stem.0',widths[0],3,3,3);pair(EYE+'stem.1',widths[0])
  for(let i=0;i<c.repeats.length;i++){
    const a=widths[i],b=widths[i+1],prefix=EYE+'stages.'+i+'.'
    const thin=!!c.thin_from&&i+1>=c.thin_from
    sep(prefix+'down.0',a,b); pair(prefix+'down.1',b)
    pair(prefix+'film',thin&&i===c.repeats.length-1?b:2*b,lang)
    if(thin){
      sep(prefix+'block.0',b,b);pair(prefix+'block.1',b)
    }else if(c.repeats[i]){
      for(const j of [1,2]){
        sep(prefix+'block.conv'+j,b,b);pair(prefix+'block.norm'+j,b)
      }
    }
  }
  add(EYE+'points.weight',k,widths.at(-1)!,1,1)
  if(!c.thin_from)add(EYE+'points.bias',k)
  if(c.mix_history)add(ENCODER+'history',4*k)
  pair(ENCODER+'state.0',state,8);pair(ENCODER+'state.2',state,state)
  pair(ENCODER+'fuser.0',h,(c.mix_history?4:8)*k+2*state+lang)
  pair(ENCODER+'fuser.2',h,h)
  add(HEAD+'tokens',1,t,h)
  if(head==='timeline'){
    pair(HEAD+'refine.0',h)
    pair(HEAD+'refine.1',mid,h)
    pair(HEAD+'refine.3',h,mid)
  }else{
    pair(HEAD+'adaln.1',(head==='mixer'?6:3)*h,h)
    for(let i=0;i<c.blocks;i++){
      const prefix=HEAD+'blocks.'+i+'.'
      pair(prefix+'attn.fc1',t,t);pair(prefix+'attn.fc2',t,t)
      pair(prefix+'mlp.0',mid,h);pair(prefix+'mlp.2',h,mid)
    }
  }
  pair(HEAD+'output_proj',7,h)
  return layers
}

function decode(data:Uint8Array,bits:number,n:number,freq:number[]) {
  check(Array.isArray(freq)&&freq.length<=2**bits)
  const out=new Uint8Array(n)
  if(!freq.length){
    check(data.length===Math.ceil(n*bits/8))
    for(let i=0;i<n;i++){
      const j=(i*bits)>>3
      out[i]=((data[j]|data[j+1]<<8)>>>((i*bits)&7))&((1<<bits)-1)
    }
    return out
  }
  const start:number[]=[],table=new Uint8Array(4096)
  let end=0
  for(const [i,f]of freq.entries()){
    check(integer(f,4096));start.push(end);table.fill(i,end,end+=f)
  }
  check(end===4096&&data.byteLength>=4)
  let p=4,x=view(data).getUint32(0,true)
  for(let i=0;i<n;i++){
    const v=x&4095,s=out[i]=table[v]
    x=freq[s]*(x>>>12)+v-start[s]
    while(x<1<<23){check(p<data.length);x=x*256+data[p++]}
  }
  check(p===data.length&&x===1<<23)
  return out
}

export function unpack(raw:Uint8Array):Weights {
  return readPackage(raw).weights
}

// The editor also needs the original calibration, group order and binary scale table.
export function readPackage(raw:Uint8Array) {
  check(raw.length>=48&&raw.length<=MAX_FILE&&new TextDecoder().decode(raw.subarray(0,6))==='L100v1',
    'Use a native L100v1 .bin (≤ 256 KiB)')
  check(bytesToHex(sha256(raw.subarray(38)))===bytesToHex(raw.subarray(6,38)),'SHA-256 mismatch')
  let pos=42+view(raw).getUint32(38,true)
  check(pos>42&&pos<raw.length)
  const header=unzlibSync(raw.subarray(42,pos),{out:new Uint8Array(64*1024)})
  check(header.length>4&&header.length<65536)
  const data=view(header)
  let p=4+data.getUint32(0,true)
  check(p<header.length)
  const desc=JSON.parse(new TextDecoder().decode(header.subarray(4,p)))
  const shape=desc.shape as Shape
  validate(shape)
  check(!desc.gains,'Channel gains are not supported')
  check(desc.cal?.shifts===undefined||JSON.stringify(desc.cal.shifts)==='[[0,0]]','Multiple inference crops are not supported')
  const instructions:string[]=desc.cal?.instructions
  check(Array.isArray(instructions)&&instructions.length===40&&new Set(instructions).size===40&&
    instructions.every(x=>typeof x==='string'&&x.length>0&&x.length<512))
  const stats=[3,3,8,8,7,7].map((size,i)=>{
    const row=desc.cal.stats[i]
    let a:Float32Array
    if(typeof row==='string'){
      check(row.length===size*8)
      const d=view(hexToBytes(row))
      a=Float32Array.from({length:size},(_,j)=>d.getFloat32(j*4,true))
    }else{
      check(Array.isArray(row)&&row.length===size&&row.every(Number.isFinite))
      a=new Float32Array(row)
    }
    check(a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e4))
    return a
  })
  check(stats[1].every(v=>v>1e-8)&&[2,4].every(i=>stats[i].every((v,j)=>v<stats[i+1][j])))
  const groups=new Map<number,{values:Uint8Array;cursor:number}>()
  let parameters=0
  check(Array.isArray(desc.groups)&&integer(desc.groups.length,7))
  for(const [b,count,size,freq] of desc.groups){
    check(integer(b,8,2)&&!groups.has(b)&&integer(count,100000)&&integer(size,raw.length-pos))
    parameters+=count
    check(parameters<=100000)
    groups.set(b,{values:decode(raw.subarray(pos,pos+size),b,count,freq),cursor:0})
    pos+=size
  }
  const spec=layout(shape)
  check(pos===raw.length&&p+5*spec.size===header.length)
  const table=header.subarray(p)
  const layers:Weights['layers']=new Map()
  for(const name of [...spec.keys()].sort()){
    const dims=spec.get(name)!,n=dims.reduce((a,b)=>a*b)
    const b=data.getUint8(p),scale=data.getFloat32(p+1,true)
    p+=5
    if(name.startsWith('color.'))check(b===8)
    const group=groups.get(b)
    check(group&&group.cursor+n<=group.values.length&&Number.isFinite(scale)&&scale>0&&scale<1e4)
    const values=new Float32Array(n),codes=new Int16Array(n),zero=(1<<(b-1))-1
    for(let i=0;i<n;i++){
      const code=group.values[group.cursor++]-zero
      check(code<=zero,'Reserved quantization code')
      codes[i]=code
      values[i]=code*scale
    }
    layers.set(name,{dims,data:values,bits:b,scale,codes})
  }
  for(const g of groups.values())check(g.cursor===g.values.length)
  const info={shape,parameters,scales:layers.size,sha:bytesToHex(sha256(raw)),bytes:raw.byteLength}
  return {weights:{info,layers,instructions,stats},table,desc}
}
