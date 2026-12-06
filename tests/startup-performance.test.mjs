import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {build} from 'esbuild';
import {Service} from '../host/service.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {DEFAULTS} from '../shared/policy.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));

test('cold host reuses persisted pause state without an encryption write; actual changes still persist',async()=>{
  for(const paused of [false,true]){
    const state={active:'a',accounts:[{id:'a'}],settings:{...DEFAULTS,model:'m'},stop:{paused,reason:null}};
    let writes=0;const vault={load:async()=>state,settings:async()=>state.settings,save:async()=>{writes++;}};
    const service=new Service('fixture',()=>{},{vault});await service.init();
    assert.equal(service.scheduler.paused,paused);assert.equal(writes,0);
    if(paused)service.scheduler.resume();else service.scheduler.pause();
    await service.persistTail;assert.equal(writes,1);assert.equal(state.stop.paused,!paused);service.close();
  }
  const state={active:'',accounts:[],settings:DEFAULTS,stop:{paused:false,reason:null}};
  let writes=0;const service=new Service('fixture',()=>{},{vault:{load:async()=>state,settings:async()=>state.settings,save:async()=>{writes++;}}});
  await service.init();assert.equal(state.stop.paused,true);assert.equal(writes,1);service.close();
});

test('concurrent first translations share one model lookup; cleared or failed lookups cannot poison the cache',async()=>{
  const account={id:'a'},settings={...DEFAULTS,model:'m'};
  let calls=0,release;const scheduler=new Scheduler(settings);
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture'},scheduler,async()=>{calls++;return new Promise(resolve=>{release=()=>resolve(Response.json({models:[{slug:'m',visibility:'list'}]}));});});
  const contexts=Array.from({length:8},()=>api.context());await tick();assert.equal(calls,1);release();await Promise.all(contexts);
  await api.context();assert.equal(calls,1);
  api.clear();const stale=assert.rejects(api.models(),{code:'cancelled'});await tick();api.clear();release();await stale;assert.equal(api.catalog.size,0);
  const fresh=api.models();await tick();assert.equal(calls,3);release();await fresh;
  api.clear();api.fetcher=async()=>{throw new Error('fixture network failure');};await assert.rejects(api.models());assert.equal(api.catalogRequests.size,0);
  api.fetcher=async()=>Response.json({models:[{slug:'m',visibility:'list'}]});await api.models();assert.equal(api.catalog.size,1);scheduler.pause();
});

test('simultaneous page/frame startup shares fresh native state; navigation cancels only old tab work',async()=>{
  const output=await build({entryPoints:['extension/background.mjs'],bundle:true,format:'iife',write:false,platform:'browser'});
  let listener,nativeListener,onUpdated,onRemoved;const calls=[],held=new Map(),previews=[];
  const id='dddddddddddddddddddddddddddddddd';const state={settings:{...DEFAULTS,model:'m'},queue:{paused:false},connected:true,planEnabled:true,active:'a'};
  const chrome={runtime:{id,getURL:p=>`chrome-extension://${id}/${p}`,onMessage:{addListener:fn=>listener=fn},onInstalled:{addListener:()=>{}},onStartup:{addListener:()=>{}},connectNative:()=>({onMessage:{addListener:fn=>nativeListener=fn},onDisconnect:{addListener:()=>{}},postMessage:message=>{
    calls.push(message);if(message.action==='translate'){held.set(message.streamId,message);return;}
    if(message.action==='cancelTranslation'){const old=held.get(message.streamId);held.delete(message.streamId);if(old)nativeListener({id:old.id,ok:false,error:{code:'cancelled',message:'fixture cancelled'}});}
    setTimeout(()=>nativeListener({id:message.id,ok:true,result:message.action==='status'?state:{cancelled:true}}),10);
  }})},storage:{local:{get:async()=>({settings:DEFAULTS,hostConnected:false}),set:async()=>{}},session:{get:async()=>({})}},action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},tabs:{onUpdated:{addListener:fn=>onUpdated=fn},onRemoved:{addListener:fn=>onRemoved=fn},sendMessage:async(...args)=>previews.push(args)},contextMenus:{onClicked:{addListener:()=>{}}},alarms:{create:()=>{},onAlarm:{addListener:()=>{}}}};
  vm.runInNewContext(output.outputFiles[0].text,{chrome,URL,crypto:globalThis.crypto,setTimeout,clearTimeout,console});
  const sender=(tabId,documentId='old')=>({id,tab:{id:tabId},frameId:0,documentId,url:'https://www.youtube.com/watch?v=fixture'});
  const send=(message,tabId,documentId)=>new Promise(resolve=>listener(message,sender(tabId,documentId),resolve));
  const states=await Promise.all(Array.from({length:6},(_,i)=>send({type:'GET_PUBLIC_STATE'},i+1)));
  assert.equal(calls.filter(call=>call.action==='status').length,1);assert.ok(states.every(value=>value.result.hostConnected&&value.result.connected&&!value.result.queue.paused));
  await send({type:'GET_PUBLIC_STATE'},1);assert.equal(calls.filter(call=>call.action==='status').length,2);
  const old=send({type:'AUTO_TRANSLATE',texts:['Old text'],streamId:'old-client'},1),other=send({type:'AUTO_TRANSLATE',texts:['Other tab'],streamId:'other-client'},2);
  await tick();assert.equal(held.size,2);const [oldId,otherId]=[...held.keys()];onUpdated(1,{status:'loading'});
  assert.equal((await old).error.code,'cancelled');assert.equal(held.size,1);assert.ok(held.has(otherId));
  nativeListener({event:{type:'translation_progress',streamId:oldId,item:{id:0,text:'늦은 번역'}}});assert.equal(previews.length,0);
  const fresh=send({type:'AUTO_TRANSLATE',texts:['New page'],streamId:'new-client'},1,'new');await tick();
  const freshId=[...held.keys()].find(key=>key!==otherId);onUpdated(1,{status:'complete'});assert.ok(held.has(freshId));
  const message=held.get(freshId);held.delete(freshId);nativeListener({id:message.id,ok:true,result:{translations:['새 페이지']}});assert.equal((await fresh).ok,true);
  onRemoved(2);assert.equal((await other).error.code,'cancelled');assert.equal(held.size,0);
  const requestsBefore=calls.filter(call=>call.action==='translate').length;
  onUpdated(8,{status:'loading'},{url:'https://unrelated.example/'});await tick();assert.equal(calls.filter(call=>call.action==='ping').length,0);
  for(let i=0;i<8;i++)onUpdated(9,{status:'loading'},{url:'https://www.youtube.com/watch?v=warming'});
  await tick();assert.equal(calls.filter(call=>call.action==='ping').length,1);
  assert.equal(calls.filter(call=>call.action==='translate').length,requestsBefore);assert.equal(calls.some(call=>call.action==='resume'),false);
});

test('a reloaded page requesting identical text avoids the abandoned in-flight promise',async()=>{
  const account={id:'a'},settings={...DEFAULTS,model:'m',maxConcurrent:1};
  let oldStream,requests=0;const scheduler=new Scheduler(settings);
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture'},scheduler,async url=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'m',visibility:'list'}]});
    requests++;if(requests===1)return new Response(new ReadableStream({start(controller){oldStream=controller;}}));
    return new Response('data: '+JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify({translations:[{id:0,text:'새 페이지의 번역',source_language:'en'}]})})+'\n\ndata: '+JSON.stringify({type:'response.completed'})+'\n\n');
  });
  const controller=new AbortController();const old=api.translate(['Same text'],{signal:controller.signal});await tick();const abandoned=[...api.inflight.values()][0];
  const cancelled=assert.rejects(old,{code:'cancelled'});controller.abort();await cancelled;
  const fresh=api.translate(['Same text']);await tick();assert.notEqual([...api.inflight.values()][0],abandoned);assert.equal(scheduler.queue.length,1);
  oldStream.error(new DOMException('Aborted','AbortError'));assert.deepEqual((await fresh).translations,['새 페이지의 번역']);assert.equal(requests,2);
  await tick();assert.equal(api.inflight.size,0);assert.equal(api.cache.size,1);scheduler.pause();
});

test('GET_PUBLIC_STATE survives loading race and activated auto-site tabs auto-inject content script without refresh',async()=>{
  const output=await build({entryPoints:['extension/background.mjs'],bundle:true,format:'iife',write:false,platform:'browser'});
  let listener,nativeListener,onUpdated,onActivated,releaseStorage;
  const injected=[];const aliveTabs=new Set([12]);
  const id='eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const state={settings:{...DEFAULTS,model:'m',enabled:true,youtube:true},queue:{paused:false},connected:true,planEnabled:true,active:'a'};
  let firstRead=true;
  const chrome={
    runtime:{
      id,getURL:p=>`chrome-extension://${id}/${p}`,
      onMessage:{addListener:fn=>listener=fn},
      onInstalled:{addListener:()=>{}},
      onStartup:{addListener:()=>{}},
      connectNative:()=>({
        onMessage:{addListener:fn=>nativeListener=fn},
        onDisconnect:{addListener:()=>{}},
        postMessage:message=>{queueMicrotask(()=>nativeListener({id:message.id,ok:true,result:state}));}
      })
    },
    storage:{
      local:{
        get:()=>{if(firstRead){firstRead=false;return new Promise(r=>{releaseStorage=()=>r(state);});}return Promise.resolve(state);},
        set:async()=>{}
      },
      session:{get:async()=>({})}
    },
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
    scripting:{
      insertCSS:async req=>{injected.push(['css',req.target.tabId]);},
      executeScript:async req=>{injected.push(['js',req.target.tabId]);aliveTabs.add(req.target.tabId);}
    },
    tabs:{
      onUpdated:{addListener:fn=>onUpdated=fn},
      onActivated:{addListener:fn=>onActivated=fn},
      onRemoved:{addListener:()=>{}},
      get:async tabId=>({id:tabId,url:tabId===11?'https://www.youtube.com/watch?v=first':tabId===12?'https://www.youtube.com/watch?v=already':'https://example.org/'}),
      sendMessage:async(tabId,msg)=>{if(msg.type==='KBT_PING'&&!aliveTabs.has(tabId))throw new Error('no receiver');return {ready:true};}
    },
    contextMenus:{onClicked:{addListener:()=>{}}},
    alarms:{create:()=>{},onAlarm:{addListener:()=>{}}}
  };
  vm.runInNewContext(output.outputFiles[0].text,{chrome,URL,crypto:globalThis.crypto,setTimeout,clearTimeout,console});
  const sender={id,tab:{id:11},frameId:0,documentId:'doc1',url:'https://www.youtube.com/watch?v=first'};
  const pendingState=new Promise(resolve=>listener({type:'GET_PUBLIC_STATE'},sender,resolve));
  onUpdated(11,{status:'loading'},{url:sender.url});
  releaseStorage();
  const res=await pendingState;
  assert.equal(res.ok,true);
  assert.equal(res.result.hostConnected,true);
  assert.equal(res.result.connected,true);

  onActivated({tabId:11});
  onActivated({tabId:12});
  onActivated({tabId:13});
  await new Promise(r=>setTimeout(r,20));
  assert.deepEqual(injected,[['css',11],['js',11]]);
});
