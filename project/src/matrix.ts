import type {Layer} from './weights.ts'

// Preserve the output rows (X, Y, Z, Rx, Ry, Rz, grip) and other naturally
// rectangular matrices. Wrap long vectors and narrow tensors in storage order.
function columns(layer:Layer,aspect:number){
  const n=layer.codes.length
  const rows=layer.dims.find(d=>d>1)??1
  const native=n/rows
  if((rows===7&&native>1)||(native/rows>=aspect*.48&&native/rows<=aspect*2.2))return native
  const target=Math.max(1,Math.round(Math.sqrt(n/aspect)))
  for(let r=target;r>0&&r>=target*.7;r--)if(n%r===0)return n/r
  return Math.ceil(n/target)
}

const cache=new WeakMap<HTMLCanvasElement,{
  image:HTMLCanvasElement
  layer:Layer
  values:Int16Array
  cols:number
}>()

function color(code:number,limit:number){
  if(!code)return '#e7eaee'
  const rgb=code>0?[255,88,25]:[40,120,222]
  const shade=.12+.88*Math.sqrt(Math.min(1,Math.abs(code)/limit))
  return 'rgb('+rgb.map(c=>Math.round(255-(255-c)*shade)).join(',')+')'
}

export function paintMatrix(canvas:HTMLCanvasElement,layer:Layer,codes:Int16Array,selected:number):void{
  const rect=canvas.getBoundingClientRect()
  if(!rect.width||!rect.height||!codes.length)return
  const cols=columns(layer,rect.width/rect.height),rows=Math.ceil(codes.length/cols)
  const dpr=Math.max(1,Math.min(3,window.devicePixelRatio||1))
  const width=Math.max(cols,Math.round(rect.width*dpr)),height=Math.max(rows,Math.round(rect.height*dpr))
  if(canvas.width!==width)canvas.width=width
  if(canvas.height!==height)canvas.height=height
  const dx=width/cols,dy=height/rows
  let base=cache.get(canvas)
  // A pointer move only repaints the cursor, even on a 9,280-weight layer.
  if(!base||base.layer!==layer||base.cols!==cols||base.image.width!==width||base.image.height!==height||
     base.values.length!==codes.length||codes.some((v,i)=>v!==base!.values[i])){
    const image=document.createElement('canvas')
    image.width=width;image.height=height
    const ctx=image.getContext('2d')!
    const limit=(1<<(layer.bits-1))-1
    const palette=Array.from({length:2*limit+2},(_,i)=>color(i-limit,limit))
    const gap=Math.min(dx,dy)>=4*dpr?Math.round(dpr):0
    for(let i=0;i<codes.length;i++){
      const c=i%cols,r=Math.floor(i/cols)
      const x=Math.round(c*dx),y=Math.round(r*dy)
      const w=Math.round((c+1)*dx)-x-gap,h=Math.round((r+1)*dy)-y-gap
      ctx.fillStyle=palette[codes[i]+limit]
      if(gap&&ctx.roundRect){
        ctx.beginPath()
        ctx.roundRect(x,y,w,h,Math.min(w,h)*.2)
        ctx.fill()
      }else ctx.fillRect(x,y,w,h)
    }
    base={image,layer,values:codes.slice(),cols}
    cache.set(canvas,base)
  }
  const ctx=canvas.getContext('2d')!
  ctx.clearRect(0,0,width,height)
  ctx.drawImage(base.image,0,0)
  if(selected<0||selected>=codes.length)return
  const x=(selected%cols+.5)*dx,y=(Math.floor(selected/cols)+.5)*dy
  const w=Math.max(dx,6*dpr),h=Math.max(dy,6*dpr)
  ctx.lineJoin='round'
  for(const [stroke,size] of [['#fff',3.5],['#161b22',1.65]] as const){
    ctx.strokeStyle=stroke
    ctx.lineWidth=size*dpr
    ctx.strokeRect(x-w/2,y-h/2,w,h)
  }
}

export function hitMatrix(canvas:HTMLCanvasElement,layer:Layer,event:MouseEvent):number{
  const rect=canvas.getBoundingClientRect()
  const x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height
  if(!(x>=0&&x<1&&y>=0&&y<1))return -1
  const base=cache.get(canvas)
  const cols=base?.layer===layer?base.cols:columns(layer,rect.width/rect.height)
  const rows=Math.ceil(layer.codes.length/cols)
  const i=Math.floor(y*rows)*cols+Math.floor(x*cols)
  return i<layer.codes.length?i:-1
}
