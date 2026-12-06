import {chromium} from 'playwright-core';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const result=await build({stdin:{contents:"import {TranslationActivity,mountActivity} from './extension/activity.mjs';window.activity=new TranslationActivity();window.indicator=mountActivity(document,activity,()=>activity.retryAll());window.retryCount=0;",resolveDir:process.cwd()},bundle:true,write:false,format:'iife'});
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:900,height:600}});await page.setContent('<body style="background:#131313;color:#fff;font:20px sans-serif;padding:40px">번역 상태 표시 확인</body>');await page.addScriptTag({content:result.outputFiles[0].text});
 const state=async type=>page.evaluate(type=>{activity.accept({type,id:'test'});indicator.render();const badge=indicator.host.shadowRoot.querySelector('.badge');return {state:badge.dataset.state,hidden:badge.hidden,animation:getComputedStyle(badge.querySelector('.ring')).animationPlayState};},type);
 assert.equal((await state('start')).animation,'paused');assert.equal((await state('sent')).state,'waiting');assert.equal((await state('receiving')).animation,'running');
 await fs.mkdir('.verification/activity',{recursive:true});await page.screenshot({path:'.verification/activity/working.png'});
 await page.waitForTimeout(2100);assert.equal((await state('unknown')).animation,'paused');await page.screenshot({path:'.verification/activity/waiting.png'});
 assert.equal((await state('receiving')).animation,'running');assert.equal((await state('error')).animation,'paused');
 await page.evaluate(()=>activity.offerRetry(async()=>{window.retryCount++;await new Promise(r=>setTimeout(r,100));}));await page.locator('[data-kbt-output=activity]').locator('button').click();await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.retryCount),1);
 await state('start');assert.equal((await state('finish')).hidden,true);
 console.log('PASS: queued, sent, receiving, silence, resumed, error, finished; isolated browser fixture only');
}finally{await browser.close();}
