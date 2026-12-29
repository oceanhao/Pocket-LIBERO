// Create both the portable static site and a self-contained, double-clickable HTML.
import {existsSync,readdirSync,readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs'
import {join,relative,basename} from 'node:path'
import {zipSync} from 'fflate'
import {MAX_FILE,OFFICIAL_HASH,unpack} from '../src/weights.ts'

export const REFERENCE=Object.freeze({file:'libero_native_64_time.bin',sha256:OFFICIAL_HASH})
export const COMPARISON='browser-comparison.json'

export function checkFilename(file){
  if(typeof file!=='string'||!/^[A-Za-z0-9_.-]+\.bin$/.test(file))
    throw Error('模型文件名仅可使用字母、数字、点、下划线或连字符，且应以 .bin 结尾')
}

// Use the same parser and instruction lookup as the inference worker.
export function readModel(path,tasksPath){
  const file=basename(path)
  checkFilename(file)
  const stat=statSync(path)
  if(!stat.isFile()||stat.size>MAX_FILE)throw Error('请选择不超过 256 KiB 的 L100v1 .bin 文件')
  const raw=readFileSync(path)
  let weights
  try{weights=unpack(raw)}
  catch(error){throw Error('无法读取 L100v1 模型 '+file+' · '+error.message)}
  const tasks=JSON.parse(readFileSync(tasksPath,'utf8'))
  if(!Array.isArray(tasks)||tasks.length!==40||new Set(tasks.map(t=>t.instruction)).size!==40)
    throw Error('sim/tasks.json 必须包含 40 条不同的任务指令')
  const missing=tasks.find(t=>!weights.instructions.includes(t.instruction))
  if(missing)throw Error('模型与 LIBERO 的 40 条指令不匹配，缺少 '+missing.instruction)
  return {raw,info:weights.info,manifest:{file,sha256:weights.info.sha}}
}

export function readReference(root){
  const model=readModel(join(root,REFERENCE.file),join(root,'sim/tasks.json'))
  if(model.info.sha!==OFFICIAL_HASH)throw Error('参考模型文件的 SHA-256 与 92.55% 评测版本不一致')
  return model
}

function validateModels(root,{file,sha256,reference}){
  checkFilename(file)
  const names=[file]
  if(reference!==undefined){
    if(reference?.file!==REFERENCE.file||reference.sha256!==OFFICIAL_HASH)
      throw Error('model.json 参考模型的文件名或 SHA-256 与 92.55% 评测版本不一致')
    if(file.toLowerCase()===reference.file)throw Error('默认模型与参考模型文件名冲突')
    names.push(reference.file)
  }
  const bins=readdirSync(root).filter(name=>/\.bin$/i.test(name))
  if(bins.length!==names.length||names.some(name=>!bins.includes(name)))
    throw Error('站点根目录的 .bin 文件必须与 model.json 逐一对应')
  const {info}=readModel(join(root,file),join(root,'sim/tasks.json'))
  if(sha256!==info.sha)throw Error('model.json 的 SHA-256 与 '+file+' 不一致')
  if(sha256===OFFICIAL_HASH){
    if(reference)throw Error('默认模型已是参考模型，不应重复打包')
  }else{
    if(!reference)throw Error('非参考模型作为默认模型时，model.json 必须列出 reference')
    readReference(root)
  }
  return info
}

// compare_browser.py pairs the raw runs. Recheck the published table against this site.
function readComparison(root,{report,reference,sha256}){
  if(report===undefined)return
  if(report!==COMPARISON||!reference)throw Error('model.json 只能为双模型绑定 '+COMPARISON)
  const raw=readFileSync(join(root,report))
  let data
  try{data=JSON.parse(raw)}catch{throw Error(COMPARISON+' 不是有效的 JSON 文件')}
  const baseline=JSON.parse(readFileSync(join(root,'validation.json')))
  if(data?.reference?.sha256!==reference.sha256||baseline.policy_sha256!==reference.sha256||
     data?.web?.sha256!==sha256)throw Error(COMPARISON+' 的模型 SHA-256 与发布版本不一致')
  const invalid=()=>{throw Error(COMPARISON+' 必须含 40 个任务 × 3 种条件的配对结果及一致的统计')}
  if(data.version!==1||data.seed!==0||data.trials!==40||!Array.isArray(data.tasks)||data.tasks.length!==40)invalid()
  const tasks=JSON.parse(readFileSync(join(root,'sim/tasks.json')))
  const rows=new Map(data.tasks.map(row=>[row?.task,row]))
  if(rows.size!==40||new Set(tasks.map(task=>task.key)).size!==40)invalid()
  const modes=['clean','light','drop']
  const fields=['task','instruction','limit',...modes]
  for(const mode of modes){
    const paired={web_wins:0,web_losses:0,both_success:0,both_failure:0}
    for(const task of tasks){
      const row=rows.get(task.key),pair=row?.[mode]
      if(!pair||row.instruction!==task.instruction||row.limit!==task.limit||
         Object.keys(row).some(key=>!fields.includes(key)))invalid()
      const {reference:ref,web,events}=pair
      if(!Array.isArray(events))invalid()
      for(const run of [ref,web]){
        if(typeof run?.success!=='boolean'||!Number.isInteger(run.steps)||run.steps<1||run.steps>row.limit||
           (!run.success&&run.steps!==row.limit)||!/^[a-f0-9]{64}$/.test(run.action_sha256))invalid()
      }
      if(mode==='clean'){
        const old=baseline.tasks.find(t=>t.task===task.key)
        if(events.length||!old||['success','steps','action_sha256'].some(k=>ref[k]!==old[k]))invalid()
      }else if(events.length!==1||events[0]?.op!==mode||events[0]?.step!==0)invalid()
      if(web.success)paired[ref.success?'both_success':'web_wins']++
      else paired[ref.success?'web_losses':'both_failure']++
    }
    if(data.web[mode]!==paired.both_success+paired.web_wins||
       data.reference[mode]!==paired.both_success+paired.web_losses||
       Object.keys(paired).some(k=>data.paired?.[mode]?.[k]!==paired[k]))invalid()
  }
  return raw
}

// The social card is generated for the current web default, not every candidate.
export function matchesPreview(sha){
  return JSON.parse(readFileSync(new URL('../public/model.json',import.meta.url),'utf8')).sha256===sha
}

function withoutPreview(page){
  return page.replace(/<meta property="og:image"[^>]*>/g,'')
    .replace('name="twitter:card" content="summary_large_image"','name="twitter:card" content="summary"')
}

function metadata(page,info){
  const size=info.bytes<=32000?'32 KB':(info.bytes/1000).toFixed(1)+' KB'
  const description='Try a '+info.parameters.toLocaleString('en-US')+'-parameter policy ('+
    info.bytes.toLocaleString('en-US')+' bytes) on 40 LIBERO tasks in your browser.'
  return page.replace(/<title>.*?<\/title>/,'<title>Pocket LIBERO · Weights in '+size+'</title>')
    .replace(/(<meta property="og:title" content=")[^"]*"/,'$1Pocket LIBERO · Weights in '+size+'"')
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*"/g,'$1'+description+'"')
}

export function release(root,output){
  const read=path=>readFileSync(join(root,path))
  const manifest=JSON.parse(read('model.json'))
  const info=validateModels(root,manifest)
  const comparison=readComparison(root,manifest)
  const b64=path=>read(path).toString('base64')
  const index=read('index.html').toString('utf8')
  const preview=existsSync(join(root,'preview.jpg'))&&matchesPreview(info.sha)
  const cleanIndex=index.replace(/<script id="policies">window\.pocketFiles=[^<]*<\/script>/g,'')
  let page=metadata(cleanIndex,info)
  if(!preview)page=withoutPreview(page)
  // Bind the small policies, verified report and prop layout to one HTML response.
  // A cache or mid-session redeploy cannot mix them with a different build.
  const names=['model.json',manifest.file,'sim/props/index.json']
  if(manifest.reference)names.push(manifest.reference.file)
  const policies=Object.fromEntries(names.map(k=>[k,b64(k)]))
  if(comparison)policies[COMPARISON]=comparison.toString('base64')
  const web=page.replace('</head>',()=>'<script id="policies">window.pocketFiles='+JSON.stringify(policies)+'</script></head>')
  if(web!==index)writeFileSync(join(root,'index.html'),web)
  const entries={},inline={}
  function collect(dir){
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,entry.name)
      if(entry.isDirectory()){collect(path);continue}
      const name=relative(root,path).replaceAll('\\','/')
      if(name==='preview.jpg'&&!preview||name===COMPARISON&&!comparison)continue
      const bytes=name===COMPARISON?comparison:readFileSync(path)
      entries[name]=[new Uint8Array(bytes),{level:/\.(html|css|js|json|svg|txt)$/.test(name)?9:0}]
      if(/^(sim|engine|thumbs)\//.test(name)||name==='mark.svg'||name.endsWith('.bin')||
         name==='licenses/NOTICE.txt'||name==='validation.json'||name==='model.json'||name===COMPARISON)
        inline[name]=bytes.toString('base64')
    }
  }
  collect(root)
  const style=/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/
  const script=/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/
  const css=read(page.match(style)[1]).toString('utf8')
    .replace(/\.\.\/(fonts\/[\w-]+\.woff2)/g,(_,path)=>'data:font/woff2;base64,'+b64(path))
  const js=read(page.match(script)[1]).toString('utf8')
  if(/<\/script/i.test(js))throw Error('A script needs HTML escaping')
  if(!inline['engine/mj332.bin']||!inline['sim/tasks.json']||!inline['licenses/NOTICE.txt'])throw Error('Incomplete distribution')
  page=withoutPreview(page).replace(style,()=>'<style>'+css+'</style>').replace(script,'')
    .replace('href="./mark.svg"','href="data:image/svg+xml;base64,'+inline['mark.svg']+'"')
    .replace('</body>',()=>'<script>window.pocketFiles='+JSON.stringify(inline)+'</script>\n<script type="module">'+js+'</script>\n</body>')
  mkdirSync(output,{recursive:true})
  writeFileSync(join(output,'Pocket-LIBERO.html'),page)
  const bundle=zipSync(entries)
  writeFileSync(join(output,'Pocket-LIBERO-site.zip'),bundle)
  console.log('Single HTML',Buffer.byteLength(page),'bytes. Static ZIP',bundle.length,'bytes.',Object.keys(entries).length,'files.')
}

if(process.argv[1]===import.meta.filename)release(process.argv[2]??'dist',process.argv[3]??'../artifacts')
