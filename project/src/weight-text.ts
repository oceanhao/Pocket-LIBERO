import type {Layer} from './weights.ts'

export class CodeError extends Error {
  kind:'count'|'range'|'syntax'
  at:number
  count:number
  constructor(kind:CodeError['kind'],at:number,count=at){
    super('Invalid weight '+kind+' at index '+at)
    this.kind=kind
    this.at=at
    this.count=count
  }
}

const limit=(layer:Layer)=>(1<<(layer.bits-1))-1

export function formatCodes(layer:Layer,codes:Int16Array):string {
  const width=String(-limit(layer)).length
  const columns=width>3?6:8
  const lines:string[]=[]
  for(let i=0;i<codes.length;i+=columns){
    const row=codes.subarray(i,i+columns)
    lines.push(Array.from(row,v=>String(v).padStart(width)).join(' '))
  }
  return lines.join('\n')
}

// Accept bare, whitespace/comma-separated integers or a bracketed array.
// Scan once without executing text or recursing into pasted arrays.
export function parseCodes(layer:Layer,text:string):Int16Array {
  const result=new Int16Array(layer.codes.length)
  const max=limit(layer)
  let count=0,depth=0,expectValue=true,closed=false
  const syntax=()=>new CodeError('syntax',count)
  const tokens=/[^\s,\[\]]+|[,\[\]]/g
  let token
  while((token=tokens.exec(text))){
    const t=token[0]
    if(closed)throw syntax()
    if(t==='['){
      if(!expectValue||(!depth&&count))throw syntax()
      depth++
    }else if(t===']'){
      if(!depth||expectValue)throw syntax()
      closed=--depth===0
    }else if(t===','){
      if(expectValue)throw syntax()
      expectValue=true
    }else{
      if((depth&&!expectValue)||! /^[+-]?\d+$/.test(t))throw syntax()
      const value=Number(t)
      if(Math.abs(value)>max)throw new CodeError('range',count)
      if(count<result.length)result[count]=value
      count++
      expectValue=false
    }
  }
  if(depth||(expectValue&&count))throw syntax()
  if(count!==result.length)throw new CodeError('count',Math.min(count,result.length),count)
  return result
}

export function mutateCodes(layer:Layer,codes:Int16Array,op:'shuffle'|'invert'|'zero'):Int16Array {
  if(codes.length!==layer.codes.length)throw new CodeError('count',Math.min(codes.length,layer.codes.length),codes.length)
  if(op==='zero')return new Int16Array(codes.length)
  if(op==='invert')return codes.map(v=>-v)
  const out=codes.slice()
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    const tmp=out[i]
    out[i]=out[j]
    out[j]=tmp
  }
  // Small tensors can randomly land on the original order.
  if(out.every((v,i)=>v===codes[i])){
    const i=out.findIndex(v=>v!==out[0])
    if(i>0){out[0]=codes[i];out[i]=codes[0]}
  }
  return out
}

// Textarea selection offsets use an exclusive end, including a leading sign.
export function tokenRange(text:string,index:number):[number,number] {
  const pattern=/[+-]?\d+/g
  let match
  while((match=pattern.exec(text))){
    if(index--<=0)return [match.index,pattern.lastIndex]
  }
  return [text.length,text.length]
}

export function tokenIndex(text:string,offset:number):number {
  const pattern=/[+-]?\d+/g
  let match,index=0,previousEnd=0
  while((match=pattern.exec(text))){
    if(offset<=pattern.lastIndex){
      if(index&&offset-previousEnd<match.index-offset)return index-1
      return index
    }
    index++
    previousEnd=pattern.lastIndex
  }
  return Math.max(0,index-1)
}
