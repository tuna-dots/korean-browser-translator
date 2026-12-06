import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Vault} from '../host/vault.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {localOCR} from '../host/ocr.mjs';
const model=process.argv[2];assert.equal(model,'gpt-6-luna');
const store=new Vault(path.join(process.env.LOCALAPPDATA,'KoreanBrowserTranslator'));const snapshot=await store.snapshot();const account=await store.active();assert.equal(snapshot.connected&&snapshot.planEnabled,true);assert.equal(snapshot.settings.model,model);
const settings={...snapshot.settings,maxConcurrent:1,requestsPerMinute:6};const scheduler=new Scheduler(settings);
const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=>{if(account.expiresAt<=Date.now()+60000)throw new Error('Existing token needs renewal by the Chrome native host.');return account.access_token;}},scheduler);
const report={time:new Date().toISOString(),model};
try{
  const started=performance.now();const previews=[];const texts=await api.translate(['A wonderful day!','楽しい配信です！','Merci pour cette vidéo !'],{onProgress:(id,item)=>previews.push({id,milliseconds:Math.round(performance.now()-started),text:item.text})});report.progress={previews,totalMilliseconds:Math.round(performance.now()-started)};assert.equal(previews.length,3);assert.deepEqual(texts.sourceLanguages,['en','ja','fr']);report.texts=texts;
  const dataUrl='data:image/png;base64,'+(await fs.readFile('.verification/ocr-fixture.png')).toString('base64');const image=await api.image(dataUrl,true);assert.equal(image.sourceLanguage,'en');assert.ok(image.regions.length>0);report.image=image;
  const ocr=await localOCR(dataUrl,settings.ocrLanguage,path.resolve('.verification/ocr-temp'));assert.ok(ocr.regions.length>0);report.ocr={text:ocr.text,language:ocr.language,regions:ocr.regions};
  console.log(JSON.stringify(report,null,2));console.log('LIVE_TYPESET_CHECK_COMPLETED');
}finally{scheduler.pause();await fs.writeFile('.verification/live-typeset-check.json',JSON.stringify(report,null,2)+'\n');}
