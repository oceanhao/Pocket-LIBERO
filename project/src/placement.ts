import {PerspectiveCamera,Vector3} from 'three'
import {setCamera} from './sensors.ts'
import type {Frame,SceneSpec} from './types.ts'

// Spectator tool only. The policy still sees the result through its two RGB images.
export function dropPoint(spec:SceneSpec,{pose,props}:Frame,tableHeight:number,seed:number,ordinal:number){
  const [front,wrist]=spec.cameras.map(({fovy},i)=>{
    const camera=new PerspectiveCamera(fovy,1,spec.near,50)
    setCamera(camera,pose,i)
    camera.updateMatrixWorld()
    return camera
  })
  const point=new Vector3()
  function edge(camera:PerspectiveCamera,x:number,y:number,z:number){
    const p=point.set(x,y,z).project(camera)
    if(Math.abs(p.z)>1)return 2
    // Leave space for the fingertips at the lower edge of the wrist camera.
    return Math.min(2,Math.max(Math.abs(p.x),Math.abs(p.y),camera===wrist ? .4-p.y : 0))
  }

  // Approximate horizontal footprints. MuJoCo checks the actual contacts on insertion.
  const base=spec.bodies.indexOf('robot0_link0')
  const radii=spec.bodies.map(()=>.04)
  for(const {body,size} of spec.shapes){
    const [small,middle]=[...size].sort((a,b)=>a-b)
    radii[body]=Math.max(radii[body],Math.min(.18,Math.hypot(small,middle)))
  }
  const occupied:{x:number;y:number;r:number}[]=[]
  for(let i=base;i<spec.bodies.length;i++){
    const h=pose[i*7+2]-tableHeight
    if(i===base||h>=-.06&&h<=.22+radii[i])
      occupied.push({x:pose[7*i],y:pose[7*i+1],r:i===base ? .18 : radii[i]+.05})
  }
  if(props)for(let i=0;i<props.length;i+=7){
    if(props[i+3]||props[i+4]||props[i+5]||props[i+6])
      occupied.push({x:props[i],y:props[i+1],r:.105})
  }

  let state=seed^Math.imul(ordinal+1,0x9e3779b1)
  const random=()=>((state=Math.imul(state,1664525)+1013904223)>>>0)/4294967296
  const z=tableHeight+.13,land=tableHeight+.035
  let best={x:0,y:0,z},cost=Infinity
  // The centre of the shared work surface stays in the default orbit view.
  for(let i=0;i<2048;i++){
    const x=random()*.56-.34,y=random()*.6-.3
    let overlap=0
    for(const o of occupied)overlap=Math.max(overlap,1-((x-o.x)**2+(y-o.y)**2)/(o.r*o.r))
    const view=Math.max(edge(front,x,y,z),edge(front,x,y,land))
    const hand=edge(wrist,x,y,land),drop=edge(wrist,x,y,z)
    const wristCost=hand<.83 ? .4*(hand+Math.min(drop,1))+(drop>.84 ? .3 : 0) : 2
    const score=20*overlap+(view>.8?5:0)+view+Math.hypot(x,y)+wristCost
    if(score<cost){cost=score;best={x,y,z}}
  }
  return best
}
