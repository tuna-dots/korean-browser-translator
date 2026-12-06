import { HOST, DEFAULTS, validateTexts, validateComposerRevision, validateSettings, publicError, AppError, LIMITS } from '../shared/policy.mjs';
import {autoSiteAllowed,normalizeDomain,domainOrigins,domainMatches,builtInSite} from '../shared/auto-sites.mjs';
import {fetchOriginalImage} from './original-image.mjs';
import {replaceXDraft} from './x-draft.mjs';
let port; let portReady=false; const pending=new Map(); let sequence=0;
let siteUpdate=Promise.resolve();let autoScriptKey;let permissionEpoch=0;
function updateAutoScripts(settings){
  siteUpdate=siteUpdate.catch(()=>{}).then(async()=>{
    if(!chrome.scripting?.getRegisteredContentScripts)return;
    const epoch=permissionEpoch,key=JSON.stringify([settings.enabled,settings.autoDomains??[],epoch]);
    if(autoScriptKey===key)return;
    const candidates=settings.enabled?(settings.autoDomains??[]):[];
    const granted=await Promise.all(candidates.map(domain=>chrome.permissions.contains({origins:domainOrigins([domain])})));
    const domains=candidates.filter((_,i)=>granted[i]);
    const matches=domainOrigins(domains),id='kbt-auto-sites';
    const [previous]=await chrome.scripting.getRegisteredContentScripts({ids:[id]});
    if(!matches.length){if(previous)await chrome.scripting.unregisterContentScripts({ids:[id]});if(epoch===permissionEpoch)autoScriptKey=key;return;}
    const script={id,matches,js:['content.js'],css:['content.css'],runAt:'document_end',allFrames:false,persistAcrossSessions:true};
    if(previous){if(previous.runAt!==script.runAt||JSON.stringify([...previous.matches].sort())!==JSON.stringify([...matches].sort()))await chrome.scripting.updateContentScripts([script]);}
    else await chrome.scripting.registerContentScripts([script]);
    if(epoch===permissionEpoch)autoScriptKey=key;
  });
  return siteUpdate;
}
const translationRoutes=new Map();
const preparingTranslations=new Map();
const translationKey=(sender,clientId)=>JSON.stringify([sender.tab?.id,sender.frameId,sender.documentId,clientId]);
const retries=new Map();
const tabEpochs=new Map();
function cancelTabTranslations(tabId){
  tabEpochs.set(tabId,(tabEpochs.get(tabId)??0)+1);
  for(const task of preparingTranslations.values())if(task.tabId===tabId)task.cancelled=true;
  for(const [streamId,route]of translationRoutes)if(route.tabId===tabId){translationRoutes.delete(streamId);native('cancelTranslation',{streamId}).catch(()=>{});}
  for(const [token,retry]of retries)if(retry.sender.tab?.id===tabId)retries.delete(token);
}
let warming;
const injectingTabs=new Set();
async function canAutoInject(hostname,settings){
  if(!settings?.enabled||!autoSiteAllowed(hostname,settings))return false;
  if(builtInSite(hostname))return true;
  if(!chrome.permissions?.contains)return false;
  for(const domain of settings.autoDomains??[]){
    if(domainMatches(hostname,domain)&&await chrome.permissions.contains({origins:domainOrigins([domain])}))return true;
  }
  return false;
}
async function ensureAutoTab(tab,explicitSettings){
  if(!tab?.id||tab.discarded||!tab.url||injectingTabs.has(tab.id))return;
  let parsed;
  try{parsed=new URL(tab.url);}catch{return;}
  if(!['https:','http:'].includes(parsed.protocol))return;
  if(!chrome.tabs?.sendMessage||!chrome.scripting?.executeScript)return;
  const settings=explicitSettings??{...DEFAULTS,...(await chrome.storage.local.get(['settings'])).settings};
  if(!await canAutoInject(parsed.hostname,settings))return;
  injectingTabs.add(tab.id);
  try{
    try{await chrome.tabs.sendMessage(tab.id,{type:'KBT_PING'},{frameId:0});return;}catch{}
    const target={tabId:tab.id,allFrames:Boolean(builtInSite(parsed.hostname))};
    await chrome.scripting.insertCSS?.({target,files:['content.css']}).catch(()=>{});
    await chrome.scripting.executeScript({target,files:['content.js']});
  }catch{}
  finally{injectingTabs.delete(tab.id);}
}
async function ensureAutoTabs(explicitSettings){
  if(!chrome.tabs?.query)return;
  const settings=explicitSettings??{...DEFAULTS,...(await chrome.storage.local.get(['settings'])).settings};
  if(!settings?.enabled)return;
  const tabs=await chrome.tabs.query({}).catch(()=>[]);
  for(const tab of tabs)void ensureAutoTab(tab,settings);
}
async function warmHost(url){
  try{
    const parsed=new URL(url);if(!['https:','http:'].includes(parsed.protocol))return;
    const {settings}=await chrome.storage.local.get(['settings']);
    if(!settings?.enabled||!autoSiteAllowed(parsed.hostname,settings)||warming)return;
    // Start only the local connection while the page loads. No inference,
    // account refresh, automatic resume or cached authorization is involved.
    const work=native('ping');warming=work;
    try{await work;}finally{if(warming===work)warming=null;}
  }catch{}
}
chrome.tabs?.onUpdated?.addListener((tabId,change,tab)=>{
  if(change.status==='loading'){cancelTabTranslations(tabId);warmHost(change.url??tab?.url);}
  else if(change.status==='complete'&&tab?.url){void ensureAutoTab(tab);}
});
chrome.tabs?.onActivated?.addListener(({tabId})=>{
  chrome.tabs?.get?.(tabId).then(tab=>{if(tab?.url)void ensureAutoTab(tab);}).catch(()=>{});
});
chrome.tabs?.onRemoved?.addListener(cancelTabTranslations);
const retryable=new Set(['AUTO_TRANSLATE','TEXT_TRANSLATE','TITLE_TRANSLATE','IMAGE_TRANSLATE','RESULT_IMAGE','TRANSLATE_TEXT']);
function retryError(error,message,sender){
  const result=publicError(error);
  if(!retryable.has(message?.type)||['cancelled','forbidden','invalid_message','invalid_input','invalid_image'].includes(result.code))return result;
  for(const [key,value]of retries)if(value.expires<Date.now())retries.delete(key);
  while(retries.size>=16)retries.delete(retries.keys().next().value);
  const retryToken=crypto.randomUUID();retries.set(retryToken,{message:{...message},errorCode:result.code,notBefore:Date.now()+Math.max(0,Number(result.retryAfterMs)||0),sender,expires:Date.now()+600000});return{...result,retryToken};
}
const pageActions=new Set(['AUTO_TRANSLATE','TEXT_TRANSLATE','TITLE_TRANSLATE','COMPOSER_TRANSLATE','REPLACE_X_DRAFT','CANCEL_TRANSLATION','GET_PUBLIC_STATE','IMAGE_TRANSLATE','IMAGE_EDIT_REGION','LOCAL_INPAINT','RETRY_TRANSLATION']);
const privileged=new Set(['status','models','login','cancelLogin','switchAccount','logout','settings','pause','resume','ocrLanguages','clearCache','image','ocr','setProviderKey','detectCli','localInpaintStatus']);
function native(action, payload={}, attempt=0) {
  if(!port) {
    try { port=chrome.runtime.connectNative(HOST); }
    catch {return Promise.reject(new AppError('host_missing','로컬 보조 프로그램을 설치해 주세요.'));}
    let startupError;
    const currentPort=port;
    currentPort.onMessage.addListener(message=>{
      portReady=true;
      if(message.event){
        if(message.event.type==='error'&&message.event.error?.code==='host_busy')startupError=message.event.error;
        handleEvent(message.event);return;
      }
      const task=pending.get(message.id);if(!task)return;clearTimeout(task.timer);pending.delete(message.id);
      if(message.ok)task.resolve(message.result);else task.reject(new AppError(message.error?.code??'host_error',message.error?.message??'보조 프로그램 처리에 실패했습니다.',message.error??{}));
    });
    currentPort.onDisconnect.addListener(()=>{
      void chrome.runtime.lastError;
      const wasReady=portReady;
      if(port===currentPort){port=null;portReady=false;}
      const error=startupError?new AppError(startupError.code,startupError.message):new AppError('host_missing','로컬 보조 프로그램에 연결할 수 없습니다. 설치 안내를 확인해 주세요.');
      const tasks=[...pending.values()];pending.clear();
      let retriedAny=false;
      for(const task of tasks){
        clearTimeout(task.timer);
        if(wasReady&&!startupError&&task.attempt===0&&task.action!=='login'){
          retriedAny=true;
          setTimeout(()=>native(task.action,task.payload,1).then(task.resolve,task.reject),220);
        }else{
          task.reject(error);
        }
      }
      if(!retriedAny){
        chrome.storage.local.set({hostConnected:false,connectionError:error.message});chrome.action.setBadgeText({text:'!'});chrome.action.setBadgeBackgroundColor({color:'#B91C1C'});
      }
    });
  }
  const id=`${Date.now()}-${++sequence}`;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new AppError('request_timeout','요청 시간이 초과되었습니다. 연결과 요청 제한을 확인해 주세요.'));},195000);pending.set(id,{resolve,reject,timer,action,payload,attempt});try{port.postMessage({id,action,...payload});}catch{clearTimeout(timer);pending.delete(id);if(portReady&&attempt===0&&action!=='login'){port=null;portReady=false;setTimeout(()=>native(action,payload,1).then(resolve,reject),220);}else{reject(new AppError('host_missing','보조 프로그램 연결이 끊어졌습니다.'));}}});
}
async function sync() {
  const state=await native('status');
  await updateAutoScripts({...DEFAULTS,...state.settings});
  await chrome.storage.local.set({settings:state.settings,queue:state.queue,hostConnected:true,connected:state.connected,planEnabled:state.planEnabled,activeAccount:state.active,connectionError:''});
  const badge=!state.connected?'!':state.queue.paused?'II':'';await chrome.action.setBadgeText({text:badge});await chrome.action.setBadgeBackgroundColor({color:badge==='!'?'#B91C1C':'#2563EB'});
  return state;
}
let publicStateRequest;
function publicState(){
  if(publicStateRequest)return publicStateRequest;
  const work=sync();publicStateRequest=work;
  work.finally(()=>{if(publicStateRequest===work)publicStateRequest=null;}).catch(()=>{});
  return work;
}
async function handleEvent(event) {
  if(event.type==='translation_progress'){
    const route=translationRoutes.get(event.streamId);if(!route)return;
    await chrome.tabs.sendMessage(route.tabId,{type:'TRANSLATION_PROGRESS',streamId:route.clientId,item:event.item,phase:event.phase},route.documentId?{documentId:route.documentId}:{frameId:route.frameId}).catch(()=>{});return;
  }
  if(event.type==='queue') chrome.storage.local.set({queue:event.status});
  if(event.type==='auth') {await sync().catch(()=>{});if(event.ok)await native('models',{refresh:true}).then(result=>chrome.storage.local.set({models:result.models,modelsUpdatedAt:Date.now()})).catch(()=>{});}
  if(event.type==='capabilities')native('models').then(result=>chrome.storage.local.set({models:result.models,modelsUpdatedAt:Date.now()})).catch(()=>{});
  if(event.type==='error') chrome.storage.local.set({connectionError:event.error?.message??'보조 프로그램 오류'});
}
function trustedUI(sender) {
  // Options and result pages opened in Chrome tabs legitimately have sender.tab.
  // The extension origin and exact UI resource identify them; a web tab never gains this origin.
  try { const url=new URL(sender.url);return sender.id===chrome.runtime.id&&url.origin===new URL(chrome.runtime.getURL('')).origin&&sender.url.startsWith(chrome.runtime.getURL(''))&&['popup.html','options.html','result.html'].includes(url.pathname.slice(1)); }
  catch {return false;}
}
function safePage(sender) {try{return sender.id===chrome.runtime.id&&!!sender.tab&&['http:','https:'].includes(new URL(sender.url).protocol);}catch{return false;}}
function autoSite(sender,settings) {return autoSiteAllowed(new URL(sender.url).hostname,settings);}
function assertCurrent(sender,epoch,task){if(task?.cancelled||epoch!==(tabEpochs.get(sender.tab?.id)??0))throw new AppError('cancelled','페이지가 이동되었거나 번역 요청이 취소되었습니다.');}
async function handleTracked(message,sender){
  if(!safePage(sender)||!['AUTO_TRANSLATE','TEXT_TRANSLATE','TITLE_TRANSLATE','RETRY_TRANSLATION'].includes(message?.type)||message.streamId===undefined)return handle(message,sender);
  if(typeof message.streamId!=='string'||!/^[a-z0-9-]{1,80}$/i.test(message.streamId))throw new AppError('invalid_input','번역 요청 ID가 올바르지 않습니다.');
  const key=translationKey(sender,message.streamId);if(preparingTranslations.has(key))throw new AppError('invalid_message','이미 처리 중인 번역 요청입니다.');
  const task={tabId:sender.tab.id,cancelled:false};preparingTranslations.set(key,task);
  try{return await handle(message,sender,false,task);}finally{if(preparingTranslations.get(key)===task)preparingTranslations.delete(key);}
}
async function handle(message,sender,retry=false,task) {
  if(!message||typeof message.type!=='string')throw new AppError('invalid_message','메시지 형식이 올바르지 않습니다.');
  const tabEpoch=tabEpochs.get(sender.tab?.id)??0;
  if(message.type==='RETRY_TRANSLATION'){
    if(!trustedUI(sender)&&!safePage(sender))throw new AppError('forbidden','요청 출처를 확인할 수 없습니다.');
    const saved=retries.get(message.retryToken);
    if(!saved||saved.expires<Date.now()||saved.sender.id!==sender.id||saved.sender.tab?.id!==sender.tab?.id||saved.sender.frameId!==sender.frameId||saved.sender.documentId!==sender.documentId||saved.sender.url!==sender.url)throw new AppError('forbidden','재번역 시간이 지났습니다. 번역 메뉴를 다시 실행해 주세요.');
    if(saved.notBefore>Date.now())throw new AppError('retry_wait','서버가 요청한 대기 시간이 남아 있습니다. 잠시 후 다시 눌러 주세요.',{retryToken:message.retryToken,retryAfterMs:saved.notBefore-Date.now()});
    const request={...saved.message,recovery:saved.errorCode==='target_language'?'target':saved.errorCode==='translation_format'?'format':'small'};
    if(message.texts!==undefined){validateTexts(message.texts);if(!request.texts||message.texts.some(text=>!request.texts.includes(text)))throw new AppError('forbidden','실패한 문장만 다시 번역할 수 있습니다.');request.texts=message.texts;}
    if(request.streamId!==undefined)request.streamId=message.streamId??crypto.randomUUID();
    retries.delete(message.retryToken);
    try{const state=await sync();assertCurrent(sender,tabEpoch,task);if(request.type==='AUTO_TRANSLATE'&&(!state.settings.enabled||!autoSite(sender,state.settings)))throw new AppError('paused','이 사이트의 자동 번역이 꺼져 있습니다.');if(state.queue.paused)await native('resume');assertCurrent(sender,tabEpoch,task);await sync();assertCurrent(sender,tabEpoch,task);return await handle(request,sender,true,task);}
    catch(error){const value=retryError(error,request,sender);throw new AppError(value.code,value.message,value);}
  }
  if(trustedUI(sender)) {
    if(message.type==='HOST') {
      if(!privileged.has(message.action))throw new AppError('forbidden','허용되지 않은 명령입니다.');
      let payload={};
      if(message.action==='settings')payload={settings:validateSettings(message.settings)};
      if(['login','switchAccount','logout'].includes(message.action)) {if(message.accountId!==undefined&&(typeof message.accountId!=='string'||message.accountId.length>100))throw new AppError('invalid_input','계정 값이 올바르지 않습니다.');payload={accountId:message.accountId??''};}
      if(message.action==='models')payload={refresh:message.refresh===true,...(typeof message.provider==='string'&&message.provider?{provider:message.provider}:{}),...(message.includeImageModels===true?{includeImageModels:true}:{})};
      if(message.action==='setProviderKey'){
        if(!['openai_api','gemini_api','grok_api','claude_api','local_llm'].includes(message.provider)||typeof message.apiKey!=='string'||message.apiKey.length>4096||/[\u0000-\u001f\u007f-\u009f]/u.test(message.apiKey))throw new AppError('invalid_input','공급자 API 키 형식이 올바르지 않습니다.');
        payload={provider:message.provider,apiKey:message.apiKey};
      }
      if(['image','ocr'].includes(message.action)) {if(typeof message.dataUrl!=='string'||message.dataUrl.length>LIMITS.imageBytes*4/3+100)throw new AppError('invalid_image','이미지가 너무 큽니다.');payload={dataUrl:message.dataUrl,typeset:message.typeset===true};}
      const result=await native(message.action,payload);
      if(message.action==='models')await chrome.storage.local.set({models:result.models,modelsUpdatedAt:Date.now()});
      if(['login','switchAccount','logout','settings','setProviderKey','pause','resume','status','cancelLogin'].includes(message.action))await sync();
      return result;
    }
    if(message.type==='TAB_ACTION') {
      if(!['page','selection','restore','image-file','image-screen','all-images'].includes(message.action))throw new AppError('forbidden','허용되지 않은 명령입니다.');
      if(message.action==='image-file'){await chrome.tabs.create({url:chrome.runtime.getURL('result.html')});return {opened:true};}
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id)throw new AppError('no_tab','활성 페이지가 없습니다.');
      if(message.action==='image-screen'){await cropImage(tab,{menuItemId:'kbt-image-page',frameId:0});return {started:true};}
      if(message.action==='all-images'){void translateAllImages(tab).catch(error=>showResult({error:publicError(error).message}));return {started:true};}
      await ensureContent(tab.id);if(message.action!=='restore'){const state=await sync();if(state.queue.paused)await native('resume');await sync();}return chrome.tabs.sendMessage(tab.id,{type:'MANUAL_ACTION',action:message.action},{frameId:0});
    }
    if(message.type==='RESULT_DATA') {const key=`result:${message.key}`;const value=(await chrome.storage.session.get(key))[key];await chrome.storage.session.remove(key);return value??{};}
    if(message.type==='RESULT_IMAGE') {
      const streamId=message.streamId&&sender.tab?.id?crypto.randomUUID():undefined;
      if(streamId)translationRoutes.set(streamId,{clientId:message.streamId,tabId:sender.tab.id,frameId:sender.frameId,documentId:sender.documentId});
      try{return await imageTranslate(message.dataUrl,message.mode,message.typeset===true,streamId);}finally{if(streamId)translationRoutes.delete(streamId);}
    }
    if(message.type==='RESULT_IMAGE_EDIT') {
      const state=await sync();if(state.queue.paused)await native('resume');
      return native('editImageRegion',{dataUrl:message.dataUrl,original:message.original??'',translation:message.translation??'',targetLanguage:message.targetLanguage,styleMode:message.styleMode});
    }
    if(message.type==='RESULT_LOCAL_INPAINT') {
      return native('localInpaint',{dataUrl:message.dataUrl,boxFrac:message.boxFrac??null});
    }
    if(message.type==='TRANSLATE_TEXT') {validateTexts(message.texts);const state=await sync();if(state.queue.paused)await native('resume');return native('translate',{texts:message.texts});}
    throw new AppError('forbidden','허용되지 않은 명령입니다.');
  }
  if(!safePage(sender)||!pageActions.has(message.type))throw new AppError('forbidden','요청 출처를 확인할 수 없습니다.');
  if(message.type==='REPLACE_X_DRAFT'){
    if(sender.frameId!==0||!sender.documentId||builtInSite(new URL(sender.url).hostname)!=='x')throw new AppError('forbidden','X 작성란에서 다시 실행해 주세요.');
    if(typeof message.requestId!=='string'||!/^[a-f0-9-]{36}$/.test(message.requestId))throw new AppError('invalid_input','작성란을 다시 열어 주세요.');
    validateTexts([message.original,message.translation]);
    const [execution]=await chrome.scripting.executeScript({
      target:{tabId:sender.tab.id,documentIds:[sender.documentId]},world:'MAIN',
      func:replaceXDraft,args:[message.requestId,message.original,message.translation],
    });
    return {inserted:execution?.result===true};
  }
  if(message.type==='CANCEL_TRANSLATION'){
    const preparing=preparingTranslations.get(translationKey(sender,message.streamId));if(preparing)preparing.cancelled=true;
    const entry=[...translationRoutes].find(([,route])=>route.clientId===message.streamId&&route.tabId===sender.tab.id&&route.frameId===sender.frameId&&route.documentId===sender.documentId);
    if(!entry)return{cancelled:!!preparing};translationRoutes.delete(entry[0]);return native('cancelTranslation',{streamId:entry[0]});
  }
  const state=await chrome.storage.local.get(['settings','queue','connected','planEnabled','hostConnected','activeAccount']);const settings={...DEFAULTS,...state.settings};
  if(message.type==='GET_PUBLIC_STATE') {
    // A new page can wake a stopped MV3 worker. Stored connection flags are not authoritative.
    try {const fresh=await publicState();return{settings:fresh.settings,queue:fresh.queue,connected:fresh.connected,planEnabled:fresh.planEnabled,hostConnected:true,activeAccount:fresh.active};}
    catch(error){return{...state,settings,hostConnected:false,connectionError:publicError(error).message};}
  }
  assertCurrent(sender,tabEpoch,task);
  if(message.type==='IMAGE_TRANSLATE') {
    const key=`image-ticket:${sender.tab.id}:${sender.frameId}`;const ticket=(await chrome.storage.session.get(key))[key];
    const validJob=ticket&&(ticket.job===message.job||(Array.isArray(ticket.jobs)&&ticket.jobs.includes(message.job)));
    if(!retry&&(!validJob||ticket.expires<Date.now()||ticket.documentId!==sender.documentId))throw new AppError('forbidden','이미지에서 번역을 다시 실행해 주세요.');
    const remaining=Number.isInteger(ticket?.remaining)?ticket.remaining:1;
    if(!retry){if(remaining>1)await chrome.storage.session.set({[key]:{...ticket,remaining:remaining-1}});else await chrome.storage.session.remove(key);}
    const streamId=crypto.randomUUID();translationRoutes.set(streamId,{clientId:message.streamId,tabId:sender.tab.id,frameId:sender.frameId,documentId:sender.documentId});
    try{return await imageTranslate(message.dataUrl,settings.imageMode,true,streamId);}finally{translationRoutes.delete(streamId);}
  }
  if(message.type==='IMAGE_EDIT_REGION') {
    const key=`image-ticket:${sender.tab.id}:${sender.frameId}`;const ticket=(await chrome.storage.session.get(key))[key];
    const validJob=ticket&&(ticket.job===message.job||(Array.isArray(ticket.jobs)&&ticket.jobs.includes(message.job)));
    if(!validJob||ticket.expires<Date.now()||ticket.documentId!==sender.documentId)throw new AppError('forbidden','이미지에서 번역을 다시 실행해 주세요.');
    const current=await sync();if(current.queue.paused)await native('resume');
    return native('editImageRegion',{dataUrl:message.dataUrl,original:message.original??'',translation:message.translation??'',targetLanguage:message.targetLanguage,styleMode:message.styleMode});
  }
  if(message.type==='LOCAL_INPAINT') {
    const key=`image-ticket:${sender.tab.id}:${sender.frameId}`;const ticket=(await chrome.storage.session.get(key))[key];
    const validJob=ticket&&(ticket.job===message.job||(Array.isArray(ticket.jobs)&&ticket.jobs.includes(message.job)));
    if(!validJob||ticket.expires<Date.now()||ticket.documentId!==sender.documentId)throw new AppError('forbidden','이미지에서 번역을 다시 실행해 주세요.');
    return native('localInpaint',{dataUrl:message.dataUrl,boxFrac:message.boxFrac??null});
  }
  if(message.type==='COMPOSER_TRANSLATE') {
    if(sender.frameId!==0||!builtInSite(new URL(sender.url).hostname))throw new AppError('forbidden','유튜브 또는 X 작성란에서 다시 실행해 주세요.');
    validateTexts([message.text]);
    const revision=validateComposerRevision(message.guidance,message.previousTranslations);
    const current=await sync();if(current.queue.paused)await native('resume');
    assertCurrent(sender,tabEpoch,task);
    return native('translateComposer',{text:message.text,target:message.target,...revision});
  }
  if(message.type==='AUTO_TRANSLATE'&&(!settings.enabled||!autoSite(sender,settings)))throw new AppError('paused','이 사이트의 자동 번역이 꺼져 있습니다.');
  if(message.type==='AUTO_TRANSLATE'&&!settings[builtInSite(new URL(sender.url).hostname)]){
    const host=new URL(sender.url).hostname;let granted=false;
    for(const domain of settings.autoDomains??[])if(domainMatches(host,domain)&&await chrome.permissions.contains({origins:domainOrigins([domain])})){granted=true;break;}
    if(!granted)throw new AppError('paused','이 사이트 접근이 허용되지 않았습니다. 설정에서 사이트 접근을 다시 허용해 주세요.');
  }
  validateTexts(message.texts);
  if(message.type==='TITLE_TRANSLATE'&&(!['www.youtube.com','m.youtube.com'].includes(new URL(sender.url).hostname)||message.texts.length!==1))throw new AppError('forbidden','YouTube 영상 제목에서 번역을 실행해 주세요.');
  // A manual ticket is granted only by extension UI or a browser context-menu gesture.
  if(message.type==='TEXT_TRANSLATE'&&!retry) {const key=`ticket:${sender.tab.id}:${sender.frameId}`;const ticket=(await chrome.storage.session.get(key))[key];if(!ticket||ticket.expires<Date.now()||ticket.documentId!==sender.documentId)throw new AppError('forbidden','번역 메뉴를 다시 실행해 주세요.');}
  assertCurrent(sender,tabEpoch,task);
  if(message.streamId===undefined)return native('translate',{texts:message.texts});
  if(typeof message.streamId!=='string'||!/^[a-z0-9-]{1,80}$/i.test(message.streamId))throw new AppError('invalid_input','번역 요청 ID가 올바르지 않습니다.');
  const streamId=crypto.randomUUID();translationRoutes.set(streamId,{clientId:message.streamId,tabId:sender.tab.id,frameId:sender.frameId,documentId:sender.documentId});
  try{return await native('translate',{texts:message.texts,streamId,...(retry?{recovery:message.recovery}:{})});}finally{translationRoutes.delete(streamId);}
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{handleTracked(message,sender).then(result=>respond({ok:true,result}),error=>respond({ok:false,error:retryError(error,message,sender)}));return true;});
async function ensureContent(tabId,manualTicket=true) {
  try{await chrome.tabs.sendMessage(tabId,{type:'KBT_PING'},{frameId:0});}
  catch{try{await chrome.scripting.insertCSS({target:{tabId},files:['content.css']});await chrome.scripting.executeScript({target:{tabId},files:['content.js']});}catch{throw new AppError('restricted_page','이 페이지에는 번역기를 실행할 수 없습니다. 일반 웹 페이지에서 시도해 주세요.');}}
  if(manualTicket){const [{documentId}]=await chrome.scripting.executeScript({target:{tabId},func:()=>true});
  await chrome.storage.session.set({[`ticket:${tabId}:0`]:{expires:Date.now()+600000,documentId}});}
}
async function imageTranslate(dataUrl,mode,typeset=false,streamId) {
  if(typeof dataUrl!=='string'||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)||dataUrl.length>LIMITS.imageBytes*4/3+100)throw new AppError('invalid_image','PNG/JPEG 이미지는 3MB까지 번역할 수 있습니다.');
  const state=await sync();if(state.queue.paused)await native('resume');
  return native(mode==='ocr'?'ocr':'image',{dataUrl,typeset,streamId});
}
async function showResult(value) {const key=crypto.randomUUID();await chrome.storage.session.set({[`result:${key}`]:value});await chrome.tabs.create({url:chrome.runtime.getURL(`result.html?key=${key}`)});}
async function cropImage(tab,info) {
  const current=await chrome.tabs.get(tab.id);const [active]=await chrome.tabs.query({active:true,windowId:tab.windowId});
  if(!current.active||active?.id!==tab.id)throw new AppError('image_not_visible','이미지가 있는 탭을 활성화한 뒤 다시 시도해 주세요.');
  await ensureContent(tab.id);
  const fallbackLargest=info.menuItemId==='kbt-image-page'||!info.srcUrl;
  let reply=await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_RECT',src:info.srcUrl??'',fallbackLargest},{frameId:0}).catch(()=>null);
  if(!reply?.job&&!fallbackLargest){
    reply=await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_RECT',src:info.srcUrl??'',fallbackLargest:true},{frameId:0}).catch(()=>null);
  }
  if(!reply?.job)throw new AppError('image_not_visible','현재 화면에서 번역할 이미지를 찾지 못했습니다. 이미지가 보이도록 스크롤한 뒤 다시 시도해 주세요.');
  const sendProgress=(stage,detail,percent)=>chrome.tabs.sendMessage(tab.id,{type:'IMAGE_PROGRESS',stage,detail,percent,resetTimer:percent<=15},{frameId:0}).catch(()=>{});
  void sendProgress('1단계 · 이미지 준비 중','원본 이미지를 불러오는 중입니다…',12);
  const fetchUrl=info.srcUrl||reply.srcUrl||'';
  const originalImage=(reply.dataUrl||reply.viewportFallback||!fetchUrl||/^(?:canvas|bg|viewport):/.test(fetchUrl))?null:await fetchOriginalImage(fetchUrl).catch(()=>null);
  if(!reply.dataUrl&&!originalImage&&!reply.rect&&!reply.scrollCapture)throw new AppError('image_not_visible','원본 이미지를 불러오지 못했습니다. 이미지를 저장해 번역해 주세요.');
  let shot=null;let captures=null;let fullWidth=0;let fullHeight=0;
  if(!reply.dataUrl&&!originalImage&&reply.scrollCapture){
    captures=[];
    let lastCaptureAt=0;
    try{
      for(let step=0;step<10;step++){
        const [stillActive]=await chrome.tabs.query({active:true,windowId:tab.windowId});
        if(stillActive?.id!==tab.id)throw new AppError('image_not_visible','이미지가 있는 탭을 활성화한 뒤 다시 시도해 주세요.');
        void sendProgress('1단계 · 긴 이미지 캡처 중',`화면을 스크롤하며 이미지를 캡처하는 중… (${step+1}번째 구간)`,Math.min(34,14+step*4));
        const pos=await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_SCROLL_STEP',job:reply.job,step},{frameId:0});
        if(!pos||pos.done)break;
        fullWidth=pos.fullWidth;fullHeight=pos.fullHeight;
        // Respect Chrome's MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (2/sec).
        const waitMs=Math.max(140,lastCaptureAt?580-(Date.now()-lastCaptureAt):140);
        await new Promise(r=>setTimeout(r,waitMs));
        lastCaptureAt=Date.now();
        const frameShot=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
        captures.push({screenshot:frameShot,rect:pos.rect,clip:pos.clip,viewport:pos.viewport});
        if(!pos.hasMore)break;
      }
    }finally{
      await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_SCROLL_RESTORE',job:reply.job},{frameId:0}).catch(()=>{});
    }
    if(!captures.length)throw new AppError('image_not_visible','화면에서 이미지를 캡처하지 못했습니다. 이미지를 저장해 번역해 주세요.');
  }
  if(!reply.dataUrl&&!originalImage&&!captures){
    const [stillActive]=await chrome.tabs.query({active:true,windowId:tab.windowId});
    if(stillActive?.id!==tab.id)throw new AppError('image_not_visible','이미지가 있는 탭을 활성화한 뒤 다시 시도해 주세요.');
    void sendProgress('1단계 · 화면 캡처 중','화면에 보이는 이미지 영역을 캡처하는 중…',24);
    shot=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
  }
  const key=`ticket:${tab.id}:0`;const ticket=(await chrome.storage.session.get(key))[key];
  await chrome.storage.session.set({[`image-ticket:${tab.id}:0`]:{job:reply.job,documentId:ticket.documentId,remaining:40,expires:Date.now()+600000}});
  await chrome.tabs.sendMessage(tab.id,{
    type:'IMAGE_START',job:reply.job,directImage:reply.directImage===true,dataUrl:reply.dataUrl,originalImage,screenshot:shot,captures,fullWidth,fullHeight,
    rect:shot?reply.rect:null,viewport:shot?reply.viewport:null,
  },{documentId:ticket.documentId});
}
async function translateAllImages(tab) {
  await ensureContent(tab.id);
  const state=await sync();if(state.queue.paused)await native('resume');
  const key=`ticket:${tab.id}:0`;const ticket=(await chrome.storage.session.get(key))[key];
  const listed=await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_LIST_ALL'},{frameId:0});
  const items=listed?.items??[];
  if(!items.length){
    await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_BATCH_NOTICE',text:'현재 페이지에서 번역할 큰 이미지를 찾지 못했습니다.',done:true},{frameId:0}).catch(()=>{});
    return;
  }
  await chrome.storage.session.set({[`image-ticket:${tab.id}:0`]:{jobs:items.map(item=>item.job),documentId:ticket.documentId,remaining:items.length*10,expires:Date.now()+900000}});
  await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_PROGRESS',stage:`페이지 이미지 일괄 번역 (0/${items.length})`,detail:`페이지 이미지 ${items.length}장을 순서대로 번역합니다…`,percent:6,resetTimer:true},{frameId:0}).catch(()=>{});
  let translated=0,skipped=0,failed=0,lastCaptureAt=0;
  for(let idx=0;idx<items.length;idx++){
    const item=items[idx];
    const batchLabel=`페이지 이미지 (${idx+1}/${items.length})`;
    const basePct=Math.round((idx/items.length)*100);
    await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_PROGRESS',stage:`${batchLabel} · 이미지 준비 중`,detail:`${idx+1}번째 이미지를 불러오는 중입니다… (완료 ${translated}장${failed?`, 실패 ${failed}장`:''})`,percent:Math.max(8,basePct)},{frameId:0}).catch(()=>{});
    const fetchUrl=item.srcUrl||'';
    const originalImage=(item.dataUrl||!fetchUrl||/^(?:canvas|bg|viewport):/.test(fetchUrl))?null:await fetchOriginalImage(fetchUrl).catch(()=>null);
    let shot=null,captures=null,fullWidth=0,fullHeight=0;
    if(!item.dataUrl&&!originalImage){
      captures=[];
      try{
        for(let step=0;step<8;step++){
          const [stillActive]=await chrome.tabs.query({active:true,windowId:tab.windowId});
          if(stillActive?.id!==tab.id)break;
          const pos=await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_SCROLL_STEP',job:item.job,step},{frameId:0});
          if(!pos||pos.done)break;
          fullWidth=pos.fullWidth;fullHeight=pos.fullHeight;
          const waitMs=Math.max(160,lastCaptureAt?580-(Date.now()-lastCaptureAt):160);
          await new Promise(r=>setTimeout(r,waitMs));
          lastCaptureAt=Date.now();
          const frameShot=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
          captures.push({screenshot:frameShot,rect:pos.rect,clip:pos.clip,viewport:pos.viewport});
          if(!pos.hasMore)break;
        }
      }catch{}
      if(!captures.length){failed++;continue;}
    }
    const res=await chrome.tabs.sendMessage(tab.id,{
      type:'IMAGE_START',job:item.job,directImage:item.directImage===true,dataUrl:item.dataUrl,originalImage,screenshot:shot,captures,fullWidth,fullHeight,
      rect:null,viewport:null,batchLabel,batchIndex:idx,batchTotal:items.length,waitDone:true,
    },{documentId:ticket.documentId}).catch(()=>({ok:false}));
    if(res?.translated)translated++;
    else if(res?.empty)skipped++;
    else failed++;
  }
  if(items[0])await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_SCROLL_RESTORE',job:items[0].job},{frameId:0}).catch(()=>{});
  const summary=`페이지 이미지 번역 완료: ${translated}장 식질${skipped?`, 글자 없음 ${skipped}장`:''}${failed?`, 실패 ${failed}장`:''}.`;
  await chrome.tabs.sendMessage(tab.id,{type:'IMAGE_PROGRESS',stage:'페이지 이미지 번역 완료',detail:summary,percent:100,state:failed&&!translated?'error':'done',done:true},{frameId:0}).catch(()=>{});
}
chrome.contextMenus.onClicked.addListener(async(info,tab)=>{
  try {
    if(['kbt-auto-on','kbt-auto-off'].includes(info.menuItemId)){
      const url=new URL(info.pageUrl??tab.url),domain=normalizeDomain(url.href),builtin=builtInSite(url.hostname),on=info.menuItemId==='kbt-auto-on';
      // Request before any await so Chrome receives the original context-menu gesture.
      if(on&&!builtin&&!await chrome.permissions.request({origins:domainOrigins([domain])}))throw new AppError('site_permission','이 사이트 접근이 허용되지 않았습니다. 자동 번역 등록을 취소했습니다.');
      const state=await sync(),settings={autoDomains:(state.settings.autoDomains??[]).filter(saved=>!domainMatches(domain,saved))};
      if(builtin)settings[builtin]=on;
      else if(on)settings.autoDomains.push(domain);
      if(on)settings.enabled=true;
      await native('settings',{settings:validateSettings(settings)});await sync();
      if(on){await ensureContent(tab.id,false);await chrome.tabs.sendMessage(tab.id,{type:'AUTO_SITE_NOTICE',text:`${domain} 자동 번역을 켰습니다.`},{frameId:0});}
      else await chrome.tabs.sendMessage(tab.id,{type:'AUTO_SITE_NOTICE',text:`${domain} 자동 번역을 껐습니다.`},{frameId:0}).catch(()=>{});
      return;
    }
    if(info.menuItemId==='kbt-image'||info.menuItemId==='kbt-image-page'){await cropImage(tab,info);return;}
    if((info.frameId??0)!==0&&info.menuItemId==='kbt-selection') {validateTexts([info.selectionText]);const state=await sync();if(state.queue.paused)await native('resume');const result=await native('translate',{texts:[info.selectionText]});await showResult({original:info.selectionText,translation:result.translations[0],sourceLanguage:result.sourceLanguages?.[0],targetLanguage:result.targetLanguage,mode:'selection'});return;}
    await ensureContent(tab.id);const state=await sync();if(state.queue.paused)await native('resume');
    await chrome.tabs.sendMessage(tab.id,{type:'MANUAL_ACTION',action:info.menuItemId==='kbt-page'?'page':'selection',text:info.selectionText},{frameId:0});
  } catch(error){await showResult({error:publicError(error).message});}
});
function menus(){chrome.contextMenus.removeAll(()=>{chrome.contextMenus.create({id:'kbt-page',title:'이 페이지 전체 번역',contexts:['page']});chrome.contextMenus.create({id:'kbt-selection',title:'선택한 텍스트 번역',contexts:['selection']});chrome.contextMenus.create({id:'kbt-image',title:'이미지 번역·식질',contexts:['image']});chrome.contextMenus.create({id:'kbt-image-page',title:'화면 이미지 번역·식질',contexts:['page','link']});for(const [id,title]of [['kbt-auto-on','이 사이트 자동 번역 켜기'],['kbt-auto-off','이 사이트 자동 번역 끄기']])chrome.contextMenus.create({id,title,contexts:['all'],documentUrlPatterns:['http://*/*','https://*/*']});});}
async function startup(){const merged={...DEFAULTS,...(await chrome.storage.local.get('settings')).settings};await chrome.storage.local.set({settings:merged});await sync().then(async state=>{void ensureAutoTabs({...DEFAULTS,...state.settings});if(state.connected&&state.planEnabled)await native('models',{refresh:true});}).catch(()=>{void ensureAutoTabs(merged);});}
chrome.runtime.onInstalled.addListener(()=>{menus();startup();});chrome.runtime.onStartup.addListener(startup);
function permissionsChanged(){permissionEpoch++;autoScriptKey=undefined;sync().catch(()=>{});}
chrome.permissions?.onAdded.addListener(permissionsChanged);chrome.permissions?.onRemoved.addListener(permissionsChanged);
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='models-refresh')native('models',{refresh:true}).then(result=>chrome.storage.local.set({models:result.models,modelsUpdatedAt:Date.now()})).catch(()=>{});});
chrome.alarms.create('models-refresh',{periodInMinutes:60});
chrome.commands?.onCommand?.addListener(async command=>{
  if(command!=='translate-visible-image')return;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(tab?.id)await cropImage(tab,{menuItemId:'kbt-image-page',frameId:0});
  }catch(error){await showResult({error:publicError(error).message});}
});
