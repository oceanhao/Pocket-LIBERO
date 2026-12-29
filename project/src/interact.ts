import {by,toast} from './layout.ts'
import {tr,format} from './locale.ts'
import {icon} from './icons.ts'
import {daylight,type Lighting} from './types.ts'
import {SunControl} from './light-drag.ts'
import {bindDrag} from './drag-props.ts'
import {dropActions,dropHint,propName} from './scene-tools.ts'
import type {Session} from './session.ts'

const presets:Record<string,Lighting>={
  'light-reset':daylight,
  'light-warm':{power:1.1,warmth:.92,angle:-58},
  'light-cool':{power:.84,warmth:-.9,angle:76}
}
const sliders=['power','warmth','angle'] as const
function setSliders(v:Lighting){
  for(const id of sliders){
    const value=String(Math.round(v[id]*(id==='angle'?1:100)))
    const input=by<HTMLInputElement>(id)
    if(input.value!==value)input.value=value
    by(id+'Value').textContent=value+(id==='power'?'%':id==='angle'?'°':'')
  }
}

export class SceneControls {
  private s:Session
  private sun:SunControl
  private kind=0
  private placing=false
  private lastDelta?:Session['delta']
  private currentLight?:Lighting
  constructor(s:Session){
    this.s=s
    this.sun=new SunControl(s,(light,gesture)=>this.adjust(light,gesture),()=>this.action('lights'))
    bindDrag(s,(kind,point)=>this.drop(kind,point))
    let gesture=Symbol()
    document.addEventListener('pointerdown',e=>{
      gesture=Symbol()
      if(!(e.target as Element).closest('#lightPanel,#lightsButton,#lightHandle'))this.lights(false)
    })
    document.addEventListener('change',()=>{gesture=Symbol()})
    document.addEventListener('input',e=>{
      const target=e.target as HTMLInputElement
      if(s.loading||!target.closest('#lightPanel'))return
      const val=(id:string)=>by<HTMLInputElement>(id).valueAsNumber
      this.adjust({power:val('power')/100,warmth:val('warmth')/100,angle:val('angle')},gesture)
    })
    by('world').addEventListener('click',e=>{
      if(!this.placing||s.loading)return
      const r=by('world').getBoundingClientRect()
      const point=s.viewer.studio.tablePoint(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height)
      if(!point){toast(tr('请点在桌面以内','Pick a spot on the table'));return}
      this.drop(this.kind,point)
    })
  }

  private lights(visible:boolean){
    by('lightPanel').hidden=!visible
    for(const id of ['lightsButton','lightHandle'])by(id).setAttribute('aria-expanded',String(visible))
  }
  private place(active:boolean){
    this.placing=active
    if(active){
      if(this.s.viewer.view!=='orbit')this.s.viewer.switchView('orbit')
      const shape=propName(this.kind).toLowerCase()
      by('placeTip').textContent=tr(`点击桌面投放${shape} · 取消 ×`,`Tap to drop a ${shape} · Cancel ×`)
    }
    this.s.viewer.studio.controls.enabled=!active&&!this.s.viewer.view.startsWith('cam')
    by('sceneTools').querySelectorAll<HTMLButtonElement>('.scene-drop').forEach((button,i)=>{
      button.title=dropHint(i,active)
      button.setAttribute('aria-label',button.title)
      if(active)button.setAttribute('aria-pressed',String(i===this.kind))
      else button.removeAttribute('aria-pressed')
    })
    by('placeButton').setAttribute('aria-pressed',String(active))
    by('world').classList.toggle('placing',active)
    by('placeTip').hidden=!active
    this.s.onchange()
  }
  dismiss(){
    if(!by('lightPanel').hidden){this.lights(false);return true}
    if(this.placing){this.place(false);return true}
    return false
  }
  private intervene(input:Parameters<Session['perturb']>[0]){
    const s=this.s
    if(s.loading)return
    if(s.finished)toast(tr('上一局已结束，用相同种子开始新一局','Starting a fresh run with the same seed'))
    else if(s.review)toast(tr('已返回当前步','Back to the live step'))
    // Queued changes share one flush. Surface any failure only once.
    const queued=s.sceneBusy
    s.perturb(input).catch(e=>{if(!queued)s.onerror(e)})
  }
  private drop(kind:number,point?:{x:number;y:number;z:number}){
    this.kind=kind
    if(this.placing)this.place(false)
    this.intervene({op:'drop',kind,point:point&&{...point,z:point.z+.16}})
  }
  private adjust(light:Lighting,gesture?:symbol){
    this.sun.set(light)
    setSliders(light)
    this.currentLight=undefined
    this.intervene({op:'light',...light,gesture})
  }
  action(name:string){
    const index=dropActions.indexOf(name)
    if(index>=0){
      this.lights(false)
      if(this.placing){this.kind=index;this.place(true)}
      else this.drop(index)
    }else if(name==='place'){
      this.lights(false)
      this.place(!this.placing)
    }else if(name==='clear-props')this.intervene({op:'clear'})
    else if(name==='lights'){
      if(this.placing)this.place(false)
      this.lights(by('lightPanel').hidden)
    }else if(Object.hasOwn(presets,name))this.adjust(presets[name])
    else{
      if(this.placing)this.place(false)
      this.lights(false)
      return false
    }
    return true
  }

  sync(){
    const s=this.s
    if(!s.moment)return
    const {frame,light}=s.moment
    this.sun.sync(light,s.loading||s.viewer.view.startsWith('cam')||this.placing)
    if(!s.sceneBusy&&light!==this.currentLight){
      this.currentLight=light
      setSliders(light)
    }
    const props=frame.props
    let count=0
    if(props)for(let i=0;i<props.length;i+=7){
      if(props[i+3]||props[i+4]||props[i+5]||props[i+6])count++
    }
    by('propCount').textContent=String(count)
    by<HTMLButtonElement>('clearProps').disabled=!count||s.finished
    const d=s.delta,chip=by('feedback')
    chip.hidden=!d||s.done||s.review||this.placing||s.viewer.view.startsWith('cam')
    by<HTMLButtonElement>('impactLink').disabled=!d||s.review
    for(let i=0;i<2;i++){
      const badge=by('camDiff'+i)
      badge.hidden=!d||s.review||frame.steps!==d.step
      if(d&&this.lastDelta!==d){
        const count=format(d.pixels[i])
        badge.dataset.pixels=String(d.pixels[i])
        badge.textContent=tr(`${count} 像素变化`,`${count} px changed`)
      }
    }
    if(d&&(d!==this.lastDelta||!chip.textContent)){
      chip.textContent=tr(`第 ${d.step} 步 · 动作 Δ `,`Step ${d.step} · Action Δ `)+d.value.toFixed(4)
      chip.insertAdjacentHTML('beforeend',`<span>${tr('查看变化','Compare')}${icon('ArrowUpRight',14)}</span>`)
      chip.title=tr('同一步干预前后，7 维控制量的欧氏距离','L2 distance between actions before and after the last change')
      this.lastDelta=d
    }
    if(d||this.placing)by('orbitTip').hidden=true
  }
  rebind(){
    this.lastDelta=this.currentLight=undefined
    this.sync()
  }
}
