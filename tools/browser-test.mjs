import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const output=path.resolve('.verification/browser');await fs.mkdir(output,{recursive:true});
const extension=path.resolve('dist/한국어 번역기/extension');const fixture=await fs.readFile('tests/fixtures.html','utf8');
const redditFixture=await fs.readFile('tests/reddit-fixture.html','utf8');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu','--no-first-run']});
try {
  const context=await browser.newContext({viewport:{width:1280,height:1000}});
  const errors=[];context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  await context.addInitScript(()=>{
    window.mockState={settings:{enabled:true,youtube:true,x:true,targetLanguage:'ko',model:'test-model',style:'default',fontSize:16,batchSize:12,requestsPerMinute:12,maxQueue:120,maxConcurrent:2,imageMode:'vision',ocrLanguage:'',showOriginal:true},queue:{paused:false,queued:0,active:0,requests:0,cacheHits:0},connected:true,planEnabled:true,hostConnected:true,activeAccount:'a',active:'a',accounts:[{id:'a',email:'test@example.invalid',label:'연결 1',connected:true,planEnabled:true}],loginPending:false};
    try{const saved=localStorage.getItem('fixtureSettings');if(saved)Object.assign(window.mockState.settings,JSON.parse(saved));}catch{}
    window.mockActive=0;window.mockPeak=0;window.mockCancel=new Map();window.mockRetries=new Map();window.mockRetrySequence=0;window.mockRoots=[];const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(options){const root=attach.call(this,options);window.mockRoots.push(root);return root;};window.mockFirstFinished=false;window.mockTranslationCount=0;window.mockStorageListeners=[];window.mockMessageListeners=[];window.mockCalls=[];
    window.mockPermissionCalls=[];window.chrome={permissions:{request:async value=>{window.mockPermissionCalls.push(value);return !window.mockDenyPermission;}},storage:{local:{get:async()=>window.mockState},onChanged:{addListener:fn=>window.mockStorageListeners.push(fn)}},runtime:{id:'fixture-extension',onMessage:{addListener:fn=>window.mockMessageListeners.push(fn)},sendMessage:async message=>{
      window.mockCalls.push(message);
      if(message.type==='RETRY_TRANSLATION'){const saved=window.mockRetries.get(message.retryToken);if(!saved)return{ok:false,error:{code:'forbidden',message:'재시도 만료'}};window.mockRetries.delete(message.retryToken);message={...saved,...(message.texts?{texts:message.texts}:{}),streamId:message.streamId};window.mockCalls.push(message);window.mockState.queue.paused=false;for(const fn of window.mockStorageListeners)fn({queue:{newValue:window.mockState.queue}},'local');}
      if(message.type==='GET_PUBLIC_STATE')return {ok:true,result:window.mockState};
      if(message.type==='CANCEL_TRANSLATION'){window.mockCancel.get(message.streamId)?.();return{ok:true,result:{cancelled:true}};}
      if(['AUTO_TRANSLATE','TEXT_TRANSLATE','TRANSLATE_TEXT','TITLE_TRANSLATE'].includes(message.type)){
        window.mockActive++;window.mockPeak=Math.max(window.mockPeak,window.mockActive);
        const run=async()=>{
        const number=window.mockTranslationCount++;const languages=message.texts.map(t=>window.mockSourceLanguage?.(t)??(/[\u3040-\u30ff]/.test(t)?'ja':'en'));
        const translated=message.texts.map(text=>window.mockTranslate?.(text)??(/[\u3040-\u30ff]/u.test(text)?'한국어 번역: 안녕하세요, 즐거운 방송입니다!':'한국어 번역: '+text));
        for(let i=0;i<message.texts.length;i++){await new Promise(r=>setTimeout(r,window.mockDelay??30));if(message.streamId)for(const listener of window.mockMessageListeners)listener({type:'TRANSLATION_PROGRESS',streamId:message.streamId,item:{id:i,text:translated[i],sourceLanguage:languages[i]}},{id:'fixture-extension'},()=>{});}
        await new Promise(r=>setTimeout(r,120));if(number===0)window.mockFirstFinished=true;
        if((window.mockFailFirst&&number===0)||window.mockFailuresRemaining>0){if(window.mockFailuresRemaining>0)window.mockFailuresRemaining--;const retryToken='fixture-retry-'+(++window.mockRetrySequence);window.mockRetries.set(retryToken,{...message});return{ok:false,error:{code:window.mockFailFirst?'subscription_sharing_usage_limit_exceeded':'network_error',message:'검증용 번역 오류',retryToken}};}
        return{ok:true,result:{translations:translated,sourceLanguages:languages}};
        };
        try{return await Promise.race([run(),new Promise(resolve=>{if(message.streamId)window.mockCancel.set(message.streamId,()=>resolve({ok:false,error:{code:'cancelled',message:'화면 밖 요청 취소'}}));})]);}finally{window.mockCancel.delete(message.streamId);window.mockActive--;}
      }
      if(['RESULT_IMAGE','IMAGE_TRANSLATE'].includes(message.type)){if(window.mockFailImageOnce){window.mockFailImageOnce=false;const retryToken='fixture-retry-'+(++window.mockRetrySequence);window.mockRetries.set(retryToken,{...message});return{ok:false,error:{code:'network_error',message:'검증용 이미지 오류',retryToken}};}const target=window.mockState.settings.targetLanguage??'ko',translated=target==='en'?'Hello world':target==='ja'?'こんにちは':'안녕하세요';return{ok:true,result:{original:'HELLO WORLD',translation:translated,sourceLanguage:'en',targetLanguage:target,regions:[{box:[100,250,800,450],original:'HELLO WORLD',translation:translated,align:'center',color:'#172b29',background:'auto',fontSize:0}]}};}
      if(message.type==='HOST'){
        if(message.action==='status')return{ok:true,result:window.mockState};
        if(message.action==='models')return{ok:true,result:{models:[{slug:'test-model',display_name:'검증용 가짜 모델',image:'unverified'},{slug:'gpt-6-luna',display_name:'GPT-6 Luna',image:'unverified'},{slug:'gpt-6-astra',display_name:'GPT-6 Astra',image:'unverified'}]}};
        if(message.action==='ocrLanguages')return{ok:true,result:{languages:[{tag:'en-US',name:'English'}]}};
        if(message.action==='settings'){Object.assign(window.mockState.settings,message.settings);localStorage.setItem('fixtureSettings',JSON.stringify(window.mockState.settings));return{ok:true,result:window.mockState};}
        if(message.action==='pause'){window.mockState.queue.paused=true;return{ok:true,result:window.mockState};}
      }
      return{ok:true,result:{}};
    },openOptionsPage:()=>{}},tabs:{}};
  });
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.hostname==='www.youtube.com'){
      const chat='<html><style>body{margin:0}#pane{position:absolute;top:180px;left:30px;width:700px;height:600px;overflow:auto}yt-live-chat-text-message-renderer{display:block;height:60px;box-sizing:border-box}</style><body><div id="pane">'+Array.from({length:100},(_,i)=>'<yt-live-chat-text-message-renderer><span id="message">Live row '+i+'</span></yt-live-chat-text-message-renderer>').join('')+'</div></body></html>';
      const korean='<html><meta charset="utf-8"><style>body{font:16px Arial;margin:30px}ytd-comment-view-model{display:block;margin:16px}</style><body>'+['정확히는 호흡에 사용하는 속근육을 단련하는 거임.(ex 횡경막 잡아당기는 근육) 폐활량은 사람이 다 거기서 거기임.','오늘 정말 amazing!','YouTube Premium으로 보고 있어요.','오늘 I really enjoyed this!','YouTube ChatGPT API를 같이 쓰고 있어요.','YouTube','Hello'].map((text,i)=>'<ytd-comment-view-model id="row-'+i+'"><div id="content-text">'+text+'</div></ytd-comment-view-model>').join('')+'</body></html>';
      await route.fulfill({contentType:'text/html',body:url.pathname.includes('korean-fixture')?korean:url.pathname.includes('live-fixture')?chat:fixture});return;
    }
    if(url.hostname==='www.reddit.com'){await route.fulfill({contentType:'text/html',body:redditFixture});return;}
    const pathname=decodeURIComponent(url.pathname).replace(/^\//,'');if(pathname.includes('..')){await route.abort();return;}
    try{const body=await fs.readFile(path.join(extension,pathname));await route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.png')?'image/png':'text/html',body});}catch{await route.abort();}
  });
  let releaseSlowImage;const slowImage=new Promise(resolve=>releaseSlowImage=resolve);
  await context.route('**/slow-start.png',async route=>{await slowImage;await route.fulfill({contentType:'image/png',body:await fs.readFile(path.join(extension,'icons/16.png'))});});
  await context.route('**/startup-fixture',async route=>route.fulfill({contentType:'text/html',body:'<html><style>ytd-comment-view-model{display:block;margin:20px}</style><script defer src="http://fixture.local/content.js"></script><body><ytd-comment-view-model><div id="content-text">Translate this comment while the image is still loading.</div></ytd-comment-view-model><img src="http://fixture.local/slow-start.png"></body></html>'}));
  const startupPage=await context.newPage();await startupPage.goto('https://www.youtube.com/startup-fixture',{waitUntil:'domcontentloaded'});
  await startupPage.waitForFunction(()=>document.querySelector('.kbt-output'));
  assert.equal(await startupPage.evaluate(()=>document.readyState==='complete'),false);
  releaseSlowImage();await startupPage.waitForLoadState('load');await startupPage.close();
  assert.ok(JSON.parse(await fs.readFile(path.join(extension,'manifest.json'),'utf8')).content_scripts.every(script=>script.run_at==='document_end'));
  await context.route('**/character-sort-fixture',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8">
    <h1><a href="/home">星月夜ポータル</a></h1><p id="intro">キャラクターを比べましょう。</p>
    <section id="result" hidden><h2>ランキング結果</h2></section>
    <section style="display:none"><p>非表示の説明です。</p></section>`}));
  const sorter=await context.newPage();await sorter.goto('https://fixture.local/character-sort-fixture');
  await sorter.evaluate(()=>{window.mockTranslate=text=>text.startsWith(':KBTLINK_')?text:'한국어 번역';});
  await sorter.addScriptTag({path:path.join(extension,'content.js')});
  await sorter.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'page'},{id:'fixture-extension'},()=>{});});
  await sorter.waitForFunction(()=>window.mockTranslationCount>0&&window.mockActive===0);
  await sorter.locator('.kbt-output[aria-busy="false"] + #intro.kbt-source').waitFor({state:'attached'});
  assert.deepEqual(await sorter.evaluate(()=>window.mockCalls.flatMap(call=>call.texts??[])),[':KBTLINK_1:','キャラクターを比べましょう。']);
  await sorter.locator('#result').evaluate(el=>el.hidden=false);
  await sorter.locator('#result h2.kbt-source').waitFor({state:'attached'});
  assert.deepEqual(await sorter.evaluate(()=>window.mockCalls.flatMap(call=>call.texts??[])),[':KBTLINK_1:','キャラクターを比べましょう。','ランキング結果']);
  await sorter.close();
  const reddit=await context.newPage();await reddit.goto('https://www.reddit.com/kbt-fixture');
  await reddit.evaluate(()=>{
    window.sourceLink=document.querySelector('[slot="comment"] a');window.sourceBold=document.querySelector('[slot="comment"] strong');
    window.mockTranslate=text=>text.startsWith('Remember when')?'r/PeterExplainsTheJoke가 밈이 아니었던 때 기억나나요? 페퍼리지 팜은 기억합니다…\n\n이 게시물이 우리 서브레딧에 어울리나요?\n\n그렇다면 이 댓글에 추천을 눌러 주세요!\n\n재게시물이라면 이 댓글에 원본 링크를 달아 답글을 남겨 주세요.\n\n그렇지 않다면 이 댓글에 비추천을 눌러 주세요!\n\n그럼 밀라노 쿠키를 사러 나가 보는 건 어때요.':text==='This is a separate reply.'?'이것은 별도의 답글입니다.':'한국어 번역: '+text;
  });
  await reddit.addStyleTag({path:path.join(extension,'content.css')});await reddit.addScriptTag({path:path.join(extension,'content.js')});
  await reddit.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'page'},{id:'fixture-extension'},()=>{});});
  await reddit.waitForFunction(()=>document.querySelectorAll('[slot="comment"].kbt-source').length===2&&window.mockActive===0);
  const redditTexts=await reddit.evaluate(()=>window.mockCalls.filter(call=>call.type==='TEXT_TRANSLATE').flatMap(call=>call.texts));
  const fullComment=redditTexts.filter(text=>text.startsWith('Remember when'));assert.equal(fullComment.length,1);assert.ok(fullComment[0].includes('If so, please upvote this comment!'));assert.ok(fullComment[0].includes('If this is a REPOST, please reply'));assert.ok(fullComment[0].includes('\n\nDoes this post'));
  assert.equal(await reddit.locator('#comment-parent').locator('.kbt-output,.kbt-manual').count(),0);
  assert.equal(await reddit.locator('#comment-parent').evaluate(el=>el.previousSibling.querySelectorAll('.kbt-language').length),1);
  assert.equal(await reddit.evaluate(()=>document.querySelector('#comment-parent a')===window.sourceLink&&document.querySelector('#comment-parent strong')===window.sourceBold),true);
  await reddit.screenshot({path:path.join(output,'reddit-comment-grouped.png'),fullPage:true});
  await reddit.setViewportSize({width:420,height:900});await reddit.screenshot({path:path.join(output,'reddit-comment-grouped-narrow.png'),fullPage:true});
  assert.equal(await reddit.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await reddit.evaluate(()=>document.querySelector('#comment-parent strong').textContent='please vote for this comment!');
  await reddit.waitForFunction(()=>window.mockCalls.filter(call=>call.type==='TEXT_TRANSLATE').some(call=>call.texts.some(text=>text.startsWith('Remember when')&&text.includes('please vote for this comment!'))));
  await reddit.waitForFunction(()=>window.mockActive===0);
  await reddit.evaluate(()=>{const comment=document.createElement('shreddit-comment');comment.innerHTML='<div slot="comment" id="new-comment"><p>A new comment with <b>bold text</b>.</p><p>And another paragraph.</p></div>';document.querySelector('main').append(comment);});
  await reddit.waitForFunction(()=>document.querySelector('#new-comment.kbt-source'));
  assert.equal(await reddit.evaluate(()=>window.mockCalls.filter(call=>call.type==='TEXT_TRANSLATE').flatMap(call=>call.texts).filter(text=>text==='A new comment with bold text.\n\nAnd another paragraph.').length),1);
  assert.equal(await reddit.locator('#new-comment .kbt-manual').count(),0);
  await reddit.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'restore'},{id:'fixture-extension'},()=>{});});
  assert.equal(await reddit.locator('.kbt-source,.kbt-output').count(),0);assert.equal(await reddit.evaluate(()=>document.querySelector('#comment-parent a')===window.sourceLink),true);await reddit.close();
  const autoReddit=await context.newPage();await autoReddit.goto('https://www.reddit.com/kbt-fixture');
  await autoReddit.evaluate(()=>{window.mockState.settings.autoDomains=['reddit.com'];});await autoReddit.addStyleTag({path:path.join(extension,'content.css')});await autoReddit.addScriptTag({path:path.join(extension,'content.js')});
  await autoReddit.waitForFunction(()=>document.querySelectorAll('[slot="comment"].kbt-source').length===2&&window.mockActive===0);
  assert.equal(await autoReddit.evaluate(()=>window.mockCalls.some(call=>call.type==='TEXT_TRANSLATE')),false);
  const autoBodies=await autoReddit.evaluate(()=>window.mockCalls.filter(call=>call.type==='AUTO_TRANSLATE').flatMap(call=>call.texts));assert.equal(autoBodies.filter(text=>text.startsWith('Remember when')).length,1);
  await autoReddit.evaluate(()=>{window.discoveryPasses=0;const original=document.createTreeWalker.bind(document);document.createTreeWalker=(...args)=>{window.discoveryPasses++;return original(...args);};
    for(let i=0;i<50;i++)for(const listener of window.mockStorageListeners)listener({queue:{newValue:window.mockState.queue}},'local');
    for(let i=0;i<20;i++)document.dispatchEvent(new Event('scroll'));
  });
  await autoReddit.waitForTimeout(180);assert.equal(await autoReddit.evaluate(()=>window.discoveryPasses),0);
  await autoReddit.evaluate(()=>{for(let i=0;i<100;i++){const p=document.createElement('p');p.className='performance-burst';p.textContent='이 문장은 한국어입니다.';document.body.append(p);}});
  await autoReddit.waitForTimeout(180);assert.ok(await autoReddit.evaluate(()=>window.discoveryPasses<=2));
  await autoReddit.locator('.performance-burst').evaluateAll(elements=>elements.forEach(element=>element.remove()));
  await autoReddit.evaluate(()=>{const p=document.createElement('p');p.id='auto-added';p.textContent='A new paragraph added to an automatically translated site.';document.body.append(p);});
  await autoReddit.waitForFunction(()=>document.querySelector('#auto-added.kbt-source')&&window.mockActive===0);
  await autoReddit.screenshot({path:path.join(output,'reddit-domain-auto.png'),fullPage:true});
  await autoReddit.evaluate(()=>{window.mockState.settings.autoDomains=[];for(const listener of window.mockStorageListeners)listener({settings:{newValue:window.mockState.settings}},'local');});
  await autoReddit.waitForFunction(()=>document.querySelectorAll('.kbt-output').length===0);const callsAfterDisable=await autoReddit.evaluate(()=>window.mockTranslationCount);
  await autoReddit.evaluate(()=>{const p=document.createElement('p');p.textContent='No automatic translation after removing this domain.';document.body.append(p);});await autoReddit.waitForTimeout(3200);assert.equal(await autoReddit.evaluate(()=>window.mockTranslationCount),callsAfterDisable);await autoReddit.close();
  const targetPage=await context.newPage();await targetPage.goto('https://www.youtube.com/korean-fixture');
  await targetPage.evaluate(()=>{window.mockState.settings.targetLanguage='en';window.mockSourceLanguage=text=>/\p{Script=Hangul}/u.test(text)?'ko':'en';window.mockTranslate=text=>window.mockState.settings.targetLanguage==='en'?(/\p{Script=Hangul}/u.test(text)?'An English translation of this Korean comment.':text):(/\p{Script=Hangul}/u.test(text)?text:'한국어 번역문');});
  await targetPage.addStyleTag({path:path.join(extension,'content.css')});await targetPage.addScriptTag({path:path.join(extension,'content.js')});await targetPage.waitForFunction(()=>document.querySelectorAll('.kbt-output').length===5&&window.mockActive===0);assert.ok(await targetPage.evaluate(()=>[...document.querySelectorAll('.kbt-output')].every(el=>el.lang==='en'&&el.querySelector('.kbt-language').textContent==='KO')));
  await targetPage.screenshot({path:path.join(output,'target-english-from-korean.png'),fullPage:true});
  await targetPage.evaluate(()=>{window.mockState.settings.targetLanguage='ko';for(const listener of window.mockStorageListeners)listener({settings:{newValue:window.mockState.settings}},'local');});await targetPage.waitForFunction(()=>document.querySelectorAll('.kbt-output').length===2&&window.mockActive===0);assert.ok(await targetPage.evaluate(()=>[...document.querySelectorAll('.kbt-output')].every(el=>el.lang==='ko'&&!el.textContent.includes('English translation'))));await targetPage.close();
  const wrongTarget=await context.newPage();await wrongTarget.goto('https://www.youtube.com/korean-fixture');await wrongTarget.evaluate(()=>{window.mockTranslate=()=> '你好，今天很高兴见到你。';});await wrongTarget.addStyleTag({path:path.join(extension,'content.css')});await wrongTarget.addScriptTag({path:path.join(extension,'content.js')});await wrongTarget.waitForFunction(()=>window.mockTranslationCount>0&&window.mockActive===0);await wrongTarget.waitForTimeout(300);assert.equal(await wrongTarget.locator('.kbt-output').count(),0);assert.equal(await wrongTarget.locator('.kbt-source').count(),0);await wrongTarget.close();
  const korean=await context.newPage();await korean.goto('https://www.youtube.com/korean-fixture');
  await korean.evaluate(()=>{window.mockSourceLanguage=text=>text.startsWith('YouTube ChatGPT API')?'ko':'en';window.mockTranslate=text=>text==='YouTube'?text:'한국어 번역: '+text;});
  await korean.addStyleTag({path:path.join(extension,'content.css')});await korean.addScriptTag({path:path.join(extension,'content.js')});
  await korean.waitForFunction(()=>document.querySelectorAll('.kbt-output').length===2&&window.mockActive===0);
  const beforeMaintenance=await korean.evaluate(()=>window.mockCalls.filter(call=>call.type==='AUTO_TRANSLATE').flatMap(call=>call.texts));
  assert.deepEqual(beforeMaintenance,['오늘 I really enjoyed this!','YouTube ChatGPT API를 같이 쓰고 있어요.','YouTube','Hello']);
  for(const row of [0,1,2,4,5])assert.equal(await korean.locator('#row-'+row+' .kbt-output').count(),0);
  await korean.waitForTimeout(3200);assert.deepEqual(await korean.evaluate(()=>window.mockCalls.filter(call=>call.type==='AUTO_TRANSLATE').flatMap(call=>call.texts)),beforeMaintenance);
  await korean.evaluate(()=>document.querySelector('#row-4 #content-text').textContent='Another foreign sentence');await korean.waitForFunction(()=>document.querySelector('#row-4 .kbt-output'));
  await korean.screenshot({path:path.join(output,'korean-incidental-English-skipped.png'),fullPage:true});await korean.close();
  const page=await context.newPage();await page.goto('https://www.youtube.com/kbt-fixture');await page.addStyleTag({path:path.join(extension,'content.css')});await page.addScriptTag({path:path.join(extension,'content.js')});
  await page.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>=1&&!window.mockFirstFinished);assert.equal(await page.locator('ytd-comment-view-model .kbt-output').count(),1);assert.equal(await page.evaluate(()=>window.mockCalls.find(call=>call.type==='AUTO_TRANSLATE').texts.length),3);await page.waitForFunction(()=>window.mockFirstFinished&&document.querySelectorAll('.kbt-output').length===3);
  assert.equal(await page.locator('ytd-comment-view-model #content-text').evaluate(el=>getComputedStyle(el).fontSize),'11px');
  assert.equal(await page.locator('ytd-comment-view-model #content-text').evaluate(el=>el.previousSibling.querySelector('.kbt-translation-text').textContent.startsWith('한국어 번역:')),true);
  assert.equal(await page.locator('[data-testid=tweetText]').last().getAttribute('class'),null);
  assert.equal(await page.locator('#content-text a').getAttribute('href'),'https://example.com');
  assert.equal(await page.locator('ytd-comment-view-model .kbt-output').evaluate(el=>getComputedStyle(el).fontSize),'16px');
  assert.equal(await page.locator('yt-live-chat-text-message-renderer .kbt-language').textContent(),'JA');
  const beforeFont=await page.evaluate(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').length);
  await page.evaluate(()=>{window.mockState.settings.fontSize=22;for(const callback of window.mockStorageListeners)callback({settings:{newValue:window.mockState.settings}},'local');});
  await page.waitForFunction(()=>document.querySelector('.kbt-output').style.fontSize==='22px');await page.waitForTimeout(250);
  assert.equal(await page.evaluate(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').length),beforeFont);
  await page.screenshot({path:path.join(output,'inline-translation.png'),fullPage:true});
  await page.locator('[data-testid=tweetText]').first().evaluate(el=>el.textContent='Updated post after editing');await page.waitForFunction(()=>document.querySelector('[data-testid=tweetText]').previousSibling?.textContent.includes('Updated post'));
  await page.evaluate(()=>{for(let i=0;i<200;i++){const row=document.createElement('yt-live-chat-text-message-renderer');const text=document.createElement('span');text.id='message';text.textContent='Live message '+i;row.append(text);document.body.prepend(row);}});
  for(let i=0;i<6;i++){await page.mouse.wheel(0,1100);await page.waitForTimeout(250);}
  await page.waitForFunction(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').length>=5);
  const maxBatch=await page.evaluate(()=>Math.max(...window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').map(m=>m.texts.length)));assert.ok(maxBatch<=12);
  await page.evaluate(()=>{window.mockState.settings.style='community';for(const callback of window.mockStorageListeners)callback({settings:{newValue:window.mockState.settings}},'local');});await page.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>0);
  await page.evaluate(()=>{window.mockState.queue.paused=true;for(const callback of window.mockStorageListeners)callback({queue:{newValue:window.mockState.queue}},'local');});
  const afterPause=await page.evaluate(()=>window.mockCalls.length);await page.waitForTimeout(600);assert.ok((await page.evaluate(()=>window.mockCalls.length))-afterPause<=1);
  // Effort changes invalidate already displayed results just like a style change.
  await page.evaluate(()=>{window.mockState.queue.paused=false;window.mockState.settings.reasoningEffort='none';for(const callback of window.mockStorageListeners)callback({settings:{newValue:window.mockState.settings}},'local');});await page.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>0);
  await page.evaluate(()=>{window.mockState.queue.paused=true;for(const callback of window.mockStorageListeners)callback({queue:{newValue:window.mockState.queue}},'local');});
  // General page and selected-text paths receive the same gesture messages as the real worker.
  await page.evaluate(()=>{window.mockState.queue.paused=false;for(const callback of window.mockStorageListeners)callback({queue:{newValue:window.mockState.queue}},'local');for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'page'},{id:'fixture-extension'},()=>{});});
  await page.waitForFunction(()=>document.querySelector('h1').previousSibling?.textContent.includes('한국어 번역:'));assert.equal(await page.locator('yt-live-chat-text-message-renderer #message .kbt-output').count(),0);
  await page.evaluate(()=>{const el=document.querySelector('#selection-target');const node=[...el.childNodes].find(n=>n.nodeType===Node.TEXT_NODE)??el.querySelector('.kbt-manual')?.firstChild;if(node){const r=document.createRange();r.selectNodeContents(node);getSelection().removeAllRanges();getSelection().addRange(r);for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'selection',text:r.toString()},{id:'fixture-extension'},()=>{});}});
  // Exercise the page-image flow with a real canvas image and the same messages sent by the worker.
  await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=560;canvas.height=220;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,560,220);ctx.font='48px Arial';ctx.fillStyle='#172b29';ctx.fillText('HELLO WORLD',70,130);const img=document.createElement('img');img.id='typeset-target';img.src=canvas.toDataURL();img.style.cssText='display:block;width:560px;height:220px';document.body.prepend(img);await img.decode();scrollTo(0,0);window.originalImageSrc=img.src;window.mockFailImageOnce=true;const reply=await new Promise(resolve=>{for(const listener of window.mockMessageListeners)listener({type:'IMAGE_RECT',src:img.src},{id:'fixture-extension'},resolve);});window.imageJob=reply;for(const listener of window.mockMessageListeners)listener({type:'IMAGE_START',...reply},{id:'fixture-extension'},()=>{});});
  await page.waitForFunction(()=>window.mockRoots.some(root=>root.host.isConnected&&root.querySelector('.retry')));await page.evaluate(()=>window.mockRoots.find(root=>root.host.isConnected&&root.querySelector('.retry')).querySelector('.retry').click());
  await page.waitForFunction(()=>document.querySelector('[data-kbt-output="image"]'));assert.ok(await page.evaluate(()=>window.mockCalls.some(call=>call.type==='RETRY_TRANSLATION'&&!call.texts)));
  assert.equal(await page.locator('#typeset-target').getAttribute('src'),await page.evaluate(()=>window.originalImageSrc));
  await page.screenshot({path:path.join(output,'image-inline-typeset.png'),fullPage:false});
  await page.evaluate(()=>window.mockRoots.find(root=>root.querySelector('.toolbar')).querySelectorAll('button')[0].click());await page.waitForFunction(()=>window.mockRoots.some(root=>root.querySelector('dialog[open]')));
  await page.screenshot({path:path.join(output,'image-typeset-editor.png'),fullPage:false});
  await page.evaluate(()=>{const root=window.mockRoots.find(root=>root.querySelector('dialog[open]'));const field=root.querySelector('textarea');field.value='보정한 한국어';field.dispatchEvent(new Event('input',{bubbles:true}));[...root.querySelectorAll('button')].find(button=>button.textContent==='이 식질 적용').click();});
  await page.waitForFunction(()=>!window.mockRoots.some(root=>root.querySelector('dialog[open]')));
  await page.evaluate(()=>{const root=window.mockRoots.find(root=>root.querySelector('.toolbar'));root.querySelectorAll('.toolbar button')[2].click();});
  assert.equal(await page.evaluate(()=>{const root=window.mockRoots.find(root=>root.querySelector('.toolbar'));return getComputedStyle(root.querySelector('img')).display;}),'none');
  await page.evaluate(()=>window.mockRoots.find(root=>root.querySelector('.toolbar')).querySelectorAll('.toolbar button')[2].click());
  await page.mouse.wheel(0,200);await page.waitForTimeout(100);
  const alignment=await page.evaluate(()=>{const a=document.querySelector('#typeset-target').getBoundingClientRect(),b=document.querySelector('[data-kbt-output="image"]').getBoundingClientRect();return Math.abs(a.top-b.top)<1&&Math.abs(a.width-b.width)<1;});assert.equal(alignment,true);
  await page.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'restore'},{id:'fixture-extension'},()=>{});});assert.equal(await page.locator('[data-kbt-output="image"]').count(),0);
  const failed=await context.newPage();await failed.goto('https://www.youtube.com/kbt-failed-fixture');await failed.evaluate(()=>window.mockFailFirst=true);await failed.addStyleTag({path:path.join(extension,'content.css')});await failed.addScriptTag({path:path.join(extension,'content.js')});await failed.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>0&&!window.mockFirstFinished);await failed.waitForFunction(()=>window.mockFirstFinished&&document.querySelectorAll('.kbt-output').length===0);assert.equal(await failed.locator('.kbt-source').count(),0);
  await failed.waitForFunction(()=>window.mockRoots.some(root=>root.host.isConnected&&root.querySelector('.retry')));await failed.screenshot({path:path.join(output,'translation-error-retry.png')});
  await failed.evaluate(()=>{const button=window.mockRoots.find(root=>root.host.isConnected&&root.querySelector('.retry')).querySelector('.retry');button.click();button.click();});await failed.waitForFunction(()=>document.querySelectorAll('.kbt-output').length>0&&window.mockRoots.some(root=>root.host.isConnected&&root.textContent.includes('재번역을 완료')));assert.equal(await failed.evaluate(()=>window.mockCalls.filter(call=>call.type==='RETRY_TRANSLATION').length),1);await failed.close();
  const selected=await context.newPage();await selected.goto('https://www.youtube.com/selection-retry-fixture');await selected.evaluate(()=>window.mockState.settings.youtube=false);await selected.addStyleTag({path:path.join(extension,'content.css')});await selected.addScriptTag({path:path.join(extension,'content.js')});await selected.waitForTimeout(100);await selected.evaluate(()=>{window.mockFailuresRemaining=2;const r=document.createRange();r.selectNodeContents(document.querySelector('#selection-target').firstChild);getSelection().removeAllRanges();getSelection().addRange(r);for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'selection',text:r.toString()},{id:'fixture-extension'},()=>{});});
  for(let attempt=0;attempt<2;attempt++){await selected.waitForFunction(()=>window.mockRoots.some(root=>root.host.isConnected&&root.querySelector('.retry')&&!root.querySelector('.retry').disabled));await selected.evaluate(()=>{getSelection().removeAllRanges();const button=window.mockRoots.find(root=>root.host.isConnected&&root.querySelector('.retry')).querySelector('.retry');button.click();button.click();});await selected.waitForFunction(count=>window.mockCalls.filter(call=>call.type==='RETRY_TRANSLATION').length===count,attempt+1);}
  await selected.waitForFunction(()=>document.querySelector('#selection-target .kbt-output'));assert.equal(await selected.evaluate(()=>window.mockCalls.filter(call=>call.type==='RETRY_TRANSLATION').length),2);assert.ok(await selected.evaluate(()=>window.mockCalls.filter(call=>call.type==='RETRY_TRANSLATION').every(call=>call.texts[0]==='Selected text stays in place.')));await selected.close();
  // A nested chat scroll pane clips old rows even though they are inside the window.
  const live=await context.newPage();await live.goto('https://www.youtube.com/live-fixture');
  await live.evaluate(()=>{window.mockDelay=120;document.querySelector('#pane').scrollTop=3600;});
  await live.addStyleTag({path:path.join(extension,'content.css')});await live.addScriptTag({path:path.join(extension,'content.js')});
  await live.waitForFunction(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').length===2);
  const firstLive=await live.evaluate(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').flatMap(m=>m.texts));
  assert.deepEqual(firstLive,Array.from({length:10},(_,i)=>'Live row '+(60+i)));assert.equal(await live.evaluate(()=>window.mockPeak),2);
  await live.evaluate(()=>{document.querySelector('#pane').scrollTop=5400;});
  await live.waitForFunction(()=>window.mockCalls.filter(m=>m.type==='CANCEL_TRANSLATION').length===2&&window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').length>=3);
  const newLive=await live.evaluate(()=>window.mockCalls.filter(m=>m.type==='AUTO_TRANSLATE').slice(2).flatMap(m=>m.texts));
  assert.ok(newLive.length>0);assert.ok(newLive.every(text=>Number(text.split(' ').at(-1))>=90));
  await live.waitForFunction(()=>document.querySelector('yt-live-chat-text-message-renderer:nth-child(91) .kbt-output'));
  assert.equal(await live.locator('yt-live-chat-text-message-renderer:nth-child(-n+90) .kbt-output').count(),0);
  await live.screenshot({path:path.join(output,'visible-live-chat.png')});
  await live.waitForTimeout(1400);assert.equal(await live.evaluate(()=>window.mockPeak),2);
  // A cached visible row must not wait for an old row that has scrolled out.
  const bypass=await context.newPage();await bypass.goto('https://www.youtube.com/live-fixture');
  await bypass.evaluate(()=>{
    const pane=document.querySelector('#pane');pane.style.height='120px';window.mockState.settings.maxConcurrent=1;
    const send=chrome.runtime.sendMessage;chrome.runtime.sendMessage=message=>{
      if(message.type==='AUTO_TRANSLATE'&&!window.heldChat){window.heldChat=message;window.mockCalls.push(message);return new Promise(resolve=>window.releaseChat=resolve);}
      return send(message);
    };
  });
  await bypass.addStyleTag({path:path.join(extension,'content.css')});await bypass.addScriptTag({path:path.join(extension,'content.js')});await bypass.waitForFunction(()=>window.heldChat);
  await bypass.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'TRANSLATION_PROGRESS',streamId:window.heldChat.streamId,item:{id:1,text:'화면에 남은 캐시 번역',sourceLanguage:'en'}},{id:'fixture-extension'},()=>{});});
  assert.equal(await bypass.locator('.kbt-output').count(),0);
  await bypass.evaluate(()=>document.querySelector('#pane').scrollTop=60);
  await bypass.waitForFunction(()=>document.querySelector('yt-live-chat-text-message-renderer:nth-child(2) .kbt-output'),{},{timeout:1500});
  assert.equal(await bypass.locator('yt-live-chat-text-message-renderer:first-child .kbt-output').count(),0);
  assert.equal(await bypass.evaluate(()=>window.mockCalls.filter(call=>call.type==='AUTO_TRANSLATE').length),1);
  await bypass.evaluate(()=>window.releaseChat({ok:true,result:{translations:['첫 번째 번역','화면에 남은 캐시 번역'],sourceLanguages:['en','en']}}));await bypass.close();
  // Four parallel batches are opt-in, never above the configured limit.
  const four=await context.newPage();await four.goto('https://www.youtube.com/live-fixture');await four.evaluate(()=>{window.mockDelay=100;window.mockState.settings.maxConcurrent=4;window.mockState.settings.batchSize=2;document.querySelector('#pane').scrollTop=3600;});await four.addStyleTag({path:path.join(extension,'content.css')});await four.addScriptTag({path:path.join(extension,'content.js')});await four.waitForFunction(()=>window.mockPeak===4);await four.waitForTimeout(1000);assert.equal(await four.evaluate(()=>window.mockPeak),4);await four.close();
  const uncapped=await context.newPage();await uncapped.goto('https://www.youtube.com/live-fixture');await uncapped.evaluate(()=>{window.mockDelay=100;Object.assign(window.mockState.settings,{maxConcurrent:1,maxConcurrentUnlimited:true,batchSize:1,maxQueue:12,maxQueueUnlimited:true});document.querySelector('#pane').scrollTop=3600;});await uncapped.addStyleTag({path:path.join(extension,'content.css')});await uncapped.addScriptTag({path:path.join(extension,'content.js')});await uncapped.waitForFunction(()=>window.mockPeak>4);assert.ok(await uncapped.evaluate(()=>window.mockCalls.filter(call=>call.type==='AUTO_TRANSLATE').every(call=>call.texts.every(text=>Number(text.split(' ').at(-1))>=60))));await uncapped.close();
  const batchMax=await context.newPage();await batchMax.goto('https://www.youtube.com/kbt-fixture');await batchMax.evaluate(()=>{Object.assign(window.mockState.settings,{batchSize:1,batchSizeUnlimited:true});for(let i=0;i<40;i++){const row=document.createElement('ytd-comment-view-model');row.innerHTML='<div id="content-text">New foreign comment '+i+'</div>';document.body.append(row);}});await batchMax.addStyleTag({path:path.join(extension,'content.css')});await batchMax.addScriptTag({path:path.join(extension,'content.js')});await batchMax.evaluate(()=>{for(const listener of window.mockMessageListeners)listener({type:'MANUAL_ACTION',action:'page'},{id:'fixture-extension'},()=>{});});await batchMax.waitForFunction(()=>window.mockCalls.filter(call=>['AUTO_TRANSLATE','TEXT_TRANSLATE'].includes(call.type)).some(call=>call.texts.length===24));assert.ok(await batchMax.evaluate(()=>window.mockCalls.filter(call=>['AUTO_TRANSLATE','TEXT_TRANSLATE'].includes(call.type)).every(call=>call.texts.length<=24)));await batchMax.close();
  await page.evaluate(()=>{scrollTo(0,0);const metadata=document.createElement('ytd-watch-metadata');metadata.innerHTML='<h1><yt-formatted-string>A beautiful journey</yt-formatted-string></h1>';document.body.prepend(metadata);window.titleSource=document.querySelector('yt-formatted-string');});
  await page.locator('.kbt-title-button').waitFor();const beforeTitle=await page.evaluate(()=>window.mockCalls.filter(m=>m.type==='TITLE_TRANSLATE').length);assert.equal(beforeTitle,0);
  await page.evaluate(()=>window.mockFailuresRemaining=1);await page.locator('.kbt-title-button').click();await page.waitForFunction(()=>window.mockRoots.some(root=>root.host.isConnected&&root.querySelector('.retry')));await page.evaluate(()=>window.mockRoots.find(root=>root.host.isConnected&&root.querySelector('.retry')).querySelector('.retry').click());await page.waitForFunction(()=>document.querySelector('ytd-watch-metadata .kbt-output'));assert.equal(await page.locator('.kbt-title-button').textContent(),'원문');assert.equal(await page.locator('yt-formatted-string').evaluate(el=>el===window.titleSource),true);await page.screenshot({path:path.join(output,'video-title-button.png')});
  await page.locator('.kbt-title-button').click();assert.equal(await page.locator('ytd-watch-metadata .kbt-output').count(),0);
  await page.evaluate(()=>document.querySelector('yt-formatted-string').textContent='The next video title');await page.waitForTimeout(100);assert.equal(await page.locator('.kbt-title-button').count(),1);await page.locator('.kbt-title-button').click();await page.waitForFunction(()=>document.querySelector('ytd-watch-metadata .kbt-output')?.textContent.includes('The next video title'));
  const ui=await context.newPage();await ui.goto('http://fixture.local/options.html');await ui.locator('#model option[value="test-model"]').waitFor({state:'attached'});await ui.screenshot({path:path.join(output,'options-light.png'),fullPage:true});
  await ui.selectOption('#style','faithful');await ui.locator('#save').click();await ui.waitForFunction(()=>document.querySelector('#feedback').textContent.includes('설定')||document.querySelector('#feedback').textContent.includes('설정을 저장'));
  assert.equal(await ui.locator('#reasoningEffort option').count(),1);assert.equal(await ui.locator('#reasoningEffort').inputValue(),'default');
  await ui.selectOption('#model','gpt-6-luna');await ui.selectOption('#reasoningEffort','none');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.reasoningEffort==='none');
  await ui.reload();await ui.waitForFunction(()=>document.querySelector('#reasoningEffort').value==='none');assert.equal(await ui.locator('#reasoningEffort option[value="none"]').count(),1);await ui.screenshot({path:path.join(output,'options-reasoning-none.png'),fullPage:true});
  await ui.selectOption('#model','gpt-6-astra');assert.equal(await ui.locator('#reasoningEffort option[value="none"]').count(),0);assert.equal(await ui.locator('#reasoningEffort').inputValue(),'default');assert.ok((await ui.locator('#reasoning-note').textContent()).includes('추론 끄기를 지원하지'));
  await ui.selectOption('#model','gpt-6-luna');await ui.selectOption('#reasoningEffort','low');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.reasoningEffort==='low');
  await ui.selectOption('#model','test-model');assert.equal(await ui.locator('#reasoningEffort option').count(),1);assert.equal(await ui.locator('#reasoningEffort').inputValue(),'default');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.reasoningEffort==='default');
  await ui.locator('#fontSize').fill('20');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.fontSize===20);assert.equal(await ui.locator('#fontSize').inputValue(),'20');
  assert.equal(await ui.locator('#targetLanguage').inputValue(),'ko');assert.equal(await ui.locator('#targetLanguage option').count(),16);await ui.selectOption('#targetLanguage','en');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.targetLanguage==='en');await ui.reload();await ui.waitForFunction(()=>document.querySelector('#targetLanguage').value==='en');await ui.selectOption('#targetLanguage','ko');await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.targetLanguage==='ko');
  await ui.locator('#autoDomains').fill('*.com');await ui.locator('#save').click();await ui.waitForFunction(()=>document.querySelector('#autoDomains').getAttribute('aria-invalid')==='true');assert.ok(await ui.locator('#autoDomains-error').textContent());assert.equal(await ui.evaluate(()=>window.mockPermissionCalls.length),0);
  await ui.locator('#autoDomains').fill('https://WWW.Reddit.com/r/test\nreddit.com\nexample.com');await ui.evaluate(()=>window.mockDenyPermission=true);await ui.locator('#save').click();await ui.waitForFunction(()=>document.querySelector('#feedback').textContent.includes('사이트 접근'));assert.deepEqual(await ui.evaluate(()=>window.mockState.settings.autoDomains),[]);
  await ui.evaluate(()=>window.mockDenyPermission=false);await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.autoDomains.length===2);assert.deepEqual(await ui.evaluate(()=>window.mockState.settings.autoDomains),['reddit.com','example.com']);assert.deepEqual(await ui.evaluate(()=>window.mockPermissionCalls.at(-1).origins),['https://*.reddit.com/*','http://*.reddit.com/*','https://*.example.com/*','http://*.example.com/*']);
  await ui.reload();await ui.waitForFunction(()=>document.querySelector('#autoDomains').value==='reddit.com\nexample.com');
  await ui.locator('#request-limits summary').click();
  const limitValues={requestsPerMinute:'24',batchSize:'7',maxQueue:'60',maxConcurrent:'3'};
  for(const [key,value]of Object.entries(limitValues)){await ui.locator('#'+key).fill(value);assert.equal(await ui.locator('#'+key).isDisabled(),false);}
  for(const key of Object.keys(limitValues)){await ui.locator('#'+key+'Unlimited').click();assert.equal(await ui.locator('#'+key).isDisabled(),true);}
  await ui.locator('#save').click();await ui.waitForFunction(()=>window.mockState.settings.requestsPerMinuteUnlimited&&window.mockState.settings.maxConcurrentUnlimited&&window.mockState.settings.maxQueueUnlimited&&window.mockState.settings.batchSizeUnlimited);
  await ui.reload();await ui.waitForFunction(()=>document.querySelector('#requestsPerMinute').disabled);await ui.locator('#request-limits summary').click();
  for(const [key,value]of Object.entries(limitValues)){assert.equal(await ui.locator('#'+key).inputValue(),value);assert.equal(await ui.locator('#'+key+'Unlimited').getAttribute('aria-pressed'),'true');}
  await ui.screenshot({path:path.join(output,'options-independent-limits-off.png'),fullPage:true});
  await ui.locator('#requestsPerMinuteUnlimited').click();assert.equal(await ui.locator('#requestsPerMinute').isDisabled(),false);assert.equal(await ui.locator('#maxConcurrent').isDisabled(),true);await ui.locator('#save').click();await ui.waitForFunction(()=>!window.mockState.settings.requestsPerMinuteUnlimited&&window.mockState.settings.maxConcurrentUnlimited);
  for(const key of ['batchSize','maxQueue','maxConcurrent'])await ui.locator('#'+key+'Unlimited').click();await ui.locator('#save').click();
  await ui.waitForFunction(()=>!window.mockState.settings.batchSizeUnlimited&&!window.mockState.settings.maxQueueUnlimited&&!window.mockState.settings.maxConcurrentUnlimited);
  for(const [key,value]of Object.entries(limitValues)){assert.equal(await ui.locator('#'+key).isDisabled(),false);assert.equal(await ui.locator('#'+key).inputValue(),value);}
  await ui.setViewportSize({width:390,height:900});assert.ok(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await ui.screenshot({path:path.join(output,'options-narrow.png'),fullPage:true});
  await ui.emulateMedia({colorScheme:'dark'});await ui.setViewportSize({width:1280,height:1000});await ui.waitForTimeout(250);await ui.screenshot({path:path.join(output,'options-dark.png'),fullPage:true});
  const popup=await context.newPage();await popup.setViewportSize({width:400,height:740});await popup.goto('http://fixture.local/popup.html');await popup.waitForFunction(()=>document.querySelector('#model').textContent==='test-model');await popup.screenshot({path:path.join(output,'popup.png')});
  const result=await context.newPage();await result.goto('http://fixture.local/result.html');const fixtureImage=await result.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=560;canvas.height=220;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,560,220);ctx.font='48px Arial';ctx.fillStyle='#172b29';ctx.fillText('HELLO WORLD',70,130);return canvas.toDataURL().split(',')[1];});await result.locator('#file').setInputFiles({name:'hello.png',mimeType:'image/png',buffer:Buffer.from(fixtureImage,'base64')});await result.waitForFunction(()=>!document.querySelector('#preview').hidden);assert.equal(await result.locator('#translate').isDisabled(),false);await result.screenshot({path:path.join(output,'image-preview.png'),fullPage:true});
  await result.evaluate(()=>window.mockFailImageOnce=true);await result.locator('#translate').click();await result.locator('#feedback button').waitFor();assert.equal(await result.locator('#feedback button').textContent(),'재번역');await result.locator('#feedback button').click();await result.waitForFunction(()=>!document.querySelector('#typeset-result').hidden);assert.equal(await result.evaluate(()=>window.mockCalls.filter(call=>call.type==='RETRY_TRANSLATION').length),1);assert.equal(await result.locator('.kbt-language').textContent(),'EN');await result.screenshot({path:path.join(output,'image-file-typeset.png'),fullPage:true});
  await result.evaluate(()=>window.mockState.settings.targetLanguage='en');await result.locator('#translate').click();await result.waitForFunction(()=>document.querySelector('#translation').textContent==='Hello world');assert.equal(await result.locator('#translation').getAttribute('lang'),'en');await result.screenshot({path:path.join(output,'image-target-english.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'PASS',checks:['translation starts before slow image load completes','queue updates and scrolling do not rewalk custom-page text','100 DOM additions share discovery instead of 100 whole-page walks','failed batch retries once without double-click duplicates','selection retries preserve source and range after repeated failures','image and video title error retries','image file error retry','output language persists on reload','Korean sources render English with KO badges and change back','Chinese instead of Korean never displays','selected English image typesetting','custom-domain automatic paragraphs and grouped Reddit comments','domain removal restores and stops translating','domain URL normalization, denied permission and persisted settings','independent limit flags save, restore numbers and persist','uncapped visible live chat exceeds four requests','batch cap off uses technical max 24','top-to-bottom item previews before response completion','rollback previews on a late usage error','inline order and small gray original','16px default and 22px update without API calls','source language badges','original link preservation','dynamic edits','200 added chat messages / batch bound','nested chat viewport excludes old rows','scroll cancels stale batches and translates newly visible rows','configured two / four parallel requests','video title button / restore / dynamic navigation','style refresh','pause','whole-page translation','selection path','inline image typesetting and editing','image original toggle / scrolling / restore','settings font saving','reasoning none / low saving and reload persistence','model changes expose only supported reasoning levels','options light/dark/narrow','popup','image file preview and typesetting'],maxBatch,screenshots:output,api:'MOCK ONLY: no account or real inference used'},null,2));
}finally{await browser.close();}
