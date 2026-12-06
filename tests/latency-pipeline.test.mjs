import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {translationStream} from '../host/translation-stream.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {DEFAULTS} from '../shared/policy.mjs';
import {OrderedPreview,PagePreviews} from '../extension/translation-order.mjs';
import {TranslationDOM} from '../extension/dom.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const event=value=>new TextEncoder().encode('data: '+JSON.stringify(value)+'\n\n');

test('partial tuple text is readable before the item completes, and every fragmented escape stays valid',()=>{
  const text='먼저 읽을 수 있는 한국어 번역입니다. "따옴표" \\u123 \\n\n😀 계속 이어집니다.';
  const json=JSON.stringify({translations:[[0,'en',text]]});
  for(let split=1;split<json.length;split++){
    const previews=[],items=[],push=translationStream(1,(id,item)=>items.push(item),(id,item)=>previews.push(item));
    push(json.slice(0,split));push(json.slice(split));
    assert.deepEqual(items,[{text,sourceLanguage:'en'}]);
    for(const item of previews){assert.equal(item.partial,true);assert.ok(text.startsWith(item.text),item.text);assert.ok(!/[\uD800-\uDBFF]$/.test(item.text));}
  }
  const seen=[],push=translationStream(1,()=>seen.push('complete'),(id,item)=>seen.push(item.text));
  push('{"translations":[[0,"en","앞부분부터 곧바로 읽을 수');assert.equal(seen.length,1);
  push(' 있습니다."]]}');assert.equal(seen.at(-1),'complete');
  for(const prefix of ['{"translations":[[8,"en","잘못된 번호이므로 표시 금지','{"translations":[[0,{},"언어 정보가 잘못되었으므로 표시 금지']){
    const invalid=[];translationStream(1,()=>{},(_,item)=>invalid.push(item))(prefix);assert.deepEqual(invalid,[]);
  }
});

test('partial updates never release the next visible row or overwrite a completed row',()=>{
  const seen=[],preview=new OrderedPreview(2,item=>seen.push(item.text));
  preview.accept({id:1,text:'두 번째 결과'});
  preview.accept({id:0,text:'첫 번째 도착분',partial:true});assert.deepEqual(seen,['첫 번째 도착분']);
  preview.accept({id:0,text:'첫 번째 도착분과 이어지는 글',partial:true});assert.equal(preview.next,0);
  preview.accept({id:0,text:'첫 번째 완성본'});assert.deepEqual(seen.slice(-2),['첫 번째 완성본','두 번째 결과']);
  preview.accept({id:0,text:'늦은 부분',partial:true});assert.equal(seen.at(-1),'두 번째 결과');
  preview.accept({id:0,text:'최종 교정본',final:true});assert.equal(seen.at(-1),'최종 교정본');
});

test('parallel page batches show in order, retain completed corrections, and unblock after cancellation',async()=>{
  const shown=[],queue=new PagePreviews();const one=queue.add(2,item=>shown.push(item.text)),two=queue.add(1,item=>shown.push(item.text));
  let released=false;two.done.then(()=>{released=true;});
  two.accept({id:0,text:'나중 묶음의 미리보기'});two.accept({id:0,text:'나중 묶음의 최종 교정',final:true});await tick();assert.equal(released,false);assert.deepEqual(shown,[]);
  one.accept({id:0,text:'위쪽 먼저',partial:true});assert.deepEqual(shown,['위쪽 먼저']);
  one.accept({id:0,text:'위쪽 완성'});one.accept({id:1,text:'그 다음 완성'});await two.done;
  assert.deepEqual(shown,['위쪽 먼저','위쪽 완성','그 다음 완성','나중 묶음의 최종 교정']);
  one.accept({id:0,text:'위쪽 최종 교정',final:true});assert.equal(shown.at(-1),'위쪽 최종 교정');
  const failed=queue.add(1,item=>shown.push(item.text)),ready=queue.add(1,item=>shown.push(item.text));
  ready.accept({id:0,text:'취소 뒤 계속'});failed.cancel();await ready.done;assert.equal(shown.at(-1),'취소 뒤 계속');
  failed.accept({id:0,text:'취소된 이전 결과'});assert.equal(shown.at(-1),'취소 뒤 계속');
  const first=queue.add(1,()=>{}),later=queue.add(1,()=>{});later.cancel();await later.done;first.cancel();assert.equal(queue.queue.length,0);
});

test('streaming updates reuse the output and source nodes, finalization clears busy state and rollback restores links',()=>{
  const window=new Window();try{
    const document=window.document;document.body.innerHTML='<div id="original">A long comment with <a href="https://example.com">a link</a>.</div>';
    const source=document.querySelector('#original'),link=source.querySelector('a'),original=source.textContent,view=new TranslationDOM(document);
    view.render(source,original,'처음 도착한 부분입니다',true,16,'en','ko',true);const output=source.previousSibling,text=output.querySelector('.kbt-translation-text');
    assert.equal(output.getAttribute('aria-busy'),'true');
    view.render(source,original,'처음 도착한 부분입니다. 이제 완성되었습니다.',true,16,'en','ko');
    assert.equal(source.previousSibling,output);assert.equal(output.querySelector('.kbt-translation-text'),text);assert.equal(source.querySelector('a'),link);assert.equal(output.getAttribute('aria-busy'),'false');
    assert.equal(document.querySelectorAll('.kbt-language').length,1);view.restore(source);assert.equal(document.querySelector('.kbt-output'),null);assert.equal(source.querySelector('a'),link);
  }finally{window.happyDOM.abort();}
});

test('partial host results validate target language, stay uncached, and still fail on a late usage error',async()=>{
  const account={id:'a'},settings={...DEFAULTS,model:'m'};let controller;
  const scheduler=new Scheduler(settings),api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture'},scheduler,async url=>url.endsWith('/models')?Response.json({models:[{slug:'m',visibility:'list'}]}):new Response(new ReadableStream({start(value){controller=value;}})));
  try{
    const shown=[],pending=api.translate(['A long comment to translate'],{onProgress:(id,item)=>shown.push(item)}),check=assert.rejects(pending,{code:'subscription_sharing_usage_limit_exceeded'});await tick();
    controller.enqueue(event({type:'response.output_text.delta',delta:'{"translations":[[0,"en","앞부분은 지금 읽을 수 있습니다'}));await tick();assert.equal(shown[0].partial,true);assert.equal(api.cache.size,0);
    controller.enqueue(event({type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}));controller.close();await check;assert.equal(api.cache.size,0);
    scheduler.resume();const wrong=[],retry=api.translate(['Another source text'],{forceTarget:true,onProgress:(id,item)=>wrong.push(item)}),wrongCheck=assert.rejects(retry,{code:'target_language'});await tick();
    controller.enqueue(event({type:'response.output_text.delta',delta:'{"translations":[[0,"en","This is still English and must not be shown'}));await tick();assert.deepEqual(wrong,[]);
    controller.enqueue(event({type:'response.output_text.delta',delta:'"]]}'}));controller.enqueue(event({type:'response.completed'}));controller.close();await wrongCheck;assert.equal(api.cache.size,0);
  }finally{scheduler.pause();}
});
