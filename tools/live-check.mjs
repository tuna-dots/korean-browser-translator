import fs from 'node:fs/promises';
import path from 'node:path';
import {Vault} from '../host/vault.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {localOCR} from '../host/ocr.mjs';
import {runPowerShell} from '../host/windows.mjs';
import {AppError} from '../shared/policy.mjs';
const chosenModel=process.argv[2];if(chosenModel!=='gpt-6-luna')throw new Error('This verification requires the model explicitly selected by the user.');
const store=new Vault(path.join(process.env.LOCALAPPDATA,'KoreanBrowserTranslator'));const snapshot=await store.snapshot();const account=await store.active();
if(!snapshot.connected||!snapshot.planEnabled)throw new Error('ChatGPT plan permission is not connected.');
let style='default';const settings={...snapshot.settings,model:chosenModel,maxConcurrent:1,requestsPerMinute:6};
const vault={active:async()=>account,settings:async()=>({...settings,style})};
// Never rotate tokens from a second process: the Chrome native host owns renewal.
const auth={token:async()=>{if(account.expiresAt<=Date.now()+60000)throw new AppError('reauthorize','계정 토큰 갱신 후 다시 검증해야 합니다.');return account.access_token;}};
const scheduler=new Scheduler(settings);const api=new TranslationAPI(vault,auth,scheduler);
const report={time:new Date().toISOString(),model:chosenModel,realAccount:true,styles:{},image:null,ocr:null};
try{
  const models=await api.models(true);if(!models.some(m=>m.slug===chosenModel))throw new Error('The chosen model is absent from the account catalog.');
  for(style of ['default','faithful','community']){
    const result=await api.translate(['This stream was amazing. Can\'t wait for the next one!','今日は楽しい配信でした。ありがとうございます！','مرحبا! شكرا على البث المباشر.']);report.styles[style]=result.translations;console.log(JSON.stringify({style,translations:result.translations}));
  }
  style='default';const bytes=await fs.readFile('.verification/ocr-fixture.png');const dataUrl='data:image/png;base64,'+bytes.toString('base64');
  try{report.image=await api.image(dataUrl);console.log(JSON.stringify({image:report.image}));}catch(error){report.image={supported:false,code:error.code,message:error.message};console.log(JSON.stringify({image:report.image}));}
  const {languages}=await runPowerShell('ocr.ps1',{operation:'languages'});const language=languages.find(l=>l.tag==='en-US')?.tag??languages[0]?.tag;
  if(language){const recognized=await localOCR(dataUrl,language,path.resolve('.verification/ocr-temp'));const result=await api.translate([recognized.text]);report.ocr={language,original:recognized.text,translation:result.translations[0]};console.log(JSON.stringify({ocr:report.ocr}));}
  console.log('LIVE_CHECK_COMPLETED');
}finally{scheduler.pause();await fs.mkdir('.verification',{recursive:true});await fs.writeFile('.verification/live-check.json',JSON.stringify(report,null,2)+'\n');}
