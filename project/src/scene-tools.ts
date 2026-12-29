import {Sun, Trash2, createElement} from 'lucide'
import {icon} from './icons.ts'
import {tr} from './locale.ts'
import {propKinds} from './prop-kinds.ts'

function glyph(shape:typeof Sun){
  const svg=createElement(shape)
  svg.setAttribute('width','17')
  svg.setAttribute('height','17')
  svg.setAttribute('aria-hidden','true')
  return svg.outerHTML
}

type Kind=typeof propKinds[number]
const names:Record<Kind,[string,string]>={
  box:['方块','Cube'],ball:['球','Ball'],cylinder:['圆柱','Cylinder'],
  cola:['可乐罐','Cola can'],baby:['布偶','Doll'],duck:['小黄鸭','Duck']
}
export const dropActions=propKinds.map(shape=>'drop-'+shape)
export const propName=(index:number)=>tr(...names[propKinds[index]])
export function dropHint(index:number,aiming=false){
  const name=propName(index)
  const hint=aiming?tr('选中'+name+'后点击桌面投放','Select the '+name.toLowerCase()+', then tap the table'):
    tr('随机投放'+name,'Drop a '+name.toLowerCase()+' at random')
  return hint+' · '+tr('或拖到桌面','or drag onto the table')
}

const artwork:Partial<Record<Kind,string>>={
  cola:`<path fill="#aab5c0" d="M5 2Q12 0 19 2v19q-7 3-14 0z"/>
    <path fill="#f42538" d="M5 3h14l1 2v14l-1 1.5q-7 2-14 0L4 19V5z"/>
    <path fill="#ae1027" d="M16 3h3l1 2v14l-1 1.5-3 1q2-9 0-18.5"/>
    <path fill="#ff7372" d="M6 5h2v14H6z"/>
    <path fill="white" d="M4 14q3-6 9-5t7-2v3q-3 3-8 2t-8 5z"/>
    <ellipse cx="12" cy="3" rx="7" ry="1.45" fill="#dce5eb"/>
    <ellipse cx="13" cy="3" rx="2.6" ry=".8" fill="#687484"/>`,
  baby:`<g fill="#10ac9d"><circle cx="5" cy="5" r="4"/><circle cx="19" cy="5" r="4"/>
      <rect x="4" y="13" width="16" height="10" rx="5"/></g>
    <path fill="#fff9f0" d="M7 15h10q-1 12-10 0"/>
    <rect fill="#27d4c3" x="2" y="2" width="20" height="16" rx="8"/>
    <path fill="#ffbe19" d="M12 17.5 12.8 19 14.5 19.2 13.2 20.4 13.5 22 12 21.3 10.5 22 10.8 20.4 9.5 19.2 11.2 19Z"/>
    <ellipse cx="12" cy="10.8" rx="8" ry="6" fill="#ffd6ab" stroke="#fff9f0" stroke-width="1.4"/>
    <g fill="#462818"><circle cx="9" cy="10.3" r="1.25"/><circle cx="15" cy="10.3" r="1.25"/></g>
    <g fill="white"><circle cx="8.7" cy="10" r=".43"/><circle cx="14.7" cy="10" r=".43"/></g>
    <g fill="#ff9483"><circle cx="7.4" cy="12.5" r="1"/><circle cx="16.6" cy="12.5" r="1"/></g>
    <path d="M10.5 13q1.5 2 3 0" fill="none" stroke="#9d503d" stroke-linecap="round" stroke-width="1.1"/>`,
  duck:`<path fill="#ffaa13" d="M6 12C1 7 6 1 11 2q6 1 5 8 4 2 7-1 1 13-10 13C2 22 1 15 6 12"/>
    <path fill="#ffd730" d="M6 12C1 7 6 1 11 2q6 1 5 8 4 2 7-1-2 11-11 11C3 20 2 15 6 12"/>
    <path fill="#ff781c" d="M5 8Q-1 7 1 10t7 1z"/>
    <path fill="#ffe975" d="M10 15q2-3 6-2t5-1q-3 8-11 5z"/>
    <circle fill="#332514" cx="8.5" cy="7" r="1.55"/><circle fill="white" cx="8.1" cy="6.6" r=".55"/>`
}
function pictogram(shape:Kind){
  const art=artwork[shape]
  return art?`<svg viewBox="0 0 24 24" width="22" height="22">${art}</svg>`:''
}

function drop(shape:Kind,index:number){
  const hint=dropHint(index)
  return `<button type="button" data-do="${dropActions[index]}" title="${hint}" aria-label="${hint}" class="scene-drop">
    <i class="prop-${shape}" aria-hidden="true">${pictogram(shape)}</i><span>${propName(index)}</span></button>`
}

function slider(id:string,label:string,min:number,max:number,value:number,unit=''){
  return `<div class="light-row"><label for="${id}">${label}</label>
    <input id="${id}" type="range" min="${min}" max="${max}" value="${value}">
    <output id="${id}Value" for="${id}">${value}${unit}</output></div>`
}

export function sunControl(){
  const hint=tr('拖动太阳改变光照方向，点按调光，方向键微调','Drag the sun to move the light. Click for settings or use the arrow keys.')
  return `<div id="lightTrack" hidden>
    <button id="lightHandle" type="button" aria-controls="lightPanel" aria-label="${hint}" title="${hint}">
      ${glyph(Sun)}<span><i>${tr('拖动光源','Drag light')}</i><b></b></span>
    </button>
  </div>`
}

export function sceneTools():string{
  const place=tr('选择物体，点击桌面指定落点','Choose an object and click the table to place it')
  const lights=tr('调节灯光','Adjust lighting')
  const clear=tr('清空投放的物体','Clear added objects')
  return `<div id="sceneTools" class="scene-tools">
    <div class="scene-row" role="group" aria-label="${tr('场景交互','Scene controls')}">
      <span class="scene-label">${tr('点击或拖放','Click or drag')}</span>
      ${propKinds.map(drop).join('')}
      <button type="button" id="placeButton" data-do="place" aria-pressed="false" title="${place}" aria-label="${place}">${icon('Crosshair',18)}</button>
      <button type="button" id="lightsButton" data-do="lights" aria-expanded="false" aria-controls="lightPanel" title="${lights}" aria-label="${lights}">
        ${glyph(Sun)}<span>${tr('灯光','Light')}</span></button>
      <button type="button" id="clearProps" data-do="clear-props" title="${clear}" aria-label="${clear}">
        ${glyph(Trash2)}<span id="propCount">0</span></button>
    </div>
    <section id="lightPanel" aria-label="${lights}" hidden>
      ${slider('power',tr('亮度','Intensity'),35,180,100,'%')}
      ${slider('warmth',tr('冷暖','Warmth'),-100,100,0)}
      ${slider('angle',tr('方向','Angle'),-180,180,0,'°')}
      <div class="light-presets">
        <button type="button" data-do="light-warm">${tr('暖光','Warm')}</button>
        <button type="button" data-do="light-cool">${tr('冷光','Cool')}</button>
        <button type="button" data-do="light-reset">${icon('RotateCcw',14)}${tr('还原','Reset')}</button>
      </div>
    </section>
  </div>`
}
