// OSC_POSE adapted from robosuite 1.4.0. See public/licenses/NOTICE.txt.
// Goal predicates follow LIBERO and are kept out of the controller.
import {propSlots as slots} from './prop-kinds.ts'
import type {MuJoCo} from './runtime/mujoco.mjs'
import {World,type Data as MjData,type Model as MjModel} from './world.ts'
import type { Frame, SceneSpec } from './types.ts'

type Vec = Float64Array
const vector = (n:number) => new Float64Array(n)
const clamp = (x:number) => Math.min(1, Math.max(-1, x))

// Destructive Cholesky solve, row-major A[n,n] and B[n,k]. Small SPD systems only.
function solve(a: Vec, b: Vec, n: number, k = 1) {
  for (let i=0; i<n; i++) {
    for (let j=0; j<=i; j++) {
      let s=a[i*n+j]
      for(let l=0;l<j;l++) s-=a[i*n+l]*a[j*n+l]
      a[i*n+j]=i===j ? Math.sqrt(Math.max(1e-14,s)) : s/a[j*n+j]
    }
    for(let j=0;j<k;j++) {
      let s=b[i*k+j]
      for(let l=0;l<i;l++) s-=a[i*n+l]*b[l*k+j]
      b[i*k+j]=s/a[i*n+i]
    }
  }
  for(let i=n-1;i>=0;i--) for(let j=0;j<k;j++) {
    let s=b[i*k+j]
    for(let l=i+1;l<n;l++) s-=a[l*n+i]*b[l*k+j]
    b[i*k+j]=s/a[i*n+i]
  }
}

function leftRotate(out:Vec, r:Vec, offset:number, x:number,y:number,z:number) {
  const a=Math.hypot(x,y,z)
  if(a===0) return // OSC keeps the existing orientation target during settling.
  x/=a;y/=a;z/=a
  const s=Math.sin(a), c=Math.cos(a)
  for(let col=0;col<3;col++) {
    const v=r[offset+col], w=r[offset+3+col], u=r[offset+6+col]
    const dot=(x*v+y*w+z*u)*(1-c)
    out[col]=v*c+x*dot+s*(y*u-z*w)
    out[3+col]=w*c+y*dot+s*(z*v-x*u)
    out[6+col]=u*c+z*dot+s*(x*w-y*v)
  }
}

class Panda {
  private jac=vector(6*7)
  private mass=vector(7*7)
  private minvJt=vector(7*6)
  private gram=vector(6*6)
  private block=vector(3*3)
  private delta=vector(6)
  private nullU=vector(7)
  private nullTau=vector(7)
  private proj=vector(6)
  private reach=vector(3)
  private rotation=vector(9)
  private grip=0
  private settling=false
  private addr!:Int32Array
  private ranges!:Vec
  private world!:World
  private opt:SceneSpec['osc']

  constructor(world:World, opt:SceneSpec['osc']) {
    this.opt=opt
    this.bind(world)
  }

  // Rebind the physical model without resetting the OSC target or gripper integrator.
  bind(world:World){
    this.world=world
    this.addr=world.model.dof_Madr.slice(0,7)
    this.ranges=world.model.actuator_ctrlrange.slice()
  }

  reset(d:MjData) {
    this.grip=0
    this.rotation.set(this.opt.goalRot)
    // robosuite caches the home pose before the official qpos is applied. Its first
    // settle command uses that pose and sends only the live gravity compensation.
    this.reach.set(d.site_xpos.subarray(this.opt.site*3,this.opt.site*3+3))
    this.settling=true
  }

  control(d:MjData, action:ArrayLike<number>, first:boolean) {
    const m=this.world.model,o=this.opt,id=o.site, pos:Vec=d.site_xpos, rot:Vec=d.site_xmat
    const target=this.rotation, u=this.nullU, tau=this.nullTau
    if(this.settling){
      this.settling=false
      d.ctrl.set(d.qfrc_bias.subarray(0,7))
      this.fingers(d.ctrl,action[6])
      return
    }
    if(first) {
      for(let i=0;i<3;i++) this.reach[i]=pos[id*3+i]+o.scale[i]*clamp(action[i])
      leftRotate(target,rot,9*id,o.scale[3]*clamp(action[3]),o.scale[4]*clamp(action[4]),o.scale[5]*clamp(action[5]))
    }
    const q=d.qpos,dq=d.qvel,qM=d.qM, bias=d.qfrc_bias
    const j=this.jac, mass=this.mass, invJt=this.minvJt
    this.world.jacobian(id)
    for(let a=0;a<6;a++) for(let b=0;b<7;b++){
      j[a*7+b]=invJt[b*6+a]=d.jac[a*m.nv+b]
    }
    // The Panda arm is the first serial 7-DoF chain in the compiled model.
    for(let i=0;i<7;i++) {
      u[i]=10*(o.home[i]-q[i])-2*Math.sqrt(10)*dq[i]
      for(let k=0;k<=i;k++) mass[i*7+k]=mass[k*7+i]=qM[this.addr[i]+i-k]
    }
    for(let i=0;i<7;i++){
      let s=0
      for(let k=0;k<7;k++) s+=mass[i*7+k]*u[k]
      tau[i]=s
    }
    solve(mass,invJt,7,6)
    const gram=this.gram, wrench=this.delta, proj=this.proj
    for(let i=0;i<6;i++){
      let vel=0,raw=0
      for(let k=0;k<7;k++){
        vel+=j[i*7+k]*dq[k]
        raw+=j[i*7+k]*u[k]
      }
      proj[i]=raw
      let err=0
      if(i<3) err=this.reach[i]-pos[id*3+i]
      else {
        const a=(i+1)%3*3, b=(i+2)%3*3
        for(let k=0;k<3;k++) err+=0.5*(rot[id*9+a+k]*target[b+k]-rot[id*9+b+k]*target[a+k])
      }
      wrench[i]=o.kp[i]*err-o.kd[i]*vel
      for(let b=0;b<=i;b++) {
        let s=0
        for(let k=0;k<7;k++) s+=j[i*7+k]*invJt[k*6+b]
        gram[i*6+b]=gram[b*6+i]=s
      }
    }
    // Separate translation and rotation. The full matrix projects null-space torques.
    for(let b=0;b<6;b+=3) {
      for(let i=0;i<3;i++) for(let k=0;k<3;k++) this.block[i*3+k]=gram[6*(i+b)+k+b]
      solve(this.block,wrench.subarray(b,b+3),3)
    }
    solve(gram,proj,6)
    const ctrl=d.ctrl,lim=this.ranges
    for(let k=0;k<7;k++) {
      let s=tau[k]+bias[k]
      for(let i=0;i<6;i++) s+=j[i*7+k]*(wrench[i]-proj[i])
      ctrl[k]=Math.max(lim[2*k],Math.min(lim[2*k+1],s))
    }
    this.fingers(ctrl,action[6])
  }

  private fingers(ctrl:Vec,command:number){
    const lim=this.ranges
    this.grip=clamp(this.grip-this.opt.gripperSpeed*Math.sign(command))
    ctrl[7]=lim[14]+(1+this.grip)*(lim[15]-lim[14])*0.5
    ctrl[8]=lim[16]+(1-this.grip)*(lim[17]-lim[16])*0.5
  }

}

function touch(d:MjData, a:number[], b:number[]) {
  if(!b.length) return true
  const n=d.ncon
  for(let i=0;i<n;i++){
    const pair=d.pair(i),g=pair&65535,h=pair>>>16
    if((a.includes(g)&&b.includes(h))||(a.includes(h)&&b.includes(g))) return true
  }
  return false
}

function evaluate(d:MjData, spec:SceneSpec) {
  const xyz:Vec=d.xpos,p:Vec=d.site_xpos,r:Vec=d.site_xmat,q:Vec=d.qpos
  return spec.goals.map(goal=>{
    if('target' in goal) {
      const {target,threshold}=goal
      if(goal.op==='open') return target.some(i=>q[i]<threshold)
      if(goal.op==='close') return target.every(i=>q[i]>threshold)
      return target.some(i=>q[i]>=threshold)
    }
    const i=goal.subject*3
    if(goal.site!==undefined){
      const j=goal.site*3, k=j*3, size=goal.size!
      const x=xyz[i]-p[j],y=xyz[i+1]-p[j+1],z=xyz[i+2]-p[j+2]
      for(let a=0;a<3;a++) {
        const b=k+3*a
        if(goal.op==='in'){
          const lim=Math.abs(r[b]*size[0]+r[b+1]*size[1]+r[b+2]*size[2])
          const v=a===0?x:a===1?y:z
          if(!(v>-lim-(a===2?0.01:0)&&v<lim)) return false
        } else {
          const v=r[b]*x+r[b+1]*y+r[b+2]*z
          if(a===2 ? !(v>size[a]-0.005&&v<size[a]+0.1) : Math.abs(v)>=size[a]) return false
        }
      }
      return goal.op==='in'||touch(d,goal.a!,goal.b!)
    }
    const j=goal.body!*3
    return xyz[j+2]<=xyz[i+2] && Math.hypot(xyz[i]-xyz[j],xyz[i+1]-xyz[j+1])<0.03 && touch(d,goal.a!,goal.b!)
  })
}

const settle=[0,0,0,0,0,0,-1]

// Placement probes need fresh contacts but should not change the next step's solver seed.
function refreshContacts(world:World){
  const {qacc_warmstart:warm}=world.data,previous=warm.slice()
  world.forward()
  warm.set(previous)
}

export class Simulation {
  private arm:Panda
  private mj:MuJoCo
  private current:World
  get world(){return this.current}
  get model():MjModel{return this.current.model}
  get data():MjData{return this.current.data}
  readonly spec:SceneSpec
  private steps=0
  private pose:Float32Array
  private state=new Float32Array(8)
  private props?:Float32Array
  private active=0
  get propsEnabled(){return !!this.props}

  constructor(mj:MuJoCo, spec:SceneSpec){
    this.mj=mj;this.spec=spec
    this.current=new World(mj,spec.mjb)
    this.arm=new Panda(this.world,spec.osc)
    this.pose=new Float32Array(this.model.nbody*7+2*12)
  }

  private swap(next:World){
    this.arm.bind(next)
    this.current.dispose()
    this.current=next
  }

  // These MJBs append one free joint per prop. All original body, geom and joint IDs are preserved.
  enableProps(bytes:Uint8Array<ArrayBuffer>){
    if(this.propsEnabled)return
    const {model:m,data:d}=this,next=new World(this.mj,bytes)
    try{
      const {model:n,data:t}=next
      if(n.nbody!==m.nbody+slots||n.nq!==m.nq+7*slots||n.nv!==m.nv+6*slots||
         n.nsite!==m.nsite||n.ncam!==m.ncam||t.ctrl.length!==d.ctrl.length)throw Error('Invalid prop model')
      n.body_pos.set(m.body_pos)
      n.body_quat.set(m.body_quat)
      t.qpos.set(d.qpos)
      t.qvel.set(d.qvel)
      t.ctrl.set(d.ctrl)
      t.time=d.time
      t.qacc_warmstart.set(d.qacc_warmstart)
      refreshContacts(next)
      next.validate()
    }catch(e){next.dispose();throw e}
    this.swap(next)
    this.props=new Float32Array(7*slots)
  }

  private park(slot:number){
    const {model:m,data:d}=this
    const q=m.nq-7*(slots-slot),v=m.nv-6*(slots-slot)
    d.qpos.set([8+slot,0,4,1,0,0,0],q)
    d.qvel.fill(0,v,v+6)
    d.qacc_warmstart.fill(0,v,v+6)
    this.props!.fill(0,slot*7,slot*7+7)
    this.active&=~(1<<slot)
  }

  drop(slot:number,x:number,y:number,z:number,yaw=0):Frame{
    if(!this.props||!Number.isInteger(slot)||slot<0||slot>=slots||
       !Number.isFinite(yaw)||![x,y,z].every(v=>Number.isFinite(v)&&Math.abs(v)<3))throw Error('Invalid prop placement')
    this.park(slot)
    const {world,data:d}=this
    const q=this.model.nq-7*(slots-slot)
    refreshContacts(world)
    const existing=d.ncon
    d.qpos.set([Math.cos(yaw/2),0,0,Math.sin(yaw/2)],q+3)
    // Check real MuJoCo contacts before stepping. Raise the spawn if an object is in the way.
    for(let i=0;i<=40;i++){
      d.qpos.set([x,y,z+.025*i],q)
      refreshContacts(world)
      if(d.ncon===existing){
        world.validate()
        this.active|=1<<slot
        this.props.set(d.qpos.subarray(q,q+7),slot*7)
        return this.frame()
      }
    }
    this.park(slot)
    refreshContacts(world)
    throw Error('No collision-free placement')
  }

  clearProps():Frame{
    if(this.props){
      for(let i=0;i<slots;i++)this.park(i)
      refreshContacts(this.world)
    }
    return this.frame()
  }

  reset(episode:number):Frame {
    if(this.props){
      this.swap(new World(this.mj,this.spec.mjb))
      this.props=undefined
      this.active=0
    }
    const {world,model:m,data:d,spec}=this
    const init=spec.states[episode]
    if(!init||init.length!==1+m.nq+m.nv) throw Error('Invalid initial state')
    world.reset()
    spec.fixtureIds.forEach((id,i)=>{
      const t=spec.fixtures[episode][i]
      m.body_pos.set(t.slice(0,3),3*id)
      m.body_quat.set(t.slice(3),4*id)
    })
    // Place all movable objects first, so they never overlap at the XML origin.
    d.qpos.set(init.slice(1,1+m.nq))
    d.qpos.set(spec.osc.home)
    world.forward()
    this.arm.reset(d)
    d.qacc_warmstart.fill(0)
    d.qpos.set(init.slice(1,1+m.nq));d.qvel.set(init.slice(1+m.nq))
    d.time=init[0]
    this.steps=-10
    for(let i=0;i<10;i++) this.advance(settle)
    return this.frame()
  }

  advance(action:ArrayLike<number>) {
    const {world,data:d,arm}=this
    if(this.props){
      for(let i=0;i<slots;i++){
        const q=this.model.nq-7*(slots-i)
        if(!(this.active&(1<<i))||d.qpos[q+2]<-.5||Math.hypot(d.qpos[q],d.qpos[q+1])>3)this.park(i)
      }
    }
    for(let sub=0;sub<this.spec.osc.substeps;sub++){
      world.forward()
      arm.control(d,action,sub===0)
      world.step()
      if(sub===this.spec.osc.substeps-2) this.observe(d)
    }
    world.validate()
    this.steps++
  }

  private observe(d:MjData) {
    const {site,hand}=this.spec.osc
    const q=d.xquat, p=d.xpos, s=d.site_xpos, a=d.qpos
    const w=clamp(Math.fround(q[hand*4]))
    const denom=Math.sqrt(Math.max(0,1-w*w))
    const scale=denom>1e-10?2*Math.acos(w)/denom:0
    for(let i=0;i<3;i++){
      this.state[i]=s[3*site+i]
      this.state[i+3]=Math.fround(q[4*hand+1+i])*scale
    }
    this.state[6]=a[7]; this.state[7]=a[8]
    let k=0
    for(let i=0;i<this.spec.bodies.length;i++){
      for(let j=0;j<3;j++) this.pose[k++]=p[i*3+j]
      for(let j=0;j<4;j++) this.pose[k++]=q[i*4+j]
    }
    if(this.props)for(let i=0;i<slots;i++)if(this.active&(1<<i)){
      const b=this.spec.bodies.length+i
      this.props.set(p.subarray(3*b,3*b+3),7*i)
      this.props.set(q.subarray(4*b,4*b+4),7*i+3)
    }
    const xyz=d.cam_xpos,r=d.cam_xmat
    for(const {id} of this.spec.cameras){
      for(let j=0;j<3;j++) this.pose[k++]=xyz[id*3+j]
      for(let j=0;j<9;j++) this.pose[k++]=r[id*9+j]
    }
  }

  frame():Frame{
    return {state:this.state.slice(), pose:this.pose.slice(), steps:this.steps, time:this.data.time,
            goals:evaluate(this.data,this.spec),...(this.props&&{props:this.props.slice()})}
  }

  dispose(){this.world.dispose()}
}
