import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {unzipSync} from 'fflate'
import {HEAD, MAX_FILE, OFFICIAL_HASH, unpack} from '../src/weights.ts'
import {repack} from '../src/weight-edit.ts'
import {checkFilename, readModel, release} from '../tools/release.mjs'

const reference={file:'libero_native_64_time.bin',sha256:OFFICIAL_HASH}
const comparison='browser-comparison.json'
const official=join('public',reference.file)
const tasks='public/sim/tasks.json'
const raw=readFileSync(official)
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const rootModels=names=>names.filter(name=>!name.includes('/')&&name.endsWith('.bin')).sort()
const run=(file,out)=>spawnSync(process.execPath,['tools/build-model.mjs',file,'--out',out],{encoding:'utf8'})

function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'pocket-package-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('the stock package identifies both its own default and the evaluated reference',()=>{
  const {file,sha256,reference:ref}=json('public/model.json')
  assert.deepEqual(readModel(join('public',file),tasks).manifest,{file,sha256})
  assert.deepEqual(readModel(official,tasks).manifest,reference)
  assert.deepEqual(ref,sha256===OFFICIAL_HASH?undefined:reference)
  assert.equal(json('public/validation.json').policy_sha256,OFFICIAL_HASH)
})

test('reject unsafe names, damaged bytes, unsupported sizes and missing instructions before building',t=>{
  const dir=temp(t),file=join(dir,'invalid.bin')
  for(const name of ['../old.bin','foo\\bar.bin','weights.bin?x','a b.bin','a.bin.js','.bin',null])
    assert.throws(()=>checkFilename(name),/文件名/)
  const broken=Buffer.from(raw)
  broken[broken.length-1]^=1
  writeFileSync(file,broken)
  const failure=run(file,join(dir,'out'))
  assert.notEqual(failure.status,0)
  assert.match(failure.stderr,/SHA-256/)
  assert.deepEqual(readdirSync(dir),['invalid.bin'])
  writeFileSync(file,Buffer.alloc(MAX_FILE+1))
  assert.throws(()=>readModel(file,tasks),/256 KiB/)
  const altered=json(tasks)
  altered[0].instruction='pick up the missing mug'
  const list=join(dir,'tasks.json')
  writeFileSync(list,JSON.stringify(altered))
  assert.throws(()=>readModel(official,list),/missing mug/)
})

function checkBundle(output,manifest,expected){
  const site=join(output,'site')
  const names=Object.keys(expected).sort()
  assert.deepEqual(rootModels(readdirSync(site)),names)
  assert.deepEqual(json(join(site,'model.json')),manifest)
  assert.deepEqual(readFileSync(join(site,'validation.json')),readFileSync('public/validation.json'))
  const zip=unzipSync(readFileSync(join(output,'Pocket-LIBERO-site.zip')))
  assert.deepEqual(rootModels(Object.keys(zip)),names)
  assert.deepEqual(JSON.parse(Buffer.from(zip['model.json'])),manifest)
  const page=readFileSync(join(output,'Pocket-LIBERO.html'),'utf8')
  const inline=JSON.parse(page.split('window.pocketFiles=')[1].split('</script>')[0])
  assert.deepEqual(rootModels(Object.keys(inline)),names)
  assert.deepEqual(JSON.parse(Buffer.from(inline['model.json'],'base64')),manifest)
  if(manifest.report){
    const report=readFileSync(join(site,comparison))
    assert.deepEqual(Buffer.from(zip[comparison]),report)
    assert.deepEqual(Buffer.from(inline[comparison],'base64'),report)
  }else{
    assert.equal(zip[comparison],undefined)
    assert.equal(inline[comparison],undefined)
  }
  for(const [name,bytes] of Object.entries(expected)){
    assert.deepEqual(readFileSync(join(site,name)),bytes)
    assert.deepEqual(Buffer.from(zip[name]),bytes)
    assert.deepEqual(Buffer.from(inline[name],'base64'),bytes)
  }
  const {info}=unpack(expected[manifest.file])
  const size=info.bytes<=32000?'32 KB':(info.bytes/1000).toFixed(1)+' KB'
  const head=readFileSync(join(site,'index.html'),'utf8').split('</head>')[0]
  assert.equal(Buffer.from(zip['index.html']).toString().split('</head>')[0],head)
  const embedded=JSON.parse(head.split('<script id="policies">window.pocketFiles=')[1].split('</script>')[0])
  assert.deepEqual(JSON.parse(Buffer.from(embedded['model.json'],'base64')),manifest)
  assert.deepEqual(rootModels(Object.keys(embedded)),names)
  const props='sim/props/index.json'
  assert.deepEqual(Buffer.from(embedded[props],'base64'),readFileSync(join(site,props)))
  if(manifest.report)assert.deepEqual(Buffer.from(embedded[comparison],'base64'),readFileSync(join(site,comparison)))
  else assert.equal(embedded[comparison],undefined)
  for(const [name,bytes] of Object.entries(expected))assert.deepEqual(Buffer.from(embedded[name],'base64'),bytes)
  assert.equal(page.split('window.pocketFiles=').length,2)
  for(const header of [head,page.split('</head>')[0]]){
    assert.match(header,/<html lang="en">/)
    assert.ok(header.includes('<title>Pocket LIBERO · Weights in '+size+'</title>'))
    assert.ok(header.includes('Weights in '+size))
    assert.ok(header.includes(info.bytes.toLocaleString('en-US')+' bytes'))
  }
  if(manifest.sha256===json('public/model.json').sha256&&existsSync('public/preview.jpg')){
    assert.deepEqual(Buffer.from(zip['preview.jpg']),readFileSync('public/preview.jpg'))
    assert.match(head,/og:image/)
  }else{
    assert.ok(!zip['preview.jpg'])
    assert.doesNotMatch(head,/og:image|preview\.jpg|summary_large_image/)
  }
}

test('choosing the reference as default includes only one policy',t=>{
  const output=join(temp(t),'bundle')
  const result=run(official,output)
  assert.equal(result.status,0,result.stderr)
  checkBundle(output,reference,{[reference.file]:raw})
  const site=join(output,'site')
  assert.ok(!readdirSync(site).includes(comparison))
  writeFileSync(join(site,'model.json'),JSON.stringify({...reference,report:comparison}))
  assert.throws(()=>release(site,output),/双模型/)
})

// Test-only pairs in the temporary site. Both sides repeat the known clean outcome.
function comparisonFixture(sha256){
  const {tasks,successes}=json('public/validation.json')
  const counts={clean:successes,light:successes,drop:successes}
  const paired={web_wins:0,web_losses:0,both_success:successes,both_failure:40-successes}
  return {version:1,seed:0,trials:40,scope:'Unit test only',
    reference:{sha256:OFFICIAL_HASH,...counts},web:{sha256,...counts},
    paired:{clean:paired,light:paired,drop:paired},
    tasks:tasks.map(({task,instruction,limit,success,steps,action_sha256})=>{
      const run={success,steps,action_sha256}
      const pair=events=>({events,reference:run,web:run})
      return {task,instruction,limit,clean:pair([]),
        light:pair([{op:'light',step:0,power:1.1,warmth:.9,angle:-58}]),
        drop:pair([{op:'drop',step:0,slot:0,x:.11,y:.22,z:.33}])}
    })}
}

test('custom build keeps both policies even when their filenames collide',async t=>{
  const dir=temp(t),output=join(dir,'bundle'),site=join(output,'site')
  const file=join(dir,reference.file)
  const key=HEAD+'output_proj.weight'
  const codes=unpack(raw).layers.get(key).codes.fill(0)
  const edited=Buffer.from(repack(raw,new Map([[key,codes]])))
  const {info}=unpack(edited)
  const name='model-'+info.sha.slice(0,12)+'.bin'
  const manifest={file:name,sha256:info.sha,reference}
  assert.notEqual(info.sha,OFFICIAL_HASH)
  writeFileSync(file,edited)
  mkdirSync(output)
  const result=run(file,output)
  assert.equal(result.status,0,result.stderr)
  checkBundle(output,manifest,{[name]:edited,[reference.file]:raw})
  assert.match(run(file,output).stderr,/拒绝覆盖/)
  const update=changes=>writeFileSync(join(site,'model.json'),JSON.stringify({...manifest,...changes}))
  await t.test('only a bound, matching 40×3 comparison enters the HTML and ZIP',()=>{
    const path=join(site,comparison)
    assert.ok(!readdirSync(site).includes(comparison))
    const write=data=>writeFileSync(path,JSON.stringify(data))
    write(comparisonFixture(info.sha))
    release(site,output)
    checkBundle(output,manifest,{[name]:edited,[reference.file]:raw})
    update({report:'../browser-comparison.json'})
    assert.throws(()=>release(site,output),/browser-comparison/)
    update({report:comparison})
    release(site,output)
    checkBundle(output,{...manifest,report:comparison},{[name]:edited,[reference.file]:raw})
    for(const corrupt of [
      data=>data.reference.sha256=info.sha,
      data=>data.web.sha256=OFFICIAL_HASH,
      data=>data.tasks.pop(),
      data=>data.tasks[1]=data.tasks[0],
      data=>delete data.tasks[0].drop,
      data=>data.tasks[0].extra=data.tasks[0].drop,
      data=>delete data.tasks[1].light.web,
      data=>data.web.clean++,
      data=>data.paired.drop.web_losses++,
    ]){
      const report=comparisonFixture(info.sha)
      corrupt(report)
      write(report)
      assert.throws(()=>release(site,output),/browser-comparison/)
    }
    writeFileSync(path,'{')
    assert.throws(()=>release(site,output),/browser-comparison.*JSON/)
    rmSync(path)
    assert.throws(()=>release(site,output),/browser-comparison/)
  })
  update({sha256:OFFICIAL_HASH})
  assert.throws(()=>release(site,output),/SHA-256/)
  writeFileSync(join(site,name),raw)
  assert.throws(()=>release(site,output),/不应重复打包/)
  writeFileSync(join(site,name),edited)
  update({file:reference.file})
  assert.throws(()=>release(site,output),/文件名冲突/)
  update({reference:{...reference,sha256:info.sha}})
  assert.throws(()=>release(site,output),/参考模型.*SHA-256/)
  update({reference:{...reference,file:'../candidate.bin'}})
  assert.throws(()=>release(site,output),/参考模型/)
  update({})
  writeFileSync(join(site,reference.file),edited)
  assert.throws(()=>release(site,output),/参考模型文件.*SHA-256/)
  writeFileSync(join(site,reference.file),raw)
  writeFileSync(join(site,'stale.bin'),raw)
  assert.throws(()=>release(site,output),/逐一对应/)
  rmSync(join(site,'stale.bin'))
  rmSync(join(site,reference.file))
  assert.throws(()=>release(site,output),/逐一对应/)
  update({reference:undefined})
  assert.throws(()=>release(site,output),/必须列出 reference/)
  assert.deepEqual(readFileSync(official),raw)
  assert.deepEqual(readFileSync(file),edited)
})
