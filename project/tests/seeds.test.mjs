import test from 'node:test'
import assert from 'node:assert/strict'
import {explicitSeed,seedIndex,otherSeed,startSeed,rememberSeed} from '../src/seeds.ts'

const params=s=>new URLSearchParams(s)
const storage=()=>{
  const values=new Map()
  return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}
}
function browser(t,win){
  globalThis.window=win
  t.after(()=>{delete globalThis.window})
}

test('decimal seeds include eight-digit timestamps and accept legacy episode numbers',()=>{
  for(const query of ['', 'seed=', 'episode= ', 'seed=0xff', 'seed=-1','seed=2e1','episode=1.5','episode=50','seed=100000000']){
    assert.equal(explicitSeed(params(query),50),undefined)
  }
  assert.equal(startSeed(params('seed=00&episode=12'),50),0)
  assert.equal(startSeed(params('episode=49'),50),49)
  assert.equal(startSeed(params('episode=01&seed=50'),50),50)
  assert.equal(startSeed(params('episode=01&seed=100000000'),50),1)
  for(const n of [0,1,49,50,12345679,99999999]){
    const fixed=startSeed(params('seed='+n),50)
    assert.equal(fixed,n)
    assert.equal(seedIndex(fixed,50),n%50)
  }
})

test('time changes the seed even when the random offset is fixed',t=>{
  const clock=t.mock.method(Date,'now',()=>90000123)
  t.mock.method(Math,'random',()=>0)
  assert.equal(startSeed(params(''),50),10000123)
  clock.mock.mockImplementation(()=>90000124)
  assert.equal(otherSeed(10000123,50),10000124)
  clock.mock.mockImplementation(()=>89999999)
  assert.equal(otherSeed(99999999,50),10000000)
})

test('repeat rolls at the same millisecond must change both the number and the start',t=>{
  t.mock.method(Date,'now',()=>1_798_558_000_000)
  const random=t.mock.method(Math,'random',()=>0)
  for(const bound of [0,1-Number.EPSILON]){
    random.mock.mockImplementation(()=>bound)
    for(let i=0;i<50;i++){
      const result=otherSeed(i,50)
      assert.ok(Number.isInteger(result)&&result>=10000000&&result<100000000)
      assert.notEqual(seedIndex(result,50),i)
      const next=otherSeed(result,50)
      assert.notEqual(result,next)
      assert.notEqual(seedIndex(result,50),seedIndex(next,50))
    }
  }
  assert.equal(seedIndex(otherSeed(0,1),1),0)
  assert.throws(()=>otherSeed(0,0),RangeError)
})

test('fresh entries and reloads skip the storage and tab seeds and their starts',t=>{
  const win={history:{state:null},localStorage:storage(),sessionStorage:storage()}
  browser(t,win)
  t.mock.method(Date,'now',()=>90000000)
  t.mock.method(Math,'random',()=>0)
  const query=params('lang=zh')
  assert.equal(startSeed(query,50),10000000)
  rememberSeed(10000050)
  assert.equal(win.localStorage.getItem('pocket-libero.last-seed'),'10000050')
  win.sessionStorage=storage()
  assert.equal(startSeed(query,50),10000001)
  win.history.state={pocketSeed:20000001}
  assert.equal(startSeed(query,50),10000002)
  assert.equal(startSeed(params('seed=20000001'),50),20000001)
  assert.equal(query.toString(),'lang=zh')
})

test('denied storage access still allows a new start via history state',t=>{
  browser(t,{
    history:{state:{pocketSeed:0}},
    get localStorage(){throw Error('disabled')},
    get sessionStorage(){throw Error('disabled')}
  })
  t.mock.method(Date,'now',()=>90000000)
  t.mock.method(Math,'random',()=>0)
  rememberSeed(0)
  assert.equal(startSeed(params(''),50),10000001)
  assert.equal(startSeed(params('episode=0'),50),0)
})
