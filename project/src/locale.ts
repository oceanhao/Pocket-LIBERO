import type {Task} from './types.ts'

const terms=[
  '字母汤罐头','奶油奶酪','沙拉酱','烧烤酱','番茄酱','番茄汁罐头','黄油','牛奶','巧克力布丁','橙汁'
]
const placements=[
  '盘子和烤盅之间的','烤盅旁边的','桌子中央的','饼干盒上的','木柜上层抽屉里的',
  '烤盅上的','饼干盒旁的','炉灶上的','盘子旁边的','木柜上的'
]
const titles:Record<string,string[]>={
  object:terms.map(x=>'把'+x+'放进篮子'),
  spatial:placements.map(x=>'把'+x+'黑碗放到盘子上'),
  goal:[
    '打开柜子中间的抽屉','把碗放到炉灶上','把酒瓶放到柜顶','打开最上层抽屉，把碗放进去',
    '把碗放到柜顶','把盘子推到炉灶前面','把奶油奶酪放进碗里','打开炉灶','把碗放到盘子上','把酒瓶放到酒架上'
  ],
  '10':[
    '把字母汤罐头和番茄汁罐头都放进篮子','把奶油奶酪盒和黄油都放进篮子','打开炉灶，把摩卡壶放上去',
    '把黑碗放进最下层抽屉并关好','把白杯放到左盘，黄白杯放到右盘','把书放进收纳架的后格',
    '白杯放到盘上，巧克力布丁放到盘子右边','把字母汤罐头和奶油奶酪盒都放进篮子',
    '把两把摩卡壶放到炉灶上','把黄白杯放进微波炉，关上炉门'
  ]
}
export const suites=['object','spatial','goal','10']
export const suiteName=(key:string)=>({object:'Object',goal:'Goal','10':'Long',spatial:'Spatial'})[key.split('-')[0]]!
export const number=(i:number)=>String(i).padStart(2,'0')
export const ordinal=(t:Task)=>number(+t.key.split('-')[1]+1)
export function chinese(t:Task){
  const [s,n]=t.key.split('-')
  return titles[s][+n]
}
export const english=(t:Task)=>t.instruction[0].toUpperCase()+t.instruction.slice(1)+'.'

export const params=new URLSearchParams(location.search)
export let en=params.get('lang')!=='zh'
export function setLanguage(english:boolean){
  en=english
  document.documentElement.lang=en?'en':'zh-CN'
}
export const tr=(zh:string,english:string)=>en?english:zh
export const title=(t:Task)=>tr(chinese(t),english(t))
export const format=(x:number)=>x.toLocaleString('en-US')
