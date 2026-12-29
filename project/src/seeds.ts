const key='pocket-libero.last-seed'
const first=10_000_000,limit=100_000_000,range=limit-first

function parse(value:unknown,bound:number){
  if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value)
  if(typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<bound)return value
}

export function seedIndex(seed:number,count:number):number {
  if(!Number.isInteger(count)||count<1)throw RangeError('Invalid start count')
  return seed%count
}

export function explicitSeed(params:URLSearchParams,count:number):number|undefined {
  return parse(params.get('seed'),limit)??parse(params.get('episode'),count)
}

function draw(count:number,previous:unknown[]){
  const seeds=new Set<number>(),starts=new Set<number>()
  for(const value of previous){
    const seed=parse(value,limit)
    if(seed===undefined)continue
    seeds.add(seed)
    if(starts.size<count-1)starts.add(seedIndex(seed,count))
  }
  // Millisecond clock plus jitter so even synchronized tabs do not all draw the same start.
  const tick=Date.now()%range
  let seed=first+(tick+Math.floor(Math.random()*count))%range
  while(seeds.has(seed)||starts.has(seedIndex(seed,count))){
    seed=seed===limit-1?first:seed+1
  }
  return seed
}

export function otherSeed(current:number,count:number):number {
  return draw(count,[current])
}

export function startSeed(params:URLSearchParams,count:number):number {
  const fixed=explicitSeed(params,count)
  if(fixed!==undefined)return fixed
  // A reload can have a different last seed than the most recently opened tab.
  const previous:unknown[]=[]
  try{previous.push(window.history.state?.pocketSeed)}catch{}
  for(const store of ['localStorage','sessionStorage'] as const){
    try{previous.push(window[store].getItem(key))}catch{}
  }
  return draw(count,previous)
}

export function rememberSeed(seed:number):void {
  // Storage can be blocked independently for file:// and private browsing.
  for(const store of ['localStorage','sessionStorage'] as const){
    try{window[store].setItem(key,String(seed))}catch{}
  }
}
