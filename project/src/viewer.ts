import * as T from 'three'
import {Assembly} from './geometry.ts'
import {Sensors} from './sensors.ts'
import {Studio} from './studio.ts'
import {by} from './layout.ts'
import type {Atlas,Prediction} from './engine.ts'
import {daylight,type Frame,type Lighting} from './types.ts'

export interface Moment {
  frame:Frame
  light:Lighting
  render:number
  prediction?:Prediction
  physics?:number
}

export type View='orbit'|'focus'|'cam-0'|'cam-1'
export const canvas=(id:string)=>by<HTMLCanvasElement>(id)
const context=(id:string)=>canvas(id).getContext('2d',{alpha:false})!

// Keep the original RGBA atlas untouched. Only these 2D copies receive the annotations.
function paint(ctx:CanvasRenderingContext2D,img:ImageData,points?:Float32Array) {
  ctx.putImageData(img,0,0)
  if(!points)return
  ctx.lineWidth=2
  for(let k=0;k<points.length;k+=2){
    const x=180+points[k]*150,y=180+points[k+1]*150
    ctx.fillStyle='hsl('+((k*68+174)%360)+' 98% 65%)'
    ctx.strokeStyle='#101317b8'
    ctx.beginPath();ctx.arc(x,y,4.4,0,Math.PI*2);ctx.fill();ctx.stroke()
  }
}

export class Viewer{
  readonly gl:T.WebGLRenderer
  readonly studio:Studio
  view:View='orbit'
  marks=false
  private assembly?:Assembly
  private sensors?:Sensors
  private cameras=[new ImageData(360,360),new ImageData(360,360)]
  private current?:Moment
  private dirty=false
  private resizeObserver:ResizeObserver
  private requested=0
  private frames=0
  private prevDrag=false
  private onMotion=()=>{
    this.dirty=true
    if(!this.requested)this.requested=requestAnimationFrame(this.draw)
  }
  private draw=()=>{
    this.requested=0
    if(!this.assembly||this.view.startsWith('cam'))return
    const changed=this.studio.controls.update()
    if(this.dirty||changed){
      this.dirty=false
      this.studio.render()
    }
  }
  constructor(){
    const canvasEl=canvas('world')
    this.gl=new T.WebGLRenderer({canvas:canvasEl,antialias:true,alpha:true,powerPreference:'high-performance'})
    this.studio=new Studio(this.gl,canvasEl)
    this.studio.controls.addEventListener('change',this.onMotion)
    this.studio.controls.addEventListener('start',()=>{
      this.prevDrag=true
      by('orbitTip').hidden=true
    })
    this.resizeObserver=new ResizeObserver(()=>this.resize())
    this.bind()
  }

  bind(){
    // Language changes recreate labels but keep the WebGL canvas and current episode.
    const world=canvas('world')
    if(world!==this.gl.domElement){
      this.gl.domElement.setAttribute('aria-label',world.getAttribute('aria-label')!)
      world.replaceWith(this.gl.domElement)
    }
    this.resizeObserver.disconnect()
    this.resizeObserver.observe(by('screen'))
    this.resize()
    this.viewLabels()
  }
  resize(){
    const screen=by('screen')
    const w=screen.clientWidth,h=screen.clientHeight
    if(!w||!h)return
    const scale=Math.min(window.devicePixelRatio||1,2,Math.sqrt(1800000/(w*h)))
    this.gl.setSize(Math.floor(w*scale),Math.floor(h*scale),false)
    this.studio.resize(w,h)
    this.onMotion()
  }

  load(assembly:Assembly,frame:Frame){
    this.sensors?.dispose()
    this.assembly?.dispose()
    this.assembly=assembly
    this.sensors=new Sensors(assembly)
    this.studio.load(assembly,frame.pose)
    this.switchView('orbit')
    this.current=undefined
    this.frames=0
  }
  switchView(view:View){
    this.view=view
    if(view==='orbit'||view==='focus')this.studio.home(view==='focus')
    this.viewLabels()
    this.paintImages()
    this.onMotion()
  }
  private viewLabels(){
    const firstPerson=this.view.startsWith('cam')
    canvas('world').style.visibility=firstPerson?'hidden':'visible'
    by('fullCam').hidden=by('camBack').hidden=!firstPerson
    by('orbitTip').hidden=firstPerson||this.prevDrag||this.view==='focus'
    this.studio.controls.enabled=!firstPerson
    for(const type of ['orbit','focus','cam-0','cam-1']){
      const b=document.querySelector<HTMLElement>(`[data-do="${type}"]`)!
      b.setAttribute('aria-pressed',String(this.view===type))
      b.classList.toggle('selected',this.view===type)
    }
    by('points').setAttribute('aria-pressed',String(this.marks))
  }

  get spec(){return this.assembly!.spec}
  capture(frame:Frame,buffer?:Atlas,light:Lighting=daylight){
    this.sensors!.setScene(light,frame.props)
    return this.sensors!.capture(this.gl,frame.pose,buffer)
  }
  display(at:Moment,pixels:Atlas){
    this.current=at
    this.studio.setScene(at.light,at.frame.props)
    this.studio.pose(at.frame.pose)
    this.onMotion()
    const words=new Uint32Array(pixels.buffer,pixels.byteOffset,pixels.length/4)
    for(let i=0;i<2;i++){
      const dst=new Uint32Array(this.cameras[i].data.buffer)
      let p=0
      for(let y=359;y>=0;y--){
        let k=y*720+i*360+359
        for(let x=0;x<360;x++)dst[p++]=words[k--]|0xff000000
      }
    }
    this.paintImages()
    if(!this.prevDrag&&++this.frames>12)by('orbitTip').hidden=true
  }
  // Snapshot the actual RGB views before painting any optional keypoint overlays.
  snapshot():[ImageData,ImageData]{
    const copy=(image:ImageData)=>new ImageData(image.data.slice(),image.width,image.height)
    return [copy(this.cameras[0]),copy(this.cameras[1])]
  }
  paintImages(){
    const points=this.marks?this.current?.prediction?.points:undefined
    for(let i=0;i<2;i++){
      const section=points?.subarray(i*(points.length/2),(i+1)*points.length/2)
      paint(context('image-'+i),this.cameras[i],section)
      if(this.view==='cam-'+i)paint(context('fullCam'),this.cameras[i],section)
    }
    by('points').setAttribute('aria-pressed',String(this.marks))
  }
  renderSource(){
    if(this.view.startsWith('cam'))return canvas('fullCam')
    this.studio.render()
    return this.gl.domElement
  }
  dispose(){
    cancelAnimationFrame(this.requested)
    this.resizeObserver.disconnect()
    this.studio.dispose();this.sensors?.dispose()
    this.assembly?.dispose()
    this.gl.dispose()
  }
}
