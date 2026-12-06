import {COMPOSER_GUIDANCE_LIMIT,LIMITS,needsTranslation} from '../shared/policy.mjs';
import {TARGET_LANGUAGES} from '../shared/target-language.mjs';
import {rpc} from './rpc.mjs';

const editors = {
  youtube:'ytd-commentbox #contenteditable-root[contenteditable="true"],ytm-commentbox [contenteditable="true"]',
  x:'[data-testid^="tweetTextarea_"][contenteditable="true"], [data-testid^="tweetTextarea_"] [contenteditable="true"]',
};
const xSubmit='[data-testid="tweetButtonInline"],[data-testid="tweetButton"]';

function findXSubmit(editor,field){
  for(let ancestor=field.parentElement,depth=0;ancestor&&depth<9;ancestor=ancestor.parentElement,depth++){
    // Stop before another composer can donate its publish button.
    if([...ancestor.querySelectorAll(editors.x)].some(other=>other!==editor))break;
    if(ancestor.matches('main,body,[data-testid="primaryColumn"]'))break;
    const submit=ancestor.querySelector(xSubmit);
    if(submit&&!field.contains(submit))return submit;
    if(ancestor.matches('form,[role="dialog"]'))break;
  }
  return null;
}

function moveXButton(editor,button,submit){
  const document=editor.ownerDocument,window=document.defaultView;
  const field=editor.closest('[data-testid^="tweetTextarea_"]');
  const rect=field.getBoundingClientRect();
  const left=Math.max(0,rect.left),right=Math.min(window.innerWidth,rect.right);
  const top=Math.max(0,rect.top),bottom=Math.min(window.innerHeight,rect.bottom);
  if(right<=left||bottom<=top){button.hidden=true;return;}
  const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
  if(!field.contains(hit)&&hit!==button){button.hidden=true;return;}
  button.hidden=false;
  const native=submit?.isConnected?submit.getBoundingClientRect():null;
  const besideSubmit=native?.width&&native.height&&native.left>button.offsetWidth+12&&native.bottom>0&&native.top<window.innerHeight;
  const x=besideSubmit?native.left-button.offsetWidth-8:right-button.offsetWidth-4;
  const y=besideSubmit?native.top+(native.height-button.offsetHeight)/2:top;
  button.style.left=`${Math.round(Math.max(4,Math.min(x,window.innerWidth-button.offsetWidth-4)))}px`;
  button.style.top=`${Math.round(Math.max(4,Math.min(y,window.innerHeight-button.offsetHeight-4)))}px`;
}
const labels = ['자연스럽게','공손하게','편하게'];
function readDraft(editor){
  const blocks=editor.querySelectorAll('[data-block="true"]');
  if(blocks.length)return [...blocks].map(block=>block.textContent).join('\n');
  return editor.innerText??editor.textContent;
}

function selectDraft(editor,selection){
  const document=editor.ownerDocument;
  const blocks=editor.querySelectorAll('[data-block="true"]');
  const first=blocks[0]??editor,last=blocks[blocks.length-1]??editor;
  const start=document.createTreeWalker(first,4).nextNode()??first;
  const endWalker=document.createTreeWalker(last,4);
  let end=last,node;
  while((node=endWalker.nextNode()))end=node;
  const range=document.createRange();
  range.setStart(start,0);
  range.setEnd(end,end.nodeType===3?end.length:end.childNodes.length);
  selection.removeAllRanges();selection.addRange(range);
  return range;
}

const normalizeDraft=text=>text.replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ').trim();
async function insertTranslation(editor,original,translation,site){
  if(!editor.isConnected||!editor.isContentEditable||readDraft(editor)!==original)return false;
  if(site==='x'){
    const requestId=crypto.randomUUID();
    editor.dataset.kbtDraftRequest=requestId;
    try{return (await rpc('REPLACE_X_DRAFT',{requestId,original,translation})).inserted===true;}
    finally{delete editor.dataset.kbtDraftRequest;}
  }
  const document=editor.ownerDocument;
  editor.focus({preventScroll:true});
  if(!editor.isConnected||document.activeElement!==editor||readDraft(editor)!==original)return false;
  const selection=document.getSelection();
  if(!selection)return false;
  selectDraft(editor,selection);
  const inserted=document.execCommand('insertText',false,translation);
  if(!inserted&&selection.rangeCount)selection.collapseToEnd();
  return inserted&&normalizeDraft(readDraft(editor))===normalizeDraft(translation);
}

function showVariants(editor, openPanel, getSettings,site) {
  const original=readDraft(editor);
  const draft = original.replace(/\r\n?/g,'\n');
  const panel = openPanel('작성 문장 번역');
  if(!draft.trim() || draft.length>LIMITS.text){
    panel.body.textContent=draft.trim()?'작성 문장은 6,000자까지 번역할 수 있습니다.':'입력란에 번역할 문장을 먼저 작성해 주세요.';
    return;
  }
  const document = editor.ownerDocument;
  panel.actions.classList.add('composer-controls');
  const status=document.createElement('div');status.className='composer-status';status.setAttribute('role','status');
  panel.body.before(panel.actions,status);
  const select = document.createElement('select');
  select.setAttribute('aria-label','번역할 언어');
  for(const [code,name] of Object.entries(TARGET_LANGUAGES)){
    const option=document.createElement('option');option.value=code;option.textContent=name;select.append(option);
  }
  const target = getSettings().targetLanguage;
  select.value=target==='ko' && !needsTranslation(draft,'ko') ? 'en' : target;
  const translate = document.createElement('button');
  translate.type='button';translate.textContent='번역';
  const direction=document.createElement('label');
  direction.className='composer-direction';direction.textContent='수정 요청';
  const guidance=document.createElement('textarea');
  guidance.rows=2;guidance.maxLength=COMPOSER_GUIDANCE_LIMIT;
  guidance.placeholder='예: 정의실현부는 Justice Task Force로, 말투는 조금 더 가볍게';
  direction.append(guidance);
  panel.actions.append(select,translate,direction);
  let previous;

  async function run(){
    if(panel.body.getAttribute('aria-busy')==='true')return;
    panel.cancelAutoClose();
    const target=select.value;
    const request=guidance.value.trim();
    translate.disabled=select.disabled=guidance.disabled=true;
    panel.body.inert=true;
    panel.body.setAttribute('aria-busy','true');
    status.textContent=previous?'수정한 번역과 역번역을 만드는 중…':'세 가지 번역과 역번역을 만드는 중…';
    try{
      const {variants}=await rpc('COMPOSER_TRANSLATE',{
        text:draft,target,guidance:request,
        ...(request&&previous?.target===target?{previousTranslations:previous.translations}:{}),
      });
      if(!panel.host.isConnected)return;
      panel.body.replaceChildren();
      for(const [index,variant] of variants.entries()){
        const item=document.createElement('article');item.className='composer-variant';
        const heading=document.createElement('strong');heading.className='variant-label';heading.textContent=labels[index];
        const text=document.createElement('div');text.className='variant-text';text.textContent=variant.translation;text.lang=target;text.dir='auto';
        const back=document.createElement('small');back.className='source';back.textContent=`역번역 · ${variant.backTranslation}`;
        const copy=document.createElement('button');copy.type='button';copy.textContent='복사';
        copy.onclick=async()=>{
          panel.cancelAutoClose();
          try{await navigator.clipboard.writeText(variant.translation);if(!copy.isConnected||panel.body.inert)return;copy.textContent='복사됨';panel.closeAfterCompletion();}
          catch{copy.textContent='복사 실패';}
        };
        const insert=document.createElement('button');insert.type='button';insert.className='insert-translation';insert.textContent='입력란에 넣기';
        insert.onclick=async event=>{
          if(!event.isTrusted||!panel.host.isConnected||panel.body.getAttribute('aria-busy')==='true')return;
          panel.cancelAutoClose();
          if(!editor.isConnected||readDraft(editor)!==original){
            status.textContent='작성 중인 문장이 바뀌었습니다. 입력란 옆에서 다시 번역해 주세요.';
            return;
          }
          panel.body.setAttribute('aria-busy','true');
          try{
            if(await insertTranslation(editor,original,variant.translation,site)){
              panel.actions.replaceChildren();
              panel.body.textContent='번역문을 입력란에 넣었습니다.';
              panel.closeAfterCompletion();
              return;
            }
          }catch{}
          finally{panel.body.removeAttribute('aria-busy');}
          status.textContent='작성란의 저장된 초안에 번역문이 제대로 반영됐는지 확인하지 못했습니다. 게시하기 전에 원문을 지우고 번역문을 복사해 붙여 넣어 주세요.';
        };
        const actions=document.createElement('div');actions.className='variant-actions';actions.append(copy,insert);
        item.append(heading,text,back,actions);panel.body.append(item);
      }
      previous={target,translations:variants.map(variant=>variant.translation)};
      translate.textContent='다시 번역';
      status.textContent='';
    }catch(error){status.textContent=error.message;}
    finally{
      translate.disabled=select.disabled=guidance.disabled=false;
      panel.body.inert=false;
      panel.body.removeAttribute('aria-busy');
    }
  }
  translate.onclick=run;
  void run();
}

export function createComposerButtons(document,site,openPanel,getSettings){
  const buttons=new Map();
  const window=document.defaultView;
  let frame;
  function refreshPositions(){
    if(frame!==undefined)return;
    frame=window.requestAnimationFrame(()=>{
      frame=undefined;
      for(const [editor,{button,submit}] of buttons){if(editor.isConnected)moveXButton(editor,button,submit);else button.hidden=true;}
    });
  }
  const resize=site==='x'&&window.ResizeObserver?new window.ResizeObserver(refreshPositions):null;
  if(site==='x'){
    document.addEventListener('scroll',refreshPositions,{capture:true,passive:true});
    window.addEventListener('resize',refreshPositions,{passive:true});
  }
  return ()=>{
    const selector=editors[site];if(!selector)return;
    for(const [editor,{button,field}] of buttons){
      if(!editor.matches(selector)||!editor.isConnected||!button.isConnected){resize?.unobserve(field);button.remove();buttons.delete(editor);}
    }
    for(const editor of document.querySelectorAll(selector)){
      const current=buttons.get(editor);
      if(current){
        if(site==='x')current.submit=findXSubmit(editor,current.field);
        else if(editor.nextElementSibling!==current.button)editor.after(current.button);
        continue;
      }
      const button=document.createElement('button');button.type='button';button.className='kbt-composer-button';
      if(site==='x'){
        button.classList.add('kbt-x-composer-button');
        button.addEventListener('mousedown',event=>{if(event.button===0)event.preventDefault();});
      }
      button.dataset.kbtOutput='composer-button';button.textContent='번역';button.setAttribute('aria-label','작성 문장 번역');
      button.addEventListener('click',event=>{
        event.stopPropagation();
        if(event.isTrusted)showVariants(editor,openPanel,getSettings,site);
      });
      if(site==='x'){
        const field=editor.closest('[data-testid^="tweetTextarea_"]');
        button.hidden=true;
        document.documentElement.append(button);
        buttons.set(editor,{button,field,submit:findXSubmit(editor,field)});
        resize?.observe(field);
      }else{
        editor.after(button);
        buttons.set(editor,{button,field:editor});
      }
    }
    if(site==='x')refreshPositions();
  };
}
