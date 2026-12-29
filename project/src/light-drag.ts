import {by} from './layout.ts'
import type {Session} from './session.ts'
import {daylight,type Lighting} from './types.ts'

const radians=Math.PI/180
const wrap=(deg:number)=>Math.round(deg-360*Math.floor((deg+180)/360))

// Project the lamp's azimuth onto the outer dial. A camera orbit moves
// the handle in screen space but does not change lighting or run the policy.
export class SunControl {
  private handle?:HTMLButtonElement
  private light=daylight
  private moved=false
  private drag?:{id:number;x:number;y:number;dx:number;dy:number;gesture:symbol}
  constructor(private s:Session,private change:(v:Lighting,gesture?:symbol)=>void,private open:()=>void){
    s.viewer.studio.controls.addEventListener('change',()=>this.position())
  }
  private position(){
    const h=this.handle
    if(!h)return
    const a=this.light.angle*radians+this.s.viewer.studio.lightBearing
    h.style.left=50+50*Math.sin(a)+'%'
    h.style.top=50+50*Math.cos(a)+'%'
    h.classList.toggle('above',Math.cos(a)>.2)
  }
  set(light:Lighting){
    this.light=light
    const h=this.handle
    if(!h)return
    h.querySelector('b')!.textContent=light.angle+'°'
    h.style.setProperty('--sun-color',light.warmth<-.1?'#408ef6':light.warmth>.1?'#ff7622':'#f99b0b')
    h.style.setProperty('--sun-energy',String(.24+.36*light.power))
    this.position()
  }
  sync(light:Lighting,hidden:boolean){
    const h=by<HTMLButtonElement>('lightHandle')
    if(h!==this.handle){
      this.handle=h
      this.bind(h)
      this.set(light)
    }
    const track=by('lightTrack')
    if(track.hidden!==hidden){
      track.hidden=hidden
      this.position()
    }
    if(!this.drag&&!this.s.sceneBusy&&light!==this.light)this.set(light)
  }
  private bind(h:HTMLButtonElement){
    const track=by('lightTrack')
    h.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary||this.s.loading)return
      const r=h.getBoundingClientRect()
      this.moved=false
      this.drag={gesture:Symbol(),id:e.pointerId,x:e.clientX,y:e.clientY,dx:r.left+r.width/2-e.clientX,dy:r.top+r.height/2-e.clientY}
      h.setPointerCapture(e.pointerId)
    }
    h.onpointermove=e=>{
      const d=this.drag
      if(!d||d.id!==e.pointerId||this.s.loading)return
      if(!this.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<3)return
      this.moved=true
      track.classList.add('dragging','used')
      const r=track.getBoundingClientRect()
      const x=(e.clientX+d.dx-r.left)/r.width-.5,y=(e.clientY+d.dy-r.top)/r.height-.5
      if(Math.hypot(x,y)<.045)return
      const angle=wrap((Math.atan2(x,y)-this.s.viewer.studio.lightBearing)/radians)
      if(angle!==this.light.angle)this.change({...this.light,angle},d.gesture)
    }
    h.onlostpointercapture=h.onpointercancel=h.onpointerup=e=>{
      if(this.drag?.id!==e.pointerId)return
      this.drag=undefined
      track.classList.remove('dragging')
    }
    h.onclick=e=>{
      if(!this.moved||e.detail===0)this.open()
    }
    h.onkeydown=e=>{
      if(!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(e.key))return
      e.preventDefault()
      e.stopPropagation()
      const step=(e.key==='ArrowLeft'||e.key==='ArrowUp'?1:-1)*(e.shiftKey?15:5)
      track.classList.add('used')
      this.change({...this.light,angle:wrap(this.light.angle+step)})
    }
  }
}
