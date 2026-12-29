import {gunzipSync} from 'fflate'
import {assemble} from './model.ts'
import {OFFICIAL_HASH} from './weights.ts'
import {sha256 as sha} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import type {SceneSpec,Task} from './types.ts'

declare global {
  interface Window { pocketFiles?:Record<string,string> }
}

// The standalone HTML supplies the very same bytes as the static site.
export async function asset(path:string,version?:string):Promise<Uint8Array<ArrayBuffer>>{
  const embedded=window.pocketFiles?.[path]
  if(embedded){
    const text=atob(embedded)
    const bytes=new Uint8Array(text.length)
    for(let i=0;i<bytes.length;i++)bytes[i]=text.charCodeAt(i)
    return bytes
  }
  const url=new URL('./'+path,document.baseURI)
  if(version)url.searchParams.set('v',version)
  const res=await fetch(url,{cache:path.endsWith('.json')?'no-store':'default'})
  if(!res.ok)throw Error('Cannot load '+path+' ('+res.status+')')
  return new Uint8Array(await res.arrayBuffer())
}
export async function inflateFile(path:string){
  const bytes=await asset(path)
  if(bytes[0]!==31||bytes[1]!==139)return bytes
  if(typeof DecompressionStream==='function'){
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }
  return new Uint8Array(gunzipSync(bytes))
}
export async function listTasks():Promise<Task[]>{
  return JSON.parse(new TextDecoder().decode(await asset('sim/tasks.json')))
}
let common:Promise<Uint8Array>|undefined
export async function getScene(key:string):Promise<SceneSpec>{
  if(!/^(object|goal|spatial|10)-[0-9]$/.test(key))throw Error('Invalid scene')
  common??=inflateFile('sim/common.mjb').catch(e=>{common=undefined;throw e})
  const [bytes,shared]=await Promise.all([inflateFile('sim/'+key+'.scene'),common])
  const spec:SceneSpec=JSON.parse(new TextDecoder().decode(bytes))
  if(spec.key!==key)throw Error('Incorrect scene')
  const suffix=spec.physics.key
  const extra=suffix?await inflateFile('sim/'+suffix+'.mjb'):new Uint8Array()
  spec.mjb=assemble(spec.physics,shared,extra)
  return spec
}

/** The optional physics model is a small delta against the exact scene already in use. */
export async function getPropsModel(spec:SceneSpec){
  const layouts:Record<string,SceneSpec['physics']>=JSON.parse(new TextDecoder().decode(await asset('sim/props/index.json')))
  const layout=layouts[spec.key]
  if(!layout)throw Error('Missing object extension for '+spec.key)
  return assemble(layout,spec.mjb,await inflateFile('sim/props/'+layout.key+'.mjb'))
}

export interface ModelAsset {file:string;sha256:string;weights:Uint8Array<ArrayBuffer>}

async function loadPolicy({file,sha256}:Pick<ModelAsset,'file'|'sha256'>):Promise<ModelAsset>{
  if(typeof file!=='string'||!/^[-A-Za-z0-9_.]+\.bin$/.test(file)||
     typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))throw Error('Invalid model.json')
  const weights=await asset(file,sha256)
  if(bytesToHex(sha(weights))!==sha256)throw Error('Model checksum mismatch: '+file)
  return {file,sha256,weights}
}

type Counts={sha256:string,clean:number,light:number,drop:number}
export interface Comparison {reference:Counts; web:Counts}

// Never carry a previous build's score over to a new checkpoint.
async function loadComparison(web:ModelAsset,reference:ModelAsset):Promise<Comparison|undefined>{
  try{
    const report=JSON.parse(new TextDecoder().decode(await asset('browser-comparison.json')))
    if(report.version!==1||report.seed!==0||report.trials!==40||
       report.web.sha256!==web.sha256||report.reference.sha256!==reference.sha256||
       !Array.isArray(report.tasks)||report.tasks.length!==40)return
    for(const model of ['web','reference'])for(const k of ['clean','light','drop']){
      const counts=report.tasks.map((row:Record<string,any>)=>row[k][model].success)
      if(counts.some((win:unknown)=>typeof win!=='boolean')||counts.filter(Boolean).length!==report[model][k])return
    }
    return {web:report.web,reference:report.reference}
  }catch{
    // A missing optional report should never disable local inference.
    return
  }
}

export async function modelPresets(){
  const manifest=JSON.parse(new TextDecoder().decode(await asset('model.json')))
  if(manifest.reference&&manifest.reference.sha256!==OFFICIAL_HASH)throw Error('Incorrect LIBERO reference')
  const [web,reference]=await Promise.all([loadPolicy(manifest),manifest.reference?loadPolicy(manifest.reference):undefined])
  const sample=manifest.report==='browser-comparison.json'&&reference?await loadComparison(web,reference):undefined
  return {web,reference,sample}
}
