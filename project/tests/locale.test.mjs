import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

test('English is the default regardless of browser language, explicit Chinese stays available',async t=>{
  const navigator=Object.getOwnPropertyDescriptor(globalThis,'navigator')
  t.after(()=>{
    if(navigator)Object.defineProperty(globalThis,'navigator',navigator)
    else delete globalThis.navigator
    delete globalThis.location
    delete globalThis.document
  })
  globalThis.location=new URL('https://example.org/demo/?task=object-0&seed=123')
  globalThis.document={documentElement:{}}
  for(const language of ['zh-CN','en-US']){
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{language}})
    for(const lang of ['','zh','en']){
      location.search=lang?'?lang='+lang:''
      const {en}=await import('../src/locale.ts?case='+language+lang)
      assert.equal(en,lang!=='zh')
    }
  }
  location.search=''
  const {setLanguage,tr}=await import('../src/locale.ts')
  const {link}=await import('../src/share.ts')
  const session={task:{key:'object-0'},seed:123}
  for(const english of [true,false,true]){
    setLanguage(english)
    assert.equal(document.documentElement.lang,english?'en':'zh-CN')
    assert.equal(tr('中文','English'),english?'English':'中文')
    assert.equal(new URL(link(session)).searchParams.get('lang'),english?'en':'zh')
  }
})

test('initial document and preview use the English title',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8')
  assert.match(html,/<html lang="en">/)
  const title=html.match(/<title>([^<]+)<\/title>/)[1]
  assert.match(title,/A robot brain in [\d.]+ KB/)
  assert.ok(html.includes('property="og:title" content="'+title+'"'))
})
