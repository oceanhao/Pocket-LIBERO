import type {Weights} from './weights.ts'

// RGB only. The two cameras occupy the left and right halves of the same atlas.
// No state, seed, lamp controls or simulator properties enter the network.
const ranks=[25,50,75,90,99]
export function colorNetwork(layers:Weights['layers']){
  const histogram=new Uint32Array(6*256)
  const features=new Float32Array(30),hidden=new Float32Array(24),gain=new Float32Array(6)
  const tensor=(name:string)=>layers.get('color.'+name)!.data
  const w1=tensor('fc1.weight'),b1=tensor('fc1.bias')
  const w2=tensor('fc2.weight'),b2=tensor('fc2.bias')
  return (rgba:Uint8Array,side:number)=>{
    histogram.fill(0)
    for(let offset=0;offset<rgba.length;){
      for(let view=0;view<2;view++){
        const start=view*768,end=offset+side*4
        for(;offset<end;offset+=4){
          histogram[start+rgba[offset]]++
          histogram[start+256+rgba[offset+1]]++
          histogram[start+512+rgba[offset+2]]++
        }
      }
    }
    for(let ch=0;ch<6;ch++){
      let total=0,v=-1
      for(let i=0;i<5;i++){
        const k=Math.ceil(side*side*ranks[i]/100)
        while(total<k)total+=histogram[ch*256+(++v)]
        features[ch*5+i]=2*v/255-1
      }
    }
    for(let i=0;i<24;i++){
      let x=b1[i]
      for(let j=0;j<30;j++)x+=w1[30*i+j]*features[j]
      hidden[i]=Math.max(0,x)
    }
    for(let i=0;i<6;i++){
      let x=b2[i]
      for(let j=0;j<24;j++)x+=w2[24*i+j]*hidden[j]
      const logGain=Math.sign(x)*Math.max(0,Math.abs(x)-.1)
      gain[i]=Math.exp(Math.min(1.6,Math.max(-1.25,logGain)))
    }
    return gain
  }
}
