import {label,by,toast} from './layout.ts'
import {tr,suiteName,number,ordinal,title,format,en} from './locale.ts'
import {show} from './dialogs.ts'
import {sizeLabel} from './panel.ts'
import type {Session} from './session.ts'
import {kindForSlot,propKinds} from './prop-kinds.ts'

export function download(bytes:BlobPart|Blob,name:string,type='application/octet-stream'){
  const a=document.createElement('a')
  const url=URL.createObjectURL(bytes instanceof Blob?bytes:new Blob([bytes],{type}))
  a.href=url;a.download=name
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
export function saveJSON(data:unknown,name:string){
  download(JSON.stringify(data,null,2),name,'application/json')
}
export const canLink=()=>['https:','http:'].includes(location.protocol)
export function link(s:Session){
  const u=new URL(location.pathname,location.origin)
  u.searchParams.set('task',s.task.key)
  u.searchParams.set('seed',String(s.seed))
  u.searchParams.set('lang',en?'en':'zh')
  if(s.dual&&s.reference)u.searchParams.set('policy','libero')
  return u.href
}
const condition=(s:Session)=>s.disturbed?tr('扰动测试','Perturbed'):tr('无扰动','Unperturbed')
const initial=(s:Session)=>tr('初态','Start')+' #'+number(s.episode)
export function summary(s:Session){
  return `Pocket LIBERO · ${sizeLabel(s.info.bytes)} · ${format(s.info.parameters)} ${tr('参数','parameters')}\n${title(s.task)} · ${tr('种子','Seed')} #${s.seed} · ${initial(s)} · ${condition(s)}${s.done?' · '+(s.success?tr('成功','Success'):tr('未完成','Timeout')):''}`
}
export async function copy(s:Session){
  const text=canLink()?link(s):summary(s)
  try{
    await navigator.clipboard.writeText(text)
  }catch{
    const t=document.createElement('textarea')
    by('dialog').append(t);t.value=text;t.focus();t.select()
    if(!document.execCommand('copy')){t.readOnly=true;return}
    t.remove()
  }
  const msg=canLink()?tr('初态链接已复制','Start link copied'):tr('已复制任务信息','Task details copied')
  by('copyStatus').textContent=msg
}

function lines(ctx:CanvasRenderingContext2D,text:string,width:number,max:number) {
  const pieces=en?text.split(' '):Array.from(text)
  const result:string[]=[]
  let at=''
  for(const piece of pieces){
    const word=at+(en?' ':'')+piece
    if(ctx.measureText(word).width>width&&at){
      result.push(at);at=piece
    }else at=word.trimStart()
  }
  if(at)result.push(at)
  if(result.length>max){result.length=max;result[max-1]=result[max-1].slice(0,-1)+'…'}
  return result
}

export function drawPoster(s:Session,canvas:HTMLCanvasElement){
  const ctx=canvas.getContext('2d')!,w=canvas.width,h=canvas.height
  const color='#181a1d',accent='#ff5819',muted='#646b74'
  const font=(weight:number,size:number,mono=false)=>{ctx.font=`${weight} ${size}px ${mono?'GeistMono':'Geist'},PocketSC,sans-serif`}
  const text=(str:string,x:number,y:number,fill=color)=>{
    ctx.fillStyle=fill;ctx.fillText(str,x,y)
  }
  const bg=ctx.createRadialGradient(w*.68,h*.38,2,w*.68,h*.38,w*.77)
  bg.addColorStop(0,'#ffffff');bg.addColorStop(1,'#eaedef')
  ctx.fillStyle=bg;ctx.fillRect(0,0,w,h)
  const source=s.viewer.renderSource()
  const factor=Math.min(h*.96/source.height,w*.68/source.width)
  const sw=source.width*factor,sh=source.height*factor
  ctx.drawImage(source,w*.69-sw/2,h*.50-sh/2,sw,sh)
  ctx.drawImage(by<HTMLImageElement>('mark'),56,48,48,48)
  font(700,32);text('Pocket LIBERO',116,84)
  font(700,86);text(sizeLabel(s.info.bytes),55,223,accent)
  font(525,25);text(format(s.info.parameters)+tr(' 个原生参数',' parameters'),61,271,muted)
  font(630,33)
  lines(ctx,title(s.task),401,4).forEach((line,i)=>text(line,60,370+i*44))
  font(510,18,true)
  text('LIBERO-'+suiteName(s.task.key)+' / '+ordinal(s.task)+' · '+initial(s),60,550,muted)
  text('SEED #'+s.seed+' · '+condition(s),60,582,s.disturbed?accent:muted)
  if(s.edited){font(560,19);text(tr('已修改权重','Edited weights')+' · '+s.info.sha.slice(0,10),61,310,accent)}
  const state=s.done?(s.success?tr('任务完成','Success'):tr('未完成','Timed out')):tr('浏览器仿真','Browser sim')
  font(600,24)
  text(state+'  ·  '+s.index+tr(' 步',' steps'),60,632,s.done&&s.success?'#148558':color)
  font(500,18,true)
  text(s.info.sha.slice(0,12)+' · MuJoCo 3.3.2',927,647,muted)
}

export function share(s:Session){
  const local=location.protocol==='file:'||['127.0.0.1','localhost','[::1]'].includes(location.hostname)
  let notice=local?'':tr('链接会打开相同任务和初态。对方可以在自己的设备上重跑。','The link opens the same task and start on another device.')
  if(!s.builtin&&!s.reference)notice+=tr('分享时不会传输你的权重。',' Your weights stay on this device.')
  if(s.disturbed){
    notice=canLink()?tr('链接只复现任务与初态，','Links restore only the task and start, '):tr('复制内容仅为本局摘要，','Only a summary is copied, ')
    notice+=tr('不含投放物体、光照变化或本地权重。下载轨迹可查看每一步的扰动和动作。','without props, lighting changes or local weights. Download the trace for per-step changes and actions.')
  }
  show(tr('分享这一局','Share this run'),`
    <canvas id="poster" width="1280" height="680"></canvas>
    <div class="dialog-actions">
      ${label('copy','Link2',canLink()?tr('复制初态链接','Copy start link'):tr('复制任务信息','Copy details'),'outline')}
      ${label('save-poster','ImageDown',tr('保存图片','Save image'),'dark')}
    </div>
    <p class="local-note" id="copyStatus" role="status"></p>
    ${local?`<p class="local-note">${tr('当前是本地版本，其他设备无法直接打开本机地址。可以分享图片或完整离线 HTML。','This is a local copy. Other devices cannot open a local address. Share a still or the complete offline HTML.')}</p>`:''}
    ${notice?`<p class="local-note">${notice}</p>`:''}
    <div class="dialog-actions">${label('trace','FileDown',tr('下载轨迹 JSON','Download trace JSON'),'outline')}</div>`)
  drawPoster(s,by<HTMLCanvasElement>('poster'))
}
export function savePoster(s:Session){
  by<HTMLCanvasElement>('poster').toBlob(blob=>{
    if(blob)download(blob,`pocket-libero-${s.task.key}-${s.seed}${s.disturbed?'-perturbed':''}.png`)
    else toast(tr('图片导出失败','Cannot export image'))
  })
}
function activeProps(values?:Float32Array){
  const props=[]
  if(values)for(let i=0;i<values.length;i+=7){
    const pose=values.subarray(i,i+7)
    if(!pose.some(x=>x!==0))continue
    const slot=i/7
    props.push({slot,shape:propKinds[kindForSlot(slot)],xyz:Array.from(pose.subarray(0,3)),quatWxyz:Array.from(pose.subarray(3))})
  }
  return props
}
export function trace(s:Session){
  return {
    engine:'MuJoCo 3.3.2',task:s.task.key,instruction:s.task.instruction,initial:s.episode,seed:s.seed,
    disturbed:s.disturbed,events:s.events,
    policy:s.info,simHz:20,completed:s.tape.at(-1)!.frame.goals.every(Boolean),
    steps:s.tape.map(({frame:f,prediction:p,render,physics,light})=>({
      step:f.steps,state:Array.from(f.state),conditions:f.goals,
      props:activeProps(f.props),light,events:s.events.filter(e=>e.step===f.steps),
      rgbGain:p?.gain&&Array.from(p.gain),
      action:p&&f.steps<s.last?Array.from(p.action):null,ms:p?.infer,renderMs:render,physicsMs:physics
    }))
  }
}
export function saveTrace(s:Session){
  saveJSON(trace(s),`pocket-${s.task.key}-${s.seed}${s.disturbed?'-perturbed':''}-${s.info.sha.slice(0,8)}.json`)
}
