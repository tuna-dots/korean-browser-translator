import {needsTranslation,LIMITS} from '../shared/policy.mjs';
import {emojiImageText} from '../shared/non-prose.mjs';
import {domainMatches} from '../shared/auto-sites.mjs';

const COMMENT_BODIES='shreddit-comment [slot="comment"], shreddit-comment .md, [id$="-comment-rtjson-content"], [data-testid="comment"], .Comment .RichTextJSON-root, .comment .usertext-body .md';
const PARAGRAPHS='p,h1,h2,h3,h4,h5,h6,blockquote,li,figcaption,dt,dd';
const FANBOX_POST_BLOCKS='article .public-DraftEditor-content[contenteditable="false"] > [data-contents="true"] > [data-block="true"]:not([contenteditable])';
const BLOCKS=new Set(['P','DIV','H1','H2','H3','H4','H5','H6','BLOCKQUOTE','UL','OL','LI','FIGCAPTION','DT','DD']);

// textContent joins adjacent paragraphs without a separator. Read visible prose
// with paragraph boundaries while keeping inline links/emphasis in one sentence.
export function blockText(element, paragraphBreaks=true, preserveTextBreaks=!paragraphBreaks, replaceLink){
  let text='';
  let followsShortcode=false;
  function append(value,shortcode=false){
    if(!value)return;
    if((shortcode&&/[\p{Letter}\p{Number}_]$/u.test(text))
      ||(followsShortcode&&/^[\p{Letter}\p{Number}_]/u.test(value)))text+=' ';
    text+=value;
    followsShortcode=shortcode;
  }
  function read(node){
    if(node.nodeType===3){
      append(preserveTextBreaks ? node.textContent.replace(/\r\n?/g,'\n') : node.textContent.replace(/\s+/g,' '));
      return;
    }
    if(node.nodeType!==1)return;
    if(node.hidden||node.getAttribute('aria-hidden')==='true'||node.matches('script,style,[data-kbt-output]'))return;
    if(node.tagName==='A'&&replaceLink){
      const marker=replaceLink(node);
      if(marker){append(marker,true);return;}
    }
    if(node.tagName==='IMG'){const emoji=emojiImageText(node);append(emoji,emoji.startsWith(':'));return;}
    if(node.tagName==='BR'){append('\n');return;}
    const block=paragraphBreaks&&BLOCKS.has(node.tagName);
    if(block&&text&&!text.endsWith('\n'))append('\n\n');
    for(const child of node.childNodes)read(child);
    if(block&&text&&!text.endsWith('\n'))append('\n\n');
  }
  for(const child of element.childNodes)read(child);
  return (paragraphBreaks ? text.replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n') : text).trim();
}

export function collectPageTargets(document,excluded,targetLanguage='ko'){
  const protectedNodes=`script,style,noscript,textarea,input,select,option,svg,canvas,pre,code,button,[data-kbt-output],.kbt-source,.kbt-manual,[rel~="author"],#author-name,#author-text,[data-testid="User-Name"],${excluded}`;
  const skip=`${protectedNodes},[contenteditable]`;
  const blocks=[],ignored=[];
  const isVisible=element=>!element.closest('[hidden],[aria-hidden="true"]')
    &&(element.checkVisibility?.({checkVisibilityCSS:true})
      ??document.defaultView.getComputedStyle(element).display!=='none');
  function collect(selector,ancestorSkip=skip){
    for(const element of document.querySelectorAll(selector)){
      if(element.closest(ancestorSkip)||element.querySelector(skip)||element.querySelector('shreddit-comment,[data-testid="comment"],.comment')||blocks.some(parent=>parent.contains(element))||ignored.some(parent=>parent.contains(element)))continue;
      if(!isVisible(element))continue;
      const text=blockText(element);if(!needsTranslation(text,targetLanguage)){ignored.push(element);continue;}if(text.length>LIMITS.text)continue;
      blocks.push(element);
    }
  }
  // FANBOX renders published article paragraphs and headings inside a read-only Draft.js editor.
  if(domainMatches(document.location.hostname,'fanbox.cc'))collect(FANBOX_POST_BLOCKS,protectedNodes);
  // Identify only the body, so author names, voting controls and replies remain separate.
  collect(COMMENT_BODIES);collect(PARAGRAPHS);
  for(const element of blocks){element.classList.add('kbt-manual','kbt-manual-block');element.dataset.kbtBlock='true';}
  const nodes=[];
  const walker=document.createTreeWalker(document.body??document.documentElement,4,{acceptNode:node=>{
    const parent=node.parentElement;
    if(!parent||parent.closest(skip)||ignored.some(element=>element.contains(parent))||!needsTranslation(node.textContent,targetLanguage)||node.textContent.length>LIMITS.text)return 2;
    if(!isVisible(parent))return 2;
    return 1;
  }});
  while(walker.nextNode())nodes.push(walker.currentNode);
  for(const node of nodes){
    const wrapper=document.createElement('span');wrapper.className='kbt-manual';node.replaceWith(wrapper);wrapper.append(node);
  }
  return [...document.querySelectorAll('.kbt-manual')];
}
