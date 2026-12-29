import * as T from 'three'
import {MeshoptDecoder as decoder} from 'meshoptimizer/meshopt_decoder.module.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import type {Geometry,SceneSpec} from './types.ts'
import {asset,inflateFile} from './resources.ts'

export interface Part {
  shape:Geometry
  buffer:T.BufferGeometry
  texture?:T.Texture
  matrix:T.Matrix4
}

async function meshes(name:string,table:Map<string,T.BufferGeometry>){
  const [bytes]=await Promise.all([inflateFile('sim/'+name+'.mesh'),decoder.ready])
  const header=new DataView(bytes.buffer)
  let offset=0
  while(offset<bytes.length){
    const key=bytesToHex(bytes.subarray(offset,offset+12))
    offset+=12
    const [n,f,vSize,iSize]=[0,4,8,12].map(j=>header.getUint32(offset+j,true))
    if(n>400000||f>1500000||offset+80+vSize+iSize>bytes.length)throw Error('Invalid mesh')
    const a=Float32Array.from({length:16},(_,j)=>header.getFloat32(offset+16+j*4,true))
    offset+=80
    const q=new Uint16Array(n*8),index=n<65536?new Uint16Array(f):new Uint32Array(f)
    decoder.decodeVertexBuffer(new Uint8Array(q.buffer),n,16,bytes.subarray(offset,offset+vSize))
    offset+=vSize
    decoder.decodeIndexBuffer(new Uint8Array(index.buffer),f,index.BYTES_PER_ELEMENT,bytes.subarray(offset,offset+iSize))
    offset+=iSize
    const data=new Float32Array(q.length)
    for(let i=0;i<q.length;i++)data[i]=a[i&7]+q[i]*a[8+(i&7)]
    const geo=new T.BufferGeometry()
    const vb=new T.InterleavedBuffer(data,8)
    geo.setAttribute('position',new T.InterleavedBufferAttribute(vb,3,0))
    geo.setAttribute('normal',new T.InterleavedBufferAttribute(vb,3,3))
    geo.setAttribute('uv',new T.InterleavedBufferAttribute(vb,2,6))
    geo.setIndex(new T.BufferAttribute(index,1))
    geo.computeBoundingSphere()
    table.set(key,geo)
  }
}

async function loadTexture(name:string){
  const blob=new Blob([await asset('sim/'+name+'.webp')],{type:'image/webp'})
  const image=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  const texture=new T.Texture(image)
  texture.flipY=false
  texture.wrapS=texture.wrapT=T.RepeatWrapping
  texture.needsUpdate=true
  return texture
}

function primitive(s:Geometry){
  const [x,y,z]=s.size
  switch(s.kind){
    case 0:return new T.PlaneGeometry(2*x,2*y,Math.max(2,Math.floor(x/z)),Math.max(2,Math.floor(y/z)))
    case 6:return new T.BoxGeometry(2*x,2*y,2*z,4,4,4)
    case 5:return new T.CylinderGeometry(x,x,2*y,32,6).rotateX(Math.PI/2)
    case 3:return new T.CapsuleGeometry(x,2*y,6,24).rotateX(Math.PI/2)
    default:throw Error('Unknown primitive '+s.kind)
  }
}

// Both cameras and the presentation use the same decoded geometry and body poses.
export class Assembly {
  readonly spec:SceneSpec
  readonly parts:Part[]=[]
  private buffers=new Map<string,T.BufferGeometry>()
  private textures=new Map<string,T.Texture>()
  constructor(spec:SceneSpec){this.spec=spec}
  async load(){
    const {bodies,shapes}=this.spec
    const groups=new Set<string>(),maps=new Set<string>()
    for(const s of shapes){
      if(s.mesh)groups.add(/^(robot0|gripper0|mount0)_/.test(bodies[s.body])?'robot':s.mesh)
      if(s.map)maps.add(s.map)
    }
    const results=await Promise.allSettled([
      ...Array.from(groups,id=>meshes(id,this.buffers)),
      ...Array.from(maps,async name=>this.textures.set(name,await loadTexture(name)))
    ])
    const failure=results.find(r=>r.status==='rejected')
    if(failure){this.dispose();throw failure.reason}
    for(const s of shapes){
      const buffer=s.mesh?this.buffers.get(s.mesh):primitive(s)
      if(!buffer)throw Error('Missing geometry · '+s.name)
      const [w,x,y,z]=s.rot
      const matrix=new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion(x,y,z,w))
      matrix.setPosition(s.pos[0],s.pos[1],s.pos[2])
      this.parts.push({shape:s,buffer,texture:s.map?this.textures.get(s.map):undefined,matrix})
    }
    return this
  }
  dispose(){
    for(const part of this.parts)if(!part.shape.mesh)part.buffer.dispose()
    this.buffers.forEach(g=>g.dispose())
    this.textures.forEach(t=>{t.dispose();t.image.close()})
    this.parts.length=0
    this.buffers.clear();this.textures.clear()
  }
}

export function setPose(nodes:T.Object3D[],pose:Float32Array){
  for(let i=0,k=0;i<nodes.length;i++,k+=7){
    const obj=nodes[i]
    obj.position.fromArray(pose,k)
    obj.quaternion.set(pose[k+4],pose[k+5],pose[k+6],pose[k+3])
  }
}
