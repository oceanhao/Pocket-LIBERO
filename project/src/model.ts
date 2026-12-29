import type {SceneSpec} from './types.ts'
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'

export function assemble(layout:SceneSpec['physics'],common:Uint8Array,delta:Uint8Array){
  const {bytes,hash,parts}=layout
  if(!Number.isInteger(bytes)||bytes<128||bytes>4*1024*1024)throw Error('Invalid physics asset')
  const data=new Uint8Array(bytes)
  let at=0
  for(const [src,start,size]of parts){
    data.set((src?delta:common).subarray(start,start+size),at)
    at+=size
  }
  if(at!==bytes||bytesToHex(sha256(data).slice(0,12))!==hash)throw Error('Scene checksum mismatch')
  return data
}
