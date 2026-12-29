// WebGL2 implementation of the MuJoCo observation materials. No display effects enter the policy.
import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {Assembly, setPose,type Part} from './geometry.ts'
import {kindForSlot,propKinds,propSlots} from './prop-kinds.ts'
import {toyGeometry} from './toy-geometry.ts'
import type {Light,Lighting} from './types.ts'
const side=360

const vertex=`
uniform vec4 base;
uniform vec3 surface;
uniform vec2 scale;
varying vec4 lit;
varying vec2 st;
varying vec3 point;

struct Lamp {
  vec3 pos; vec3 dir; vec3 diffuse; vec3 spec; vec3 ambient;
  float head; float directional; float cut; float power; vec3 falloff;
};
uniform Lamp lamps[LIGHT_COUNT];

void main(){
  vec3 p=(modelMatrix*vec4(position,1.)).xyz;
  vec4 eye=viewMatrix*vec4(p,1.);
  vec3 n=normalize(normalMatrix*normal);
  vec3 v=normalize(-eye.xyz);
  vec3 rgb=base.rgb*surface.z;
  for(int i=0;i<LIGHT_COUNT;i++){
    Lamp lamp=lamps[i];
    vec3 l=vec3(0.,0.,1.);
    float intensity=1.;
    if(lamp.head==0.){
      vec3 direction=-lamp.dir;
      if(lamp.directional==0.){
        vec3 ray=lamp.pos-p;
        float d=length(ray);
        direction=ray/d;
        float spot=dot(direction,-lamp.dir);
        intensity=spot<lamp.cut?0.:pow(max(0.,spot),lamp.power);
        intensity/=dot(lamp.falloff,vec3(1.,d,d*d));
      }
      l=mat3(viewMatrix)*direction;
    }
    float diffuse=max(dot(l,n),0.);
    float spec=diffuse>0.?surface.x*pow(max(0.,dot(n,normalize(l+v))),surface.y):0.;
    rgb+=intensity*(base.rgb*(lamp.ambient+lamp.diffuse*diffuse)+lamp.spec*spec);
  }
  lit=vec4(clamp(rgb,0.,1.),base.a);
  #ifdef USE_MESH_UV
    st=uv;
  #else
    st=vec2(.5,-.5)*scale*position.xy-.5;
  #endif
  point=position;
  gl_Position=projectionMatrix*eye;
}`

// Toy vertices carry albedo in the same RGB space as MuJoCo's base color.
// Only replace the diffuse/emissive color. Specular highlights keep the lamp tint.
const coloredVertex=vertex.replaceAll('base.rgb','color.rgb')

export const cubeLookup=`
vec2 faceUV(vec3 p,float slices){
  vec3 a=abs(p);
  vec2 q;
  float face;
  if(a.x>=a.y && a.x>=a.z){
    q=vec2(-sign(p.x)*p.z,-p.y)/a.x;
    face=p.x>0.?0.:1.;
  }else if(a.y>=a.z){
    q=vec2(p.x,sign(p.y)*p.z)/a.y;
    face=p.y>0.?2.:3.;
  }else{
    q=vec2(sign(p.z)*p.x,-p.y)/a.z;
    face=p.z>0.?4.:5.;
  }
  q=clamp(.5*q+.5,.0007,.9993);
  if(slices>1.)q.y=(q.y+face)/6.;
  return q;
}`
const fragment=`
uniform sampler2D tex;
uniform float slices;
uniform vec3 cubeScale;
varying vec4 lit;
varying vec2 st;
varying vec3 point;
${cubeLookup}
void main(){
  vec4 c=lit;
  #ifdef CUBE
    c.rgb*=texture2D(tex,faceUV(point*cubeScale,slices)).rgb;
  #elif defined(TEXTURED)
    c.rgb*=texture2D(tex,st).rgb;
  #endif
  gl_FragColor=c;
}`

function lamp(l:Light){
  const v=(xyz:number[])=>new T.Vector3().fromArray(xyz)
  return {pos:v(l.pos),dir:v(l.dir),diffuse:v(l.diffuse),spec:v(l.spec),ambient:v(l.ambient),
    head:+l.head,directional:+l.directional,cut:Math.cos(l.cut*Math.PI/180),power:l.power,falloff:v(l.falloff)}
}

export function uvScale({shape:s}:Part){
  const m=new T.Vector3(1,1,1)
  if(!s.uniform){
    if(s.kind===0||s.kind===6||s.kind===7)m.set(1/s.size[0],1/s.size[1],1/s.size[2])
    if(s.kind===3||s.kind===5)m.set(1/s.size[0],1/s.size[0],1/s.size[1])
  }
  return m
}

function shader(part:Part,lights:ReturnType<typeof lamp>[]){
  const {shape:s,texture:t}=part
  const vertexColors=part.buffer.hasAttribute('color')
  const scale=uvScale(part),[u,v]=s.repeat??[1,1]
  return new T.ShaderMaterial({
    defines:{LIGHT_COUNT:lights.length,USE_MESH_UV:!!s.uv,TEXTURED:!!t,CUBE:!!s.cube},
    vertexColors,vertexShader:vertexColors?coloredVertex:vertex,fragmentShader:fragment,
    uniforms:{
      base:{value:new T.Vector4().fromArray(s.rgba)},
      surface:{value:new T.Vector3(s.spec,s.shine*128,s.emit)},
      lamps:{value:lights},
      scale:{value:new T.Vector2(scale.x*u,scale.y*v)},cubeScale:{value:scale},
      tex:{value:t},slices:{value:t?t.image.height/t.image.width:1}
    },
    transparent:s.rgba[3]<1
  })
}

// Use the original MuJoCo RGB space in both the policy render target and the
// orbit view. Updating lamp uniforms leaves the shared textures untouched.
export class SceneMaterials {
  private source:Light[]
  private lights:ReturnType<typeof lamp>[]
  private materials:T.ShaderMaterial[]=[]
  private previous:Lighting={power:1,warmth:0,angle:0}
  constructor(assembly:Assembly){
    this.source=assembly.spec.lights
    this.lights=this.source.map(lamp)
  }
  material(part:Part):T.ShaderMaterial{
    const mat=shader(part,this.lights)
    this.materials.push(mat)
    return mat
  }
  light({power,warmth,angle}:Lighting){
    const p=this.previous
    if(p.power===power&&p.warmth===warmth&&p.angle===angle)return
    this.previous={power,warmth,angle}
    const tint=new T.Vector3(1+.22*warmth,1-.1*Math.abs(warmth),1-.45*warmth).multiplyScalar(power)
    const z=new T.Vector3(0,0,1),azimuth=angle*Math.PI/180
    for(const [i,l] of this.lights.entries()){
      const original=this.source[i]
      // Rotate the world lamps around the table; the headlight stays on its camera.
      if(!l.head){
        l.pos.fromArray(original.pos).applyAxisAngle(z,azimuth)
        l.dir.fromArray(original.dir).applyAxisAngle(z,azimuth)
      }
      for(const key of ['diffuse','ambient','spec'] as const)l[key].fromArray(original[key]).multiply(tint)
    }
  }
  dispose(){this.materials.forEach(m=>m.dispose());this.materials=[]}
}

// The original six free bodies keep their colors and slot numbers.
const propColors=[
  [.12,.48,1],[1,.25,.16],[.08,.82,.44],
  [.67,.29,.98],[1,.71,.08],[.05,.79,.9]
]
export function propPart(slot:number):Part{
  if(!Number.isInteger(slot)||slot<0||slot>=propSlots)throw RangeError('Invalid prop slot')
  const index=kindForSlot(slot),name=propKinds[index]
  if(name==='cola'||name==='baby'||name==='duck'){
    const buffer=toyGeometry(name)
    if(!buffer.boundingBox)buffer.computeBoundingBox()
    const size=buffer.boundingBox!.getSize(new T.Vector3()).multiplyScalar(.5).toArray()
    return {buffer,matrix:new T.Matrix4(),shape:{
      name:'prop_'+slot,body:slot,kind:7,size,pos:[0,0,0],rot:[1,0,0,0],
      rgba:[1,1,1,1],spec:.25,shine:.25,emit:0
    }}
  }
  const buffer=index===0?new RoundedBoxGeometry(.064,.064,.064,2,.0025):
    index===1?new T.SphereGeometry(.033,32,20):
    new T.CylinderGeometry(.028,.028,.088,40,4).rotateX(Math.PI/2)
  const size=index===0?[.032,.032,.032]:index===1?[.033,0,0]:[.028,.044,0]
  return {buffer,matrix:new T.Matrix4(),shape:{
    name:'prop_'+slot,body:slot,kind:[6,2,5][index],size,pos:[0,0,0],rot:[1,0,0,0],
    rgba:[...propColors[slot],1],spec:.28,shine:.27,emit:0
  }}
}

export class PropView {
  private meshes:(T.Mesh|undefined)[]=[]
  private scene:T.Scene
  private materials:SceneMaterials
  constructor(scene:T.Scene,materials:SceneMaterials){
    this.scene=scene
    this.materials=materials
  }
  private create(slot:number){
    // Build only when a pose first appears. Each pair of identical toys can
    // share buffers and a material, with independent MuJoCo body transforms.
    const twin=slot>=propColors.length&&this.meshes.find((m,i)=>m&&kindForSlot(i)===kindForSlot(slot))
    let mesh:T.Mesh
    if(twin)mesh=new T.Mesh(twin.geometry,twin.material)
    else{
      const part=propPart(slot)
      mesh=new T.Mesh(part.buffer,this.materials.material(part))
    }
    mesh.name='prop_'+slot
    mesh.castShadow=true
    this.scene.add(mesh)
    this.meshes[slot]=mesh
    return mesh
  }
  update(poses?:Float32Array){
    if(!poses&&!this.meshes.length)return
    for(let i=0,k=0;i<propSlots;i++,k+=7){
      let mesh=this.meshes[i]
      if(!poses||!(poses[k+3]||poses[k+4]||poses[k+5]||poses[k+6])){
        if(mesh)mesh.visible=false
        continue
      }
      mesh??=this.create(i)
      mesh.visible=true
      mesh.position.fromArray(poses,k)
      mesh.quaternion.set(poses[k+4],poses[k+5],poses[k+6],poses[k+3])
    }
  }
  dispose(){
    const buffers=new Set<T.BufferGeometry>()
    for(const mesh of this.meshes)if(mesh){
      mesh.removeFromParent()
      buffers.add(mesh.geometry)
    }
    buffers.forEach(buffer=>buffer.dispose())
    this.meshes=[]
  }
}

export function setCamera(camera:T.PerspectiveCamera,pose:Float32Array,i:number){
  const p=pose.length-24+12*i,r=p+3
  camera.matrixAutoUpdate=false
  camera.matrix.set(
    pose[r],pose[r+1],pose[r+2],pose[p],
    pose[r+3],pose[r+4],pose[r+5],pose[p+1],
    pose[r+6],pose[r+7],pose[r+8],pose[p+2],
    0,0,0,1)
  camera.matrixWorldNeedsUpdate=true
}

export class Sensors {
  private scene=new T.Scene()
  private nodes:T.Group[]
  private cameras:T.PerspectiveCamera[]
  private target:T.WebGLRenderTarget
  private materials:SceneMaterials
  private props:PropView
  constructor(assembly:Assembly,samples=4) {
    const {spec}=assembly
    this.nodes=spec.bodies.map(()=>new T.Group())
    this.scene.add(...this.nodes)
    this.materials=new SceneMaterials(assembly)
    for(const part of assembly.parts){
      const mat=this.materials.material(part)
      const mesh=new T.Mesh(part.buffer,mat)
      mesh.matrixAutoUpdate=false
      mesh.matrix.copy(part.matrix)
      this.nodes[part.shape.body].add(mesh)
    }
    this.props=new PropView(this.scene,this.materials)
    this.cameras=spec.cameras.map(c=>new T.PerspectiveCamera(c.fovy,1,spec.near,50))
    this.target=new T.WebGLRenderTarget(2*side,side,{samples,minFilter:T.NearestFilter,magFilter:T.NearestFilter})
    this.target.texture.generateMipmaps=false
  }
  setScene(config:Lighting,props?:Float32Array){
    this.materials.light(config)
    this.props.update(props)
  }
  capture(renderer:T.WebGLRenderer,pose:Float32Array,buffer=new Uint8Array(2*side*side*4)){
    const {target,scene}=this
    setPose(this.nodes,pose)
    const current=renderer.getRenderTarget(),auto=renderer.autoClear
    renderer.autoClear=false
    target.viewport.set(0,0,side*2,side)
    renderer.setRenderTarget(target)
    renderer.clear()
    for(const [i,cam]of this.cameras.entries()){
      setCamera(cam,pose,i)
      target.viewport.set(i*side,0,side,side)
      renderer.setRenderTarget(target)
      renderer.render(scene,cam)
    }
    renderer.readRenderTargetPixels(target,0,0,2*side,side,buffer)
    renderer.setRenderTarget(current)
    renderer.autoClear=auto
    return buffer
  }
  dispose(){this.target.dispose();this.props.dispose();this.materials.dispose()}
}
