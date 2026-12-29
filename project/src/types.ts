export interface Task {
  key: string
  instruction: string
  count: number
  limit: number
  bddl: string
}

type Test =
  | { op:'open'|'close'|'turnon'; threshold:number; target:number[] }
  | { op:'in'|'on'; subject:number; site?:number; size?:number[]; body?:number; a?:number[]; b?:number[] }

export interface Geometry {
  name:string
  body:number
  pos:number[]
  rot:number[]
  size:number[]
  kind:number
  mesh?:string
  map?:string
  cube?:number
  uv?:boolean
  repeat?:number[]
  uniform?:boolean
  rgba:number[]
  spec:number
  shine:number
  emit:number
}

export interface Light {
  pos:number[]; dir:number[]; diffuse:number[]; spec:number[]; ambient:number[]
  head:boolean; directional:boolean; cut:number; power:number; falloff:number[]
}

export interface SceneSpec extends Task {
  physics:{key:string;bytes:number;parts:[number,number,number][];hash:string}
  mjb:Uint8Array<ArrayBuffer>
  bodies:string[]
  osc:{site:number; hand:number; home:number[]; kp:number[]; kd:number[]; scale:number[]
       goalRot:number[]; gripperSpeed:number; substeps:number}
  states:number[][]
  fixtureIds:number[]
  fixtures:number[][][]
  goals:Test[]
  shapes:Geometry[]
  cameras:{id:number; fovy:number}[]
  near:number
  lights:Light[]
}

export interface Lighting {
  power:number
  warmth:number
  angle:number
}
export const daylight:Lighting={power:1,warmth:0,angle:0}
type Drop={op:'drop';slot:number;x:number;y:number;z:number;yaw?:number}
export type SceneChange=Drop|{op:'clear'}|{op:'light'}
export type SceneEvent=(Drop|{op:'clear'}|({op:'light'}&Lighting)) & {step:number}

export interface Frame {
  props?:Float32Array
  pose:Float32Array
  state:Float32Array
  goals:boolean[]
  steps:number
  time:number
}
