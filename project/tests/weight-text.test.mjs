import assert from 'node:assert/strict'
import test from 'node:test'
import {CodeError,formatCodes,mutateCodes,parseCodes,tokenIndex,tokenRange} from '../src/weight-text.ts'

const tensor=(bits,values)=>({
  bits,scale:0.125,dims:[values.length],
  codes:Int16Array.from(values),data:Float32Array.from(values,x=>0.125*x)
})

test('quantized values round-trip in aligned, narrow rows at every precision',()=>{
  for(let bits=2;bits<=8;bits++){
    const max=(1<<(bits-1))-1
    const layer=tensor(bits,Array.from({length:41},(_,i)=>[max,-max,0,1,-1][i%5]))
    const text=formatCodes(layer,layer.codes)
    for(const row of text.split('\n')){
      assert.ok(row.length<=31)
      assert.ok(row.trim().split(/\s+/).length<=8)
    }
    assert.deepEqual(parseCodes(layer,text),layer.codes)
    assert.deepEqual(parseCodes(layer,JSON.stringify([...layer.codes])),layer.codes)
  }
})

test('text accepts whitespace, comma lists and nested array literals',()=>{
  const layer=tensor(5,[-15,0,1,15])
  for(const text of ['-15\n0\t+1, 15','  -15, 0, 1, 15','[[-15, 0], [1, 15]]']){
    assert.deepEqual(parseCodes(layer,text),layer.codes)
  }
})

test('malformed edits report the failing index without altering the source',()=>{
  const layer=tensor(5,[-15,0,1,15])
  const fails=(text,kind,at,count=at)=>assert.throws(()=>parseCodes(layer,text),e=>
    e instanceof CodeError&&e.kind===kind&&e.at===at&&e.count===count)
  fails('','count',0)
  fails('0 1 2','count',3)
  fails('0 1 2 3 4','count',4,5)
  fails('0 1 -16 3','range',2)
  fails('0 1 2 16','range',3)
  fails('9'.repeat(10000),'range',0)
  for(const value of ['1e0','-1.2','NaN','1+2','Infinity','alert(1)','0x2','2_3']){
    fails('1 '+value+' 3 4','syntax',1)
  }
  for(const text of ['[0 1 2 3]','1,2,,3,4','1,2,3,4,','[0,1,2,3','[0,1,2],3','1[2,3,4]','[[],1,2,3,4]']){
    assert.throws(()=>parseCodes(layer,text),CodeError)
  }
  assert.deepEqual([...layer.codes],[-15,0,1,15])
})

test('token offsets include the sign and map back to the nearest weight',()=>{
  const text='  -12    3\n  +4, 0 '
  for(const [i,s] of ['-12','3','+4','0'].entries()){
    const [start,end]=tokenRange(text,i)
    assert.equal(text.slice(start,end),s)
    for(let at=start;at<=end;at++)assert.equal(tokenIndex(text,at),i)
  }
  assert.equal(tokenIndex(text,6),0)
  assert.equal(tokenIndex(text,8),1)
  assert.equal(tokenIndex(text,text.length),3)
  assert.deepEqual(tokenRange(text,4),[text.length,text.length])
  assert.equal(tokenIndex('',0),0)
})

test('editing shortcuts are non-destructive, including constant and tiny tensors',()=>{
  const layer=tensor(5,[-15,0,1,15])
  const {codes}=layer
  assert.deepEqual([...mutateCodes(layer,codes,'invert')],[15,0,-1,-15])
  assert.deepEqual([...mutateCodes(layer,codes,'zero')],[0,0,0,0])
  for(const values of [[0,1],[1,1,1,-1],[-5,1,0,-3,1]]){
    const t=tensor(5,values),out=mutateCodes(t,t.codes,'shuffle')
    assert.notDeepEqual(out,t.codes)
    assert.deepEqual(out.sort(),t.codes.slice().sort())
    assert.deepEqual([...t.codes],values)
  }
  const same=tensor(5,[1,1,1])
  assert.deepEqual(mutateCodes(same,same.codes,'shuffle'),same.codes)
  assert.deepEqual([...codes],[-15,0,1,15])
})
