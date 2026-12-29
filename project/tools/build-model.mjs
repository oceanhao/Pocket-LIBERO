// Package a new default policy without writing to the stock site or model.
import {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {build} from 'vite'
import {COMPARISON, REFERENCE, matchesPreview, readModel, readReference, release} from './release.mjs'

const root=resolve(import.meta.dirname,'..')
const assets=join(root,'public')
const usage='node tools/build-model.mjs /path/to/model.bin [--out NEW_DIR]'

function checkOutput(path){
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(stat&&(!stat.isDirectory()||readdirSync(path).length))
    throw Error('输出目录必须不存在或为空，拒绝覆盖 '+path)
  // Resolve existing parent links before deciding whether this is a source directory.
  let parent=path
  while(!lstatSync(parent,{throwIfNoEntry:false}))parent=dirname(parent)
  const dest=join(realpathSync(parent),relative(parent,path))
  for(const name of ['public','src','dist']){
    const protectedDir=join(root,name)
    if(dest===protectedDir||dest.startsWith(protectedDir+sep))
      throw Error('请在 '+protectedDir+' 之外选择新的输出目录')
  }
}

async function main(args){
  if(args.length===1&&['-h','--help'].includes(args[0]))return console.log(usage)
  if(!(args.length===1||args.length===3&&args[1]==='--out'&&args[2])||!args[0])
    throw Error('用法 '+usage)
  const {raw,info,manifest}=readModel(args[0],join(assets,'sim/tasks.json'))
  const output=resolve(args[2]??join(root,'../artifacts/models',info.sha.slice(0,12)))
  checkOutput(output)
  const preview=matchesPreview(info.sha)
  const reference=info.sha===REFERENCE.sha256?undefined:readReference(assets)
  if(reference){
    manifest.reference=reference.manifest
    // Keep the evaluated filename stable even on case-insensitive filesystems.
    if(manifest.file.toLowerCase()===reference.manifest.file)
      manifest.file='model-'+info.sha.slice(0,12)+'.bin'
  }
  mkdirSync(dirname(output),{recursive:true})
  const temp=mkdtempSync(join(dirname(output),'.pocket-'))
  const bundle=join(temp,'bundle'),site=join(bundle,'site')
  try{
    // Keep Vite's normal JS build. Copy shared assets without any previous policy.
    await build({root,logLevel:'warn',build:{outDir:site,emptyOutDir:false,copyPublicDir:false}})
    for(const name of readdirSync(assets)){
      if(/\.bin$/i.test(name)||name==='model.json'||name===COMPARISON||name==='preview.jpg'&&!preview)continue
      cpSync(join(assets,name),join(site,name),{recursive:true})
    }
    writeFileSync(join(site,manifest.file),raw,{flag:'wx'})
    if(reference)writeFileSync(join(site,reference.manifest.file),reference.raw,{flag:'wx'})
    writeFileSync(join(site,'model.json'),JSON.stringify(manifest,null,2)+'\n')
    release(site,bundle)
    // Publish all three outputs together. A racing nonempty directory cannot be replaced.
    renameSync(bundle,output)
  }finally{
    rmSync(temp,{recursive:true,force:true})
  }
  console.log(manifest.file,info.parameters+' 参数，'+info.bytes+' 字节\nSHA-256 '+info.sha)
  console.log('已生成 '+output+' 下的 site/、Pocket-LIBERO.html 和 Pocket-LIBERO-site.zip')
}

main(process.argv.slice(2)).catch(error=>{
  console.error('打包失败 · '+error.message)
  process.exitCode=1
})
