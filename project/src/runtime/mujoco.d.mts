export interface MuJoCo {
  HEAPU8:Uint8Array<ArrayBuffer>
  _version():number
  _malloc(bytes:number):number
  _free(address:number):void
  _world_create(bytes:number,length:number):number
  _world_forward(w:number):void
  _world_reset(w:number):void
  _world_step(w:number):void
  _world_jacobian(w:number,site:number):void
  _world_contacts(w:number):number
  _world_pair(w:number,i:number):number
  _world_peak(w:number):number
  _world_warning(w:number):number
  _world_destroy(w:number):void
}
declare function load(opts:{wasmBinary:Uint8Array}):Promise<MuJoCo>
export default load
