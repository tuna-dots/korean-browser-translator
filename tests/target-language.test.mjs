import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {DEFAULTS,needsTranslation,validateSettings} from '../shared/policy.mjs';

test('link and username noise does not queue or produce target language errors',()=>{
  for(const text of ['youtu.be/aB123','example.co.kr/video','@some-user','＃配信','gamer_fox','fox2026','u/SomeUser','r/gaming','example.com 👋']){
    assert.equal(needsTranslation(text),false,text);
    assert.equal(targetMissing(text,text),false,text);
  }
  assert.equal(needsTranslation('Hello @some-user, see example.com!'),true);
  assert.equal(targetMissing('Hello @some-user','example.com @some-user'),true);
});
import {targetMissing,requireTarget} from '../shared/target-language.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {Service} from '../host/service.mjs';
import {TranslationDOM} from '../extension/dom.mjs';
import {collectPageTargets} from '../extension/page-targets.mjs';

const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const response=value=>new Response(`data: ${JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify(value)})}\n\ndata: ${JSON.stringify({type:'response.completed'})}\n\n`);
function setup(infer,target='ko'){
  let settings={...DEFAULTS,model:'m',targetLanguage:target,maxConcurrent:1};const account={id:'a'},bodies=[];const scheduler=new Scheduler({...settings,requestsPerMinute:30});
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture-token'},scheduler,async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'m',visibility:'list'}]});
    const body=JSON.parse(options.body);bodies.push(body);return response(await infer(body,bodies.length));
  });return{api,scheduler,bodies,set:values=>settings={...settings,...values}};
}
test('output defaults to Korean, supported choices validate, and Korean becomes eligible for another target',()=>{
  assert.equal(DEFAULTS.targetLanguage,'ko');assert.deepEqual(validateSettings({targetLanguage:'en'}),{targetLanguage:'en'});assert.equal(validateSettings({targetLanguage:'zh-Hant'}).targetLanguage,'zh-Hant');
  for(const value of ['auto','zh','<script>',null,{},['ko']])assert.throws(()=>validateSettings({targetLanguage:value}),{code:'invalid_settings'});
  assert.equal(needsTranslation('오늘은 YouTube로 볼게요.'),false);assert.equal(needsTranslation('오늘은 YouTube로 볼게요.','en'),true);assert.equal(needsTranslation('https://example.com 123 🎉','en'),false);
  // Kana-less Chinese/Japanese and same-alphabet languages cannot be reliably
  // distinguished locally. Let the model determine their original language.
  assert.equal(needsTranslation('你好','ja'),true);assert.equal(needsTranslation('Bonjour','en'),true);assert.equal(needsTranslation('繁體中文','zh-Hans'),true);
  for(const wrong of ['你好，今天很高兴见到你。','한국어 你好今天很高兴见到你'])assert.equal(targetMissing('Hello there',wrong,'ko'),true);
  assert.equal(targetMissing('Hello','안녕하세요 ChatGPT API','ko'),false);assert.equal(targetMissing('Hello','こんにちは','ja'),false);assert.equal(targetMissing('Hello','مرحبا','ar'),false);assert.equal(targetMissing('Hello','สวัสดี','th'),false);assert.equal(targetMissing('Hello','Привет','ru'),false);assert.equal(targetMissing('Hello','नमस्ते','hi'),false);
  assert.throws(()=>requireTarget('Hello','你好','ko'),{code:'target_language'});
});
test('Chinese instead of Korean never previews; only the bad item retries, using a new counted scheduler slot',async()=>{
  const fixture=setup((body,number)=>{
    assert.match(body.instructions,/ONLY output language is Korean \(ko\)/);
    const inputs=JSON.parse(body.input[0].content).items;
    if(number===1){assert.deepEqual(inputs.map(item=>item.text),['Hello','Thanks']);return{translations:[{id:0,text:'你好',source_language:'en'},{id:1,text:'감사합니다',source_language:'en'}]};}
    assert.match(body.instructions,/previous result used the wrong language/);assert.deepEqual(inputs,[{id:0,text:'Hello'}]);return{translations:[{id:0,text:'안녕하세요',source_language:'en'}]};
  });const previews=[];
  const result=await fixture.api.translate(['Hello','Thanks'],{onProgress:(id,item)=>previews.push({id,...item})});
  assert.deepEqual(result.translations,['안녕하세요','감사합니다']);assert.equal(result.targetLanguage,'ko');assert.equal(previews.some(item=>item.text==='你好'),false);assert.ok(previews.some(item=>item.id===0&&item.text==='안녕하세요'));assert.equal(fixture.scheduler.stats.requests,2);assert.equal(fixture.bodies.length,2);
  await fixture.api.translate(['Hello','Thanks']);assert.equal(fixture.bodies.length,2);fixture.scheduler.pause();
});
test('a repeated wrong-language result stops after one correction, stays uncached and does not preview',async()=>{
  const fixture=setup(()=>({translations:[{id:0,text:'你好',source_language:'en'}]}));const previews=[];
  await assert.rejects(()=>fixture.api.translate(['Hello'],{onProgress:(id,item)=>previews.push(item)}),{code:'target_language'});
  assert.equal(fixture.bodies.length,2);assert.equal(fixture.scheduler.stats.requests,2);assert.equal(fixture.api.cache.size,0);assert.deepEqual(previews,[]);fixture.scheduler.pause();
});

test('neutral identifiers remain valid without accepting untranslated prose or Chinese sentences',()=>{
  for(const text of ['API','ChatGPT','RTX4090','GPT-6','https://example.com','@someone','#AI'])assert.equal(targetMissing(text,text,'ko'),false,text);
  assert.equal(targetMissing('LOL','😂','ko'),false);
  for(const text of ['Hello','Thank you','This is an English sentence.','你好，今天很高兴见到你。'])assert.equal(targetMissing(text,text,'ko'),true,text);
  assert.equal(targetMissing('Thank you','😂','ko'),true);
  assert.equal(targetMissing('Hello','API','ko'),true);
});

test('a persistently wrong item preserves completed neighbours and maps duplicate failures to original indices',async()=>{
  const fixture=setup((body,number)=>{
    const inputs=JSON.parse(body.input[0].content).items;
    if(number===1){assert.deepEqual(inputs.map(item=>item.text),['Hello','Thanks']);return{translations:[[0,'en','你好'],[1,'en','감사합니다']]};}
    assert.deepEqual(inputs,[{id:0,text:'Hello'}]);return{translations:[[0,'en','你好']]};
  });
  await assert.rejects(()=>fixture.api.translate(['Hello','Thanks','Hello','한국어 원문']),error=>{
    assert.equal(error.code,'target_language');assert.deepEqual(error.details.failedIndices,[0,2]);
    assert.deepEqual(error.details.partialTranslations,[{index:1,text:'감사합니다',sourceLanguage:'en'},{index:3,text:'한국어 원문',sourceLanguage:'ko'}]);
    assert.equal(error.details.sourcePreview,'Hello');return true;
  });
  assert.equal(fixture.api.cache.size,1);assert.equal(fixture.scheduler.stats.translated,1);
  assert.deepEqual((await fixture.api.translate(['Thanks'])).translations,['감사합니다']);assert.equal(fixture.bodies.length,2);
  fixture.scheduler.pause();
});
test('target is part of requests, output tags and cache; Korean translates to English and English originals stay unchanged',async()=>{
  const fixture=setup(body=>({translations:[{id:0,text:body.instructions.includes('English (en)')?'Hello':'안녕하세요',source_language:'ko'}]}));
  assert.equal((await fixture.api.translate(['안녕하세요'])).skipped,1);assert.equal(fixture.bodies.length,0);
  fixture.set({targetLanguage:'en'});const english=await fixture.api.translate(['안녕하세요']);assert.equal(english.translations[0],'Hello');assert.equal(english.sourceLanguages[0],'ko');assert.equal(english.targetLanguage,'en');assert.match(fixture.bodies[0].instructions,/English \(en\)/);assert.doesNotMatch(fixture.bodies[0].instructions,/natural, readable Korean|conversational Korean/);
  const firstKey=fixture.api.key({account:{id:'a'},model:'m',style:'default',targetLanguage:'ko'},'source');const secondKey=fixture.api.key({account:{id:'a'},model:'m',style:'default',targetLanguage:'en'},'source');assert.notEqual(firstKey,secondKey);
  await fixture.api.translate(['안녕하세요']);assert.equal(fixture.bodies.length,1);
  fixture.set({targetLanguage:'ko'});assert.equal((await fixture.api.translate(['안녕하세요'])).skipped,1);
  const same=setup(()=>({translations:[{id:0,text:'A rewritten sentence',source_language:'en'}]}),'en');assert.deepEqual((await same.api.translate(['This stays unchanged.'])).translations,['This stays unchanged.']);same.scheduler.pause();fixture.scheduler.pause();
});
test('image recognition and correction use the selected English target even when the original is Korean',async()=>{
  const fixture=setup((body,number)=>{
    assert.match(body.instructions,/English \(en\)/);assert.doesNotMatch(body.instructions,/MUST contain Hangul|ALWAYS Korean/);
    return number===1?{original:'안녕하세요',translation:'你好',source_language:'ko',regions:[{box:[10,10,800,300],original:'안녕하세요',translation:'你好'}]}:{translations:[{id:0,text:'Hello',source_language:'ko'}]};
  },'en');const result=await fixture.api.image('data:image/png;base64,AAAA',true);assert.equal(result.translation,'Hello');assert.equal(result.regions[0].translation,'Hello');assert.equal(result.targetLanguage,'en');assert.equal(result.sourceLanguage,'ko');assert.equal(fixture.scheduler.stats.requests,2);fixture.scheduler.pause();
});
test('changing output language aborts old work, clears cache, and a stale context cannot send a request',async()=>{
  const state={active:'a',accounts:[{id:'a'}],settings:{...DEFAULTS,model:'m'}};
  const vault={load:async()=>state,settings:async()=>({...state.settings}),save:async()=>{},snapshot:async()=>({settings:{...state.settings}})};
  const service=new Service('fixture',()=>{},{vault});service.api.context=async()=>({});await service.init();service.api.cache.set('old',{});let oldSignal;
  const old=service.scheduler.enqueue(signal=>new Promise((resolve,reject)=>{oldSignal=signal;signal.addEventListener('abort',()=>reject(new Error('old work cancelled')),{once:true});}));await tick();const stopped=assert.rejects(old,/cancelled/);
  await service.dispatch({action:'settings',settings:{targetLanguage:'en',enabled:true}});await stopped;assert.equal(oldSignal.aborted,true);assert.equal(service.api.cache.size,0);assert.equal(state.settings.targetLanguage,'en');assert.equal(service.scheduler.paused,false);service.close();await service.persistTail;
  const fixture=setup(()=>{throw Error('stale request sent');});const context=await fixture.api.context();fixture.set({targetLanguage:'en'});await assert.rejects(()=>fixture.api.request(context,'source','instructions',new AbortController().signal),{code:'cancelled'});assert.equal(fixture.bodies.length,0);fixture.scheduler.pause();
});
test('Korean DOM sources translate to English with correct lang, while Chinese output under Korean is rejected',()=>{
  const window=new Window(),doc=window.document;doc.body.innerHTML='<p id="source">안녕하세요.</p>';
  const view=new TranslationDOM(doc),source=doc.getElementById('source');view.render(source,source.textContent,'Hello.',true,16,'ko','en');assert.ok(view.isDone(source));assert.equal(doc.querySelector('.kbt-output').lang,'en');assert.equal(doc.querySelector('.kbt-language').textContent,'KO');view.restoreAll();
  assert.equal(collectPageTargets(doc,'ytd-comment-view-model','en').length,1);assert.equal(source.textContent,'안녕하세요.');
  assert.throws(()=>view.render(source,source.textContent,'你好',true,16,'ko','en'),{code:'target_language'});assert.equal(doc.querySelector('.kbt-output'),null);
  const other=doc.createElement('p');other.textContent='Hello.';doc.body.append(other);assert.throws(()=>view.render(other,'Hello.','你好',true,16,'en','ko'),{code:'target_language'});assert.equal(doc.querySelector('.kbt-output'),null);window.happyDOM.abort();
});
