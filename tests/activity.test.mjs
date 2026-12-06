import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {TranslationActivity,mountActivity} from '../extension/activity.mjs';
import {rpc,observeTranslationActivity} from '../extension/rpc.mjs';
import {completeResponse} from '../host/api.mjs';
test('click retries once, retains new failures, and blocks terminal errors',async()=>{
  const a=new TranslationActivity();let count=0,release;const gate=new Promise(r=>release=r);
  const run=async()=>{count++;await gate;};a.offerRetry(run,{code:'network_error'});
  const first=a.retryAll();await a.retryAll();release();await first;assert.equal(count,1);assert.equal(a.state(),'idle');
  a.offerRetry(run,{code:'http_401',message:'login'});const messages=[];await a.retryAll(undefined,text=>messages.push(text));assert.equal(count,1);assert.match(messages[0],/login/);assert.equal(a.state(),'error');
  a.clear();const failed=()=>{a.offerRetry(failed,{code:'network_error'});};a.offerRetry(failed);await a.retryAll();assert.equal(a.retries.size,1);
});
test('server lifecycle and raw deltas report activity before translated JSON is complete',async()=>{
  const events=[{type:'response.created'},{type:'response.in_progress'},{type:'response.output_text.delta',delta:'hello'},{type:'response.completed'}];
  const response=new Response(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''));
  const phases=[];assert.equal(await completeResponse(response,()=>{},phase=>phases.push(phase)),'hello');
  assert.deepEqual(phases,events.map(()=>'receiving'));
});
test('only observed responses spin; silence pauses and new data resumes',()=>{
  let now=0;const a=new TranslationActivity(()=>now);
  a.accept({type:'start',id:'a'});assert.equal(a.state(),'queued');
  a.accept({type:'sent',id:'a'});assert.equal(a.state(),'waiting');
  a.accept({type:'receiving',id:'a'});assert.equal(a.state(),'working');
  now=2001;assert.equal(a.state(),'waiting');
  a.accept({type:'progress',id:'a'});assert.equal(a.state(),'working');
  a.accept({type:'error',id:'a'});assert.equal(a.state(),'error');
  now+=10001;assert.equal(a.state(),'idle');
  a.accept({type:'progress',id:'a'});assert.equal(a.state(),'idle');
});
test('parallel requests and cancellation do not leave a false spinner',()=>{
  const a=new TranslationActivity();a.accept({type:'start',id:'a'});a.accept({type:'start',id:'b'});
  a.accept({type:'receiving',id:'b'});a.accept({type:'error',id:'a'});assert.equal(a.state(),'working');
  a.accept({type:'cancel',id:'b'});assert.equal(a.jobs.size,0);a.clear();assert.equal(a.state(),'idle');
});
test('badge is isolated, nonblocking and hides on completion',()=>{
  const w=new Window(),a=new TranslationActivity(),v=mountActivity(w.document,a);
  a.accept({type:'start',id:'a'});v.render();const badge=v.host.shadowRoot.querySelector('.badge');
  assert.equal(badge.hidden,false);assert.equal(badge.dataset.state,'queued');assert.equal(v.host.style.pointerEvents,'none');
  a.accept({type:'finish',id:'a'});v.render();assert.equal(badge.hidden,true);w.happyDOM.abort();
});
test('RPC routes text streams and emits failure/cancellation accurately',async()=>{
  const events=[];const stop=observeTranslationActivity(e=>events.push(e));let request;
  globalThis.chrome={runtime:{sendMessage:async value=>{request=value;return{ok:true,result:{}};}}};
  try{await rpc('TEXT_TRANSLATE',{texts:['hello']});assert.ok(request.streamId);assert.deepEqual(events.map(e=>e.type),['start','finish']);
    chrome.runtime.sendMessage=async()=>({ok:false,error:{code:'network_error',message:'error'}});
    await assert.rejects(rpc('AUTO_TRANSLATE',{texts:['hello']}));assert.equal(events.at(-1).type,'error');
  }finally{stop();delete globalThis.chrome;}
});
