// Run from project/ in the public GitHub Pages bundle. No git or network operations.
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,unlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,dirname,join,resolve,sep} from 'node:path'
import {unzipSync} from 'fflate'
import {build} from 'vite'
import {checkFilename,COMPARISON,REFERENCE,release} from './release.mjs'

const project=realpathSync(join(import.meta.dirname,'..')),repo=dirname(project)
const source=join(project,'public')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const usage='cd project && node tools/sync-pages.mjs [candidate.bin]'

// Check every parent too. Never traverse a link or replace a special file.
function existing(root,name){
  let path=root
  for(const part of name.split('/')){
    if(!/^[\w.-]+$/.test(part)||part==='.'||part==='..')throw Error('Unsafe path: '+name)
    path=join(path,part)
    const st=lstatSync(path,{throwIfNoEntry:false})
    if(!st)return
    if(path===join(root,name)?!st.isFile():!st.isDirectory())throw Error('Unsafe target: '+path)
  }
  return readFileSync(path)
}

function inventory(read){
  const manifest=JSON.parse(Buffer.from(read('model.json')))
  const files=new Set(['model.json'])
  for(const model of manifest.reference?[manifest,manifest.reference]:[manifest]){
    checkFilename(model.file)
    if(hash(read(model.file))!==model.sha256)throw Error('SHA-256 mismatch: '+model.file)
    files.add(model.file)
  }
  if(manifest.report!==undefined){
    if(manifest.report!==COMPARISON)throw Error('Unexpected report path')
    files.add(COMPARISON)
  }
  return files
}

const shared=/^(?:mark\.svg|validation\.json|engine\/(?:mj332|model|scalar)\.bin|fonts\/[\w-]+\.woff2|licenses\/[\w-]+\.txt|thumbs\/(?:object|goal|spatial|10)-\d\.webp|sim\/(?:props\/)?[\w-]+\.(?:scene|json|mesh|mjb|webp))$/
const bundles=html=>new Set(Array.from(html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+-[\w-]{8,}\.(?:js|css))"/g),m=>m[1]))

function replace(path,data){
  if(!data)return unlinkSync(path)
  mkdirSync(dirname(path),{recursive:true})
  const tmp=path+'.'+randomUUID()
  writeFileSync(tmp,data,{flag:'wx'})
  try{renameSync(tmp,path)}catch(e){unlinkSync(tmp);throw e}
}

async function main(args){
  if(args.length===1&&['--help','-h'].includes(args[0]))return console.log(usage)
  if(args.length>1||basename(project)!=='project'||realpathSync('.')!==project||
     !existing(repo,'.nojekyll')||!lstatSync(source).isDirectory())throw Error(usage)
  const html=existing(repo,'index.html')?.toString()
  if(!html?.includes('Pocket LIBERO'))throw Error('Missing Pocket LIBERO site')
  const live=inventory(name=>existing(repo,name)),local=inventory(name=>existing(source,name))
  live.add('index.html')
  for(const name of bundles(html))live.add(name)
  if(html.includes('property="og:image"'))live.add('preview.jpg')
  if(existing(source,'preview.jpg'))local.add('preview.jpg')
  const temp=realpathSync(tmpdir())
  if(temp===repo||temp.startsWith(repo+sep))throw Error('Choose a temporary directory outside the repository')
  const dir=mkdtempSync(join(temp,'pocket-build-')),site=join(dir,'site')
  try{
    if(args.length){
      let candidate=resolve(args[0])
      checkFilename(basename(candidate))
      if(hash(readFileSync(candidate))===REFERENCE.sha256)candidate=join(source,REFERENCE.file)
      execFileSync(process.execPath,['tools/build-model.mjs',candidate,'--out',join(dir,'out')],{stdio:'inherit'})
    }else{
      await build({root:project,logLevel:'warn',build:{outDir:site,emptyOutDir:false}})
      release(site,dir)
    }
    const zip=unzipSync(readFileSync(join(args.length?join(dir,'out'):dir,'Pocket-LIBERO-site.zip')))
    const next=inventory(name=>zip[name])
    const assets=bundles(Buffer.from(zip['index.html']).toString())
    if(zip['preview.jpg'])next.add('preview.jpg')
    const plans=[]
    for(const [root,owned] of [[source,local],[repo,live]]){
      const names=new Set(next)
      if(root===repo){
        for(const name of Object.keys(zip))if(shared.test(name)||assets.has(name))names.add(name)
        names.add('index.html')
      }
      for(const name of new Set([...names,...owned])){
        const before=existing(root,name),after=names.has(name)?zip[name]:undefined
        if(before&&after&&before.equals(after)||!before&&!after)continue
        if(before&&!owned.has(name)&&!shared.test(name))throw Error('File already exists: '+join(root,name))
        plans.push({path:join(root,name),backup:root===repo?name:'project/public/'+name,before,after})
      }
    }
    if(!plans.length)return console.log('Pages is up to date.')
    const backup=mkdtempSync(join(temp,'pocket-backup-'))
    console.log('Backup:',backup)
    for(const item of plans)if(item.before)replace(join(backup,item.backup),item.before)
    const done=[]
    try{
      for(const item of plans){
        replace(item.path,item.after)
        done.push(item)
      }
    }catch(e){
      for(const item of done.reverse())replace(item.path,item.before)
      throw e
    }
    console.log('Updated project/public and Pages. Review the changes before committing.')
  }finally{rmSync(dir,{recursive:true,force:true})}
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1})
