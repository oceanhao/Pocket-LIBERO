// Tiny vector pixel wordmark. No font or bitmap download; each lit cell is a decorative code glyph.
const letters:Record<string,string[]>={
  P:['11110','10001','10001','11110','10000','10000','10000'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  C:['01111','10000','10000','10000','10000','10000','01111'],
  K:['10001','10010','10100','11000','10100','10010','10001'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  T:['11111','00100','00100','00100','00100','00100','00100'],
  L:['10000','10000','10000','10000','10000','10000','11111'],
  I:['11111','00100','00100','00100','00100','00100','11111'],
  B:['11110','10001','10001','11110','10001','10001','11110'],
  R:['11110','10001','10001','11110','10100','10010','10001'],
}
export function wordmark(){
  const chars='POCKET LIBERO', palette=['#a9d5ff','#b4dbff','#a8d9fc','#92c4ff','#a6ddff','#b6ddff','#8adace','#9ae3c4','#f1aebc','#c4b8f7','#e6cf9b','#94cfff']
  const code='8xfV70a9E2b1Z4qK3', parts:string[]=[]
  let x=0,i=0
  for(const c of chars){
    if(c===' '){x+=2;continue}
    let path='',glyphs=''
    letters[c].forEach((row,y)=>row.split('').forEach((on,k)=>{
      if(on!=='1')return
      const px=x+k
      path+='M'+px+' '+y+'h.91v.91h-.91z'
      glyphs+='<text x="'+(px+.455)+'" y="'+(y+.79)+'">'+code[(px*7+y*11)%code.length]+'</text>'
    }))
    parts.push('<g fill="'+palette[i++]+'"><path d="'+path+'"/><g fill="#142d4b" opacity=".53">'+glyphs+'</g></g>')
    x+=6
  }
  return '<svg class="pixel-wordmark" role="img" aria-label="Pocket LIBERO" viewBox="0 0 '+(x-1)+' 7" xmlns="http://www.w3.org/2000/svg"><g font-family="monospace" font-size=".82" text-anchor="middle">'+parts.join('')+'</g></svg>'
}
