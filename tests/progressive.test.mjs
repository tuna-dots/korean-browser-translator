import test from 'node:test';
import assert from 'node:assert/strict';
import {translationStream} from '../host/translation-stream.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {DEFAULTS} from '../shared/policy.mjs';
import {OrderedPreview,orderedTargets} from '../extension/translation-order.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const event=value=>`data: ${JSON.stringify(value)}\n\n`;
function setup(fetcher){const account={id:'a'};const settings={...DEFAULTS,model:'m',maxConcurrent:1};const scheduler=new Scheduler(settings);const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'test-token'},scheduler,async(url,options)=>url.endsWith('/models')?Response.json({models:[{slug:'m',visibility:'list'}]}):fetcher(options));return{api,scheduler};}
function response(value){return new Response(event({type:'response.output_text.delta',delta:JSON.stringify(value)})+event({type:'response.completed'}));}
test('fragmented JSON emits each complete item immediately; escaped braces/newlines and incomplete fields do not corrupt previews',()=>{
  const items=[];const push=translationStream(2,(id,item)=>items.push({id,...item}));
  const json=JSON.stringify({translations:[{id:0,text:'따옴표 "와 괄호 } 그리고\n줄바꿈',source_language:'en'},{id:1,text:'두 번째',source_language:'ja'}]});
  const cut=json.indexOf('},{')+1;for(const c of json.slice(0,cut))push(c);assert.equal(items.length,1);assert.equal(items[0].sourceLanguage,'en');for(const c of json.slice(cut))push(c);assert.equal(items.length,2);
});
test('viewport targets are sorted top-to-bottom; out-of-order progress is buffered until earlier items arrive',()=>{
  const target=(top,bottom,left=0)=>({getBoundingClientRect:()=>({top,bottom,left})});const top=target(20,50),bottom=target(500,550),above=target(-50,-10),below=target(1100,1150);assert.deepEqual(orderedTargets([bottom,below,top,above],1000),[top,bottom,below,above]);
  const shown=[];const preview=new OrderedPreview(3,item=>shown.push(item.text));preview.accept({id:1,text:'둘'});assert.deepEqual(shown,[]);preview.accept({id:0,text:'하나'});assert.deepEqual(shown,['하나','둘']);preview.accept({id:0,text:'중복'});preview.accept({id:2,text:'셋'});assert.deepEqual(shown,['하나','둘','셋']);
});
test('live item previews precede full inference completion, share deduplicated work, and never cache late failed output',async()=>{
  let controller;let requests=0;const {api,scheduler}=setup(async()=>{requests++;return new Response(new ReadableStream({start(value){controller=value;}}));});
  const seen=[];let resolved=false;const one=api.translate(['Hello'],{onProgress:(id,item)=>seen.push({id,...item})}).then(value=>{resolved=true;return value;});const twoSeen=[];const two=api.translate(['Hello'],{onProgress:(id,item)=>twoSeen.push(item)});await tick();
  controller.enqueue(new TextEncoder().encode(event({type:'response.output_text.delta',delta:'{"translations":[{"id":0,"text":"안녕하세요","source_language":"en"}'})));await tick();assert.equal(seen.length,1);assert.equal(twoSeen.length,1);assert.equal(resolved,false);assert.equal(api.cache.size,0);assert.equal(requests,1);
  const checks=[assert.rejects(one,{code:'subscription_sharing_usage_limit_exceeded'}),assert.rejects(two,{code:'subscription_sharing_usage_limit_exceeded'})];controller.enqueue(new TextEncoder().encode(event({type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}})));controller.close();await Promise.all(checks);assert.equal(api.cache.size,0);assert.equal(scheduler.paused,true);
});
test('English image-region translations are corrected to Korean without deadlock at concurrency one; persistent English is rejected',async()=>{
  let requests=0;const {api,scheduler}=setup(async options=>{requests++;const body=JSON.parse(options.body);if(requests===1){assert.match(body.instructions,/Korean/);return response({original:'HELLO WORLD',translation:'안녕하세요',source_language:'en',regions:[{box:[10,10,900,300],original:'HELLO WORLD',translation:'Hello world'}]});}assert.match(body.instructions,/MUST contain Hangul/);return response({translations:[{id:0,text:'안녕 세상',source_language:'en'}]});});
  const image=await api.image('data:image/png;base64,AAAA',true);assert.equal(image.regions[0].translation,'안녕 세상');assert.equal(image.translation,'안녕 세상');assert.equal(requests,2);scheduler.pause();
  const wrong=setup(async()=>response({translations:[{id:0,text:'Still English',source_language:'en'}]}));await assert.rejects(()=>wrong.api.translate(['Hello world'],{forceKorean:true}),{code:'target_language'});assert.equal(wrong.api.cache.size,0);wrong.scheduler.pause();
});
test('cancelling a viewport subscription preserves another subscriber; cancelling its last subscriber aborts inference and frees its slot',async()=>{
  let controller,requestSignal;
  const {api,scheduler}=setup(async options=>{requestSignal=options.signal;return new Response(new ReadableStream({start(value){controller=value;options.signal.addEventListener('abort',()=>value.error(new DOMException('Aborted','AbortError')),{once:true});}}));});
  const a=new AbortController(),b=new AbortController();const one=api.translate(['Shared message'],{signal:a.signal});const two=api.translate(['Shared message'],{signal:b.signal});await tick();
  const rejected=assert.rejects(one,{code:'cancelled'});a.abort();await rejected;assert.equal(requestSignal.aborted,false);
  controller.enqueue(new TextEncoder().encode(event({type:'response.output_text.delta',delta:'{"translations":[{"id":0,"text":"공유 메시지","source_language":"en"}]}'})+event({type:'response.completed'})));controller.close();assert.deepEqual((await two).translations,['공유 메시지']);await tick();assert.equal(scheduler.status().active,0);
  const c=new AbortController();const stale=api.translate(['Gone message'],{signal:c.signal});await tick();const cancelled=assert.rejects(stale,{code:'cancelled'});c.abort();await cancelled;await tick();assert.equal(requestSignal.aborted,true);assert.equal(scheduler.status().active,0);assert.equal(api.inflight.size,0);assert.equal(api.progress.size,0);assert.equal(scheduler.paused,false);assert.equal(scheduler.started.length,2);scheduler.pause();
});
test('cancelled rate-limited work leaves the queue without consuming a request or pausing other work',async()=>{
  const scheduler=new Scheduler({...DEFAULTS,requestsPerMinute:1});await scheduler.enqueue(async()=> 'first');await tick();
  const controller=new AbortController();let ran=false;const queued=scheduler.enqueue(async()=>{ran=true;},3,controller.signal);assert.equal(scheduler.status().queued,3);
  const cancelled=assert.rejects(queued,{code:'cancelled'});controller.abort();await cancelled;assert.equal(scheduler.status().queued,0);assert.equal(scheduler.started.length,1);assert.equal(scheduler.paused,false);assert.equal(ran,false);scheduler.pause();
});
