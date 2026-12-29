import {by,label,tool,toast} from './layout.ts'
import {tr,number,format} from './locale.ts'
import {icon} from './icons.ts'
import {HEAD,unpack,type Weights} from './weights.ts'
import {repack} from './weight-edit.ts'
import {CodeError,formatCodes,parseCodes,mutateCodes,tokenIndex,tokenRange} from './weight-text.ts'
import {paintMatrix,hitMatrix} from './matrix.ts'
import {policyNotes} from './policy-notes.ts'
import type {Session} from './session.ts'
import type {Atlas} from './engine.ts'

const output=HEAD+'output_proj.weight'
const bias=HEAD+'output_proj.bias'
const textArea=()=>by<HTMLTextAreaElement>('weightsText')
const matrix=()=>by<HTMLCanvasElement>('matrix')
const picker=()=>by<HTMLSelectElement>('layer')
const span=(n:number)=>n>0?'positive':n<0?'negative':''
const same=(a:Int16Array,b:Int16Array)=>a.every((v,i)=>v===b[i])
const control=(name:string)=>by('editor').querySelector<HTMLButtonElement>('[data-do="'+name+'"]')!

// A draft holds only changed layers of the original, including after several apply / edit cycles.
export class WeightLab{
  private s:Session
  private file?:Atlas
  private initial!:Weights
  private active!:Weights
  private current?:Atlas
  private layerName=output
  private draft=new Map<string,Int16Array>()
  private cursor=0
  private valid=true
  private opened=false
  private serial=0
  private timer=0
  private resizing=new ResizeObserver(()=>{if(this.opened)this.draw()})
  private baseline?:Promise<Float32Array>
  private episodeKey=''
  private installing=false
  constructor(session:Session){this.s=session}
  get visible(){return this.opened}
  private get layer(){return this.initial.layers.get(this.layerName)!}
  private get codes(){return this.draft.get(this.layerName)??this.layer.codes}
  private get limit(){return (1<<(this.layer.bits-1))-1}
  private get dirty(){
    for(const [name,old]of this.active.layers){
      const codes=this.draft.get(name)??this.initial.layers.get(name)!.codes
      if(codes!==old.codes&&!same(codes,old.codes))return true
    }
    return false
  }
  private cancel(){
    this.serial++
    clearTimeout(this.timer)
  }
  // Called after task, seed, model or language changes. A new upload starts a new baseline.
  sync(){
    const s=this.s
    if(this.file!==s.source){
      this.cancel()
      this.file=s.source
      this.initial=unpack(s.source)
      this.layerName=output
      this.draft.clear()
      this.valid=true
      this.current=undefined
      this.baseline=undefined
      this.opened=false
      this.resizing.disconnect()
      by('editor').replaceChildren()
    }
    if(this.current!==s.weights){
      this.current=s.weights
      this.active=s.edited?unpack(s.weights):this.initial
    }
    const key=s.task.key+'/'+s.seed+'/'+s.firstRevision
    if(key!==this.episodeKey){
      this.episodeKey=key
      this.baseline=undefined
    }
    this.teaser()
    policyNotes(by('policyNotes'),this.active)
    by('observations').hidden=this.opened
    by('editor').hidden=!this.opened
    if(this.opened){
      if(!by('weightsText'))this.build()
      by('firstSeed').textContent='#'+number(s.seed)
      this.schedule()
    }
  }
  private teaser(){
    const values=this.active.layers.get(output)!.codes
    by('coefficients').innerHTML=Array.from(values.slice(0,16),v=>
      `<span class="${span(v)}">${v}</span>`).join('')
    const draft=!this.valid||this.dirty
    by('editHint').innerHTML=(draft?tr('继续编辑','Resume edit'):this.s.edited?tr('已修改 · 编辑','Modified · Edit'):tr('编辑权重','Edit weights'))+icon('ArrowUpRight',15)
    by('editCard').title=output+' · '+tr('点击编辑真实量化值','Edit the actual quantized values')
    by('fileInfo').classList.toggle('modified',this.s.edited)
  }
  show(){
    this.opened=true
    this.sync()
    if(window.innerWidth<=840)by('editor').scrollIntoView({block:'nearest'})
  }
  inspectOutput(index?:number){
    this.show()
    if(this.valid&&this.layerName!==output){
      this.layerName=output
      this.resetText()
    }
    by('editor').scrollIntoView({block:'center'})
    if(!this.valid)textArea().focus({preventScroll:true})
    else if(index!==undefined)this.selectValue(index)
    else picker().focus({preventScroll:true})
  }
  private selectValue(i:number){
    if(!this.valid||!Number.isInteger(i)||i<0||i>=this.codes.length)return
    const input=textArea()
    const [start,end]=tokenRange(input.value,i)
    input.focus({preventScroll:true})
    input.setSelectionRange(start,end)
    const line=input.value.slice(0,start).split('\n').length-1
    input.scrollTop=line*parseFloat(getComputedStyle(input).lineHeight)-input.clientHeight/2+12
    this.cursor=i
    this.draw()
  }
  hide(){
    this.opened=false
    this.cancel()
    this.sync()
  }
  private build(){
    const editor=by('editor')
    editor.innerHTML=`
      <div class="row lab-head">
        <div>${tool('exit-edit','ArrowLeft',tr('返回观测','Back to cameras'))}<h3>${tr('编辑权重','Edit weights')}</h3></div>
        <div><button class="try-one" data-do="one-edit" title="${tr('改变动作输出层的 Z 轴偏置','Change the Z bias in the action output')}">${icon('Sparkles',14)}${tr('试改一个数','Try one edit')}</button>
          ${tool('save-edit','Download',tr('导出编辑框中的权重 .bin','Export these weights as .bin'))}</div>
      </div>
      <label class="layer-select">
        <select id="layer" aria-label="${tr('选择权重层','Choose tensor')}"></select>${icon('ChevronDown',16)}
      </label>
      <div class="row layer-info"><span id="layerShape"></span><span id="layerCount"></span></div>
      <canvas id="matrix" title="${tr('每格一个数，点击定位。橙色为正，蓝色为负。','One value per cell. Select a cell to edit. Orange is positive, blue negative.')}"></canvas>
      <div class="row value-info"><span id="weightReadout"></span><span id="limits"></span></div>
      <textarea id="weightsText" aria-label="${tr('量化权重文本','Quantized weight text')}" spellcheck="false" wrap="off" autocapitalize="off" autocomplete="off" maxlength="800000"></textarea>
      <div class="row transforms">
        ${label('shuffle-layer','Shuffle',tr('打乱本层','Shuffle'),'outline')}
        <button data-do="invert-layer">${tr('取反','Negate')}</button>
        <button data-do="zero-layer">${tr('清零','Zero')}</button>
        ${tool('undo-layer','RotateCcw',tr('重置这一层','Reset this layer'),'',15)}
      </div>
      <div id="comparison">
        <div class="row compare-title"><strong>${tr('首步动作对比','First action')} <span id="firstSeed"></span></strong>
          <span id="delta" class="mono"></span></div>
        <div class="compare-table" id="firstAction"></div>
      </div>
      <div id="editMessage" role="status"></div>
      <div class="row lab-actions">
        ${label('revert-edit','RotateCcw',tr('还原','Restore'),'outline')}
        ${label('apply-edit','Zap',tr('应用并运行','Apply & run'),'dark')}
      </div>`
    const keys=[...this.initial.layers.keys()]
    for(const key of [output,bias,...keys.filter(k=>!k.startsWith(HEAD+'output_proj.'))]){
      picker().add(new Option(key,key))
    }
    picker().onchange=()=>{
      this.layerName=picker().value
      this.resetText()
    }
    const input=textArea()
    input.oninput=()=>this.read()
    const locate=()=>{
      if(!this.valid)return
      this.cursor=tokenIndex(input.value,input.selectionStart)
      this.draw()
    }
    input.onclick=input.onselect=input.onkeyup=locate
    input.onkeydown=e=>{
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();control('apply-edit').click()}
    }
    const image=matrix()
    image.onpointermove=e=>this.draw(hitMatrix(image,this.layer,e))
    image.onpointerleave=()=>this.draw()
    image.onclick=e=>this.selectValue(hitMatrix(image,this.layer,e))
    this.resizing.disconnect()
    this.resizing.observe(image)
    this.resetText()
  }
  private resetText(){
    this.cursor=0
    const l=this.layer
    picker().value=picker().title=this.layerName
    by('layerShape').textContent=l.dims.join(' × ')+' · INT'+l.bits
    by('layerCount').textContent=format(l.codes.length)+tr(' 个权重',' values')
    by('limits').textContent='[−'+this.limit+', '+this.limit+']'
    textArea().value=formatCodes(l,this.codes)
    textArea().setSelectionRange(0,0)
    textArea().scrollTop=0
    this.read()
  }
  private draw(i=this.cursor){
    const l=this.layer,codes=this.codes
    if(i<0||i>=codes.length)i=0
    paintMatrix(matrix(),l,codes,i)
    const el=by('weightReadout')
    el.className=span(codes[i])
    el.textContent=`w[${i}]  ${codes[i]} × ${l.scale.toPrecision(3)} ≈ ${(codes[i]*l.scale).toPrecision(4)}`
    el.title=`${this.layerName}[${i}] = ${Math.fround(codes[i]*l.scale)}`
  }
  private read(){
    this.cancel()
    const input=textArea()
    try{
      const codes=parseCodes(this.layer,input.value)
      if(same(codes,this.layer.codes))this.draft.delete(this.layerName)
      else this.draft.set(this.layerName,codes)
      this.valid=true
      this.cursor=tokenIndex(input.value,input.selectionStart)
    }catch(e){
      if(!(e instanceof CodeError))throw e
      this.valid=false
      const count=this.codes.length
      const message=e.kind==='count'?tr(`需要 ${count} 个整数，现有 ${e.count} 个`,`Expected ${count} integers, found ${e.count}`):
        tr(`第 ${e.at+1} 项应为 −${this.limit} 到 ${this.limit} 的整数`,`Value ${e.at+1} must be an integer from −${this.limit} to ${this.limit}`)
      this.message(message,true)
      by('comparison').classList.add('stale')
      control('apply-edit').disabled=true
    }
    input.setAttribute('aria-invalid',String(!this.valid))
    control('one-edit').disabled=control('save-edit').disabled=!this.valid
    picker().disabled=!this.valid
    for(const op of ['shuffle','invert','zero'])control(op+'-layer').disabled=!this.valid
    control('revert-edit').disabled=this.valid&&!this.draft.size&&!this.s.edited
    if(this.valid){
      this.draw()
      this.schedule()
    }
  }
  // Change only the Z component of the output bias. The same network and simulator run afterwards.
  changeOne(){
    if(!this.valid)return
    this.layerName=bias
    const next=this.codes.slice()
    next[2]=next[2]===this.layer.codes[2]?(next[2]>0?-this.limit:this.limit):this.layer.codes[2]
    this.draft.set(bias,next)
    this.resetText()
    const input=textArea()
    input.focus({preventScroll:true})
    input.setSelectionRange(...tokenRange(input.value,2))
    this.cursor=2
    this.draw()
  }
  exportDraft(){
    if(!this.valid)throw Error(tr('请先修正输入','Fix the input first'))
    const data=this.candidate()
    const name=data===this.s.weights?this.s.filename:data===this.s.source?this.s.baseFilename:this.s.editFilename
    return {data,name}
  }
  transform(op:'shuffle'|'invert'|'zero'|'undo'){
    if(op==='undo'){this.draft.delete(this.layerName);this.resetText();return}
    if(!this.valid)return
    const input=textArea()
    input.value=formatCodes(this.layer,mutateCodes(this.layer,this.codes,op))
    input.setSelectionRange(0,0);input.scrollTop=0
    this.read()
  }
  private message(text:string,error=false){
    const el=by('editMessage')
    el.textContent=text
    el.classList.toggle('error',error)
  }
  private candidate(){
    return this.dirty?repack(this.s.source,this.draft):this.s.weights
  }
  private schedule(){
    this.cancel()
    if(!this.valid)return
    const id=this.serial,dirty=this.dirty
    const n=Array.from(this.draft).reduce((total,[key,c])=>{
      const original=this.initial.layers.get(key)!.codes
      return total+c.reduce((sum,v,i)=>sum+Number(v!==original[i]),0)
    },0)
    const changes=n===1?'1 change':`${format(n)} changes`
    const info=dirty?tr(`草稿 · ${format(n)} 处修改，尚未应用`,`Draft · ${changes} to original`):
      this.s.edited?tr(`已应用 · ${format(n)} 处修改`,`Active · ${changes}`):
      tr('直接改整数，或打乱本层看动作变化','Edit a number or shuffle this layer')
    if(dirty&&n===1&&this.layerName===bias&&this.layer.codes[2]!==this.codes[2]){
      this.message(tr('草稿 · Z 轴偏置 ','Draft · Z bias ')+this.layer.codes[2]+' → '+this.codes[2]+tr('，其余权重不变',' · only one change'))
    }else this.message(info)
    by('comparison').classList.add('stale')
    control('apply-edit').disabled=!dirty
    control('revert-edit').disabled=!n&&!this.s.edited
    this.timer=window.setTimeout(async()=>{
      try{
        this.baseline??=this.s.probe(this.s.source)
        const [before,after]=await Promise.all([this.baseline,this.s.probe(this.candidate())])
        if(id!==this.serial)return
        this.compare(before,after,dirty)
      }catch(e){
        if(id!==this.serial)return
        this.baseline=undefined
        this.message(tr('预览失败，请检查权重。','Preview failed. Check the weights.'),true)
        control('apply-edit').disabled=true
      }
    },dirty?120:0)
  }
  private compare(before:Float32Array,after:Float32Array,dirty:boolean){
    const names=['X','Y','Z','Rx','Ry','Rz',tr('夹爪','Grip')]
    const diff=Math.hypot(...after.map((v,i)=>v-before[i]))
    by('delta').textContent='Δ '+diff.toFixed(4)
    by('delta').title=tr('同一首帧下的七维动作欧氏距离','Euclidean distance for the same initial observation')
    const row=(title:string,values:Float32Array,edited=false)=>`<span>${title}</span>`+Array.from(values,(v,i)=>{
      const tone=edited?span(v-before[i]):''
      return `<span title="${names[i]} · ${v.toPrecision(7)}" class="${tone}">${v.toFixed(2).replace(/^(-?)0\./, '$1.')}</span>`
    }).join('')
    by('firstAction').innerHTML='<span></span>'+names.map(k=>`<span>${k}</span>`).join('')+
      row(tr('原始','Base'),before)+row(dirty?tr('草稿','Edit'):tr('当前','Now'),after,true)
    by('comparison').classList.remove('stale')
  }
  async apply(restore=false){
    if(this.installing||(!restore&&(!this.valid||!this.dirty)))return
    const s=this.s
    this.installing=true
    this.cancel()
    by('app').inert=true
    try{
      await s.stop()
      const raw=restore?s.source:this.candidate()
      if(raw!==s.weights)await s.probe(raw)
      await s.apply(raw)
      if(restore){
        this.draft.clear()
        this.valid=true
      }
      this.sync()
      if(restore)this.resetText()
      toast(restore?tr('已还原原权重，种子不变','Original weights restored · same seed'):
        tr('已从相同种子重新推理','Running from the same seed'))
      if(!restore){
        if(window.innerWidth<=840)by('player').scrollIntoView({block:'nearest'})
        await s.toggle()
      }
    }finally{
      this.installing=false
      by('app').inert=false
    }
  }
}
