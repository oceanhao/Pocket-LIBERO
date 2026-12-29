// Adapted from the local MINERVA-derived policy. See public/licenses/NOTICE.txt.
import * as tf from '@tensorflow/tfjs-core'
import {normalization} from './norm.ts'
import {colorNetwork} from './color.ts'
import {ENCODER as O, EYE, HEAD as H, type Shape, type Weights} from './weights.ts'

export const SIDE=360
const N=128
const total=2*N*N*3
const taps=new Float32Array(N*5)
const indices=new Int32Array(N*5)
for(let i=0;i<N;i++){
  // The cameras are returned by GL bottom-up. The training transform flips both axes.
  const mid=(i+8.5)*SIDE/144-0.5
  for(let j=0;j<5;j++){
    const source=Math.ceil(mid-2.5)+j
    indices[5*i+j]=SIDE-1-source
    taps[5*i+j]=(1-Math.abs(source-mid)/2.5)/2.5
  }
}

// F.interpolate(bilinear, antialias=True) and the central 128 crop, fused with normalization.
export class Pixels {
  private temp=new Float32Array(SIDE*N*3)
  private input=new Float32Array(total)
  private mul:number[]
  private bias:number[]
  private color?:ReturnType<typeof colorNetwork>
  gain?:Float32Array
  constructor(stats:Float32Array[],layers?:Weights['layers']){
    if(layers)this.color=colorNetwork(layers)
    this.mul=Array.from(stats[1],s=>1/(255*s))
    this.bias=Array.from(stats[0],(m,i)=>-m/stats[1][i])
  }
  apply(rgba:Uint8Array){
    if(rgba.length!==2*SIDE*SIDE*4)throw Error('Invalid camera buffer')
    const {input,temp,mul,bias}=this
    const gain=this.color?.(rgba,SIDE)
    this.gain=gain
    let dst=0
    for(let view=0;view<2;view++){
      const mr=mul[0]*(gain?.[3*view]??1),mg=mul[1]*(gain?.[3*view+1]??1),mb=mul[2]*(gain?.[3*view+2]??1)
      for(let y=18;y<342;y++){
        const base=(y*2+view)*SIDE*4
        let k=y*N*3
        for(let x=0;x<N*5;x+=5){
          let r=0,g=0,b=0
          for(let j=x;j<x+5;j++){
            const i=base+4*indices[j],w=taps[j]
            r+=w*rgba[i];g+=w*rgba[i+1];b+=w*rgba[i+2]
          }
          temp[k++]=r;temp[k++]=g;temp[k++]=b
        }
      }
      for(let y=0;y<N*5;y+=5){
        for(let x=0;x<N*3;x+=3){
          let r=0,g=0,b=0
          for(let j=y;j<y+5;j++){
            const i=x+indices[j]*N*3,w=taps[j]
            r+=w*temp[i];g+=w*temp[i+1];b+=w*temp[i+2]
          }
          input[dst++]=r*mr+bias[0]
          input[dst++]=g*mg+bias[1]
          input[dst++]=b*mb+bias[2]
        }
      }
    }
    return input
  }
}

type Tensor=tf.Tensor
type Plan={action:Float32Array;points:Float32Array;gain?:Float32Array;state:Float32Array;chunk:Float32Array}
const silu=(x:Tensor)=>tf.mul(x,tf.sigmoid(x))
const gelu=(x:Tensor,fast=false)=>{
  const y=fast?tf.tanh(tf.mul(0.7978845608028654,tf.add(x,tf.mul(0.044715,tf.mul(x,tf.square(x)))))):tf.erf(tf.mul(x,Math.SQRT1_2))
  return tf.mul(tf.mul(0.5,x),tf.add(y,1))
}
function norm(x:Tensor,axes:number[],eps:number){
  const {mean,variance}=tf.moments(x,axes,true)
  return tf.mul(tf.sub(x,mean),tf.rsqrt(tf.add(variance,eps)))
}

export class Policy {
  readonly weights:Weights
  readonly shape:Shape
  private w=new Map<string,Tensor>()
  readonly groupNorm=normalization()
  private grid:Tensor
  private images:Pixels
  private language?:Tensor
  private films:Tensor[][]=[]
  private lastState?:Float32Array
  private pending:Float32Array[]=[]
  private temporal:number[]
  points?:Float32Array

  constructor(weights:Weights){
    this.weights=weights;this.shape=weights.info.shape
    const c=this.shape
    this.images=new Pixels(weights.stats,c.color?weights.layers:undefined)
    this.temporal=Array.from({length:c.horizon-1},(_,i)=>Math.exp(0.01*i))
    for(const [key,{data,dims}]of weights.layers){
      if(key.startsWith('color.'))continue
      const t=tf.tidy(()=>{
        const t=tf.tensor(data,dims)
        if(dims.length===4)return tf.transpose(t,dims[1]===1?[2,3,0,1]:[2,3,1,0])
        if(dims.length===3)return tf.reshape(t,dims.slice(1))
        if(dims.length===2&&key.endsWith('.weight')&&!['view','task','task.word'].some(x=>key===O+x+'.weight'))return tf.transpose(t)
        return t
      })
      this.w.set(key,t)
    }
    const size=N/(2**c.widths.length)
    const grid=Float32Array.from({length:size*size*2},(_,i)=>{
      const a=(i%2===0?Math.floor(i/2)%size:Math.floor(i/2/size))
      return 2*a/(size-1)-1
    })
    this.grid=tf.tensor2d(grid,[size*size,2])
  }
  private get(key:string){return this.w.get(key)!}
  private affine(x:Tensor,prefix:string){
    return tf.add(tf.mul(x,this.get(prefix+'.weight')),this.get(prefix+'.bias'))
  }
  private linear(x:Tensor,prefix:string){
    return tf.add(tf.matMul(x,this.get(prefix+'.weight')),this.get(prefix+'.bias'))
  }

  reset(instruction:string){
    this.lastState=this.points=undefined
    this.pending=[]
    this.language?.dispose();tf.dispose(this.films)
    const instr=this.weights.instructions, index=instr.indexOf(instruction)
    if(index<0)throw Error('Unknown model instruction')
    const c=this.shape
    this.language=tf.tidy(()=>{
      if(!c.words)return tf.slice(this.get(O+'task.weight'),[index,0],[1,c.lang])
      const [count,n]=c.words
      const words=(t:string)=>t.trim().toLowerCase().split(/\s+/)
      const vocab=[...new Set(instr.flatMap(words))].sort(),tokens=words(instruction).map(v=>1+vocab.indexOf(v))
      if(vocab.length!==count||tokens.length>n)throw Error('Invalid vocabulary')
      while(tokens.length<n)tokens.push(0)
      const x=tf.gather(this.get(O+'task.word.weight'),tokens)
      const z=tf.mul(tf.sum(tf.mul(x,this.get(O+'task.position')),0,true),0.25)
      return tf.matMul(z,this.get(O+'task.mix.weight'))
    })
    this.films=tf.tidy(()=>{
      const embeddings=tf.add(this.language!,this.get(O+'view.weight'))
      return c.repeats.map((_,i)=>{
        const b=c.widths[i+1]
        const cond=tf.reshape(this.linear(embeddings,EYE+'stages.'+i+'.film'),[2,1,1,-1])
        const [s,t]=tf.split(cond,cond.shape[3]!/b,3)
        return t?[tf.add(s,1),t]:[tf.add(s,1)]
      })
    })
  }

  private conv(x:Tensor,key:string,stride=1,depth=false){
    const w=this.get(key+'.weight') as tf.Tensor4D
    const pad=w.shape[0]===1?0:1
    const fn=depth?tf.fused.depthwiseConv2d:tf.fused.conv2d
    return fn({x:x as tf.Tensor4D,filter:w,strides:stride,pad,dimRoundingMode:'floor',bias:this.w.get(key+'.bias')})
  }
  private sep(x:Tensor,key:string,stride=1){
    return this.conv(this.conv(x,key+'.0',stride,true),key+'.1')
  }
  private gn(x:Tensor,key:string,skip?:Tensor){
    if(this.groupNorm)return this.groupNorm(x,this.get(key+'.weight'),this.get(key+'.bias'),skip)
    const groups=tf.reshape(x,[2,-1,8,x.shape[3]!/8])
    const y=this.affine(tf.reshape(norm(groups,[1,3],1e-5),x.shape),key)
    return skip?tf.add(y,skip):y
  }
  private encode(rgba:Uint8Array){
    const c=this.shape
    const input=tf.tensor4d(this.images.apply(rgba),[2,N,N,3])
    let x=silu(this.gn(this.conv(input,EYE+'stem.0',2),EYE+'stem.1'))
    for(let i=0;i<c.repeats.length;i++){
      const p=EYE+'stages.'+i+'.',b=p+'block.'
      x=silu(this.gn(this.sep(x,p+'down.0',2),p+'down.1'))
      for(let j=0;j<c.repeats[i];j++){
        if(c.thin_from&&i+1>=c.thin_from){
          x=silu(this.gn(this.sep(x,b+'0'),b+'1',x))
        }else{
          const h=silu(this.gn(this.sep(x,b+'conv1'),b+'norm1'))
          x=silu(this.gn(this.sep(h,b+'conv2'),b+'norm2',x))
        }
      }
      const [s,t]=this.films[i]
      x=tf.mul(x,s)
      if(t)x=tf.add(x,t)
    }
    const maps=tf.transpose(tf.reshape(this.conv(x,EYE+'points'),[2,-1,c.k]),[0,2,1])
    return tf.reshape(tf.matMul(tf.reshape(tf.softmax(maps),[2*c.k,-1]),this.grid),[1,-1])
  }

  private head(z:Tensor){
    const c=this.shape
    let h=this.get(H+'tokens')
    if(c.head==='timeline'){
      h=tf.add(h,z)
      for(let i=0;i<c.loop;i++){
        const t=this.affine(norm(h,[1],1e-5),H+'refine.0')
        h=tf.add(h,this.linear(silu(this.linear(t,H+'refine.1')),H+'refine.3'))
      }
    }else{
      const groups=c.head==='shared'?3:6
      const params=tf.split(this.linear(silu(z),H+'adaln.1'),groups,1)
      const [a,b,g,p,q,r]=groups===3?[...params,...params]:params
      const mod=(x:Tensor,bias:Tensor,scale:Tensor)=>tf.add(tf.mul(norm(x,[1],1e-6),tf.add(1,scale)),bias)
      for(let i=0;i<c.loop;i++)for(let j=0;j<c.blocks;j++){
        const key=H+'blocks.'+j+'.'
        const u=gelu(this.linear(tf.transpose(mod(h,a,b)),key+'attn.fc1'))
        h=tf.add(h,tf.mul(g,tf.transpose(this.linear(u,key+'attn.fc2'))))
        const v=gelu(this.linear(mod(h,p,q),key+'mlp.0'),true)
        h=tf.add(h,tf.mul(r,this.linear(v,key+'mlp.2')))
      }
    }
    return this.linear(h,H+'output_proj')
  }
  // The same physical step can be rendered many times when the user edits the scene.
  // Only executed actions contribute to observation history and temporal smoothing.
  plan(rgba:Uint8Array,proprio:Float32Array):Plan {
    if(!this.language)throw Error('Select an instruction first')
    const [,,lo,hi,al,ah]=this.weights.stats,c=this.shape
    const state=proprio.map((v,i)=>2*(v-lo[i])/(hi[i]-lo[i])-1)
    const {points,chunk}=tf.tidy(()=>{
      const now=this.encode(rgba)
      const points=Float32Array.from(now.dataSync())
      let before=this.points?tf.tensor2d(this.points,[1,4*c.k]):now
      let prev=this.lastState??state
      if(c.delta){
        before=tf.mul(tf.sub(now,before),c.delta)
        prev=state.map((v,i)=>(v-prev[i])*c.delta)
      }
      const eyes=c.mix_history?tf.add(now,tf.mul(this.get(O+'history'),c.delta?before:tf.sub(now,before))):tf.concat([before,now],1)
      const obs=tf.tensor2d([...prev,...state],[2,8])
      const robot=this.linear(silu(this.linear(obs,O+'state.0')),O+'state.2')
      const joint=tf.concat([eyes,tf.reshape(robot,[1,-1]),this.language!],1)
      const z=this.linear(silu(this.linear(joint,O+'fuser.0')),O+'fuser.2')
      return {points,chunk:Float32Array.from(this.head(z).dataSync())}
    })
    const action=new Float32Array(7)
    let sum=0
    for(let i=0;i<=this.pending.length;i++){
      const ch=i===0?chunk:this.pending[i-1]
      const w=this.temporal[i]
      sum+=w
      for(let j=0;j<7;j++)action[j]+=w*ch[(i+1)*7+j]
    }
    for(let j=0;j<7;j++)action[j]=(action[j]/sum+1)*0.5*(ah[j]-al[j])+al[j]
    if(!action.every(Number.isFinite))throw Error('Invalid model output')
    return {action,points,state,chunk,gain:this.images.gain?.slice()}
  }
  commit(plan:Plan){
    this.points=plan.points
    this.lastState=plan.state
    this.pending.unshift(plan.chunk)
    if(this.pending.length>=this.shape.horizon-1)this.pending.pop()
  }
  step(rgba:Uint8Array,proprio:Float32Array){
    const plan=this.plan(rgba,proprio)
    this.commit(plan)
    return plan.action
  }
  dispose(){this.w.forEach(x=>x.dispose());this.grid.dispose();this.language?.dispose();tf.dispose(this.films)}
}
