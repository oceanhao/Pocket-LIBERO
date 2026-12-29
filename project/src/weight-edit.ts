// L100v1 writer. Keep the grid and calibration fixed, exactly as in ../packing.py.
import {zlibSync} from 'fflate'
import {sha256} from '@noble/hashes/sha2.js'
import {MAX_FILE,readPackage} from './weights.ts'

const BASE=1<<23, TOTAL=1<<12
type Group=[bits:number,count:number,size:number,frequency:number[]]

function encode(values:Uint8Array){
  const hist=new Uint32Array(256)
  let mode=0,max=0
  for(const v of values){hist[v]++;if(v>max)max=v}
  for(let i=1;i<=max;i++)if(hist[i]>hist[mode])mode=i
  const unit=(TOTAL-max-1)/values.length
  const freq=Array.from(hist.subarray(0,max+1),n=>Math.floor(n*unit)+1)
  freq[mode]+=TOTAL-freq.reduce((a,b)=>a+b)
  const start=[0]
  for(const f of freq)start.push(start.at(-1)!+f)

  // A symbol needs at most 12 bits. Write backwards to match the decoder's byte order.
  const buffer=new Uint8Array(4+values.length*2)
  let p=buffer.length,x=BASE
  for(let i=values.length-1;i>=0;i--){
    const v=values[i],f=freq[v]
    while(x>=((BASE/TOTAL)*256)*f){
      buffer[--p]=x&255
      x>>>=8
    }
    x=Math.floor(x/f)*TOTAL+x%f+start[v]
  }
  new DataView(buffer.buffer).setUint32(p-4,x,true)
  return {freq,block:buffer.subarray(p-4)}
}

export function repack(raw:Uint8Array<ArrayBuffer>,changes:ReadonlyMap<string,Int16Array>):Uint8Array<ArrayBuffer>{
  const {weights:{layers},table,desc}=readPackage(raw)
  const changed=new Set<number>()
  for(const [key,codes] of changes){
    const layer=layers.get(key)
    if(!layer)throw Error('Unknown weight layer')
    if(!(codes instanceof Int16Array)||codes.length!==layer.codes.length)throw Error('Invalid weight count or type')
    const max=(1<<(layer.bits-1))-1
    for(let i=0;i<codes.length;i++){
      if(Math.abs(codes[i])>max)throw Error('Weight outside the quantization range')
      if(codes[i]!==layer.codes[i])changed.add(layer.bits)
    }
  }
  if(!changed.size)return raw

  let offset=42+new DataView(raw.buffer,raw.byteOffset).getUint32(38,true)
  const blocks:Uint8Array[]=[]
  for(const group of desc.groups as Group[]){
    const [bits,count,size]=group
    if(changed.has(bits)){
      const symbols=new Uint8Array(count),zero=(1<<(bits-1))-1
      let i=0
      for(const [key,layer] of layers)if(layer.bits===bits){
        const codes=changes.get(key)??layer.codes
        for(const code of codes)symbols[i++]=code+zero
      }
      const {freq,block}=encode(symbols)
      group[2]=block.length
      group[3]=freq
      blocks.push(block)
    }else blocks.push(raw.subarray(offset,offset+size))
    offset+=size
  }

  const spec=new TextEncoder().encode(JSON.stringify(desc))
  const header=new Uint8Array(4+spec.length+table.length)
  if(header.length>=65536)throw Error('Edited weight header is too large')
  new DataView(header.buffer).setUint32(0,spec.length,true)
  header.set(spec,4)
  header.set(table,4+spec.length)
  const compressed=zlibSync(header,{level:9})
  const size=42+compressed.length+blocks.reduce((sum,b)=>sum+b.length,0)
  if(size>MAX_FILE)throw Error('Edited weights exceed 256 KiB')
  const out=new Uint8Array(size)
  out.set(raw.subarray(0,6))
  new DataView(out.buffer).setUint32(38,compressed.length,true)
  offset=42
  for(const block of [compressed,...blocks]){
    out.set(block,offset)
    offset+=block.length
  }
  out.set(sha256(out.subarray(38)),6)
  return out
}
