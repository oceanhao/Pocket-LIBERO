import './style.css'
import './live.css'
import './scene-tools.css'
import './policy-notes.css'
import './mobile.css'
import './terminal.css'
import {showImpact} from './impact-dialog.ts'
import {SceneControls} from './interact.ts'
import {WeightLab} from './editor.ts'
import {otherSeed} from './seeds.ts'
import {Session} from './session.ts'
import {by,buildLayout,toast} from './layout.ts'
import {status,details,imageURL} from './panel.ts'
import {en,setLanguage,tr} from './locale.ts'
import {icon} from './icons.ts'
import {about,dialog,show,library,licenses,model,reportProblem,score} from './dialogs.ts'
import {copy,download,saveJSON,savePoster,saveTrace,share} from './share.ts'
import {asset} from './resources.ts'

let s:Session,lab:WeightLab,scene:SceneControls
function refresh(){details(s);lab.sync();status(s);scene.rebind()}
let ready=false
const file=by<HTMLInputElement>('file')
const failure=(e:unknown)=>{
  console.error(e)
  const message=e instanceof Error?e.message:String(e)
  if(!ready){
    by('loading').innerHTML='<div class="error-state"><h3></h3><p></p><button class="btn dark" data-do="reload"></button></div>'
    const heading=/checksum|model\.json|L100v1/i.test(message)?tr('权重与清单不匹配','Model verification failed'):
      /WebGL|WebAssembly/i.test(message)?tr('无法启动图形或仿真引擎','Could not start the graphics or simulation engine'):
      tr('暂时无法加载仿真','Could not load the simulator')
    by('loading').querySelector('h3')!.textContent=heading
    by('loading').querySelector('p')!.textContent=message
    by('loading').querySelector('button')!.textContent=tr('重试','Try again')
  }else reportProblem(message)
}
async function mark(){
  by<HTMLImageElement>('mark').src=await imageURL('mark.svg')
}
async function launch(){
  buildLayout()
  await mark()
  s=new Session()
  scene=new SceneControls(s)
  let revision=-1
  s.onchange=()=>{
    status(s);scene.sync()
    if(ready&&!s.sceneBusy&&revision!==s.firstRevision){
      revision=s.firstRevision
      lab.sync()
    }
  }
  s.onerror=failure
  await s.start()
  lab=new WeightLab(s)
  refresh()
  ready=true
  by('world').addEventListener('webglcontextlost',()=>failure(Error(tr('图形上下文丢失，请重新载入。','WebGL context lost. Please reload.'))))
}

function fullscreenLabel(){
  const button=document.querySelector<HTMLButtonElement>('[data-do=fullscreen]')!
  const active=!!document.fullscreenElement||by('player').classList.contains('full')
  button.innerHTML=icon(active?'Minimize':'Maximize')
  button.title=active?tr('退出全屏','Exit full screen'):tr('全屏','Full screen')
  button.setAttribute('aria-label',button.title)
}
async function fullscreen(){
  const p=by('player')
  if(document.fullscreenElement)await document.exitFullscreen()
  else if(p.classList.contains('full'))p.classList.remove('full')
  else try{await p.requestFullscreen()}catch{p.classList.add('full')}
  fullscreenLabel()
}
function enterSeed(){
  s.pause()
  show(tr('输入种子','Enter seed'),`<form id="seedForm">
    <p>${tr('输入 0 到 99999999 的整数。种子除以 50 的余数是官方初态编号。','Enter an integer from 0 to 99999999. The seed modulo 50 selects an official start.')}</p>
    <input id="seedInput" inputmode="numeric" autocomplete="off" required pattern="[0-9]{1,8}" maxlength="8"
      aria-label="${tr('种子','Seed')}" value="${s.seed}">
    <button type="submit" class="btn dark">${tr('载入','Load')}</button></form>`)
  const input=by<HTMLInputElement>('seedInput')
  input.focus();input.select()
  by('seedForm').onsubmit=e=>{
    e.preventDefault()
    select(s.task,Number(input.value)).catch(failure)
  }
}
async function select(task=s.task,seed=s.seed){
  dialog().close()
  scene.dismiss()
  await s.select(task,seed)
  refresh()
}
async function changeFile(f?:File){
  if(!ready||s.loading||by('app').inert)return
  if(s.sceneBusy)await s.sceneIdle
  if(!dialog().open)model(s)
  try{
    await s.replace(f)
    refresh()
    dialog().close()
    toast(tr('模型已载入，本局已重置','Model loaded. Episode reset.'))
  }catch(e){
    const raw=e instanceof Error?e.message:String(e)
    reportProblem(tr('权重加载失败。请检查文件格式、校验值和网络结构。','Unable to load these weights. ')+raw.slice(0,180))
  }
}
async function action(name:string,key?:string){
  if(name==='reload'){location.reload();return}
  if(name==='close'){dialog().close();return}
  if(!ready||s.loading||by('app').inert)return
  if(scene.action(name))return
  if(s.sceneBusy&&name!=='play')await s.sceneIdle
  if(s.loading)return
  switch(name){
    case 'play':return s.toggle()
    case 'policy-web':
    case 'policy-libero':{
      const benchmark=name==='policy-libero'
      if(benchmark?s.reference:s.builtin)return
      await s.replace(undefined,benchmark)
      refresh()
      toast(tr('已切换模型，任务和种子不变','Model switched · same task and seed'))
      return
    }
    case 'step':if(!s.playing)await s.step();return
    case 'restart':return select()
    case 'random':return select(s.task,otherSeed(s.seed,s.task.count))
    case 'history':
      if(!s.last)return
      return s.seek(s.review?s.last:0)
    case 'leave-history':return s.seek(s.last)
    case 'exit-edit':return lab.hide()
    case 'one-edit':return lab.changeOne()
    case 'save-edit':{
      const {data,name}=lab.exportDraft()
      return download(data,name)
    }
    case 'shuffle-layer':return lab.transform('shuffle')
    case 'invert-layer':return lab.transform('invert')
    case 'zero-layer':return lab.transform('zero')
    case 'undo-layer':return lab.transform('undo')
    case 'apply-edit':
    case 'revert-edit':await lab.apply(name==='revert-edit');details(s);return
    case 'next':
    case 'prev':return select(s.tasks[(s.tasks.indexOf(s.task)+(name==='next'?1:-1)+s.tasks.length)%s.tasks.length])
    case 'task':return select(s.tasks.find(t=>t.key===key)!)
    case 'orbit':
    case 'focus':
    case 'cam-0':
    case 'cam-1':
      s.viewer.switchView(name===s.viewer.view&&name!=='orbit'?'orbit':name)
      s.onchange();return
    case 'camera-home':s.viewer.switchView('orbit');s.onchange();return
    case 'mobile-orbit':s.viewer.toggleTouchOrbit();return
    case 'points':s.viewer.marks=!s.viewer.marks;s.viewer.paintImages();return
    case 'fullscreen':return fullscreen()
    case 'copy':return copy(s)
    case 'save-poster':return savePoster(s)
    case 'trace':return saveTrace(s)
    case 'results':return saveJSON({model:s.info,runs:s.log.filter(r=>r.sha===s.info.sha)},'pocket-session.json')
    case 'comparison':return download(await asset('browser-comparison.json'),'pocket-browser-240.json','application/json')
    case 'validation':return download(await asset('validation.json'),'pocket-browser-40.json','application/json')
    case 'browse':file.click();return
    case 'save-active':
    case 'weights':return download(s.weights,s.filename)
    case 'restore':return changeFile()
    case 'filter':return library(s,key)
  }
  await s.stop()
  switch(name){
    case 'inspect-value':return lab.inspectOutput(Number(key))
    case 'inspect-weights':return lab.inspectOutput()
    case 'open-editor':
    case 'edit':return lab.show()
    case 'tasks':return library(s)
    case 'about':return about(s)
    case 'licenses':return licenses()
    case 'model':return model(s)
    case 'score':return score(s)
    case 'share':return share(s)
    case 'impact':return showImpact(s)
    case 'language':
      setLanguage(!en);buildLayout();await mark()
      s.viewer.bind();s.viewer.paintImages()
      refresh();return
  }
}
document.addEventListener('click',event=>{
  if(event.target===dialog()){
    const box=dialog().getBoundingClientRect()
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog().close()
    return
  }
  const b=(event.target as HTMLElement).closest<HTMLElement>('[data-do]')
  if(b)action(b.dataset.do!,b.dataset.key).catch(failure)
})
document.addEventListener('change',e=>{
  const input=e.target as HTMLInputElement
  if(!ready||s.loading)return
  if(input===file){
    const f=file.files?.item(0)
    file.value=''
    if(f)changeFile(f).catch(failure)
  }else if(input.id==='speed')s.speed=Number(input.value)
  else if(input.id==='seed'){
    const requested=input.value
    input.value=String(s.seed)
    if(s.sceneBusy)return
    if(requested==='custom')enterSeed()
    else select(s.task,Number(requested)).catch(failure)
  }
})
let pendingSeek=0
document.addEventListener('input',e=>{
  const slider=e.target as HTMLInputElement
  if(slider.id!=='seek'||!ready||s.loading)return
  const at=Number(slider.value)
  s.pause()
  cancelAnimationFrame(pendingSeek)
  pendingSeek=requestAnimationFrame(()=>s.seek(at).catch(failure))
})
document.addEventListener('keydown',e=>{
  if(!ready||s.loading||dialog().open||e.metaKey||e.ctrlKey||e.altKey||e.repeat)return
  if(e.code==='Escape'&&scene.dismiss()){e.preventDefault();return}
  const t=e.target as HTMLElement
  if(t.matches('input,select,textarea')||t.isContentEditable)return
  if(t.matches('button:focus-visible')&&e.code==='Space')return
  const key=({Space:'play',KeyR:'restart',KeyS:'random',KeyF:'fullscreen',ArrowRight:'step',ArrowLeft:'back',Escape:'exit'} as Record<string,string>)[e.code]
  if(!key)return
  e.preventDefault()
  if(key==='back')s.seek(s.index-1).catch(failure)
  else if(key==='exit'){
    if(by('player').classList.contains('full'))fullscreen().catch(failure)
    else if(s.review)action('leave-history').catch(failure)
    else if(lab.visible)lab.hide()
    else if(s.viewer.view!=='orbit')action('orbit').catch(failure)
  }else action(key).catch(failure)
})
document.addEventListener('fullscreenchange',fullscreenLabel)
document.addEventListener('visibilitychange',()=>{if(document.hidden&&s?.playing)s.pause()})
window.addEventListener('dragover',e=>{
  if(!e.dataTransfer?.types.includes('Files'))return
  e.preventDefault()
  if(ready&&!s.loading&&!dialog().open)by('drop').hidden=false
})
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)by('drop').hidden=true})
window.addEventListener('drop',e=>{
  e.preventDefault();by('drop').hidden=true
  const f=e.dataTransfer?.files.item(0)
  if(f)changeFile(f).catch(failure)
})
launch().catch(failure)
