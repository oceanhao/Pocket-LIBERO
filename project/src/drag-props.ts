import type {Session} from './session.ts'
import {tr} from './locale.ts'
import {dropActions} from './scene-tools.ts'

type Point={x:number;y:number;z:number}
let bound=false

/** Keep ordinary taps, keyboard clicks and the viewer's orbit gestures independent. */
export function bindDrag(s:Session,drop:(kind:number,point:Point)=>void){
  if(bound)return
  bound=true
  let dragging=false
  let suppress:HTMLButtonElement|undefined

  // Pointer capture targets the original button even when released over the table.
  document.addEventListener('click',e=>{
    if(suppress&&e.detail!==0&&suppress.contains(e.target as Node)){
      e.preventDefault()
      e.stopImmediatePropagation()
      suppress=undefined
    }
  },true)

  document.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0||dragging)return
    suppress=undefined
    const button=(e.target as Element).closest<HTMLButtonElement>('button.scene-drop[data-do]')
    if(!button||button.disabled||s.loading||s.viewer.view.startsWith('cam'))return
    const kind=dropActions.indexOf(button.dataset.do!)
    if(kind<0)return
    const {pointerId,clientX,clientY}=e
    const tape=s.tape
    const canvas=document.getElementById('world')!
    const abort=new AbortController()
    const options={signal:abort.signal}
    // A browser pan after a touch drag can consume the next tap on Run.
    if(e.pointerType==='touch')button.addEventListener('touchmove',event=>{
      if(event.cancelable)event.preventDefault()
    },{...options,passive:false})
    let ghost:HTMLElement|undefined
    button.setPointerCapture(pointerId)
    dragging=true

    const hit=(x:number,y:number)=>{
      if(s.loading||s.tape!==tape||!button.isConnected||button.disabled||
        s.viewer.view.startsWith('cam')||document.elementFromPoint(x,y)!==canvas)return null
      const r=canvas.getBoundingClientRect()
      return s.viewer.studio.tablePoint(2*(x-r.left)/r.width-1,1-2*(y-r.top)/r.height)
    }
    const cancel=()=>{
      abort.abort()
      ghost?.remove()
      button.classList.remove('dragging')
      dragging=false
      if(button.hasPointerCapture(pointerId))button.releasePointerCapture(pointerId)
    }

    document.addEventListener('pointermove',move=>{
      if(move.pointerId!==pointerId)return
      const {clientX:x,clientY:y}=move
      if(!ghost){
        if(Math.hypot(x-clientX,y-clientY)<6)return
        suppress=button
        button.classList.add('dragging')
        ghost=document.createElement('span')
        ghost.className='scene-drop prop-ghost'
        ghost.setAttribute('aria-hidden','true')
        ghost.append(button.querySelector('i')!.cloneNode(true))
        ;(document.fullscreenElement||document.body).append(ghost)
      }
      const valid=!!hit(x,y)
      ghost.classList.toggle('valid',valid)
      ghost.dataset.label=valid?tr('松手投放','Release to drop'):tr('拖到桌面','Drag to table')
      ghost.style.transform='translate('+x+'px,'+y+'px)'
    },options)
    document.addEventListener('pointerup',up=>{
      if(up.pointerId!==pointerId)return
      const point=ghost&&hit(up.clientX,up.clientY)
      cancel()
      if(point)drop(kind,point)
    },options)
    for(const event of ['pointercancel','lostpointercapture'] as const){
      document.addEventListener(event,ev=>{if(ev.pointerId===pointerId)cancel()},options)
    }
    window.addEventListener('blur',cancel,options)
    document.addEventListener('keydown',key=>{if(key.key==='Escape')cancel()},options)
  })
}
