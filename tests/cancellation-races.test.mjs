import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {build} from 'esbuild';
import {DEFAULTS} from '../shared/policy.mjs';
import {checkedFetch} from '../host/http.mjs';

test('a timed-out connection reports a retryable timeout rather than a user cancellation',async()=>{
  const timeout=new AbortController();timeout.abort(new DOMException('Timed out','TimeoutError'));
  await assert.rejects(checkedFetch('https://fixture.invalid/',{signal:timeout.signal},async()=>{throw timeout.signal.reason;}),{code:'request_timeout'});
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(checkedFetch('https://fixture.invalid/',{signal:cancelled.signal},async()=>{throw cancelled.signal.reason;}),{code:'cancelled'});
});

test('scroll cancellation arriving before settings are read prevents native translation',async()=>{
  const output=await build({entryPoints:['extension/background.mjs'],bundle:true,format:'iife',write:false,platform:'browser'});
  let listener,nativeListener,releaseRead;const calls=[];const id='eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const state={settings:{...DEFAULTS,model:'m'},queue:{paused:false},connected:true,planEnabled:true,active:'a'};
  const chrome={runtime:{id,getURL:p=>`chrome-extension://${id}/${p}`,onMessage:{addListener:fn=>listener=fn},onInstalled:{addListener:()=>{}},onStartup:{addListener:()=>{}},connectNative:()=>({onMessage:{addListener:fn=>nativeListener=fn},onDisconnect:{addListener:()=>{}},postMessage:message=>{calls.push(message);queueMicrotask(()=>nativeListener({id:message.id,ok:true,result:{translations:['늦은 번역']}}));}})},storage:{local:{get:()=>new Promise(resolve=>releaseRead=()=>resolve(state)),set:async()=>{}},session:{get:async()=>({})}},tabs:{},contextMenus:{onClicked:{addListener:()=>{}}},alarms:{create:()=>{},onAlarm:{addListener:()=>{}}}};
  vm.runInNewContext(output.outputFiles[0].text,{chrome,URL,crypto:globalThis.crypto,setTimeout,clearTimeout,console});
  const page={id,tab:{id:1},frameId:0,documentId:'doc',url:'https://www.youtube.com/watch?v=fixture'};
  const send=(message,sender=page)=>new Promise(resolve=>listener(message,sender,resolve));
  const request=send({type:'AUTO_TRANSLATE',texts:['Scrolled out'],streamId:'visible-chat'});
  assert.equal((await send({type:'CANCEL_TRANSLATION',streamId:'visible-chat'},{...page,documentId:'other'})).result.cancelled,false);
  const cancellation=await send({type:'CANCEL_TRANSLATION',streamId:'visible-chat'});releaseRead();const result=await request;
  assert.equal(cancellation.result.cancelled,true);assert.equal(result.error?.code,'cancelled');assert.equal(calls.length,0);
});
