import {languageBadge} from './language-badge.mjs';
import {blockText} from './page-targets.mjs';
import {emojiImageText,emojiShortcodes} from '../shared/non-prose.mjs';
import {targetMatches,targetMissing,requireTarget} from '../shared/target-language.mjs';
export const SITE_SELECTORS = [
  'ytd-comment-view-model #content-text',
  'ytd-comment-renderer #content-text',
  'yt-live-chat-text-message-renderer #message',
  'yt-live-chat-paid-message-renderer #message',
  'yt-live-chat-membership-item-renderer #message',
  '[data-testid="tweetText"]',
  'main [data-testid="UserDescription"]',
  '[data-testid="birdwatch-pivot"] > div[dir]:not([role="button"])',
].join(', ');
export function textOf(element) {
  if(element.dataset.kbtBlock)return blockText(element);
  if(element.querySelector('p,div,blockquote,li'))return blockText(element,true,true);
  if(element.querySelector('br,img'))return blockText(element,false);
  return element.textContent?.trim()??'';
}
export function translationInput(element,original=textOf(element)){
  const links=new Map();
  if(!element.querySelector('a[href]'))return {text:original,links};
  const paragraphs=!!element.dataset.kbtBlock||!!element.querySelector('p,div,blockquote,li');
  const text=blockText(element,paragraphs,!element.dataset.kbtBlock,anchor=>{
    const href=anchor.href,label=anchor.textContent.trim();
    if(!/^https?:\/\//i.test(href)||!label)return '';
    const marker=`:KBTLINK_${links.size+1}:`;
    links.set(marker,{href,label,target:anchor.target==='_blank'?'_blank':''});
    return marker;
  });
  return {text:links.size?text:original,links};
}

function setTranslationText(output,translation,source,links,partial) {
  const matches=[...translation.matchAll(emojiShortcodes)];
  if(!matches.length&&!links.size){output.textContent=translation;return;}
  const images=new Map();
  for(const image of source.querySelectorAll('img')){
    const label=emojiImageText(image),url=image.currentSrc||image.src;
    if(label.startsWith(':')&&/^https?:\/\//i.test(url))images.set(label,url);
  }
  const document=output.ownerDocument,fragment=document.createDocumentFragment();
  const seen=new Set();
  function makeLink(link){
    const anchor=document.createElement('a');anchor.className='kbt-link';anchor.href=link.href;anchor.textContent=link.label;
    if(link.target){anchor.target=link.target;anchor.rel='noopener noreferrer';}
    return anchor;
  }
  let offset=0;
  for(const match of matches){
    const marker=match[0].toUpperCase(),link=links.get(marker);
    if(link||links.size&&/^:KBTLINK_\d+:$/.test(marker)){
      fragment.append(translation.slice(offset,match.index));
      if(link&&!seen.has(marker))fragment.append(makeLink(link));
      seen.add(marker);offset=match.index+match[0].length;
      continue;
    }
    const url=images.get(match[0]);if(!url)continue;
    fragment.append(translation.slice(offset,match.index));
    const image=document.createElement('img');image.className='kbt-emoji';image.alt=match[0];image.src=url;fragment.append(image);
    offset=match.index+match[0].length;
  }
  let tail=translation.slice(offset);
  const lastColon=tail.lastIndexOf(':');
  if(partial&&lastColon>=0&&lastColon<tail.length-1){
    const ending=tail.slice(lastColon).toUpperCase();
    if([...links.keys()].some(marker=>marker.startsWith(ending)))tail=tail.slice(0,lastColon);
  }
  fragment.append(tail);
  if(!partial)for(const [marker,link] of links){if(!seen.has(marker))fragment.append(' ',makeLink(link));}
  output.replaceChildren(fragment);
}

function styleSource(element,color){
  const saved=new Map();
  for(const node of [element,...element.querySelectorAll('*')]){
    if(node.namespaceURI!=='http://www.w3.org/1999/xhtml')continue;
    if(node!==element&&![...node.childNodes].some(child=>child.nodeType===3&&child.textContent.trim()))continue;
    const styles={'font-size':'11px','font-weight':'400','line-height':'1.45',color};
    saved.set(node,Object.entries(styles).map(([property,value])=>{
      const previous=node.style.getPropertyValue(property),priority=node.style.getPropertyPriority(property);
      node.style.setProperty(property,value,'important');
      return {property,previous,priority,value:node.style.getPropertyValue(property)};
    }));
  }
  return saved;
}

function restoreSourceStyles(saved){
  for(const [node,styles] of saved){
    for(const {property,previous,priority,value} of styles){
      if(node.style.getPropertyValue(property)!==value||node.style.getPropertyPriority(property)!=='important')continue;
      if(previous)node.style.setProperty(property,previous,priority);
      else node.style.removeProperty(property);
    }
  }
}
export class TranslationDOM {
  constructor(document) {this.document=document;this.states=new WeakMap();this.live=new Set();}
  isDone(element) {const state=this.states.get(element);return !!state&&state.original===textOf(element)&&state.output.isConnected&&state.output.parentNode===element.parentNode;}
  render(element,original,translation,showOriginal=true,fontSize=16,sourceLanguage='und',targetLanguage='ko',partial=false,links=new Map()) {
    if(original===translation||(targetMatches(sourceLanguage,targetLanguage)&&!targetMissing(original,original,targetLanguage))){this.restore(element);return;}
    requireTarget(original,translation,targetLanguage);
    const state=this.states.get(element);
    if(state&&state.original===original&&state.output.isConnected&&state.output.parentNode===element.parentNode&&state.output.lang===targetLanguage){
      // Reuse the same node for streamed text: no remove/reinsert flicker or
      // repeated style/layout reads. Keep the original links and events intact.
      if(state.translation!==translation||state.partial!==partial){setTranslationText(state.text,translation,element,links,partial);state.translation=translation;state.partial=partial;}
      if(state.sourceLanguage!==sourceLanguage){state.output.firstChild.replaceWith(languageBadge(this.document,sourceLanguage));state.sourceLanguage=sourceLanguage;}
      state.output.setAttribute('aria-busy',String(partial));
      state.output.style.fontSize=`${Math.max(fontSize,state.baseFontSize)}px`;
      element.classList.toggle('kbt-source-off',!showOriginal);return;
    }
    this.restore(element);
    const computed=this.document.defaultView.getComputedStyle(element);const baseFontSize=parseFloat(computed.fontSize)||16;
    const output=this.document.createElement('span');output.className='kbt-output';output.dataset.kbtOutput='translation';output.lang=targetLanguage;output.dir='auto';
    output.setAttribute('aria-busy',String(partial));
    if(element.hasAttribute('slot'))output.slot=element.slot;
    const text=this.document.createElement('span');text.className='kbt-translation-text';setTranslationText(text,translation,element,links,partial);output.append(languageBadge(this.document,sourceLanguage),text);
    output.style.fontSize=`${Math.max(fontSize,baseFontSize)}px`;output.style.fontFamily=computed.fontFamily;output.style.fontWeight=computed.fontWeight;output.style.lineHeight='1.55';output.style.letterSpacing=computed.letterSpacing;output.style.color=computed.color;
    if(element.tagName==='SPAN')output.style.display='inline';
    // Source remains the site's original node: links, events and dynamic updates continue to work.
    const rgb=computed.color.match(/\d+/g)?.map(Number)??[0,0,0];
    const sourceStyles=styleSource(element,rgb[0]+rgb[1]+rgb[2]>400?'rgb(170, 170, 170)':'rgb(136, 136, 136)');
    element.classList.add('kbt-source');element.classList.toggle('kbt-source-off',!showOriginal);
    element.before(output);this.states.set(element,{original,output,text,translation,partial,sourceLanguage,sourceStyles,baseFontSize});this.live.add(element);
  }
  invalidate(element) {const state=this.states.get(element);if(state&&(state.original!==textOf(element)||state.output.parentNode!==element.parentNode))this.restore(element);}
  restore(element) {const state=this.states.get(element);if(!state)return;state.output.remove();element.classList.remove('kbt-source','kbt-source-off');restoreSourceStyles(state.sourceStyles);this.states.delete(element);this.live.delete(element);}
  restoreAll(){for(const element of [...this.live])this.restore(element);}
  setOriginal(show){for(const element of this.live)element.classList.toggle('kbt-source-off',!show);}
  setFontSize(size){for(const element of this.live){const state=this.states.get(element);state.output.style.fontSize=`${Math.max(size,state.baseFontSize)}px`;}}
  prune(){for(const element of [...this.live])if(!element.isConnected||!this.states.get(element)?.output.isConnected)this.restore(element);}
}
