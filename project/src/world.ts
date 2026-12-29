import type {MuJoCo} from './runtime/mujoco.mjs'

// The memory is fixed. Views into MuJoCo stay valid until the world is released.
function bind(engine:MuJoCo,bytes:Uint8Array) {
  const start=engine._malloc(bytes.length)
  if(!start)throw Error('Cannot allocate scene data')
  engine.HEAPU8.set(bytes,start)
  const w=engine._world_create(start,bytes.length)
  engine._free(start)
  if(!w)throw Error('MuJoCo cannot load this scene')
  const mem=engine.HEAPU8.buffer,slots=new Uint32Array(mem,w,25)
  const [nq,nv,nbody,nsite,ncam,nM,nu]=slots
  const array=(i:number,n:number)=>new Float64Array(mem,slots[i],n)
  const time=array(23,1)
  return {
    w,
    model:{
      nq,nv,nbody,nsite,ncam,
      body_pos:array(7,nbody*3),body_quat:array(8,nbody*4),
      dof_Madr:new Int32Array(mem,slots[9],nv),actuator_ctrlrange:array(10,nu*2)
    },
    data:{
      qpos:array(11,nq),qvel:array(12,nv),qacc_warmstart:array(13,nv),qfrc_bias:array(14,nv),
      qM:array(15,nM),ctrl:array(16,nu),xpos:array(17,nbody*3),xquat:array(18,nbody*4),
      site_xpos:array(19,nsite*3),site_xmat:array(20,nsite*9),
      cam_xpos:array(21,ncam*3),cam_xmat:array(22,ncam*9),
      get time(){return time[0]},set time(value:number){time[0]=value},
      get ncon(){return engine._world_contacts(w)},
      pair:(i:number)=>engine._world_pair(w,i),
      jac:array(24,nv*6)
    }
  }
}
export type Model=ReturnType<typeof bind>['model']
export type Data=ReturnType<typeof bind>['data']

export class World {
  readonly model:Model
  readonly data:Data
  private engine:MuJoCo
  private w:number
  constructor(engine:MuJoCo,bytes:Uint8Array){
    this.engine=engine
    const {w,model,data}=bind(engine,bytes)
    this.w=w;this.model=model;this.data=data
  }
  reset(){this.engine._world_reset(this.w)}
  forward(){this.engine._world_forward(this.w)}
  step(){this.engine._world_step(this.w)}
  jacobian(id:number){this.engine._world_jacobian(this.w,id)}
  get peak(){return this.engine._world_peak(this.w)}
  validate(){
    const code=this.engine._world_warning(this.w)
    if(code)throw Error('MuJoCo warning '+code)
  }
  dispose(){if(this.w)this.engine._world_destroy(this.w);this.w=0}
}
