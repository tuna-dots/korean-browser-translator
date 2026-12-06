// Read-only account use: never refresh or write credentials from a second host.
// Measures old item-complete and new partial-display readiness on the SAME
// inference response, avoiding server variance between before/after calls.
import fs from 'node:fs/promises';
import path from 'node:path';
import {Vault} from '../host/vault.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {VERSION} from '../shared/policy.mjs';
const folder=process.argv[2];if(!folder)throw new Error('Pass the app account directory explicitly.');
const store=new Vault(path.resolve(folder)),snapshot=await store.snapshot(),account=await store.active();
if(!snapshot.connected||!snapshot.planEnabled)throw new Error('The app account is not connected with plan permission.');
if(account.expiresAt<=Date.now()+60000){console.log(JSON.stringify({status:'token_expired',inferenceRequests:0}));process.exit(0);}
const settings={...snapshot.settings,model:'gpt-6-luna',reasoningEffort:'none',targetLanguage:'ko',maxConcurrent:1,requestsPerMinute:6,maxConcurrentUnlimited:false,requestsPerMinuteUnlimited:false};
const vault={active:async()=>account,settings:async()=>settings},auth={token:async()=>account.access_token},scheduler=new Scheduler(settings);
const api=new TranslationAPI(vault,auth,scheduler),report={version:VERSION,date:new Date().toISOString(),model:settings.model,reasoningEffort:'none',targetLanguage:'ko',method:'Synthetic sources; partial vs complete item on the same live response. Not a Whale page measurement.',runs:[]};
const fixtures=[
  ['short-chat',['That last jump was incredible! I thought you were going to miss the platform.']],
  ['long-comment',['I have been watching this channel for three years, and this is easily one of my favorite streams. The new camera angle makes it much easier to see what is happening, especially during the fast sections. Please keep the subtitles enabled for future broadcasts because they really help viewers who are still learning the language. Thanks to everyone who worked on this!']],
  ['mixed-comments',['今日はとても楽しい配信でした。次回も楽しみにしています！','The audio was a little quiet at first, but it sounds much better now. Thanks for fixing it!','I missed the beginning. Does anyone know when the next event starts?']]
];
try{
  await api.context();
  for(const [name,texts]of fixtures){
    let networkAt;const baseFetch=api.fetcher;
    api.fetcher=async(url,options)=>{if(url.endsWith('/responses'))networkAt=performance.now();return baseFetch(url,options);};
    const start=performance.now(),run={name,sourceCharacters:texts.reduce((n,t)=>n+t.length,0),items:texts.length,firstReadableMs:null,firstCompleteItemMs:null};
    const result=await api.translate(texts,{onProgress:(id,item)=>{
      if(id!==0)return;const ms=Math.round(performance.now()-start);
      run.firstReadableMs??=ms;if(!item.partial)run.firstCompleteItemMs??=ms;
    }});
    run.completeResponseMs=Math.round(performance.now()-start);run.localBeforeNetworkMs=Math.round(networkAt-start);run.savedUntilFirstReadableMs=run.firstCompleteItemMs-run.firstReadableMs;run.translations=result.translations;
    report.runs.push(run);console.log(JSON.stringify(run));api.fetcher=baseFetch;
  }
  report.status='passed';
}catch(error){report.status='failed';report.error={code:error.code??'unknown',message:error.code?error.message:'Live verification failed.'};console.log(JSON.stringify(report.error));process.exitCode=1;}
finally{scheduler.pause();await fs.mkdir('.verification',{recursive:true});await fs.writeFile('.verification/latency-'+VERSION+'.json',JSON.stringify(report,null,2)+'\n');}
