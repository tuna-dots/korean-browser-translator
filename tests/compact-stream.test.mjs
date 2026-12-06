import test from 'node:test';
import assert from 'node:assert/strict';
import {translationStream} from '../host/translation-stream.mjs';
import {parseTranslationItems,TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {DEFAULTS} from '../shared/policy.mjs';
import {OrderedPreview} from '../extension/translation-order.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const event=value=>new TextEncoder().encode('data: '+JSON.stringify(value)+'\n\n');

test('compact and legacy results preserve ids, source languages and escaped text at every stream split',()=>{
  const original='따옴표 "와 괄호 ] } [ 그리고 \\n\n새 줄🙂';
  const json=JSON.stringify({translations:[[1,'ja',original],{id:0,source_language:'en',text:'첫 결과'}]});
  for(let split=0;split<=json.length;split++){
    const items=[],push=translationStream(2,(id,item)=>items.push({id,...item}));push(json.slice(0,split));push(json.slice(split));
    assert.deepEqual(items,[{id:1,text:original,sourceLanguage:'ja'},{id:0,text:'첫 결과',sourceLanguage:'en'}]);
  }
  const characters=[],push=translationStream(2,(id,item)=>characters.push({id,...item}));for(const character of json)push(character);assert.equal(characters.length,2);
  assert.deepEqual(parseTranslationItems(json,2),[{text:'첫 결과',sourceLanguage:'en'},{text:original,sourceLanguage:'ja'}]);
});

test('compact previews wait for an entire item and reject malformed, duplicate and trailing items',()=>{
  const items=[],push=translationStream(2,(id,item)=>items.push({id,...item}));
  push('{"translations":[[0,"en","안녕');assert.equal(items.length,0);
  push('하세요"');assert.equal(items.length,0);push(']');assert.equal(items.length,1);
  push(',[0,"en","중복"],[1,"ja",["잘못된 중첩"]],[1,"ja","정상"]]}');
  push('[1,"ja","응답 뒤의 글"]');assert.deepEqual(items.map(item=>item.text),['안녕하세요','정상']);
  for(const value of [null,{translations:[[0,'en','하나'],[0,'ja','둘']]},{translations:[[0,'en','하나']]},{translations:[[0,'en','하나'],[2,'en','범위 밖']]},{translations:[[0,'en','하나'],[1,'ja','둘','extra']]},{translations:[[0,'en','하나'],[1,{},'둘']]},{translations:[[0,'en','하나'],null]}])assert.throws(()=>parseTranslationItems(JSON.stringify(value),2),{code:'translation_format'});
});

test('compact live response previews early, remains uncached until completion and propagates a late failure',async()=>{
  const account={id:'a'},settings={...DEFAULTS,model:'m'};let stream,body;
  const scheduler=new Scheduler(settings);
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture'},scheduler,async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'m',visibility:'list'}]});
    body=JSON.parse(options.body);return new Response(new ReadableStream({start(controller){stream=controller;}}));
  });
  try{
    const shown=[];let settled=false;
    const pending=api.translate(['Hello','Thanks'],{onProgress:(id,item)=>shown.push({id,...item})});pending.then(()=>{settled=true;},()=>{settled=true;});
    await tick();assert.match(body.instructions,/exactly \[id, source_language, translated_text\]/);
    stream.enqueue(event({type:'response.output_text.delta',delta:'{"translations":[[0,"en","안녕하세요"]'}));await tick();
    assert.deepEqual(shown,[{id:0,text:'안녕하세요',sourceLanguage:'en'}]);assert.equal(settled,false);assert.equal(api.cache.size,0);
    stream.enqueue(event({type:'response.output_text.delta',delta:',[1,"en","감사합니다"]]}'}));stream.enqueue(event({type:'response.completed'}));stream.close();
    assert.deepEqual((await pending).translations,['안녕하세요','감사합니다']);assert.equal(api.cache.size,2);
    const failed=api.translate(['Different text'],{onProgress:()=>{}});const rejected=assert.rejects(failed,{code:'subscription_sharing_usage_limit_exceeded'});await tick();
    stream.enqueue(event({type:'response.output_text.delta',delta:'{"translations":[[0,"en","다른 문장"]]}'}));
    stream.enqueue(event({type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}));stream.close();await rejected;
    assert.equal(api.cache.size,2);assert.equal(scheduler.paused,true);
  }finally{scheduler.pause();}
});

test('visible cached chat results bypass a missing offscreen prefix while visible rows remain ordered',()=>{
  const rendered=[],visible=new Set([0,1,2]),preview=new OrderedPreview(3,(item,id)=>{if(visible.has(id))rendered.push(item.text);});
  preview.accept({id:2,text:'셋'});preview.advance(i=>!visible.has(i));assert.deepEqual(rendered,[]);
  visible.delete(0);preview.advance(i=>!visible.has(i));assert.deepEqual(rendered,[]);
  preview.accept({id:1,text:'둘'});assert.deepEqual(rendered,['둘','셋']);
  visible.add(0);preview.accept({id:0,text:'다시 보이는 하나'});preview.accept({id:0,text:'중복'});assert.deepEqual(rendered,['둘','셋','다시 보이는 하나']);
  const hidden=[],second=new OrderedPreview(2,(item,id)=>{if(id===1)hidden.push(item.text);});second.accept({id:1,text:'화면에 남은 번역'});second.advance(i=>i===0);assert.deepEqual(hidden,['화면에 남은 번역']);second.accept({id:0,text:'화면 밖 늦은 결과'});assert.equal(hidden.length,1);
});
