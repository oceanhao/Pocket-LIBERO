import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {SceneMaterials,PropView} from './sensors.ts'
import {daylight,type Lighting} from './types.ts'
import {Assembly, setPose} from './geometry.ts'

const V=T.Vector3
// Bounds of the visible, usable patch of each LIBERO surface, in world metres.
// The large room meshes and floor extend well beyond the manipulation area.
export function workArea(bodies:string[]){
  if(bodies.includes('living_room_table'))
    return {body:'living_room_table_col',left:-.72,right:.283,halfDepth:.49,z:.43676,meshZ:.42545}
  if(bodies.includes('study_table'))
    return {body:'study_table',left:-.68,right:.43,halfDepth:.46,z:.88513,meshZ:.88037}
  if(bodies.includes('table'))
    return {body:'table',left:-.5,right:.5,halfDepth:.60,z:.9,meshZ:.9}
  return {body:'floor',left:-.78,right:.50,halfDepth:.48,z:0,meshZ:0}
}

// Cut the tabletop out of the room without changing its vertices, UVs or lighting.
// The policy cameras use their own uncut materials on the same geometry.
function cropTable(mat:T.ShaderMaterial,area:ReturnType<typeof workArea>){
  mat.uniforms.bounds={value:new T.Vector4(area.left,area.right,area.halfDepth,area.z-.003)}
  mat.vertexShader=`varying vec3 world;
#define main sensorVertex
${mat.vertexShader}
#undef main
void main(){
  sensorVertex();
  world=(modelMatrix*vec4(position,1.)).xyz;
}`
  mat.fragmentShader=`varying vec3 world;
uniform vec4 bounds;
#define main sensorFragment
${mat.fragmentShader}
#undef main
void main(){
  if(world.x<bounds.x||world.x>bounds.y||abs(world.y)>bounds.z||world.z<bounds.w)discard;
  sensorFragment();
}`
}

function canvasTexture(w:number,h:number,paint:(ctx:CanvasRenderingContext2D)=>void){
  const el=document.createElement('canvas')
  el.width=w;el.height=h
  paint(el.getContext('2d')!)
  const map=new T.CanvasTexture(el)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}

function shadowMap(){
  return canvasTexture(128,128,c=>{
    const g=c.createRadialGradient(64,64,0,64,64,64)
    g.addColorStop(0,'rgba(39,32,25,.92)'); g.addColorStop(.42,'rgba(42,34,25,.53)')
    g.addColorStop(.76,'rgba(49,39,24,.14)');g.addColorStop(1,'rgba(69,62,52,0)')
    c.fillStyle=g;c.fillRect(0,0,128,128)
  })
}

function underlay(){
  return canvasTexture(768,640,c=>{
    c.shadowBlur=37;c.shadowColor='rgba(38,40,55,.42)';c.fillStyle='#676862'
    c.beginPath();c.roundRect(80,86,608,468,26);c.fill()
  })
}

interface Contact {
  mesh:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>
  body:number
  center:T.Vector3
  radius:number
  z:number
}

export class Studio {
  readonly camera=new T.PerspectiveCamera(27,1,0.015,20)
  readonly controls:OrbitControls
  private renderer:T.WebGLRenderer
  private scene=new T.Scene()
  private shading?:SceneMaterials
  private props?:PropView
  private area=workArea([])
  private light=new T.DirectionalLight(0xffffff,2.1)
  private origin=new V()
  private ray=new T.Raycaster()
  private nodes:T.Group[]=[]
  private stage=new T.Group()
  private textures=new Set<T.Texture>()
  private fixed=new Set<T.BufferGeometry>()
  private materials=new Set<T.Material>()
  private contact:Contact[]=[]
  private center=new V()
  private width=1.29
  private compact=false
  get tableHeight(){return this.area.z}
  // The dial shows the main world lamp relative to the current viewing direction.
  get lightBearing(){
    const p=this.camera.position,t=this.controls.target
    return Math.atan2(this.origin.y,this.origin.x)-Math.atan2(p.y-t.y,p.x-t.x)
  }
  private tip?:T.Group
  private focus=false
  private ratio=1
  private zoomed=false

  constructor(renderer:T.WebGLRenderer,element:HTMLElement){
    this.renderer=renderer
    this.camera.up.set(0,0,1)
    const controls=this.controls=new OrbitControls(this.camera,element)
    controls.enablePan=false
    controls.enableDamping=true
    controls.dampingFactor=0.16
    controls.rotateSpeed=0.62
    controls.zoomSpeed=0.78
    controls.minPolarAngle=0.1
    controls.maxPolarAngle=1.51
    controls.minDistance=0.56
    controls.maxDistance=6.5
    controls.addEventListener('start',()=>{this.zoomed=true})
    // Only the display plinth and transparent shadow catcher use Three lights.
    renderer.shadowMap.enabled=true
    renderer.shadowMap.type=T.PCFSoftShadowMap
    const key=this.light
    key.castShadow=true
    key.shadow.mapSize.set(1024,1024)
    Object.assign(key.shadow.camera,{left:-1.03,right:1.03,top:1.03,bottom:-1.03,near:0.1,far:6})
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.bias=-0.00023
    key.shadow.normalBias=0.0015
    const fill=new T.HemisphereLight(0xffffff,0xbab4b2,1.45)
    fill.position.set(0,0,1)
    this.scene.add(key,key.target,fill,this.stage)
    renderer.setClearColor(0,0)
  }

  private track<Tex extends T.Texture>(t:Tex){this.textures.add(t);return t}
  private create<G extends T.BufferGeometry,M extends T.Material>(geo:G,mat:M){
    this.fixed.add(geo)
    this.materials.add(mat)
    const m=new T.Mesh(geo,mat)
    this.stage.add(m)
    return m
  }
  private clear(){
    this.props?.dispose()
    this.shading?.dispose()
    this.stage.clear()
    this.textures.forEach(t=>t.dispose());this.textures.clear()
    this.fixed.forEach(t=>t.dispose());this.fixed.clear()
    this.materials.forEach(t=>t.dispose());this.materials.clear()
    this.contact=[]
  }

  load(assembly:Assembly,pose:Float32Array){
    this.clear()
    const {bodies,osc,lights}=assembly.spec
    const base=bodies.indexOf('robot0_link0')
    const x=pose[7*base]
    const area=this.area=workArea(bodies)
    const {left,right,halfDepth,z}=area
    const w=this.width=right-Math.min(left,x-.16),h=halfDepth*2
    const cx=right-w/2
    this.center.set(cx,0,z+.216)
    this.light.target.position.set(cx,0,z)
    this.origin.fromArray(lights.find(l=>!l.head)!.pos)
    this.nodes=bodies.map(()=>new T.Group())
    this.tip=this.nodes[osc.hand]
    this.stage.add(...this.nodes)
    const shading=this.shading=new SceneMaterials(assembly)
    this.props=new PropView(this.scene,shading)
    this.setScene(daylight)

    // A slim rim supports the cutaway and the robot, which is mounted outside
    // the table on some tasks. Only the original wooden surface is clickable.
    const block=(width:number,depth:number,thick:number,dz:number,color:number,r:number)=>{
      const mat=new T.MeshStandardMaterial({color,roughness:.66,metalness:.15})
      const mesh=this.create(new RoundedBoxGeometry(width,depth,thick,3,r),mat)
      mesh.position.set((left+right)/2,0,z+dz)
      return mesh
    }
    const span=right-left
    block(span-.036,h-.036,.03,-.044,0x292d33,.012)
    block(span+.014,h+.014,.032,-.017,0x8b8984,.008)
    if(w>span){
      const wing=block(w-span+.06,.34,.049,-.028,0x52575d,.023)
      wing.position.x=left-(w-span)/2+.03
      wing.receiveShadow=true
    }
    if(pose[7*base+2]>z){
      const foot=this.create(new T.CylinderGeometry(.108,.114,.05,48),
        new T.MeshStandardMaterial({color:0x393d40,metalness:.33,roughness:.45}))
      foot.rotation.x=Math.PI/2
      foot.position.set(x,0,pose[7*base+2]-.025)
    }
    const shade=this.create(new T.PlaneGeometry(span*1.22,h*1.26),
      new T.MeshBasicMaterial({map:this.track(underlay()),transparent:true,depthWrite:false,opacity:.52}))
    shade.position.set((left+right)/2,0,z-.062)
    const shadows=this.create(new T.PlaneGeometry(right-left,h),
      new T.ShadowMaterial({opacity:.19,depthWrite:false}))
    shadows.position.set((left+right)/2,0,z+.0005)
    shadows.receiveShadow=true
    const shapes=new Map<number,T.Box3>()
    for(const part of assembly.parts){
      const {shape:s,buffer}=part,id=s.body,name=bodies[id]
      const table=name===area.body&&(name!=='table'||s.name==='table_visual')
      const robot=/^(robot0|gripper0)_/.test(name)
      if(!table&&!robot&&(id<base||name.startsWith('mount0_')))continue
      const mat=shading.material(part)
      if(table)cropTable(mat,area)
      const obj=new T.Mesh(buffer,mat)
      obj.matrixAutoUpdate=false;obj.matrix.copy(part.matrix)
      // The living-room and study meshes sit 11 and 5 mm below their collision
      // planes. Align the spectator cutaway with the actual landing height.
      if(table)obj.matrix.elements[14]+=z-area.meshZ
      obj.castShadow=!table
      this.nodes[id].add(obj)
      if(table)continue
      if(!robot||id===base){
        if(!buffer.boundingBox)buffer.computeBoundingBox()
        const box=buffer.boundingBox!.clone().applyMatrix4(part.matrix)
        if(!shapes.has(id))shapes.set(id,box)
        else shapes.get(id)!.union(box)
      }
    }
    const texture=this.track(shadowMap())
    for(const [body,b]of shapes){
      const radius=Math.min(.225,.62*b.getSize(new V()).length())
      const obj=this.create(new T.PlaneGeometry(radius*1.74,radius*1.74),
        new T.MeshBasicMaterial({map:texture,transparent:true,opacity:0.6,depthWrite:false}))
      this.contact.push({mesh:obj,body,center:b.getCenter(new V()),radius,z:Math.min(.1,radius*.45)})
    }
    this.pose(pose)
    this.home()
  }

  setScene(config:Lighting,props?:Float32Array){
    this.shading?.light(config)
    this.props?.update(props)
    this.light.position.copy(this.origin).applyAxisAngle(this.camera.up,T.MathUtils.degToRad(config.angle))
  }

  tablePoint(ndcX:number,ndcY:number){
    if(!this.nodes.length||Math.abs(ndcX)>1||Math.abs(ndcY)>1)return null
    this.camera.updateMatrixWorld()
    this.ray.setFromCamera(new T.Vector2(ndcX,ndcY),this.camera)
    const {left,right,halfDepth,z}=this.area
    const hit=this.ray.ray.intersectPlane(new T.Plane(this.camera.up,-z),new V())
    if(!hit||hit.x<left||hit.x>right||Math.abs(hit.y)>halfDepth)return null
    return {x:hit.x,y:hit.y,z}
  }

  pose(pose:Float32Array){
    setPose(this.nodes,pose)
    const {left,right,halfDepth,z:top}=this.area
    for(const {mesh,body,center,radius,z}of this.contact){
      const n=this.nodes[body]
      mesh.position.copy(center).applyQuaternion(n.quaternion).add(n.position)
      const lift=Math.max(0,mesh.position.z-top-z)
      mesh.material.opacity=.42*Math.exp(-lift/radius*3.4)
      const margin=Math.min(mesh.position.x-left,right-mesh.position.x,halfDepth-Math.abs(mesh.position.y))
      mesh.visible=mesh.material.opacity>.015&&margin>0
      if(mesh.visible)mesh.scale.setScalar(Math.min(1,margin/(radius*.87)))
      mesh.position.z=top+.0006
    }
    if(this.focus&&this.tip){
      const goal=this.tip.position.clone()
      goal.z=Math.max(this.tableHeight+.13,goal.z-.13)
      const d=goal.sub(this.controls.target).multiplyScalar(.18)
      this.camera.position.add(d);this.controls.target.add(d)
    }
  }

  resize(width:number,height:number){
    this.compact=height<388
    this.ratio=this.camera.aspect=width/height
    this.camera.updateProjectionMatrix()
    if(!this.zoomed&&this.nodes.length)this.home(this.focus)
  }
  home(focus=false){
    this.zoomed=false;this.focus=focus
    const {camera,controls,tip}=this
    controls.enableDamping=false
    controls.update()
    controls.target.copy(this.center)
    // Leave room for the seed control above the arm, especially on small screens.
    controls.target.z+=.062
    // View cabinets from their handle side. Keep the elbow clear of the HUD.
    const cabinet=this.area.body==='table'
    const dir=(cabinet?new V(1.72,.88,.98):new V(.82,-1.75,.94)).normalize()
    controls.target.addScaledVector(new V().crossVectors(this.camera.up,dir).normalize(),cabinet?-.073:-.039)
    const scale=Math.max(1,(this.width+.98*this.area.halfDepth)/1.75)
    let distance=Math.max(this.compact?3.48:3.26,3.76/this.ratio)*scale+(cabinet ? .14 : 0)
    if(focus&&tip){
      controls.target.copy(tip.position)
      controls.target.z=Math.max(this.tableHeight+.13,controls.target.z-.13)
      distance=Math.max(1.06,1.03/this.ratio)
      dir.set(1.2,-1.3,.91).normalize()
    }
    camera.position.copy(controls.target).addScaledVector(dir,distance)
    controls.update()
    controls.enableDamping=true
  }
  render(){
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene,this.camera)
  }
  dispose(){
    this.clear();this.controls.dispose();this.light.shadow.dispose()
  }
}
