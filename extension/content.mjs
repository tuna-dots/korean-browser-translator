import { DEFAULTS, LIMITS, needsTranslation,requestLimits } from '../shared/policy.mjs';
import { rpc,observeTranslationActivity } from './rpc.mjs';
import {TranslationActivity,mountActivity,retryAdvice} from './activity.mjs';
import { TranslationDOM, SITE_SELECTORS, textOf, translationInput } from './dom.mjs';
import {languageBadge} from './language-badge.mjs';
import {ImageOverlays} from './image-overlay.mjs';
import {orderedTargets,OrderedPreview,PagePreviews} from './translation-order.mjs';
import {isLiveChat,visibleChat} from './live-chat.mjs';
import {VideoTitles,VIDEO_TITLES} from './video-title.mjs';
import {collectPageTargets} from './page-targets.mjs';
import {createComposerButtons} from './composer.mjs';
import {createTextExpander} from './expand-text.mjs';
import {createTranslationPanel} from './translation-panel.mjs';
import {autoSiteAllowed,builtInSite} from '../shared/auto-sites.mjs';
import {targetMatches,targetMissing,requireTarget} from '../shared/target-language.mjs';
if(!globalThis.__koreanTranslator) {
  globalThis.__koreanTranslator=true;
  const activity=new TranslationActivity(),activityView=mountActivity(document,activity,()=>activity.retryAll(async()=>{const state=await rpc('GET_PUBLIC_STATE');if(!state.hostConnected||!state.connected||!state.planEnabled)throw new Error('번역기 설정에서 보조 프로그램·계정 연결·사용 권한을 확인해 주세요.');},text=>notice(text)));
  const stopActivity=observeTranslationActivity(event=>{activity.accept(event);activityView.render();});
  const activityTimer=setInterval(()=>activityView.render(),500);
  const view=new TranslationDOM(document);let settings={...DEFAULTS};let paused=true;let connected=false;let timer;let generation=0;let pageMode=false;const noticed=new Set();
  const pending=new Set();const observed=new Set();let panel;let failures=new WeakMap();
  const images=new ImageOverlays(document,notice,()=>settings,noticeProgress);
  const scanComposers=createComposerButtons(document,builtInSite(location.hostname),getPanel,()=>settings);
  const expandText=createTextExpander(document,builtInSite(location.hostname));
  const batches=new Map();const reserved=new Set();let firstBatch=true;let chatTimer;let scanTimer;let suspended=false;let lifecycle=0;
  const pagePreviews=new PagePreviews();
  const failedBatches=new Map();
  const titles=new VideoTitles(document,view,(text,retryToken)=>rpc(retryToken?'RETRY_TRANSLATION':'TITLE_TRANSLATE',retryToken?{retryToken,texts:[text]}:{texts:[text]}),()=>settings,notice);
  function cancelBatch(batch){if(batch.cancelled)return;batch.cancelled=true;batch.display?.cancel();rpc('CANCEL_TRANSLATION',{streamId:batch.streamId}).catch(()=>{});}
  function resetBatches(){activity.clear();activityView.render();for(const batch of batches.values())cancelBatch(batch);titles.reset();}
  function advanceChat(batch){if(batch.chat&&!batch.cancelled)batch.preview.advance(i=>!visibleChat(batch.elements[i]));}
  function refreshChat(){if(chatTimer)return;chatTimer=setTimeout(()=>{chatTimer=null;for(const el of pending)if(isLiveChat(el)&&!visibleChat(el))pending.delete(el);for(const batch of batches.values())if(batch.chat){if(batch.elements.every(el=>!visibleChat(el)))cancelBatch(batch);else advanceChat(batch);}if(active()){queueKnown();if(pending.size)schedule();}},16);}
  const autoAllowed=()=>settings.enabled&&autoSiteAllowed(location.hostname,settings);
  const active=()=>!suspended&&!paused&&connected;
  const replyExpansionEnabled=()=>settings.autoExpandReplies&&builtInSite(location.hostname)==='x';
  const expansionEnabled=()=>!suspended&&(settings.autoExpandText&&autoAllowed()||replyExpansionEnabled());
  function expandVisible(){if(expansionEnabled())expandText({text:settings.autoExpandText&&autoAllowed(),replies:replyExpansionEnabled()});}
  const near=element=>{const r=element.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>-400&&r.top<innerHeight+600;};
  const intersection=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting)queue(e.target);},{rootMargin:'500px'});
  function queue(element,manual=false) {
    if(!active())return;
    if(!manual&&!autoAllowed())return;
    if(reserved.has(element)||!element.isConnected||view.isDone(element)||element.querySelector('[data-kbt-output],.kbt-manual')||failures.get(element)===textOf(element)||pending.size>=requestLimits(settings).maxQueue)return;
    const text=textOf(element);if(!needsTranslation(text,settings.targetLanguage)||text.length>LIMITS.text)return;
    if(isLiveChat(element)&&!visibleChat(element)){pending.delete(element);return;}
    if(!manual&&!near(element)){if(!observed.has(element)&&observed.size<1000){observed.add(element);intersection.observe(element);}return;}
    pending.add(element);schedule();
  }
  function scan(root=document) {
    expandVisible();
    titles.scan();view.prune();for(const el of observed)if(!el.isConnected){intersection.unobserve(el);observed.delete(el);}if(!autoAllowed()||!active())return;
    if(root.nodeType===Node.ELEMENT_NODE&&root.matches(SITE_SELECTORS))queue(root);
    for(const element of root.querySelectorAll?.(SITE_SELECTORS)??[])queue(element);
    if(!builtInSite(location.hostname))for(const element of collectPageTargets(document,`${VIDEO_TITLES},${SITE_SELECTORS}`,settings.targetLanguage))queue(element);
  }
  function queueKnown(){
    if(!active())return;
    for(const element of document.querySelectorAll(SITE_SELECTORS))queue(element,pageMode);
    if(pageMode||autoAllowed())for(const element of document.querySelectorAll('.kbt-manual'))queue(element,pageMode);
  }
  function requestScan(){
    // One discovery pass for a burst of DOM updates; custom-page collection walks the whole document.
    if(scanTimer)return;
    scanTimer=setTimeout(()=>{scanTimer=null;
      scanComposers();
      if(pageMode&&active()){
        expandVisible();
        pageTranslate();
      }else scan();
      queueKnown();
    },16);
  }
  function schedule(){if(!timer)timer=setTimeout(()=>{timer=null;flush();},16);}
  function flush() {
    if(!active()||document.hidden)return;
    const limits=requestLimits(settings);
    for(const element of pending)if(!element.isConnected||view.isDone(element)||(isLiveChat(element)&&!visibleChat(element)))pending.delete(element);
    // Page results are buffered in reading order while subsequent requests run.
    while(pending.size&&batches.size<limits.maxConcurrent){
      const ordered=orderedTargets([...pending],innerHeight,pageMode);
      const chat=isLiveChat(ordered[0]);if([...batches.values()].some(batch=>batch.chat!==chat))return;
      // With the user limit disabled, bound page lookahead to four batches;
      // live chat still follows the explicit unlimited setting.
      if(!chat&&batches.size>=Math.min(limits.maxConcurrent,4))return;
      const elements=[],texts=[];let chars=0;
      const batchSize=firstBatch?Math.min(3,limits.batchSize):limits.batchSize;
      for(const element of ordered){
        if(chat&&!isLiveChat(element))continue;
        if(elements.length>=batchSize)break;
        pending.delete(element);if(reserved.has(element)||!element.isConnected||view.isDone(element)||(isLiveChat(element)&&!visibleChat(element)))continue;
        const text=textOf(element);if(!needsTranslation(text,settings.targetLanguage)||text.length>LIMITS.text)continue;
        if(chars+text.length>LIMITS.input){pending.add(element);break;}chars+=text.length;elements.push(element);texts.push(text);
      }
      if(!elements.length)return;
      firstBatch=false;sendBatch(elements,texts,chat);
    }
  }
  async function sendBatch(elements,texts,chat,retryToken,retryInputs){
    const inputs=retryInputs??elements.map((element,index)=>translationInput(element,texts[index]));
    if(inputs.some(input=>input.text.length>LIMITS.text)||inputs.reduce((length,input)=>length+input.text.length,0)>LIMITS.input){
      inputs.forEach((input,index)=>{input.text=texts[index];input.links.clear();});
    }
    const requestTexts=inputs.map(input=>input.text);
    const epoch=generation,streamId=crypto.randomUUID();const batch={streamId,epoch,elements,chat,cancelled:false};
    const render=(item,i)=>{const el=elements[i];if(!batch.cancelled&&epoch===generation&&el.isConnected&&(!isLiveChat(el)||visibleChat(el))&&textOf(el)===texts[i]){
      if(item.text===texts[i]||item.text===requestTexts[i]||(targetMatches(item.sourceLanguage,settings.targetLanguage)&&!targetMissing(texts[i],texts[i],settings.targetLanguage))){view.restore(el);failures.set(el,texts[i]);return;}
      // Invalid previews are held back; the host may still return a correction.
      if(targetMissing(texts[i],item.text,settings.targetLanguage))return;
      failures.delete(el);view.render(el,texts[i],item.text,settings.showOriginal,settings.fontSize,item.sourceLanguage,settings.targetLanguage,item.partial===true,inputs[i].links);
    }};
    if(chat)batch.preview=new OrderedPreview(elements.length,render);
    else {batch.display=pagePreviews.add(elements.length,render);batch.preview=batch.display;}
    batches.set(streamId,batch);elements.forEach(el=>reserved.add(el));
    try{
      const result=await rpc(retryToken?'RETRY_TRANSLATION':pageMode?'TEXT_TRANSLATE':'AUTO_TRANSLATE',{texts:requestTexts,streamId,...(retryToken?{retryToken}:{})});
      if(epoch!==generation||batch.cancelled)return;
      // The host returns protected-only input unchanged, including link markers.
      result.translations.forEach((text,i)=>{if(text!==texts[i]&&text!==requestTexts[i])requireTarget(texts[i],text,settings.targetLanguage);});
      result.translations.forEach((text,i)=>batch.preview.accept({id:i,text,sourceLanguage:result.sourceLanguages?.[i],final:true}));
    }catch(error){
      const good=new Map(error.code==='target_language'&&Array.isArray(error.partialTranslations)?error.partialTranslations.filter(item=>Number.isInteger(item.index)&&item.index>=0&&item.index<texts.length&&typeof item.text==='string'&&!targetMissing(texts[item.index],item.text,settings.targetLanguage)).map(item=>[item.index,item]):[]);
      if(!good.size||epoch!==generation||batch.cancelled)batch.display?.cancel();
      if(epoch===generation&&!batch.cancelled){
        for(const [i,element]of elements.entries())if(!good.has(i)&&textOf(element)===texts[i])view.restore(element);
        if(good.size)elements.forEach((element,i)=>batch.preview.accept({id:i,text:good.get(i)?.text??texts[i],sourceLanguage:good.get(i)?.sourceLanguage,final:true}));
        if(error.code!=='cancelled'){
          elements.forEach((element,i)=>{if(!good.has(i))failures.set(element,texts[i]);});
          if(['paused','model_missing','not_connected','plan_disabled','host_missing','reasoning_unsupported'].includes(error.code)||error.code.includes('usage')||['http_429','http_401','http_403'].includes(error.code)){paused=true;pending.clear();}
          if(failedBatches.size>=16)failedBatches.delete(failedBatches.keys().next().value);
          failedBatches.set(streamId,{elements:elements.filter((el,i)=>!good.has(i)),texts:texts.filter((text,i)=>!good.has(i)),inputs:inputs.filter((input,i)=>!good.has(i)),chat,epoch,retryToken:error.retryToken,error});
          activity.offerRetry(retryFailed);activityView.render();
          if(!noticed.has(error.code)){noticed.add(error.code);notice(error.message+(error.sourcePreview?'\n\n해당 원문: '+error.sourcePreview:''),retryFailed);}
        }
      }
    }finally{await batch.display?.done;if(batch.cancelled&&epoch===generation)elements.forEach((el,i)=>{if(textOf(el)===texts[i])view.restore(el);});batches.delete(streamId);elements.forEach(el=>reserved.delete(el));if(active()){queueKnown();if(pending.size)schedule();}}
  }
  async function retryFailed(){
    const jobs=[...failedBatches.values()];failedBatches.clear();noticed.clear();let retried=false,blocked=false;
    for(const job of jobs){
      if(job.epoch!==generation)continue;
      const advice=retryAdvice(job.error);if(advice){blocked=true;notice(advice);continue;}
      const elements=[],texts=[],inputs=[];job.elements.forEach((el,i)=>{if(el.isConnected&&!reserved.has(el)&&!view.isDone(el)&&textOf(el)===job.texts[i]&&(job.chat?visibleChat(el):near(el))){elements.push(el);texts.push(job.texts[i]);inputs.push(job.inputs[i]);}});
      if(!elements.length)continue;retried=true;await sendBatch(elements,texts,job.chat,job.retryToken,inputs);
    }
    if(blocked)return;
    if(!retried)notice('다시 번역할 문장이 현재 화면에 남아 있지 않습니다.');
    else if(!failedBatches.size)notice('재번역을 완료했습니다.',undefined,undefined,true);
  }
  const mutation=new MutationObserver(records=>{
    let changed=false;
    for(const record of records) {
      const parent=record.target.nodeType===Node.ELEMENT_NODE?record.target:record.target.parentElement;
      if(parent?.closest('[data-kbt-output]'))continue;
      const nodes=[...record.addedNodes,...record.removedNodes];
      if(record.type==='childList'&&nodes.length&&nodes.every(node=>node.nodeType===Node.ELEMENT_NODE&&node.matches('[data-kbt-output]')))continue;
      changed=true;
      const source=parent?.closest(`${SITE_SELECTORS},.kbt-manual`);
      if(source){view.invalidate(source);if(active()&&(autoAllowed()||pageMode))queue(source,pageMode);}
    }
    if(changed){requestScan();refreshChat();}
  });
  const visibilityChanges=builtInSite(location.hostname)?{}:{attributeFilter:['hidden','open']};
  mutation.observe(document.documentElement,{childList:true,subtree:true,characterData:true,...visibilityChanges});
  async function applyState(state) {
    const next={...DEFAULTS,...state.settings};const changed=next.model!==settings.model||next.style!==settings.style||next.reasoningEffort!==settings.reasoningEffort||next.targetLanguage!==settings.targetLanguage||next.youtube!==settings.youtube||next.x!==settings.x||JSON.stringify(next.autoDomains)!==JSON.stringify(settings.autoDomains)||next.enabled!==settings.enabled||state.activeAccount!==settings.activeAccount;
    const wasActive=active(),originalChanged=next.showOriginal!==settings.showOriginal,fontChanged=next.fontSize!==settings.fontSize;
    const expansionChanged=next.autoExpandText!==settings.autoExpandText||next.autoExpandReplies!==settings.autoExpandReplies;
    settings={...next,activeAccount:state.activeAccount};paused=state.queue?.paused??true;connected=!!state.connected&&!!state.planEnabled&&!!state.hostConnected;
    if(changed){generation++;resetBatches();images.restoreAll();firstBatch=true;pending.clear();view.restoreAll();noticed.clear();failures=new WeakMap();failedBatches.clear();}
    if(originalChanged)view.setOriginal(settings.showOriginal);
    if(expansionEnabled()&&(expansionChanged||changed))requestScan();
    if(fontChanged)view.setFontSize(settings.fontSize);
    if(active()){if(changed||!wasActive){scan();if(pageMode)pageTranslate();}else if(pending.size)schedule();}
  }
  let stateSynced=false,syncingState=false,lastSyncAt=0;
  async function syncState(force=false){
    if(syncingState)return;
    if(!force&&Date.now()-lastSyncAt<1500)return;
    syncingState=true;lastSyncAt=Date.now();
    try{
      const state=await rpc('GET_PUBLIC_STATE');
      if(state?.hostConnected)stateSynced=true;
      await applyState(state);
    }catch{}
    finally{syncingState=false;}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&['settings','queue','connected','planEnabled','hostConnected','activeAccount'].some(key=>key in changes))chrome.storage.local.get(['settings','queue','connected','planEnabled','hostConnected','activeAccount']).then(state=>{if(state?.hostConnected)stateSynced=true;return applyState(state);});});
  void syncState(true);
  const initialSyncRetry=setTimeout(()=>{if(!stateSynced&&!suspended)void syncState(true);},1200);
  function retryButton(box,retry,error){
    if(!retry)return;activity.offerRetry(retry,error);activityView.render();const button=document.createElement('button');button.type='button';button.className='retry';button.textContent='재번역';button.onclick=async()=>{if(button.disabled||activity.retrying)return;const advice=retryAdvice(error);if(advice){notice(advice);return;}activity.retries.delete(retry);button.disabled=true;button.textContent='재번역 중…';box.body.setAttribute('aria-busy','true');try{await retry();}catch(error){if(box.host.isConnected)notice(error.message,retry);}finally{button.disabled=false;button.textContent='재번역';box.body.removeAttribute('aria-busy');}};box.actions.append(button);
  }
  let progressPanel;
  function noticeProgress(info,retry,error){
    if(!progressPanel||!progressPanel.host.isConnected){
      progressPanel=getPanel('이미지 번역 알림');
    }
    progressPanel.body.textContent='';
    progressPanel.actions.replaceChildren();
    progressPanel.setProgress({
      stage:info.stage??'이미지 번역 중',
      detail:info.detail??'',
      percent:info.percent??20,
      state:info.state??'working',
      resetTimer:info.resetTimer===true,
    });
    retryButton(progressPanel,retry,error);
    if(info.done)progressPanel.closeAfterCompletion(2400);
  }
  function notice(text,retry,error,success=false){progressPanel=null;const box=getPanel('번역 알림');box.clearProgress();box.body.textContent=text;retryButton(box,retry,error);if(success)box.closeAfterCompletion();}
  function getPanel(title) {
    panel?.close();
    panel=createTranslationPanel(document,title);
    return panel;
  }
  async function selectionTranslate(text,retryContext) {
    const selection=getSelection();const range=retryContext?.range??(selection?.rangeCount?selection.getRangeAt(0).cloneRange():null);
    text=text??selection?.toString();if(!text?.trim()){notice('번역할 텍스트를 드래그한 뒤 다시 실행해 주세요.');return;}
    if(!needsTranslation(text,settings.targetLanguage)){notice('이미 출력 언어이거나 번역할 문장이 없는 텍스트입니다.');return;}
    if(text.length>LIMITS.text){notice('선택 텍스트는 6,000자까지 번역할 수 있습니다.');return;}
    const box=getPanel('선택 텍스트 번역');box.body.textContent='번역 중…';
    const epoch=generation,target=settings.targetLanguage;
    try{const {translations,sourceLanguages}=await rpc(retryContext?.retryToken?'RETRY_TRANSLATION':'TEXT_TRANSLATE',{texts:[text],...(retryContext?.retryToken?{retryToken:retryContext.retryToken}:{})});if(epoch!==generation)return;requireTarget(text,translations[0],target);box.body.lang=target;box.body.dir='auto';box.body.textContent=translations[0];box.body.prepend(languageBadge(document,sourceLanguages?.[0]));box.body.style.fontSize=`${settings.fontSize}px`;const source=document.createElement('small');source.className='source';source.textContent=text;box.body.append(source);
      // Replace only a selection contained in a single text node; a multi-element selection keeps its layout and uses the panel.
      if(range&&range.startContainer===range.endContainer&&range.startContainer.nodeType===Node.TEXT_NODE&&range.toString()===text&&!range.startContainer.parentElement.closest('input,textarea,[contenteditable],script,style,[data-kbt-output],.kbt-source')) {
        const wrapper=document.createElement('span');wrapper.className='kbt-manual';range.surroundContents(wrapper);view.render(wrapper,text,translations[0],settings.showOriginal,settings.fontSize,sourceLanguages?.[0],target);
        if(view.isDone(wrapper))box.closeAfterCompletion();
      }
    }catch(error){if(epoch!==generation||!box.host.isConnected)return;box.body.textContent=error.message;retryButton(box,()=>{if(epoch!==generation){notice('번역 설정이나 페이지가 변경되었습니다. 텍스트를 다시 선택해 주세요.');return;}return selectionTranslate(text,{range,retryToken:error.retryToken});},error);}
  }
  function pageTranslate() {
    pageMode=true;const targets=collectPageTargets(document,`${VIDEO_TITLES},${SITE_SELECTORS}`,settings.targetLanguage);
    for(const element of document.querySelectorAll(SITE_SELECTORS))queue(element,true);
    let remaining=0;for(const wrapper of targets){if(!view.isDone(wrapper)){remaining++;queue(wrapper,true);}}
    if(remaining&&!active())notice('설정에서 계정을 연결하고 번역을 시작해 주세요.');
    schedule();
  }
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender.id!==chrome.runtime.id)return;
    if(message.type==='TRANSLATION_PROGRESS') {
      activity.accept({type:message.phase??'progress',id:message.streamId});activityView.render();
      images.handleStreamPhase(message.streamId,message.phase);
      const batch=batches.get(message.streamId);if(message.item&&batch&&!batch.cancelled&&batch.epoch===generation){advanceChat(batch);batch.preview.accept(message.item);}respond({received:true});return;
    }
    if(message.type==='KBT_PING'){respond({ready:true});return;}
    if(message.type==='AUTO_SITE_NOTICE'){rpc('GET_PUBLIC_STATE').then(applyState).then(()=>notice(message.text,undefined,undefined,true)).catch(error=>notice(error.message));respond({received:true});return;}
    if(message.type==='IMAGE_RECT') {
      respond(images.prepare(message.src,message.fallbackLargest===true));return;
    }
    if(message.type==='IMAGE_LIST_ALL') {
      respond(images.prepareAll());return;
    }
    if(message.type==='IMAGE_PROGRESS') {
      noticeProgress(message);respond({ok:true});return;
    }
    if(message.type==='IMAGE_BATCH_NOTICE') {
      notice(message.text,undefined,undefined,message.done===true);respond({ok:true});return;
    }
    if(message.type==='IMAGE_SCROLL_STEP') {
      respond(images.scrollForCapture(message.job,message.step??0));return;
    }
    if(message.type==='IMAGE_SCROLL_RESTORE') {
      images.restoreScroll(message.job);respond({restored:true});return;
    }
    if(message.type==='IMAGE_START') {
      if(message.waitDone){images.start(message).then(respond,err=>respond({ok:false,error:err?.message}));return true;}
      images.start(message);respond({started:true});return;
    }
    if(message.type==='MANUAL_ACTION') {
      if(message.action==='restore'){generation++;failedBatches.clear();resetBatches();pending.clear();pageMode=false;view.restoreAll();images.restoreAll();notice('페이지의 번역 표시를 원문으로 되돌렸습니다.',undefined,undefined,true);paused=true;}
      else if(message.action==='selection')selectionTranslate(message.text);
      else if(message.action==='page'){paused=false;failures=new WeakMap();pageTranslate();}
      respond({started:true});return;
    }
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)return;
    if(!stateSynced||!connected)void syncState(true);
    else{scan();if(pageMode)pageTranslate();if(pending.size)schedule();}
  });
  addEventListener('load',()=>{if(!stateSynced)void syncState(true);else if(active())requestScan();});
  scanComposers();
  document.addEventListener('yt-navigate-finish',()=>{generation++;failedBatches.clear();resetBatches();firstBatch=true;pending.clear();view.prune();if(!stateSynced)void syncState(true);else scan();});
  document.addEventListener('scroll',refreshChat,{capture:true,passive:true});
  document.addEventListener('scroll',()=>{if(expansionEnabled())requestScan();},{capture:true,passive:true});
  addEventListener('resize',refreshChat,{passive:true});
  const maintenance=setInterval(()=>{if(!document.hidden&&!stateSynced&&!suspended)void syncState();titles.scan();view.prune();images.refresh();refreshChat();if(active()&&!pageMode)scan();else{expandVisible();if(active())pageTranslate();}},3000);
  addEventListener('pagehide',event=>{
    clearTimeout(initialSyncRetry);
    activity.clear();activityView.render();
    lifecycle++;suspended=true;resetBatches();pending.clear();clearTimeout(timer);clearTimeout(chatTimer);clearTimeout(scanTimer);timer=chatTimer=scanTimer=null;
    // Cached documents keep their observers and interval; Chrome freezes them until pageshow.
    if(!event.persisted){clearInterval(activityTimer);stopActivity();clearInterval(maintenance);mutation.disconnect();intersection.disconnect();images.close();}
  });
  addEventListener('pageshow',event=>{
    if(!event.persisted)return;const epoch=++lifecycle;
    rpc('GET_PUBLIC_STATE').then(state=>{if(epoch!==lifecycle)return;suspended=false;if(state?.hostConnected)stateSynced=true;applyState(state);requestScan();refreshChat();images.refresh();}).catch(()=>{});
  });
}
