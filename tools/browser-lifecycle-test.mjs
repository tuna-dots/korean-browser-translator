import assert from 'node:assert/strict';
import path from 'node:path';
import {chromium} from 'playwright-core';
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu','--no-first-run']});
try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html><style>ytd-comment-view-model{display:block;margin:16px}</style><body><ytd-comment-view-model><div id="content-text">Initial comment</div></ytd-comment-view-model></body></html>'}));
  await page.goto('https://www.youtube.com/lifecycle-fixture');
  await page.evaluate(()=>{
    window.calls=[];window.state={settings:{enabled:true,youtube:true,model:'m'},queue:{paused:false},connected:true,planEnabled:true,hostConnected:true,activeAccount:'a'};
    window.chrome={storage:{onChanged:{addListener:()=>{}},local:{get:async()=>window.state}},runtime:{id:'fixture',onMessage:{addListener:()=>{}},sendMessage:async message=>{
      window.calls.push(message);if(message.type==='GET_PUBLIC_STATE'){if(window.holdRestore)await new Promise(resolve=>window.releaseRestore=resolve);return{ok:true,result:window.state};}
      if(message.type==='AUTO_TRANSLATE')return{ok:true,result:{translations:message.texts.map(text=>'번역된 댓글: '+text),sourceLanguages:message.texts.map(()=> 'en')}};
      return{ok:true,result:{cancelled:true}};
    }}};
  });
  await page.addScriptTag({path:path.resolve('dist/한국어 번역기/extension/content.js')});
  await page.waitForFunction(()=>document.querySelector('.kbt-output'));
  for(let cycle=0;cycle<2;cycle++){
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
    await page.waitForTimeout(80);
    await page.evaluate(()=>{window.holdRestore=true;window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
    await page.waitForTimeout(80);
    await page.evaluate(index=>{const row=document.createElement('ytd-comment-view-model');row.id='restored-'+index;row.innerHTML='<div id="content-text">New comment after returning '+index+'</div>';document.body.append(row);},cycle);
    await page.waitForTimeout(180);assert.equal(await page.locator('#restored-'+cycle+' .kbt-output').count(),0);
    await page.evaluate(()=>{window.holdRestore=false;window.releaseRestore();});
    await page.waitForFunction(index=>document.querySelector('#restored-'+index+' .kbt-output'),cycle,{timeout:1500});
  }
  assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.type==='GET_PUBLIC_STATE').length),3);
  assert.deepEqual(errors,[]);console.log('BROWSER_LIFECYCLE_PASS: initial startup and two back/forward-cache restoration cycles resume dynamic translation; mock inference only.');
}finally{await browser.close();}
