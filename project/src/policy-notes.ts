import {format,tr} from './locale.ts'
import {icon} from './icons.ts'
import {hitMatrix,paintMatrix} from './matrix.ts'
import {HEAD,type Weights} from './weights.ts'

// Use the editor's decoded, applied model. An uncommitted draft is private to the editor.
export function policyNotes(host:HTMLElement,model:Weights){
  const {info,layers}=model
  if(host.dataset.sha===info.sha)return
  const s=info.shape,layer=layers.get(HEAD+'output_proj.weight')!
  const head=s.head[0].toUpperCase()+s.head.slice(1)
  const dimensions=layer.dims.join(' × ')+' · '+layer.bits+' bit'
  const stage=(label:string,shape:string)=>`<div>${label}<small>${shape}</small></div>`
  host.innerHTML=`<div class="row">
    <h2 id="insideTitle">${tr('模型一览','Inside the policy')}</h2>
    <button type="button" data-do="save-active" title="${tr('下载当前权重','Download active weights')}">
      ${icon('Download',15)}${format(info.bytes)} B · .bin
    </button>
  </div>
  <div class="policy-panels">
    <div>
      <h3>${icon('Layers',16)}${tr('模型结构','Architecture')}</h3>
      <div class="policy-flow">
        ${stage(tr('前视与腕视','Front + wrist'),'2 × 128² RGB')}
        ${stage(tr('共享视觉网络','Shared CNN'),'2 × '+s.k+' '+tr('关键点','points'))}
        ${stage(tr('融合状态与指令','Fuse state + text'),s.hidden+'-D')}
        ${stage(head+' '+tr('预测','plan'),(s.horizon-1)+' × 7')}
      </div>
    </div>
    <div class="policy-weights">
      <div class="row">
        <h3>${icon('Grip',16)}${tr('输出层权重','Output weights')}</h3>
        <button type="button" data-do="inspect-weights">${tr('编辑','Edit')}${icon('ArrowUpRight',14)}</button>
      </div>
      <canvas role="img" data-do="inspect-value" title="${tr('点击数值定位到编辑器','Click a weight to edit it')}" aria-label="${tr('动作输出层权重矩阵','Action projection weights')} · ${dimensions}"></canvas>
      <div class="legend"><span>${dimensions}</span><span><b>− ${tr('负','neg')}</b> · <i>+ ${tr('正','pos')}</i></span></div>
    </div>
    <div>
      <h3>${icon('Braces',16)}${tr('控制循环示意','Control loop · pseudocode')}</h3>
      <pre><code>task = <em>encode</em>(instruction)
<b>while</b> <b>not</b> done:
    rgb, state = <em>observe</em>()
    pts = <em>${s.color?'balanced_eye':'eye'}</em>(rgb, task)
    z = <em>fuse_history</em>(pts, state, task)
    plan = <em>${s.head}</em>(z)[1:]
    done = <em>step</em>(<em>temporal_blend</em>(plan))</code></pre>
    </div>
  </div>`
  host.dataset.sha=info.sha
  host.hidden=false
  const canvas=host.querySelector('canvas')!
  const caption=host.querySelector<HTMLElement>('.legend span')!
  const draw=(i:number)=>{
    paintMatrix(canvas,layer,layer.codes,i)
    caption.textContent=i<0?dimensions:`W[${Math.floor(i/layer.dims[1])}, ${i%layer.dims[1]}] = ${layer.codes[i]}`
  }
  canvas.onpointermove=e=>draw(hitMatrix(canvas,layer,e))
  canvas.onpointerleave=()=>draw(-1)
  // The delegated action handler can now pause the simulator and open that exact code.
  canvas.onclick=e=>{canvas.dataset.key=String(hitMatrix(canvas,layer,e))}
  draw(-1)
}
