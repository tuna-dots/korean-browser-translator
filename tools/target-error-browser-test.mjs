import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['extension/content.mjs'],bundle:true,format:'iife',write:false});
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1100,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://x.com/**',route=>route.fulfill({contentType:'text/html',body:'<style>body{font:18px Arial;padding:30px}article{padding:15px}</style><article><div data-testid="tweetText" id="bad">Hello there</div></article><article><div data-testid="tweetText" id="good">Thanks for the video</div></article><article><div data-testid="tweetText" id="good2">What a wonderful day</div></article>'}));
  await page.goto('https://x.com/fixture');
  await page.evaluate(()=>{
    window.state={settings:{enabled:true,x:true,model:'test',maxConcurrent:2},connected:true,hostConnected:true,planEnabled:true,activeAccount:'a',queue:{paused:false}};
    window.calls=[];window.listeners=[];window.roots=[];window.fail=true;window.finished=0;
    const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(options){const root=attach.call(this,options);window.roots.push(root);return root;};
    window.chrome={storage:{local:{get:async()=>state},onChanged:{addListener:()=>{}}},runtime:{id:'fixture',onMessage:{addListener:f=>listeners.push(f)},sendMessage:async m=>{
      if(m.type==='GET_PUBLIC_STATE')return{ok:true,result:state};
      if(m.type==='CANCEL_TRANSLATION')return{ok:true,result:{cancelled:true}};
      calls.push(m);const values=m.texts.map(t=>t.startsWith('Hello')&&window.fail?'你好':'번역된 글: '+t);
      for(let i=0;i<values.length;i++)for(const f of listeners)f({type:'TRANSLATION_PROGRESS',streamId:m.streamId,item:{id:i,text:values[i],sourceLanguage:'en'}},{id:'fixture'},()=>{});
      await new Promise(r=>setTimeout(r,80));window.finished++;
      const failedIndices=m.texts.flatMap((t,i)=>t.startsWith('Hello')&&window.fail?[i]:[]);
      if(failedIndices.length)return{ok:false,error:{code:'target_language',message:'한국어 번역을 받지 못했습니다.',sourcePreview:m.texts[failedIndices[0]],failedIndices,partialTranslations:values.flatMap((text,index)=>failedIndices.includes(index)?[]:[{index,text,sourceLanguage:'en'}]),retryToken:'retry'}};
      return{ok:true,result:{translations:values,sourceLanguages:values.map(()=>'en')}};
    }}};
  });
  await page.addStyleTag({path:'extension/content.css'});await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.waitForFunction(()=>window.finished===1&&document.querySelectorAll('.kbt-output').length===2&&window.roots.some(r=>r.host.isConnected&&r.querySelector('.retry')));
  assert.equal(await page.locator('#bad').getAttribute('class'),null);
  assert.ok(await page.evaluate(()=>window.roots.find(r=>r.host.isConnected).querySelector('.body').textContent.includes('해당 원문: Hello there')));
  await fs.mkdir('.verification/browser',{recursive:true});await page.screenshot({path:'.verification/browser/target-language-partial.png'});
  await page.evaluate(()=>window.roots.find(r=>r.host.isConnected).querySelector('header button').click());
  const append=async(text,id)=>page.evaluate(({text,id})=>{const row=document.createElement('article');const el=document.createElement('div');el.dataset.testid='tweetText';el.id=id;el.textContent=text;row.append(el);document.body.append(row);},{text,id});
  await append('Another valid post','later');await page.waitForFunction(()=>window.finished===2&&document.querySelector('#later').classList.contains('kbt-source'));
  await append('Hello again','bad2');await page.waitForFunction(()=>window.finished===3);await page.waitForTimeout(200);
  assert.equal(await page.locator('[data-kbt-output="panel"]').count(),0,'same warning stays dismissed after an intervening success');
  assert.equal(await page.locator('.kbt-output').count(),3);assert.equal(await page.evaluate(()=>window.calls.length),3);
  // Exercise the retained retry handler; successful neighbours must not be sent again.
  await page.evaluate(()=>{window.fail=false;window.roots.find(r=>r.querySelector('.retry')).querySelector('.retry').click();});
  await page.waitForFunction(()=>document.querySelectorAll('.kbt-output').length===5);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.type==='RETRY_TRANSLATION').flatMap(c=>c.texts)),['Hello there','Hello again']);
  assert.deepEqual(errors,[]);console.log('X partial failures: valid neighbours retained, original shown, repeat notice suppressed, only failed visible posts retried.');
}finally{await browser.close();}
