import test from 'node:test'
import assert from 'node:assert/strict'
import {colorNetwork} from '../src/color.ts'
import {Pixels} from '../src/policy.ts'

function layers(){
  return new Map([['fc1.weight',24*30],['fc1.bias',24],['fc2.weight',6*24],['fc2.bias',6]]
    .map(([name,n])=>['color.'+name,{data:new Float32Array(n)}]))
}

test('nearest ranks use separate left and right RGB and ignore alpha',()=>{
  const weights=layers()
  const w1=weights.get('color.fc1.weight').data,w2=weights.get('color.fc2.weight').data
  for(let k=0;k<6;k++){
    w1[k*30+k*5+k%5]=.5
    weights.get('color.fc1.bias').data[k]=.75
    w2[k*24+k]=1
  }
  const predict=colorNetwork(weights)
  const pixels=new Uint8Array(10*10*2*4)
  for(let i=0;i<100;i++)for(let v=0;v<2;v++){
    const j=4*(Math.floor(i/10)*20+10*v+i%10)
    for(let c=0;c<3;c++)pixels[j+c]=i+90*v+15*c
    pixels[j+3]=255
  }
  const gain=predict(pixels,10)
  for(let k=0;k<6;k++){
    const rank=[25,50,75,90,99][k%5]-1
    const value=rank+Math.floor(k/3)*90+(k%3)*15
    assert.ok(Math.abs(gain[k]-Math.exp(value/255+.15))<1e-6)
  }
  pixels.fill(0)
  assert.ok(predict(pixels,10).every(x=>Math.abs(x-Math.exp(.15))<1e-6))
})

test('zero color correction leaves the original policy inputs bit identical',()=>{
  const stats=[[.5,.4,.3],[.05,.07,.09]].map(v=>new Float32Array(v))
  const bytes=Uint8Array.from({length:360*720*4},(_,i)=>i*71&255)
  const weights=layers()
  weights.get('color.fc2.bias').data.fill(-.07)
  assert.deepEqual(new Pixels(stats,weights).apply(bytes),new Pixels(stats).apply(bytes))
})

test('gains are bounded and reach their own camera and channel before normalization',()=>{
  const stats=[new Float32Array(3),new Float32Array(3).fill(1)]
  const weights=layers()
  weights.get('color.fc2.bias').data.set([1,10,-10,0,-1,.05])
  const input=new Pixels(stats,weights).apply(new Uint8Array(360*720*4).fill(80))
  const logs=[.9,1.6,-1.25,0,-.9,0]
  for(let i=0;i<input.length;i++){
    const ch=3*Math.floor(i/(128*128*3))+i%3
    assert.ok(Math.abs(input[i]-Math.exp(logs[ch])*80/255)<1e-6)
  }
})
