// Keep the first six physical slots stable for existing traces.
export const propKinds=['box','ball','cylinder','cola','baby','duck'] as const
export const propSlots=2*propKinds.length
export function kindForSlot(slot:number){return slot<6?slot%3:3+slot%3}
export function slotForDrop(kind:number,ordinal:number){
  if(!Number.isInteger(kind)||kind<0||kind>=propKinds.length)throw RangeError('Unknown prop')
  return (kind<3?kind:kind+3)+3*(ordinal%2)
}
