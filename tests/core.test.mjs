import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { Window } from 'happy-dom';
import { needsTranslation, validateTexts, validateSettings, DEFAULTS, AppError } from '../shared/policy.mjs';
import { FrameDecoder, encodeFrame } from '../host/protocol.mjs';
import { makeTransaction, consumeCallback, verifyIdentity } from '../host/auth.mjs';
import { completeResponse, parseTranslations, parseTranslationItems, TranslationAPI } from '../host/api.mjs';
import {languageInfo,sourceLanguage} from '../shared/languages.mjs';
import {validateRegions} from '../shared/regions.mjs';
import { Scheduler } from '../host/scheduler.mjs';
import { TranslationDOM } from '../extension/dom.mjs';
import { Service } from '../host/service.mjs';
import { protect, unprotect, runPowerShell } from '../host/windows.mjs';
const tick=()=>new Promise(r=>setTimeout(r,10));
function sse(events,chunkSize=7){const raw=Buffer.from(events.map(e=>`data: ${JSON.stringify(e)}\r\n\r\n`).join(''));return new Response(new ReadableStream({start(controller){for(let i=0;i<raw.length;i+=chunkSize)controller.enqueue(raw.subarray(i,i+chunkSize));controller.close();}}));}
test('Korean with incidental English, emoji and URLs skip; foreign sentences and substantive mixed text translate',()=>{
  for(const value of ['안녕하세요!','ㅋㅋㅋㅋ','1234 🎉','https://example.com @tester'])assert.equal(needsTranslation(value),false);
  for(const value of ['Hello','今日は楽しい','مرحبا','Привет','오늘 I really enjoyed this!','สวัสดี'])assert.equal(needsTranslation(value),true);
  assert.throws(()=>validateTexts(['a'.repeat(6001)]));assert.throws(()=>validateTexts(Array(25).fill('x')));
  assert.throws(()=>validateSettings({model:{}}));assert.throws(()=>validateSettings({style:'not-a-style'}));assert.throws(()=>validateSettings({maxConcurrent:20}));
});
test('native frames handle Unicode, fragmented input and multiple messages; oversized frames rejected',()=>{
  const messages=[];const decoder=new FrameDecoder(m=>messages.push(m));const frames=Buffer.concat([encodeFrame({id:'one',text:'안녕하세요🙂'}),encodeFrame({id:'two'})]);for(const byte of frames)decoder.push(Buffer.from([byte]));assert.deepEqual(messages,[{id:'one',text:'안녕하세요🙂'},{id:'two'}]);const bad=Buffer.alloc(4);bad.writeUInt32LE(100000000);assert.throws(()=>decoder.push(bad));
});
test('OAuth rejects missing state, expired/reused transactions and a changed issued client',()=>{
  const tx=makeTransaction();assert.equal(tx.challenge.length,43);assert.throws(()=>consumeCallback(new URL('http://127.0.0.1/auth/callback?code=x&client_id=oaiapp_test'),tx));
  const url=new URL(`http://127.0.0.1/auth/callback?state=${tx.state}&code=x&client_id=oaiapp_test`);assert.deepEqual(consumeCallback(url,tx),{code:'x',clientId:'oaiapp_test'});assert.throws(()=>consumeCallback(url,tx));
  const another=makeTransaction();url.searchParams.set('state',another.state);assert.throws(()=>consumeCallback(url,another,{client_id:'oaiapp_other'}));
  const expired=makeTransaction();expired.expires=0;url.searchParams.set('state',expired.state);assert.throws(()=>consumeCallback(url,expired));
});
test('OIDC verifies signature, issuer, audience, expiry, nonce and saved identity',async()=>{
  const keys=generateKeyPairSync('rsa',{modulusLength:2048});const privateKey=keys.privateKey;const publicKey=keys.publicKey;
  const sign=(claims={})=>new SignJWT({sub:'user1',nonce:'nonce',...claims}).setProtectedHeader({alg:'RS256'}).setIssuer('https://auth.openai.com').setAudience('oaiapp_test').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const valid=await sign();assert.equal((await verifyIdentity(valid,publicKey,'oaiapp_test','nonce')).sub,'user1');
  await assert.rejects(()=>verifyIdentity(valid,publicKey,'other','nonce'));await assert.rejects(()=>verifyIdentity(valid,publicKey,'oaiapp_test','other'));await assert.rejects(()=>verifyIdentity(valid,publicKey,'oaiapp_test','nonce',{subject:'different'}));
  const wrong=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey;await assert.rejects(()=>verifyIdentity(valid,wrong,'oaiapp_test','nonce'));
  const expired=await new SignJWT({sub:'user1',nonce:'nonce'}).setProtectedHeader({alg:'RS256'}).setIssuer('https://auth.openai.com').setAudience('oaiapp_test').setIssuedAt().setExpirationTime(1).sign(privateKey);await assert.rejects(()=>verifyIdentity(expired,publicKey,'oaiapp_test','nonce'));
});
test('SSE only accepts completed inference and handles split CRLF, UTF-8 and late subscription failures',async()=>{
  const result=await completeResponse(sse([{type:'response.output_text.delta',delta:'한국어🙂'},{type:'response.completed',response:{status:'completed'}}],1));assert.equal(result,'한국어🙂');
  await assert.rejects(()=>completeResponse(sse([{type:'response.output_text.delta',delta:'partial'}])),{code:'stream_interrupted'});
  await assert.rejects(()=>completeResponse(sse([{type:'response.output_text.delta',delta:'partial'},{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}])),{code:'subscription_sharing_usage_limit_exceeded'});
  await assert.rejects(()=>completeResponse(sse([{type:'response.incomplete'}])),{code:'response_incomplete'});
  assert.deepEqual(parseTranslations('{"translations":[{"id":1,"text":"나"},{"id":0,"text":"가"}]}',2),['가','나']);assert.throws(()=>parseTranslations('{"translations":[{"id":0,"text":"가"},{"id":0,"text":"나"}]}',2));
});
test('scheduler enforces concurrent/rate/queue bounds, cancels running jobs and preserves rate on resume',async()=>{
  const scheduler=new Scheduler({...DEFAULTS,maxConcurrent:1,requestsPerMinute:1,maxQueue:12});let release;
  const first=scheduler.enqueue(()=>new Promise(resolve=>{release=resolve;}));await tick();assert.equal(scheduler.status().active,1);
  const queued=scheduler.enqueue(()=>Promise.resolve('second'),12);await assert.rejects(()=>scheduler.enqueue(()=>Promise.resolve('overflow'),1),{code:'queue_full'});
  scheduler.pause();await assert.rejects(queued,{code:'paused'});release('first');await assert.rejects(first,{code:'cancelled'});await tick();scheduler.resume();assert.equal(scheduler.started.length,1);scheduler.pause();
});
test('translation deduplicates concurrent requests; cache distinguishes account, model and style; SIWC contract excludes unsupported fields',async()=>{
  let requests=0;let requestBody;const account={id:'account',access_token:'secret',scopes:['chatgpt.tokens.use.direct']};let settings={...DEFAULTS,model:'listed-model'};
  const vault={active:async()=>account,settings:async()=>settings};const auth={token:async()=>account.access_token};const scheduler=new Scheduler({...settings,requestsPerMinute:30});
  const api=new TranslationAPI(vault,auth,scheduler,async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'hidden',visibility:'hidden'},{slug:'listed-model',display_name:'Shown',visibility:'list'}]});
    requests++;requestBody=JSON.parse(options.body);await tick();return sse([{type:'response.output_text.delta',delta:'{"translations":[{"id":0,"text":"안녕하세요","source_language":"en"}]}'},{type:'response.completed'}]);
  });
  const [one,two]=await Promise.all([api.translate(['Hello','Hello']),api.translate(['Hello'])]);assert.deepEqual(one.translations,['안녕하세요','안녕하세요']);assert.deepEqual(two.translations,['안녕하세요']);assert.equal(requests,1);
  const cached=await api.translate(['Hello']);assert.deepEqual(cached.sourceLanguages,['en']);assert.deepEqual(one.sourceLanguages,['en','en']);assert.equal(requests,1);settings={...settings,style:'faithful'};await api.translate(['Hello']);assert.equal(requests,2);assert.match(requestBody.instructions,/Stay close/);
  assert.equal(requestBody.store,false);assert.equal(requestBody.stream,true);assert.equal(requestBody.model,'listed-model');for(const field of ['max_output_tokens','temperature','top_p','previous_response_id','conversation'])assert.equal(field in requestBody,false);
  settings={...settings,model:'missing'};await assert.rejects(()=>api.translate(['Hello']),{code:'model_missing'});assert.equal(scheduler.paused,true);assert.equal(requests,2);scheduler.pause();
});
test('late subscription failure stops scheduler and returns no partial translation',async()=>{
  const account={id:'a',access_token:'secret'};const vault={active:async()=>account,settings:async()=>({...DEFAULTS,model:'m'})};const scheduler=new Scheduler(DEFAULTS);const api=new TranslationAPI(vault,{token:async()=> 'secret'},scheduler,async url=>url.endsWith('/models')?Response.json({models:[{slug:'m',visibility:'list'}]}):sse([{type:'response.output_text.delta',delta:'{"translations"'},{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}]));
  await assert.rejects(()=>api.translate(['Hello']),{code:'subscription_sharing_usage_limit_exceeded'});assert.equal(scheduler.paused,true);assert.equal(api.cache.size,0);
});
test('translation rendering preserves original links and listeners; recycled/modified nodes lose stale translations; restore is clean',()=>{
  const window=new Window();const doc=window.document;doc.body.innerHTML='<article><div data-testid="tweetText">Hello <a href="https://example.com">world</a></div></article>';
  const target=doc.querySelector('[data-testid]');const link=target.querySelector('a');let clicks=0;link.addEventListener('click',()=>clicks++);const view=new TranslationDOM(doc);view.render(target,'Hello world','안녕 세상');assert.equal(target.previousSibling.querySelector('.kbt-translation-text').textContent,'안녕 세상');assert.equal(target.textContent,'Hello world');assert.equal(target.querySelector('a'),link);link.click();assert.equal(clicks,1);assert.equal(view.isDone(target),true);
  target.firstChild.textContent='Updated ';view.invalidate(target);assert.equal(doc.querySelector('.kbt-output'),null);assert.equal(target.classList.contains('kbt-source'),false);
  view.render(target,'Updated world','수정된 세상');view.setOriginal(false);assert.equal(target.classList.contains('kbt-source-off'),true);view.restoreAll();assert.equal(target.classList.contains('kbt-source'),false);assert.equal(target.textContent,'Updated world');window.happyDOM.abort();
});
test('public status never includes tokens; unknown actions fail; settings validate',async()=>{
  const state={active:'a',accounts:[{id:'a',access_token:'access',refresh_token:'refresh',id_token:'id-secret',scopes:['chatgpt.tokens.use.direct']}],settings:{...DEFAULTS}};
  const vault={load:async()=>state,save:async()=>{},settings:async()=>state.settings,active:async()=>state.accounts[0],snapshot:async()=>({active:'a',accounts:[{id:'a',connected:true}],settings:state.settings})};const service=new Service('.verification/test',()=>{},{vault});await service.init();const status=JSON.stringify(await service.dispatch({action:'status'}));for(const secret of ['access_token','refresh_token','id_token','id-secret'])assert.equal(status.includes(secret),false);await assert.rejects(()=>service.dispatch({action:'unsupported'}),{code:'unknown_action'});service.close();
});
test('Windows DPAPI round trip uses protected data, not plaintext', {skip:process.platform!=='win32'}, async()=>{const original='credential-test-한글';const encrypted=await protect(original);assert.equal(encrypted.includes(original),false);assert.equal(await unprotect(encrypted),original);});
test('translation font uses the source size with a readable 16px minimum, independent of a tiny YouTube parent',()=>{
  const window=new Window();window.document.body.innerHTML='<div style="font-size:10px"><span id="source" style="font-size:14px">Hello</span></div>';
  const source=window.document.getElementById('source');const view=new TranslationDOM(window.document);view.render(source,'Hello','안녕하세요');assert.equal(source.previousSibling.style.fontSize,'16px');view.setFontSize(20);assert.equal(source.previousSibling.style.fontSize,'20px');view.restoreAll();assert.equal(source.style.fontSize,'14px');window.happyDOM.abort();
});
test('Windows OCR language inventory is read-only and well formed', {skip:process.platform!=='win32'},async()=>{const result=await runPowerShell('ocr.ps1',{operation:'languages'});assert.ok(Array.isArray(result.languages));assert.ok(result.maxDimension>0);});
test('language metadata preserves source language order and uses honest unknown/mixed badges; invalid values cannot become markup',()=>{
  const items=parseTranslationItems('{"translations":[{"id":1,"text":"일본어 번역","source_language":"ja"},{"id":0,"text":"영어 번역","source_language":"en"}]}',2);assert.deepEqual(items.map(item=>item.sourceLanguage),['en','ja']);
  assert.equal(languageInfo('fr').name,'프랑스어');assert.equal(languageInfo('mixed').label,'MIX');assert.equal(sourceLanguage('<script>alert(1)</script>'),'und');assert.equal(sourceLanguage('zh-hans'),'zh-Hans');
  const window=new Window();window.document.body.innerHTML='<span id="source">こんにちは</span>';const view=new TranslationDOM(window.document);view.render(window.document.getElementById('source'),'こんにちは','안녕하세요',true,16,'ja');const badge=window.document.querySelector('.kbt-language');assert.equal(badge.textContent,'JA');assert.equal(badge.getAttribute('aria-label'),'원문 언어: 일본어');view.restoreAll();assert.equal(window.document.querySelector('.kbt-language'),null);window.happyDOM.abort();
});
test('typesetting accepts bounded text regions and rejects invalid or unbounded layouts',()=>{
  assert.equal(validateRegions([{box:[10,20,400,100],original:'Hello',translation:'안녕하세요',color:'<script>'}])[0].color,'auto');
  for(const box of [[0,0,0,50],[900,10,200,20],[0,0,NaN,10],[-1,0,100,50]])assert.throws(()=>validateRegions([{box,original:'x',translation:'가'}]),{code:'image_layout'});
  assert.throws(()=>validateRegions(Array(121).fill({})),{code:'image_layout'});
});
test('explicit pause survives native-host restart; shutdown does not introduce a pause; font changes preserve running state',async()=>{
  const state={active:'a',accounts:[{id:'a'}],settings:{...DEFAULTS,model:'m'}};const vault={load:async()=>state,save:async()=>{},settings:async()=>state.settings,active:async()=>state.accounts[0],snapshot:async()=>({settings:state.settings})};
  const one=new Service('.verification/test',()=>{},{vault});await one.init();assert.equal(one.scheduler.paused,false);await one.dispatch({action:'settings',settings:{fontSize:22}});assert.equal(one.scheduler.paused,false);assert.equal(state.settings.fontSize,22);one.close();await one.persistTail;assert.equal(state.stop.paused,false);
  const two=new Service('.verification/test',()=>{},{vault});await two.init();assert.equal(two.scheduler.paused,false);await two.dispatch({action:'pause'});await two.persistTail;two.close();const three=new Service('.verification/test',()=>{},{vault});await three.init();assert.equal(three.scheduler.paused,true);three.close();
});
