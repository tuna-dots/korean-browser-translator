import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
const script=(await build({entryPoints:['extension/content.mjs'],bundle:true,format:'iife',platform:'browser',write:false})).outputFiles[0].text;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu','--no-first-run']});
const output=path.resolve('.verification/browser');await fs.mkdir(output,{recursive:true});
const report={inference:'MOCK ONLY',checks:[]};
try{
  for(const concurrent of [1,2,4]){
    const page=await browser.newPage({viewport:{width:1200,height:950}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html><meta charset="utf-8"><style>body{font:16px Arial;margin:24px}ytd-comment-view-model{display:block;margin:8px;padding:10px;border:1px solid #ddd}</style><body>'+Array.from({length:12},(_,i)=>'<ytd-comment-view-model><div id="content-text">Comment '+i+' is a complete English sentence for translation.</div></ytd-comment-view-model>').join('')+'</body></html>'}));
    await page.goto('https://www.youtube.com/latency-fixture');
    await page.evaluate(concurrent=>{
      const state={settings:{enabled:true,youtube:true,x:true,targetLanguage:'ko',model:'fixture',style:'default',fontSize:16,batchSize:3,maxConcurrent:concurrent,maxQueue:120,showOriginal:true},queue:{paused:false},connected:true,planEnabled:true,hostConnected:true,activeAccount:'a'};
      window.calls=[];window.jobs=new Map();window.messages=[];window.stateListeners=[];
      window.chrome={runtime:{id:'fixture',onMessage:{addListener:fn=>window.messages.push(fn)},sendMessage:async message=>{
        if(message.type==='GET_PUBLIC_STATE')return {ok:true,result:state};
        if(message.type==='CANCEL_TRANSLATION'){window.jobs.get(message.streamId)?.resolve({ok:false,error:{code:'cancelled',message:'cancelled'}});return {ok:true,result:{}};}
        if(message.type==='AUTO_TRANSLATE'){
          window.calls.push(message);return new Promise(resolve=>window.jobs.set(message.streamId,{message,resolve}));
        }
        return{ok:true,result:{}};
      }},storage:{local:{get:async()=>state},onChanged:{addListener:fn=>window.stateListeners.push(fn)}}};
      window.progress=(batch,index,text,partial=false)=>{for(const fn of window.messages)fn({type:'TRANSLATION_PROGRESS',streamId:window.calls[batch].streamId,item:{id:index,text,sourceLanguage:'en',partial}},{id:'fixture'},()=>{});};
      window.finish=batch=>{const message=window.calls[batch];window.jobs.get(message.streamId).resolve({ok:true,result:{translations:message.texts.map(text=>'완료한 한국어 번역: '+text),sourceLanguages:message.texts.map(()=> 'en')}});};
    },concurrent);
    await page.addStyleTag({path:'extension/content.css'});await page.addScriptTag({content:script});
    await page.waitForFunction(expected=>window.calls.length===expected,concurrent);assert.equal(await page.locator('.kbt-output').count(),0);
    if(concurrent>1){await page.evaluate(()=>window.finish(1));await page.waitForTimeout(80);assert.equal(await page.locator('.kbt-output').count(),0);assert.equal(await page.evaluate(()=>window.calls.length),concurrent);}
    await page.evaluate(()=>window.progress(0,0,'지금 앞부분부터 읽을 수 있습니다',true));
    await page.waitForFunction(()=>document.querySelector('.kbt-output[aria-busy="true"]'));assert.equal(await page.locator('.kbt-output').count(),1);
    await page.evaluate(()=>{window.initialOutput=document.querySelector('.kbt-output');window.progress(0,0,'지금 앞부분부터 읽을 수 있습니다. 이어지는 번역입니다.',true);});
    assert.equal(await page.evaluate(()=>window.initialOutput===document.querySelector('.kbt-output')),true);assert.equal(await page.locator('.kbt-language').count(),1);
    if(concurrent===2)await page.screenshot({path:path.join(output,'streaming-partial.png')});
    await page.evaluate(()=>window.finish(0));await page.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>=3);
    if(concurrent>1)assert.equal(await page.locator('.kbt-output').count(),6);
    const shown=await page.locator('.kbt-output').allTextContents();assert.ok(shown[0].includes('Comment 0'));assert.ok(shown[2].includes('Comment 2'));
    assert.equal(await page.locator('.kbt-output[aria-busy="true"]').count(),0);
    if(concurrent===2)await page.screenshot({path:path.join(output,'streaming-complete.png')});
    await page.waitForTimeout(80);const texts=await page.evaluate(()=>window.calls.flatMap(call=>call.texts));assert.equal(new Set(texts).size,texts.length);
    // Restore cancels even completed-but-buffered work; late messages stay hidden.
    await page.evaluate(()=>{for(const fn of window.messages)fn({type:'MANUAL_ACTION',action:'restore'},{id:'fixture'},()=>{});window.progress(0,0,'나중에 도착한 부분입니다',true);});
    await page.waitForTimeout(50);assert.equal(await page.locator('.kbt-output').count(),0);assert.deepEqual(errors,[]);
    report.checks.push({concurrent,parallelRequests:concurrent,partialBeforeCompletion:true,ordered:true,stableOutput:true,noDuplicates:true,restore:true});await page.close();
  }
  console.log(JSON.stringify({status:'PASS',...report},null,2));
  await fs.writeFile(path.join(output,'latency-pipeline.json'),JSON.stringify(report,null,2)+'\n');
}finally{await browser.close();}
