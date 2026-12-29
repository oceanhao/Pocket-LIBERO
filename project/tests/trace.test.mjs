import test from 'node:test'
import assert from 'node:assert/strict'
import {daylight} from '../src/types.ts'
import {propKinds,propSlots,slotForDrop,kindForSlot} from '../src/prop-kinds.ts'

globalThis.location=new URL('https://example.org/demo/?lang=en&extra=discard')
const {link,summary,trace}=await import('../src/share.ts')

const run={
  task:{key:'object-0',instruction:'pick up the alphabet soup'},seed:98765432,episode:32,
  info:{bytes:1234,parameters:5000,sha:'test'},events:[],disturbed:false,last:0,
  tape:[{frame:{steps:0,state:[1],goals:[false]},light:daylight}]
}

test('links keep the full seed but omit interventions and local model data',()=>{
  const s={...run,disturbed:true,events:[{op:'clear',step:0}]}
  assert.equal(link(s),'https://example.org/demo/?task=object-0&seed=98765432&lang=en')
  assert.equal(link({...s,dual:true,reference:true}),'https://example.org/demo/?task=object-0&seed=98765432&lang=en&policy=libero')
  assert.equal(link({...s,dual:true,reference:false}),link(s))
  assert.match(summary(s),/Seed #98765432 · Start #32 · Perturbed/)
  assert.match(summary(run),/Unperturbed/)
  const log=trace(run)
  assert.equal(log.disturbed,false)
  assert.deepEqual(log.steps[0].props,[])
  assert.deepEqual(log.steps[0].light,daylight)
})

test('six shapes alternate between two physical slots and preserve trace names',()=>{
  assert.equal(propSlots,12)
  assert.deepEqual(propKinds,['box','ball','cylinder','cola','baby','duck'])
  const props=new Float32Array(7*propSlots)
  for(let kind=0;kind<propKinds.length;kind++){
    const slots=[0,1,2].map(i=>slotForDrop(kind,i))
    assert.equal(slots[0],slots[2])
    assert.notEqual(slots[0],slots[1])
    for(const slot of slots){
      assert.equal(kindForSlot(slot),kind)
      props[7*slot+3]=1
    }
  }
  const tape=[{frame:{...run.tape[0].frame,props},light:daylight}]
  const names=trace({...run,tape}).steps[0].props.map(p=>p.shape)
  assert.deepEqual(names,['box','ball','cylinder','box','ball','cylinder','cola','baby','duck','cola','baby','duck'])
})

test('traces preserve per-step pose, lighting and event order after clearing and resetting',()=>{
  const props=new Float32Array(42)
  props.set([0,.25,1,1,0,0,0],7*5)
  const light={power:.5,warmth:.4,angle:90}
  const events=[
    {op:'drop',step:1,slot:5,x:0,y:.25,z:1},{op:'light',step:1,...light},
    {op:'clear',step:2},{op:'light',step:2,...daylight}
  ]
  const prediction={action:new Float32Array([.125,0])}
  const tape=[...run.tape,
    {frame:{steps:1,state:[2],goals:[false],props},light,prediction},
    {frame:{steps:2,state:[3],goals:[true],props:new Float32Array(42)},light:daylight}
  ]
  const log=JSON.parse(JSON.stringify(trace({...run,disturbed:true,events,tape,last:2})))
  assert.equal(log.seed,run.seed)
  assert.equal(log.initial,run.episode)
  assert.equal(log.disturbed,true)
  assert.deepEqual(log.events,events)
  assert.deepEqual(log.steps.map(x=>x.events),[[],events.slice(0,2),events.slice(2)])
  assert.deepEqual(log.steps.map(x=>x.light),[daylight,light,daylight])
  assert.deepEqual(log.steps[1].props,[{slot:5,shape:'cylinder',xyz:[0,.25,1],quatWxyz:[1,0,0,0]}])
  assert.deepEqual(log.steps[2].props,[])
  assert.deepEqual(log.steps[1].action,[.125,0])
  assert.equal(log.steps[2].action,null)
  assert.equal(log.completed,true)
})
