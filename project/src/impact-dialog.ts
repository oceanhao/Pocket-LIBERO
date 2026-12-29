import './impact-dialog.css'
import {show,dialog} from './dialogs.ts'
import {tr,format} from './locale.ts'
import type {Session} from './session.ts'

// Match the RGB count exactly. Leave a dim outline of unchanged scene geometry.
function difference(before:ImageData,after:ImageData){
  const a=before.data,b=after.data,mask=new ImageData(before.width,before.height)
  const m=mask.data
  for(let i=0;i<a.length;i+=4){
    const change=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))
    if(change){
      const strength=Math.sqrt(change/255)
      m[i]=200+55*strength;m[i+1]=58+134*strength;m[i+2]=12+66*strength
    }else{
      const grey=15+(a[i]+2*a[i+1]+a[i+2])/16
      m[i]=grey;m[i+1]=grey+3;m[i+2]=grey+6
    }
    m[i+3]=255
  }
  return mask
}

function decimal(x:number){
  const n=Math.abs(x)
  return (n>0&&n<.0001)||n>=100?x.toExponential(1):x.toFixed(4)
}

export function showImpact(s:Session){
  const d=s.delta
  if(!d)return
  const change={drop:tr('投放物体','Object added'),clear:tr('清空物体','Objects cleared'),light:tr('调节光照','Lighting changed')}[d.op]
  const before=tr('干预前','Before'),after=tr('干预后','After')
  const columns=[before,after,tr('变化像素','Changed pixels')]
  const views=[tr('前视','Front'),tr('腕视','Wrist')].map((camera,i)=>{
    const {width,height}=d.before[i]
    const count=d.pixels[i],percent=100*count/(width*height)
    const ratio=percent>0&&percent<.01?'&lt;0.01':percent.toFixed(2)
    return `<div class="row impact-camera"><strong>${camera}</strong>
      <span class="mono">${format(count)} px · ${ratio}%</span></div>
      <div class="impact-triplet">${columns.map(label=>
        `<canvas width="${width}" height="${height}" aria-label="${camera} · ${label}"></canvas>`).join('')}</div>`
  })
  const wb=d.gain&&d.op==='light'?`<div class="impact-gain">
    <strong>${tr('模型估计的 RGB 增益','Estimated RGB gains')}</strong>
    ${[tr('前视','Front'),tr('腕视','Wrist')].map((cam,i)=>`<div><span>${cam}</span>${
      Array.from(d.gain!.subarray(3*i,3*i+3),(g,j)=>`<code>${'RGB'[j]} ×${g.toFixed(2)}</code>`).join('')
    }</div>`).join('')}
    <p>${tr('用调光后的两路画面估计，不读取灯光设置。','Estimated from the two new images alone, without the lighting settings.')}</p>
  </div>`:''
  const axes=['X','Y','Z','Rx','Ry','Rz',tr('夹爪','Grip')]
  const rows=axes.map((label,i)=>{
    const a=d.oldAction[i],b=d.newAction[i],diff=b-a
    const sign=diff>0?'positive':diff<0?'negative':''
    return `<tr><th scope="row">${label}</th><td title="${a}">${decimal(a)}</td>
      <td title="${b}">${decimal(b)}</td><td title="${diff}" class="${sign}">${diff>0?'+':''}${decimal(diff)}</td></tr>`
  })
  show(tr('同一步的推理对照','Same-step comparison'),`
    <div class="impact-meta">
      <strong>${change}</strong><span>${tr('第 '+d.step+' 步','Step '+d.step)}</span>
      <span>${tr('种子','Seed')} <b class="mono">#${s.seed}</b></span>
    </div>
    <div class="impact-grid">
      <section>
        <div class="row impact-head"><strong>${tr('模型相机输入','Camera inputs')}</strong>
          <span class="mono">${d.before[0].width} × ${d.before[0].height} RGB</span></div>
        <div class="impact-triplet impact-labels">${columns.map(x=>`<span>${x}</span>`).join('')}</div>
        ${views.join('')}
        <p class="local-note">${tr('橙色标出任一 RGB 通道值发生变化的像素。','Orange marks pixels with a change in any RGB channel.')}</p>
      </section>
      <section>
        <div class="row impact-head"><strong>${tr('动作变化','Action change')} · L2</strong>
          <b class="mono" title="${d.value}">Δ ${decimal(d.value)}</b></div>
        <table class="score-table"><thead><tr><th>${tr('轴','Axis')}</th><th>${before}</th><th>${after}</th>
          <th>${tr('差值','Change')}</th></tr></thead><tbody>${rows.join('')}</tbody></table>
        <p class="local-note">${tr('同一仿真步内重算七维控制指令。Δ 为两次预测的欧氏距离，数值无量纲。','Seven unitless controls, recomputed at the same simulation step. Δ is the Euclidean distance between predictions.')}</p>
        ${wb}
      </section>
    </div>`,'impact')
  const canvases=dialog().querySelectorAll('canvas')
  d.before.forEach((a,i)=>{
    const b=d.after[i]
    const images=[a,b,difference(a,b)]
    images.forEach((image,j)=>canvases[i*3+j].getContext('2d')!.putImageData(image,0,0))
  })
}
