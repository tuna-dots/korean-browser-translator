import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {build} from 'esbuild';
import {DEFAULTS,validateSettings} from '../shared/policy.mjs';
import {normalizeDomain,normalizeDomains,domainOrigins,autoSiteAllowed} from '../shared/auto-sites.mjs';

test('custom sites normalize URLs and duplicates and match domain boundaries',()=>{
  assert.equal(normalizeDomain('https://WWW.Reddit.COM/r/example?x=1'),'reddit.com');
  assert.equal(normalizeDomain('EXAMPLE.com/path'),'example.com');
  assert.equal(normalizeDomain('https://예시.한국/'),'xn--vv4b11d.xn--3e0b707e');
  assert.deepEqual(normalizeDomains(['reddit.com','https://www.reddit.com/']),['reddit.com']);
  for(const value of ['*','*.com','https://*.example.com','chrome://settings','file:///C:/example','https://user:password@example.com','example .com','localhost','-example.com'])assert.throws(()=>normalizeDomain(value),{code:'invalid_settings'});
  assert.throws(()=>validateSettings({autoDomains:'example.com'}),{code:'invalid_settings'});
  assert.throws(()=>validateSettings({autoDomains:Array(101).fill('example.com')}),{code:'invalid_settings'});
  assert.deepEqual(validateSettings({autoDomains:['https://WWW.Reddit.com/r/test']}),{autoDomains:['reddit.com']});
  const settings={...DEFAULTS,autoDomains:['reddit.com']};
  for(const host of ['reddit.com','www.reddit.com','old.reddit.com'])assert.equal(autoSiteAllowed(host,settings),true);
  for(const host of ['notreddit.com','reddit.com.evil.example','youtube.com.evil.example'])assert.equal(autoSiteAllowed(host,settings),false);
  assert.equal(autoSiteAllowed('www.youtube.com',settings),true);
  assert.equal(autoSiteAllowed('www.youtube.com',{...settings,youtube:false}),false);
  assert.deepEqual(domainOrigins(['reddit.com']),['https://*.reddit.com/*','http://*.reddit.com/*']);
});

test('site menus request access in the click gesture, persist registration, reject denial and unregister on disable',async()=>{
  const output=await build({entryPoints:['extension/background.mjs'],bundle:true,format:'iife',write:false,platform:'browser'});
  let onClick,onMessage,onInstalled,nativeListener,onPermissionAdded;let permissionChecks=0;const id='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  let allowed=true;const granted=new Set(),registered=new Map(),calls=[],created=[],sent=[];
  const state={settings:{...DEFAULTS,model:'m'},queue:{paused:false},connected:true,planEnabled:true,active:'a'};
  const chrome={runtime:{id,getURL:p=>`chrome-extension://${id}/${p}`,connectNative:()=>({onMessage:{addListener:fn=>nativeListener=fn},onDisconnect:{addListener:()=>{}},postMessage:message=>{calls.push(message);if(message.action==='settings')Object.assign(state.settings,message.settings);queueMicrotask(()=>nativeListener({id:message.id,ok:true,result:message.action==='translate'?{translations:['번역']}:state}));}}),onMessage:{addListener:fn=>onMessage=fn},onInstalled:{addListener:fn=>onInstalled=fn},onStartup:{addListener:()=>{}}},storage:{local:{get:async()=>({...state,hostConnected:true}),set:async()=>{}},session:{get:async()=>({}),set:async()=>{}}},contextMenus:{onClicked:{addListener:fn=>onClick=fn},removeAll:fn=>fn(),create:menu=>created.push(menu)},permissions:{request:async({origins})=>{calls.push({action:'permission',origins});if(allowed)origins.forEach(origin=>granted.add(origin));return allowed;},contains:async({origins})=>{permissionChecks++;return origins.every(origin=>granted.has(origin));},onAdded:{addListener:fn=>onPermissionAdded=fn},onRemoved:{addListener:()=>{}}},scripting:{getRegisteredContentScripts:async()=>[...registered.values()],registerContentScripts:async scripts=>scripts.forEach(script=>registered.set(script.id,script)),updateContentScripts:async scripts=>scripts.forEach(script=>registered.set(script.id,script)),unregisterContentScripts:async({ids})=>ids.forEach(scriptId=>registered.delete(scriptId))},tabs:{sendMessage:async(tabId,message)=>sent.push({tabId,message}),create:async()=>{}},action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},alarms:{onAlarm:{addListener:()=>{}},create:()=>{}}};
  vm.runInNewContext(output.outputFiles[0].text,{chrome,URL,crypto:globalThis.crypto,setTimeout,clearTimeout,console});
  onInstalled();await new Promise(resolve=>setTimeout(resolve,5));assert.ok(created.some(menu=>menu.id==='kbt-auto-on'));assert.ok(created.some(menu=>menu.id==='kbt-auto-off'));calls.length=0;
  const tab={id:1,url:'https://www.reddit.com/r/test'};
  const enable=onClick({menuItemId:'kbt-auto-on',pageUrl:tab.url},tab);
  assert.equal(calls[0].action,'permission');assert.equal(calls.length,1);await enable;
  assert.deepEqual(Array.from(state.settings.autoDomains),['reddit.com']);assert.deepEqual(Array.from(registered.get('kbt-auto-sites').matches),domainOrigins(['reddit.com']));assert.equal(registered.get('kbt-auto-sites').persistAcrossSessions,true);assert.equal(registered.get('kbt-auto-sites').allFrames,false);
  assert.equal(registered.get('kbt-auto-sites').runAt,'document_end');
  registered.get('kbt-auto-sites').runAt='document_idle';onPermissionAdded();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(registered.get('kbt-auto-sites').runAt,'document_end');
  const checks=permissionChecks;const ui={id,url:`chrome-extension://${id}/options.html`};
  for(let i=0;i<3;i++)await new Promise(resolve=>onMessage({type:'HOST',action:'status'},ui,resolve));assert.equal(permissionChecks,checks);
  assert.ok(sent.some(({message})=>message.type==='AUTO_SITE_NOTICE'));
  const send=(url,type='AUTO_TRANSLATE')=>new Promise(resolve=>onMessage({type,texts:['Hello']},{id,tab,frameId:0,url},resolve));
  assert.equal((await send('https://old.reddit.com/test')).ok,true);assert.equal((await send('https://reddit.com.evil.example/')).error.code,'paused');assert.equal((await send(tab.url,'HOST')).error.code,'forbidden');
  granted.clear();assert.equal((await send(tab.url)).error.code,'paused');domainOrigins(['reddit.com']).forEach(origin=>granted.add(origin));
  await onClick({menuItemId:'kbt-auto-off',pageUrl:tab.url},tab);assert.deepEqual(Array.from(state.settings.autoDomains),[]);assert.equal(registered.size,0);assert.equal((await send(tab.url)).error.code,'paused');
  allowed=false;await onClick({menuItemId:'kbt-auto-on',pageUrl:'https://example.com/'},{id:2,url:'https://example.com/'});assert.deepEqual(Array.from(state.settings.autoDomains),[]);assert.equal(registered.size,0);
  // Built-in sites use their existing switches and do not request optional access.
  calls.length=0;await onClick({menuItemId:'kbt-auto-off',pageUrl:'https://www.youtube.com/'},tab);assert.equal(state.settings.youtube,false);
  await onClick({menuItemId:'kbt-auto-on',pageUrl:'https://www.youtube.com/'},tab);assert.equal(state.settings.youtube,true);assert.ok(!calls.some(call=>call.action==='permission'));
});
