import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export type ToyName='cola'|'baby'|'duck'
type XYZ=[number,number,number]
type XY=[number,number]
const tau=2*Math.PI
const cream=0xfff5d9,ink=0x291725,white=0xffffff

// Model in millimetres, with the same +Z up and -Y front as the collision bodies.
// Every part is baked into a single indexed mesh with MuJoCo-space RGB colours.
class Toy {
  parts:T.BufferGeometry[]=[]
  add(color:number,g:T.BufferGeometry){
    const rgb=[color>>16,(color>>8)&255,color&255]
    const n=g.getAttribute('position').count
    const attr=new Uint8Array(n*3)
    for(let i=0;i<attr.length;i+=3)attr.set(rgb,i)
    g.setAttribute('color',new T.Uint8BufferAttribute(attr,3,true))
    g.deleteAttribute('uv')
    this.parts.push(g)
  }
  oval(c:number,p:XYZ,size:XYZ,rotation:XYZ=[0,0,0],segments=14){
    const g=new T.SphereGeometry(1,segments,Math.ceil(segments*.62)).rotateX(Math.PI/2)
    this.add(c,g.scale(...size).applyQuaternion(new T.Quaternion().setFromEuler(
      new T.Euler(...rotation,'ZYX'))).translate(...p))
  }
  ring(c:number,p:XYZ,r:number,t:number,x=1,y=1,tilt=0){
    const ring=new T.TorusGeometry(r,t,8,r>20?44:24)
    this.add(c,ring.scale(x,y,1).rotateX(tilt).translate(...p))
  }
  line(c:number,points:XYZ[],r:number){
    const path=new T.CatmullRomCurve3(points.map(x=>new T.Vector3(...x)))
    this.add(c,new T.TubeGeometry(path,10,r,6,false))
    for(const p of [points[0],points.at(-1)!])this.oval(c,p,[r,r,r],[0,0,0],8)
  }
  // Rotate a set of facial details together around their local centre.
  head(p:XYZ,pitch:number,yaw:number,build:()=>void){
    const start=this.parts.length
    build()
    for(let i=start;i<this.parts.length;i++)this.parts[i].rotateX(-pitch).rotateZ(yaw).translate(...p)
  }
  eye(x:number,y:number,z:number,r:number){
    const a=Math.atan2(x,-y)
    this.oval(ink,[x,y,z],[r,r*.6,r*1.17],[0,0,a],16)
    this.oval(white,[x+Math.sin(a)*r*.45-r*.23,y-Math.cos(a)*r*.55,z+.42*r],
      [.31*r,.2*r,.31*r],[0,0,a],10)
  }
}

// Small curved quads conform to the can. The label is geometry, so no canvas,
// local fonts or asynchronous texture uploads are needed, even in a worker.
function cola(m:Toy){
  const silver=0xdde2ea,steel=0x858d9c,scarlet=0xf42538
  const shell=(c:number,profile:XY[])=>m.add(c,
    new T.LatheGeometry(profile.map(v=>new T.Vector2(...v)),48).rotateX(Math.PI/2))
  shell(scarlet,[[33.7,-46.8],[33.7,43],[33.2,45.5],[29.2,51],[28.4,52]])
  shell(silver,[[0,-53],[23,-53],[25,-56],[28,-56],[30,-53],[32,-50],
    [33.4,-48],[33.7,-46.8]])
  shell(silver,[[28.4,52],[29,54.5],[27,55],[26,53],[0,53]])
  m.ring(silver,[0,0,54.65],28,1.35)
  m.ring(steel,[0,0,53],23,.65)
  m.oval(steel,[0,-11,53],[11,8,.5])
  m.oval(0x4b5361,[0,-11,53.35],[9.7,7,.37])
  m.ring(silver,[0,7,54.1],6.6,1.9,1,1.37)
  m.oval(silver,[0,-1.9,54.1],[8.1,4.1,1.1])
  m.oval(steel,[0,.3,55],[2.25,2.25,.7])

  // Unwrapped coordinates are arc length and height. Surface normals always
  // point radially outwards, including on the sloping strokes of the letters.
  const r=34
  function strip(c:number,n:number,point:(t:number,edge:number)=>XY,angle=0){
    const g=new T.PlaneGeometry(1,1,n,1)
    const {position,normal}=g.attributes
    for(let i=0;i<=n;i++)for(let side=0;side<2;side++){
      const [u,z]=point(i/n,1-side),a=angle+u/r,index=i+side*(n+1)
      const x=Math.sin(a),y=-Math.cos(a)
      position.setXYZ(index,r*x,r*y,z);normal.setXYZ(index,x,y,0)
    }
    m.add(c,g)
  }
  for(const [base,width,phase,tint] of [[-24,7,.6,white],[-31,1.7,.65,0xffafa1],[26,2.8,.9,white]]){
    strip(tint,96,(t,s)=>{
      const a=t*tau
      return [a*r,base+5*Math.sin(2*a+phase)+(s-.5)*width*(1+.38*Math.cos(2*a))]
    })
  }
  for(const a of [.53,Math.PI+.53]){
    const glyph=(x:number,h:number):XY=>[x+.135*h,h+2+.08*x]
    for(const [cx,opening]of [[-21.4,.72],[-6,0]]){
      strip(white,28,(t,s)=>{
        const b=opening+t*(tau-2*opening)
        return glyph(cx+(7.05-4.15*s)*Math.cos(b),(10.4-4*s)*Math.sin(b))
      },a)
    }
    const bar=(x:number,z:number,w:number,h:number)=>strip(white,6,
      (t,s)=>glyph(x+t*w,z+s*h),a)
    bar(2.5,-10,4.1,20);bar(6.6,-10,6,4)
    for(const sign of [-1,1])strip(white,8,(t,s)=>
      glyph(21.3+sign*(5.3-5.05*s)+4.1*(t-.5),-10+s*20),a)
    bar(18,-4,6,3.6)
  }
}

function baby(m:Toy){
  const suit=0x27d4c3,trim=0x9df2df,skin=0xffd6ab,blush=0xff7d82
  m.oval(suit,[0,5,-27],[28,25,34],[0,0,0],24)
  m.oval(suit,[0,9,-50],[30,26,18])
  m.oval(cream,[0,-17,-16],[17,6.5,15],[-.32,0,0],20)
  // A five-point patch follows the cushion of the bib.
  const star=new T.CircleGeometry(1,10,Math.PI/2)
  for(let i=0;i<=11;i++){
    const angle=(i-1)*tau/10,r=i===0?0:i%2?8.9:4.3
    const x=-r*Math.sin(angle),y=r*Math.cos(angle)
    const depth=6.5*Math.sqrt(1-(x/17)**2-(y/15)**2)+.48
    star.attributes.position.setXYZ(i,x,y,depth)
  }
  star.computeVertexNormals()
  m.add(0xffb51e,star.rotateX(Math.PI/2-.32).translate(0,-17,-16))
  for(const s of [-1,1]){
    m.oval(suit,[s*28,0,-19],[10,11,20],[-.54,-s*.32,0])
    m.oval(trim,[s*32,-10,-30],[10,10,5],[-.65,0,0])
    m.oval(skin,[s*32,-15,-35],[9.7,10,10])
    m.oval(skin,[s*26,-21,-31],[4.4,4,5])
    m.oval(suit,[s*17,0,-51],[14,23,15],[0,0,s*.1])
    m.oval(suit,[s*18,-22,-51],[14,14,17],[-.33,0,s*.14],18)
    m.oval(trim,[s*18,-32,-50],[10.5,5,13.5],[-.32,0,s*.14])
    m.oval(cream,[s*18,-36,-48],[5,1.75,6],[-.33,0,s*.14])
  }
  for(const z of [-34,-42])m.oval(cream,[0,-19,z],[2.6,2,2.6])
  m.head([0,2,30],.19,.18,()=>{
    // Bear-ear hood with a real opening and piping around the face.
    const hood=new T.SphereGeometry(36,30,15,0,tau,1.01,Math.PI-1.01)
    m.add(suit,hood.rotateZ(Math.PI))
    m.oval(skin,[0,-6,0],[32.6,30.5,32.6],[0,0,0],30)
    m.ring(cream,[0,-19.4,0],30.3,3,1,1,Math.PI/2)
    for(const s of [-1,1]){
      m.oval(suit,[s*23,1,27],[10.5,8,10.5])
      m.oval(trim,[s*23,-5.2,27],[6.7,2.8,6.7])
      m.eye(s*11.6,-34.05,.3,4.35)
      m.oval(blush,[s*18,-30.35,-7.4],[5,1.65,3.25],[.18,0,s*.58])
    }
    m.oval(0xffae8d,[0,-36.15,-3],[2.4,1.7,1.8])
    m.line(0x763324,[[-4.5,-35.48,-7.5],[-2.7,-35.17,-9.5],[0,-35.05,-10.2],[2.7,-35.17,-9.5],[4.5,-35.48,-7.5]],1.2)
    m.line(0x7e4126,[[-6,-26,23],[-3,-30.2,19],[4,-31.3,17],[6,-29,20],[3,-28,21]],2)
  })
}

function duck(m:Toy){
  const yellow=0xffd730,wing=0xffb50c,orange=0xff781c
  m.oval(yellow,[0,7,-17],[36.5,42,28],[0,0,0],26)
  m.oval(yellow,[0,40,-5],[16,17,9],[.62,0,0],18)
  for(const s of [-1,1]){
    m.oval(wing,[s*31.8,8,-14],[8.2,26,14],[.15,0,0],20)
    // Layered, rounded feather tips sweep upwards towards the tail.
    for(let i=0;i<3;i++)m.oval(0xffcf24,[s*37.4,7+2*i,-20+6*i],
      [3.8,14+i*1.5,4.6],[.22,0,0])
  }
  m.head([0,-16,17],.105,.11,()=>{
    m.oval(yellow,[0,0,0],[27,26.8,27.5],[0,0,0],26)
    for(const s of [-1,1]){
      m.eye(s*15,-21.8,3.3,4.15)
      m.oval(0xff9563,[s*20,-17,-3.5],[4.3,1.4,2.8],[0,0,s*.82])
    }
    m.oval(0xff5d10,[0,-26,-10],[14.5,10,4.2],[.04,0,0],20)
    m.oval(0xb43b18,[0,-26,-8],[15.5,10.6,2.8],[.05,0,0],20)
    m.oval(orange,[0,-26.5,-6],[16.5,11.6,4.65],[.06,0,0],22)
    for(const s of [-1,1])m.oval(0xaf451a,[s*4.7,-31,-2.16],[1.1,1.45,.75])
  })
}

export function toyGeometry(name:ToyName):T.BufferGeometry{
  const toy=new Toy()
  const build={cola,baby,duck}[name]
  build(toy)
  const mesh=mergeGeometries(toy.parts)
  mesh.scale(.001,.001,.001)
  mesh.computeBoundingBox()
  mesh.computeBoundingSphere()
  return mesh
}

