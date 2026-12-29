import {by,label,tool} from './layout.ts'
import {tr,format,title,suiteName,ordinal,en,english} from './locale.ts'
import {icon} from './icons.ts'
import type {Session} from './session.ts'
import type {Task} from './types.ts'
import {asset} from './resources.ts'
import {explicitSeed,rememberSeed} from './seeds.ts'

const pictureCache=new Map<string,Promise<string>>()
export function imageURL(path:string){
  if(!pictureCache.has(path))pictureCache.set(path,asset(path).then(bytes=>
    URL.createObjectURL(new Blob([bytes],{type:path.endsWith('svg')?'image/svg+xml':'image/webp'}))))
  return pictureCache.get(path)!
}

export function cards(where:HTMLElement,tasks:Task[],key:string){
  where.innerHTML=tasks.map(t=>`<button type="button" data-do="task" data-key="${t.key}" title="${title(t)}" class="pick ${key===t.key?'selected':''}">
      <img alt="" decoding="async">
      <span class="pick-info"><small>${suiteName(t.key)} · ${ordinal(t)}</small><b>${title(t)}</b></span></button>`).join('')
  where.querySelectorAll('img').forEach(async(img,i)=>{
    img.src=await imageURL('thumbs/'+tasks[i].key+'.webp')
  })
}
export const sizeLabel=(bytes:number)=>(bytes/1000).toFixed(1)+' KB'
export function updateAddress(s:Session){
  const url=new URL(location.href)
  url.searchParams.set('task',s.task.key)
  if(s.dual&&s.reference)url.searchParams.set('policy','libero')
  else url.searchParams.delete('policy')
  // Only explicit shared URLs are fixed. A normal reload draws a fresh official start.
  rememberSeed(s.seed)
  if(explicitSeed(url.searchParams,s.task.count)!==undefined){
    url.searchParams.delete('episode')
    url.searchParams.set('seed',String(s.seed))
  }
  url.searchParams.set('lang',en?'en':'zh')
  try{history.replaceState({pocketSeed:s.seed},'',url)}catch{/* file URLs on Safari may disallow changing the query. */}
}

export function details(s:Session){
  const {info,task}=s, size=info.bytes<=32000?'32 KB':sizeLabel(info.bytes)
  const kb=`<strong>${size}</strong>`
  by('hero').innerHTML=tr(kb+' 的模型权重','Weights in '+kb)
  document.title='Pocket LIBERO · '+by('hero').textContent
  by('params').textContent=format(info.parameters)
  by('filename').textContent=s.filename
  by('policySwitch').hidden=!s.dual
  by('policyWeb').setAttribute('aria-pressed',String(s.builtin))
  by('policyLibero').setAttribute('aria-pressed',String(s.reference))
  by('fileInfo').hidden=s.dual&&(s.builtin||s.reference)
  by('fileSize').textContent=format(info.bytes)+' B'
  by('suite').innerHTML=`<i></i>LIBERO-${suiteName(task.key)} <span>${ordinal(task)} / 10</span>${icon('ChevronDown',15)}`
  by('taskTitle').textContent=title(task)
  by('original').textContent=en?'':english(task)
  const seed=by<HTMLSelectElement>('seed')
  seed.querySelector('[data-generated]')?.remove()
  if(s.seed>=s.task.count){
    const opt=new Option('#'+s.seed,String(s.seed))
    opt.dataset.generated='yes'
    seed.prepend(opt)
  }
  seed.value=String(s.seed)
  seed.title=tr('官方初态 ','Official start ')+'#'+String(s.episode).padStart(2,'0')+' · '+tr('S 换种子','S to shuffle')
  seed.style.width=(s.seed<100?'6.6ch':'11.2ch')
  by<HTMLSelectElement>('speed').value=String(s.speed)
  const picks=['object-7','spatial-4','goal-0','10-2','10-5','object-0'].filter(k=>k!==task.key).slice(0,5)
  cards(by('picks'),picks.map(key=>s.tasks.find(t=>t.key===key)!),task.key)
  updateAddress(s)
}

const ms=(n?:number)=>n===undefined?'—':n.toFixed(1)+' ms'
function timings(s:Session){
  const m=s.moment
  by('renderMs').textContent=ms(m.render)
  by('inferMs').textContent=ms(m.prediction?.infer)
  by('physicsMs').textContent=ms(m.physics)
  const canvas=by<HTMLCanvasElement>('spark')
  if(!canvas.clientWidth)return
  const ctx=canvas.getContext('2d')!,w=canvas.width,h=canvas.height
  const data=s.tape.slice(Math.max(0,s.index-47),s.index+1)
  const scale=Math.max(1,...data.map(t=>t.prediction?.infer??0))
  ctx.clearRect(0,0,w,h)
  for(let i=0;i<48;i++){
    const sample=data[i+data.length-48]?.prediction
    const bar=sample?Math.max(3,(h-8)*sample.infer/scale):2
    ctx.fillStyle=!sample?'#64716e':s.review?'#91a3b9':'#56dda9'
    ctx.fillRect(w/48*i,h-bar,3,bar)
  }
}

let previous=''
export function status(s:Session){
  const {loading,playing,index}=s
  by('app').dataset.busy=loading?'yes':'no'
  by('app').dataset.sceneBusy=s.sceneBusy?'yes':'no'
  by('loading').hidden=!loading
  const play=by<HTMLButtonElement>('play')
  play.disabled=loading
  if(!s.moment||!s.info)return
  const {frame,prediction}=s.moment
  const {review,done,success}=s
  const seek=by<HTMLInputElement>('seek')
  seek.max=String(s.last);seek.value=String(index)
  seek.style.setProperty('--played',100*index/Math.max(1,s.last)+'%')
  by('reviewStrip').hidden=!review
  const history=document.querySelector<HTMLButtonElement>('[data-do=history]')!
  history.disabled=!s.last||loading
  history.classList.toggle('selected',review)
  by('count').innerHTML=`<b>${index}</b><span> / ${s.task.limit}<span class="step-unit"> ${tr('步','steps')}</span></span>`
  by('simtime').textContent=(frame.steps*.05).toFixed(2)+' s'
  by('simtime').title=tr('仿真时间','Simulation time')
  timings(s)
  const art=s.viewer.view
  const phase=loading?'loading':review?'review':done?success?'success':'ended':playing?'playing':index?'paused':'ready'
  const stamp=[phase,s.info.sha,s.task.key,s.seed,s.disturbed,art,playing,en,s.log.length].join('/')
  if(stamp!==previous||!by('status').textContent){
    previous=stamp
    const tag=by('status')
    tag.dataset.phase=phase
    const mode={loading:tr('载入中','Loading'),ready:tr('本机仿真就绪','Sim ready'),review:tr('历史回看','Review'),
      playing:tr('实时推理','Live inference'),paused:tr('已暂停','Paused'),success:tr('任务完成','Success'),ended:tr('已结束','Finished')}
    tag.textContent=mode[phase]
    by('camName').hidden=!art.startsWith('cam')||done
    by('camName').textContent=art==='cam-0'?tr('前视相机','Front camera'):tr('腕部相机','Wrist camera')
    by('telemetry').dataset.phase=phase
    play.innerHTML=icon(playing?'Pause':review?'Play':'Zap',17)+'<span>'+(playing?tr('暂停','Pause'):done?tr('重新推理','Run again'):
      review?tr('继续回看','Review'):index?tr('继续推理','Resume'):tr('开始推理','Run policy'))+'</span>'
    play.title=tr('空格键','Space')
    const single=document.querySelector<HTMLButtonElement>('[data-do=step]')!
    single.disabled=done||playing||loading
    const finish=by('finish')
    finish.hidden=!done||loading
    if(done)finish.innerHTML=`<div class="result">
      <span class="${success?'ok':'warn'}">${icon(success?'Check':'Clock',18)}${success?tr('成功','Success'):tr('未完成','Timed out')}</span>
      <span class="mono">${(frame.steps*.05).toFixed(2)} s</span>
      ${label('share','Share2',tr('分享','Share'),'dark')}
      ${tool('random','Dices',tr('换个种子','New seed'))}</div>`
    const h=s.history
    let score=h.length?(100*h.filter(x=>x.success).length/h.length).toFixed(1)+'%':'—'
    let heading=s.disturbed?tr('扰动成功率','Perturbed runs'):tr('本次成功率','Session success')
    if(!s.disturbed&&s.reference){
      score='92.55%'
      heading=tr('Python 基准','Python benchmark')
    }else if(!s.disturbed&&s.builtin&&s.sample){
      score=s.sample.web.clean+'/40'
      heading=tr('浏览器抽测','Browser sample')
    }
    by('statScore').innerHTML=`<b>${score}</b><span>${heading}${icon('ArrowUpRight',14)}</span>`
    by('statScore').title=tr('查看实测记录','View evaluation details')
  }
  const d=!review&&s.delta
  by('latency').textContent=d?'Δ '+d.value.toFixed(4):prediction?tr('7 维控制','7 controls'):tr('已结束','Stopped')
  by('latency').title=d?tr(`第 ${d.step} 步干预前后动作的欧氏距离`,`Change in action (L2) at step ${d.step}`):''
  for(let i=0;i<7;i++){
    const node=by('bar'+i),v=prediction?.action[i]??0
    const n=Math.min(1,Math.abs(v))*50
    node.style.height=n+'%'
    node.style.top=(v>0?50-n:50)+'%'
    node.className=v>.001?'pos':v<-.001?'neg':''
    node.parentElement!.title=prediction?v.toFixed(5):'—'
  }
}
