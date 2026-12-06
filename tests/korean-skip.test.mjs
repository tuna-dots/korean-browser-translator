import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {needsTranslation,DEFAULTS} from '../shared/policy.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {TranslationDOM} from '../extension/dom.mjs';

const example='정확히는 호흡에 사용하는 속근육을 단련하는 거임.(ex 횡경막 잡아당기는 근육) 폐활량은 사람이 다 거기서 거기임.';
test('Korean comments with short English terms are skipped while foreign-only and mixed sentences remain eligible',()=>{
  for(const text of [example,'오늘 정말 amazing!','YouTube Premium으로 보고 있어요.','이거 really good 이네','ChatGPT로 번역하는 중ㅋㅋ','와 LOL','예시(e.g. 횡경막)입니다.','추가: P.S. 내일 봐요','링크 www.example.com 참고하세요','안녕 @EnglishUser','안내 ℹ️ 확인하세요'])assert.equal(needsTranslation(text),false,text);
  for(const text of ['ex','Hello','really good','YouTube Premium','오늘 I really enjoyed this!','예시(ex I really enjoyed this!)','오늘 今日は楽しい','한국어와 English words in a sentence','오늘 مرحبا'])assert.equal(needsTranslation(text),true,text);
});

test('the reported Korean example and incidental English never authenticate or call the model',async()=>{
  const scheduler=new Scheduler(DEFAULTS);let authenticated=0,requested=0;
  const api=new TranslationAPI({active:async()=>{authenticated++;throw Error('unexpected');}}, {},scheduler,async()=>{requested++;throw Error('unexpected');});
  const texts=[example,'오늘 정말 amazing!','ChatGPT로 번역해요.'];
  const result=await api.translate(texts);
  assert.deepEqual(result.translations,texts);assert.deepEqual(result.sourceLanguages,['ko','ko','ko']);assert.equal(result.skipped,3);assert.equal(authenticated,0);assert.equal(requested,0);assert.equal(scheduler.started.length,0);scheduler.pause();
});

test('model-labelled Korean rewrites are suppressed in streaming, final results and cache; foreign items still translate',async()=>{
  const original='YouTube ChatGPT API를 같이 쓰고 있어요.';assert.equal(needsTranslation(original),true);
  const account={id:'a'},settings={...DEFAULTS,model:'m'};const scheduler=new Scheduler(settings);let requests=0;
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'test-token'},scheduler,async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'m',visibility:'list'}]});
    requests++;assert.match(JSON.parse(options.body).instructions,/original text EXACTLY unchanged/);
    const result={translations:[{id:0,text:'유튜브와 챗지피티 API를 함께 사용합니다.',source_language:'ko-KR'},{id:1,text:'안녕하세요',source_language:'en'}]};
    return new Response(`data: ${JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify(result)})}\n\ndata: ${JSON.stringify({type:'response.completed'})}\n\n`);
  });
  const previews=[];const result=await api.translate([original,'Hello'],{onProgress:(id,item)=>previews.push({id,...item})});
  assert.equal(previews.find(item=>item.id===0).text,original);assert.deepEqual(result.translations,[original,'안녕하세요']);assert.deepEqual(result.sourceLanguages,['ko-KR','en']);
  assert.deepEqual((await api.translate([original])).translations,[original]);assert.equal(requests,1);scheduler.pause();
});

test('Korean-labelled or unchanged results leave the original DOM alone and remove a stale translation',()=>{
  const window=new Window();const doc=window.document;doc.body.innerHTML='<div id="source">YouTube ChatGPT API를 같이 쓰고 있어요.</div>';
  const source=doc.getElementById('source'),original=source.textContent,view=new TranslationDOM(doc);
  view.render(source,original,'다른 말로 바꾼 한국어',true,16,'mixed');assert.ok(view.isDone(source));
  view.render(source,original,'한국어를 다시 바꾼 문장',true,16,'ko-KR');assert.equal(doc.querySelector('.kbt-output'),null);assert.equal(source.classList.contains('kbt-source'),false);assert.equal(source.textContent,original);
  view.render(source,original,original,true,16,'mixed');assert.equal(doc.querySelector('.kbt-output'),null);window.happyDOM.abort();
});
