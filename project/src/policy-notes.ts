import {format,tr} from './locale.ts'
import {icon} from './icons.ts'
import {hitMatrix,paintMatrix} from './matrix.ts'
import {HEAD,type Shape,type Weights} from './weights.ts'

// Pure inline SVG: the actual active model supplies all dimensions, and no new assets are downloaded.
function architecture(s:Shape){
  const head=s.head==='timeline'?'Timeline MLP':s.head==='shared'?'Shared MLP':'Mixer head'
  const node=(x:number,y:number,w:number,h:number,label:string,sub='',kind='input')=>
    `<g class="arch-node ${kind}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6"/>
      <text x="${x+w/2}" y="${y+(sub?16:h/2+4)}" class="arch-label">${label}</text>
      ${sub?`<text x="${x+w/2}" y="${y+31}" class="arch-detail">${sub}</text>`:''}</g>`
  return `<svg class="policy-architecture" viewBox="0 0 400 163" role="img" aria-label="Front and wrist RGB go through a shared task-conditioned CNN to visual keypoints. Robot state and task embedding join feature fusion. ${head} predicts a ${s.horizon-1} by 7 action plan. Temporal blending outputs a seven-dimensional robot action.">
    <title>Policy architecture</title>
    <g class="arch-lines" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="M41 28V36H85V45M129 28V36H85M232 28V45M351 28V45"/>
      <path d="M85 88V105H351V88M232 88V105M85 105H57V118"/>
      <path d="M114 140H139M260 140H285"/>
    </g>
    <g class="arch-arrows"><path d="M81 40L85 46 89 40ZM228 40L232 46 236 40ZM347 40L351 46 355 40ZM53 113L57 119 61 113ZM133 136L140 140 133 144ZM279 136L286 140 279 144Z"/></g>
    ${node(0,1,82,27,'Front RGB')}
    ${node(88,1,82,27,'Wrist RGB')}
    ${node(184,1,96,27,'Robot state')}
    ${node(302,1,98,27,'Instruction')}
    ${node(0,46,170,42,'Shared CNN (FiLM)','2 × '+s.k+' keypoints','encoder')}
    ${node(184,46,96,42,'State MLP','8-D input','encoder')}
    ${node(302,46,98,42,'Embedding',s.lang+'-D','encoder')}
    ${node(0,119,114,43,'Feature fusion',s.hidden+'-D','process')}
    ${node(140,119,120,43,head,(s.horizon-1)+' × 7 plan','process')}
    ${node(286,119,114,43,'Robot action','7-D · blended','output')}
  </svg><p class="arch-note">Two RGB views · task-conditioned vision · temporal action blending</p>`
}

// Use the editor's decoded, applied model. An uncommitted draft is private to the editor.
export function policyNotes(host:HTMLElement,model:Weights){
  const {info,layers}=model
  if(host.dataset.sha===info.sha)return
  const s=info.shape,layer=layers.get(HEAD+'output_proj.weight')!
  const dimensions=layer.dims.join(' × ')+' · '+layer.bits+' bit'
  host.innerHTML=`<div class="row">
    <h2 id="insideTitle">${tr('模型一览','Inside the policy')}</h2>
    <button type="button" data-do="save-active" title="${tr('下载当前权重','Download active weights')}">
      ${icon('Download',15)}${format(info.bytes)} B · .bin
    </button>
  </div>
  <div class="policy-panels">
    <div>
      <h3>${icon('Layers',16)}${tr('模型结构','Architecture')}</h3>
      ${architecture(s)}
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
