import test from 'node:test';
import assert from 'node:assert/strict';
import {TranslationAPI,completeResponse} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {DEFAULTS} from '../shared/policy.mjs';
import {TRANSLATION_FORMAT} from '../host/translation-format.mjs';
import {apiError,shouldHalt,transientDelay} from '../host/http.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const sse=events=>new Response(events.map(value=>'data: '+JSON.stringify(value)+'\n\n').join(''));
const result=text=>sse([{type:'response.output_text.delta',delta:text},{type:'response.completed'}]);
const valid=JSON.stringify({translations:[[0,'en','정상적으로 번역되었습니다.']]});
test('composer rebuilds each variant and back translation with the original blank lines',async()=>{
 const fixture=setup(body=>{
   assert.deepEqual(JSON.parse(body.input[0].content).lines,['첫 줄','다음 줄']);
   return result(JSON.stringify({variants:Array.from({length:3},()=>({translation:['First line','Next line'],backTranslation:['첫 줄','다음 줄']}))}));
 });
 try{
   const {variants}=await fixture.api.translateComposer('첫 줄\n\n다음 줄\n','en');
   assert.equal(variants[0].translation,'First line\n\nNext line\n');
   assert.equal(variants[0].backTranslation,'첫 줄\n\n다음 줄\n');
 }finally{fixture.scheduler.pause();}
});
test('composer returns three separately paired translations and back translations',async()=>{
 const variants=[{translation:'Thanks!',backTranslation:'고마워요!'},{translation:'Thank you very much.',backTranslation:'정말 감사합니다.'},{translation:'Thanks a bunch!',backTranslation:'엄청 고마워!'}];
 const fixture=setup(body=>{
   assert.equal(JSON.parse(body.input[0].content).draft,'감사합니다.');
   assert.match(body.instructions,/English.*back into the original language/s);
   return result(JSON.stringify({variants}));
 });
 try{assert.deepEqual(await fixture.api.translateComposer('감사합니다.','en'),{variants});}
 finally{fixture.scheduler.pause();}
});
test('composer carries official names and user revisions into a fresh translation request',async()=>{
 const draft='정의실현부를 좋아해요.';
 const previousTranslations=['I like the Justice Realization Club.','I admire the Justice Realization Club.','I love the Justice Realization Club.'];
 const variants=['I like','I admire','I love'].map(start=>({
   translation:start+' the Justice Task Force.',
   backTranslation:draft,
 }));
 const fixture=setup(body=>{
   assert.deepEqual(JSON.parse(body.input[0].content),{
     draft,guidance:'정의실현부는 Justice Task Force로 써 줘.',previousTranslations,
   });
   assert.match(body.instructions,/정의실현부 \/ Justice Task Force \/ 正義実現委員会/);
   assert.match(body.instructions,/preferred spelling that overrides the default terminology/);
   assert.match(body.instructions,/conventional transliteration/);
   return result(JSON.stringify({variants}));
 });
 try{
   assert.deepEqual(await fixture.api.translateComposer(draft,'en',{
     guidance:' 정의실현부는 Justice Task Force로 써 줘. ',previousTranslations,
   }),{variants});
   await assert.rejects(fixture.api.translateComposer(draft,'en',{guidance:'a'.repeat(601)}),{code:'invalid_input'});
 }finally{fixture.scheduler.pause();}
});
test('elongated source keeps later sentences and a runaway stream is cut off and retried once',async()=>{
 const fixture=setup((body,n)=>{
   const [{text}]=JSON.parse(body.input[0].content).items;
   assert.equal(text,'うめえええええ！ また食べたい！');
   if(n===1)return sse([
     {type:'response.output_text.delta',delta:'{"translations":[[0,"ja","맛있'+'어'.repeat(35)},
     {type:'response.output_text.delta',delta:'어'.repeat(35)},
   ]);
   return result(JSON.stringify({translations:[[0,'ja','맛있'+'어'.repeat(14)+'! 또 먹고 싶어!']]}));
 });
 const previews=[];
 try{
   const source='うめ'+'え'.repeat(100)+'！ また食べたい！';
   const {translations}=await fixture.api.translate([source],{onProgress:(_,item)=>previews.push(item.text)});
   assert.equal(fixture.bodies.length,2);
   assert.deepEqual(translations,['맛있어어어어어! 또 먹고 싶어!']);
   assert.ok(previews.every(text=>!text.includes('어'.repeat(12))));
 }finally{fixture.scheduler.pause();}
});
test('partially merged dialogue is sent as separate line items and reassembled with source blank lines',async()=>{
 const fixture=setup((body,n)=>{
   if(n===1)return result(JSON.stringify({translations:[[0,'ja','첫 대사. 둘째 대사.\n셋째 대사.']]}));
   assert.deepEqual(JSON.parse(body.input[0].content).items.map(item=>item.text),['最初のせりふ。','二番目のせりふ。','三番目のせりふ。']);
   return result(JSON.stringify({translations:[[0,'ja','첫 대사.'],[1,'ja','둘째 대사.'],[2,'ja','셋째 대사.']]}));
 });
 try{
   const previews=[];
   assert.deepEqual((await fixture.api.translate(['最初のせりふ。\n\n二番目のせりふ。\n三番目のせりふ。'],{onProgress:(_,item)=>previews.push(item)})).translations,['첫 대사.\n\n둘째 대사.\n셋째 대사.']);
   assert.deepEqual(previews,[]);
   assert.equal(fixture.bodies.length,2);
 }finally{fixture.scheduler.pause();}
});
test('a completed response restores emoji omitted by the model without duplicating those it kept',async()=>{
 const fixture=setup(()=>result(JSON.stringify({translations:[[0,'en','좋아요 👏🏽']]})));
 try{assert.deepEqual((await fixture.api.translate(['Nice 👏🏽 🇰🇷 :party-cat:'])).translations,['좋아요 👏🏽 🇰🇷 :party-cat:']);}
 finally{fixture.scheduler.pause();}
});
test('omitted reactions stay with the corresponding translated sentence or line',async()=>{
 const fixture=setup(()=>result(JSON.stringify({translations:[[0,'en','공지\n멋졌어요! 다음 부분은 슬펐어요.']]})));
 try{
   const translated=await fixture.api.translate(['📣 Announcement\nAmazing! 😄 The next part was sad.']);
   assert.deepEqual(translated.translations,['📣 공지\n멋졌어요! 😄 다음 부분은 슬펐어요.']);
 }finally{fixture.scheduler.pause();}
});
test('emoji runs keep the original gaps when the response spaces them out or omits part of the run',async()=>{
 for(const output of ['좋아요 🎉 👏🏽 🇰🇷','좋아요 👏🏽','좋아요']){
   const fixture=setup(()=>result(JSON.stringify({translations:[[0,'en',output]]})));
   try{assert.deepEqual((await fixture.api.translate(['Nice 🎉👏🏽  🇰🇷'])).translations,['좋아요 🎉👏🏽  🇰🇷']);}
   finally{fixture.scheduler.pause();}
 }
});
test('explicit recovery isolates failed sentences, keeps cached successes and avoids replay loops',async()=>{
 const fixture=setup(body=>{const inputs=JSON.parse(body.input[0].content).items;assert.equal(inputs.length,1);return inputs[0].text==='Broken'?result('invalid'):result(valid);});
 try{
   await fixture.api.translate(['Cached']);
   await assert.rejects(fixture.api.translate(['Cached','Good','Broken'],{recovery:'format'}),{code:'translation_format'});
   assert.equal(fixture.bodies.length,3);assert.equal(fixture.api.cache.size,2);
   assert.match(fixture.bodies[1].instructions,/previous response had invalid formatting/);
   await fixture.api.translate(['Good']);assert.equal(fixture.bodies.length,3);
 }finally{fixture.scheduler.pause();}
});
test('temporary server and transport failures recover once and share the format-repair budget',async()=>{
 for(const kind of ['server','network','eof','stream']){
  const fixture=setup((_,n)=>{if(n===2)return result(valid);if(kind==='network')throw new TypeError('offline');if(kind==='stream')return new Response(new ReadableStream({start(c){c.error(new TypeError('connection reset'));}}));if(kind==='eof')return sse([]);return Response.json({error:{code:'server_error'}},{status:503});});
  try{assert.equal((await fixture.api.translate(['Hello world'])).translations[0],'정상적으로 번역되었습니다.');assert.equal(fixture.bodies.length,2);assert.equal(fixture.scheduler.stats.requests,2);assert.equal(fixture.api.cache.size,1);}finally{fixture.scheduler.pause();}
 }
 const fixture=setup((_,n)=>n===1?Response.json({error:{code:'server_error'}},{status:500}):result('invalid'));
 try{await assert.rejects(fixture.api.translate(['Hello']),{code:'translation_format'});assert.equal(fixture.bodies.length,2);assert.equal(fixture.api.cache.size,0);}finally{fixture.scheduler.pause();}
});
test('cancelling transient backoff prevents retries and releases the request slot',async()=>{
 const fixture=setup(()=>Response.json({error:{code:'server_error'}},{status:503}));const controller=new AbortController();
 try{const pending=fixture.api.translate(['Hello'],{signal:controller.signal});const rejected=assert.rejects(pending,{code:'cancelled'});while(!fixture.bodies.length)await tick();await tick();assert.equal(fixture.scheduler.status().active,0);controller.abort();await rejected;await new Promise(r=>setTimeout(r,1100));assert.equal(fixture.bodies.length,1);assert.equal(fixture.api.cache.size,0);}finally{fixture.scheduler.pause();}
});
test('retry-after and terminal errors never cause a rapid or unauthorized replay',async()=>{
 for(const [code,status] of [['usage_limit',503],['model_refused',503],['http_429',429],['http_401',401],['http_400',400]])assert.equal(transientDelay(apiError(code,status)),null);
 const error=apiError('server_error',503);error.details.retryAfterMs=3000;assert.equal(transientDelay(error),3000);error.details.retryAfterMs=11000;assert.equal(transientDelay(error),null);
 const fixture=setup(()=>Response.json({error:{code:'server_error'}},{status:503,headers:{'Retry-After':'60'}}));
 try{await assert.rejects(fixture.api.translate(['Hello']),{code:'server_error'});assert.equal(fixture.bodies.length,1);}finally{fixture.scheduler.pause();}
});
function setup(infer,extra={}){
 const settings={...DEFAULTS,model:'gpt-6-luna',reasoningEffort:'none',maxConcurrent:1,...extra},account={id:'fixture'},bodies=[];
 const scheduler=new Scheduler(settings),api=new TranslationAPI({settings:async()=>settings,active:async()=>account},{token:async()=> 'fixture'},scheduler,async(url,options)=>{
   if(url.endsWith('/models'))return Response.json({models:[{slug:settings.model,visibility:'list'}]});
   const body=JSON.parse(options.body);bodies.push(body);return infer(body,bodies.length,options.signal);
 });return {api,scheduler,bodies};
}

test('compact schema is sent without changing model, reasoning, source input, streaming or storage',async()=>{
 const fixture=setup(body=>{assert.deepEqual(body.text.format,TRANSLATION_FORMAT);assert.equal(body.model,'gpt-6-luna');assert.deepEqual(body.reasoning,{effort:'none'});assert.equal(body.stream,true);assert.equal(body.store,false);assert.deepEqual(JSON.parse(body.input[0].content),{items:[{id:0,text:'Hello world'}]});return result(valid);});
 try{assert.deepEqual((await fixture.api.translate(['Hello world'])).translations,['정상적으로 번역되었습니다.']);assert.equal(fixture.bodies.length,1);}finally{fixture.scheduler.pause();}
});

test('bad JSON or bad ids recover once through the same queue and only a successful retry is cached',async()=>{
 for(const broken of ['{"translations":[[0,"en","따옴표가 "잘못" 들어갔습니다"]]}','{"translations":[[1,"en","번호 오류"]]}']){
   const fixture=setup((body,n)=>{assert.match(body.instructions,/Escape quotation marks/);if(n===2)assert.match(body.instructions,/previous response had invalid formatting/);return result(n===1?broken:valid);});
   try{assert.equal((await fixture.api.translate(['Hello world'])).translations[0],'정상적으로 번역되었습니다.');assert.equal(fixture.bodies.length,2);assert.equal(fixture.scheduler.stats.requests,2);assert.equal(fixture.api.cache.size,1);await fixture.api.translate(['Hello world']);assert.equal(fixture.bodies.length,2);}finally{fixture.scheduler.pause();}
 }
 const repeated=setup(()=>result('not JSON'));
 try{await assert.rejects(repeated.api.translate(['Hello']),{code:'translation_format'});assert.equal(repeated.bodies.length,2);assert.equal(repeated.api.cache.size,0);assert.equal(repeated.scheduler.paused,false);}finally{repeated.scheduler.pause();}
});

test('a format recovery cannot also launch a third request for a wrong target language',async()=>{
 const fixture=setup((_,n)=>result(n===1?'not JSON':JSON.stringify({translations:[[0,'en','still English']]})));
 try{await assert.rejects(fixture.api.translate(['Hello']),{code:'target_language'});assert.equal(fixture.bodies.length,2);assert.equal(fixture.api.cache.size,0);}finally{fixture.scheduler.pause();}
});

test('schema support fallback is narrow, counted, account/model scoped and never changes the model',async()=>{
 const fixture=setup((body,n)=>n===1?Response.json({error:{code:'unsupported_parameter',param:'text.format'}},{status:400}):result(valid));
 try{
   await fixture.api.translate(['Hello']);assert.equal(fixture.bodies.length,2);assert.ok(fixture.bodies[0].text.format);assert.equal(fixture.bodies[1].text,undefined);assert.equal(fixture.scheduler.stats.requests,2);
   await fixture.api.translate(['Another message']);assert.equal(fixture.bodies[2].text,undefined);assert.ok(fixture.bodies.every(body=>body.model==='gpt-6-luna'));fixture.api.clear();await fixture.api.translate(['Third message']);assert.ok(fixture.bodies[3].text.format);
 }finally{fixture.scheduler.pause();}
 for(const param of ['input','reasoning.effort','text.format.schema']){
   const unrelated=setup(()=>Response.json({error:{code:'invalid_request_error',param}},{status:400}));
   try{await assert.rejects(unrelated.api.translate(['Hello']));assert.equal(unrelated.bodies.length,1);}finally{unrelated.scheduler.pause();}
 }
});

test('refusal is distinct from malformed JSON, does not retry or cache, and later messages still translate',async()=>{
 for(const events of [
   [{type:'response.refusal.delta',delta:'refused'},{type:'response.refusal.done',refusal:'refused'},{type:'response.completed'}],
   [{type:'response.completed',response:{output:[{type:'message',content:[{type:'refusal',refusal:'refused'}]}]}}],
   [{type:'response.content_part.done',part:{type:'refusal',refusal:'refused'}},{type:'response.completed'}],
   [{type:'response.failed',response:{error:{code:'content_policy_violation'}}}]
 ]){
   const fixture=setup((_,n)=>n===1?sse(events):result(valid));
   try{await assert.rejects(fixture.api.translate(['Refused fixture']),{code:'model_refused'});assert.equal(fixture.bodies.length,1);assert.equal(fixture.api.cache.size,0);assert.equal(fixture.scheduler.paused,false);await tick();await fixture.api.translate(['Ordinary greeting']);assert.equal(fixture.api.cache.size,1);}finally{fixture.scheduler.pause();}
 }
 const refused=apiError('content_filter',403);assert.equal(refused.code,'model_refused');assert.equal(shouldHalt(refused),false);assert.equal(shouldHalt(apiError('http_403',403)),true);
  assert.equal(shouldHalt(apiError('request_refused',429)),true);assert.equal(shouldHalt(apiError('request_refused',401)),true);
});

test('terminal usage errors override earlier refusal; incomplete streams cannot be treated as refusals or success',async()=>{
 await assert.rejects(completeResponse(sse([{type:'response.refusal.delta',delta:'refused'},{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}])),{code:'subscription_sharing_usage_limit_exceeded'});
 await assert.rejects(completeResponse(sse([{type:'response.refusal.delta',delta:'refused'}])),{code:'stream_interrupted'});
 const fixture=setup(()=>sse([{type:'response.output_text.delta',delta:'bad JSON'},{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}]));
 try{await assert.rejects(fixture.api.translate(['Hello']),{code:'subscription_sharing_usage_limit_exceeded'});assert.equal(fixture.bodies.length,1);assert.equal(fixture.scheduler.paused,true);}finally{fixture.scheduler.pause();}
});

test('format retry obeys the minute limit and cancellation removes it before a second request',async()=>{
 const fixture=setup(()=>result('bad JSON'),{requestsPerMinute:1});const controller=new AbortController();
 try{const pending=fixture.api.translate(['Hello'],{signal:controller.signal});const check=assert.rejects(pending,{code:'cancelled'});await tick();assert.equal(fixture.bodies.length,1);assert.equal(fixture.scheduler.status().queued,1);controller.abort();await check;await tick();assert.equal(fixture.bodies.length,1);assert.equal(fixture.scheduler.status().queued,0);assert.equal(fixture.api.cache.size,0);}finally{fixture.scheduler.pause();}
});
