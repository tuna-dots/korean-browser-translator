import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {createTextExpander} from '../extension/expand-text.mjs';
import {DEFAULTS,validateSettings} from '../shared/policy.mjs';

test('body expansion uses the X button without aria-expanded and skips links',()=>{
  assert.equal(DEFAULTS.autoExpandText,false);
  assert.equal(DEFAULTS.autoExpandReplies,false);
  assert.equal(validateSettings({autoExpandText:true}).autoExpandText,true);
  assert.equal(validateSettings({autoExpandReplies:true}).autoExpandReplies,true);
  const window=new Window({url:'https://x.com/example/status/123'});const doc=window.document;
  doc.body.innerHTML=`<ytd-comment-renderer><ytd-expander><button id="more">Read more</button></ytd-expander>
    <ytd-comment-replies-renderer><div id="more-replies"><button>Replies</button></div>
    <ytd-continuation-item-renderer><button>Load additional replies</button></ytd-continuation-item-renderer></ytd-comment-replies-renderer></ytd-comment-renderer><article>
    <button data-testid="tweet-text-show-more-link">Inline</button>
    <button data-testid="tweet-text-show-more" aria-expanded="false">Offscreen</button>
    <a href="/status/1" role="button" data-testid="tweet-text-show-more-link">Post details</a>
    </article><main><div data-testid="cellInnerDiv">
    <div role="button"><span>답글 보기</span></div>
    <button aria-label="Show more replies"><span>Expand</span></button>
    <button aria-label="Reply">Write a reply</button>
    <button>Show probable spam</button>
    </div></main><div role="dialog">
    <div data-testid="cellInnerDiv"><div><span>답글 보기</span></div></div>
    <div data-testid="cellInnerDiv"><a href="#replies">답글 2개 보기</a></div>
    <div data-testid="cellInnerDiv"><a href="/another/status/9">답글 보기</a></div>
    <div data-testid="cellInnerDiv"><article><span>답글 보기</span></article></div>
    </div>`;
  const clicks=[];
  for(const element of doc.querySelectorAll('button,a,[role="button"],[role="dialog"] span')){
    element.style.visibility='visible';
    element.getBoundingClientRect=()=>({width:20,height:20,top:element.textContent==='Offscreen'?50000:10,left:10,bottom:30,right:30});
    element.addEventListener('click',event=>{event.preventDefault();clicks.push(element.textContent);});
  }
  const youtube=createTextExpander(doc,'youtube'), x=createTextExpander(doc,'x');
  youtube();x();youtube();x();
  assert.deepEqual(clicks,['Read more','Inline']);
  youtube({text:false,replies:true});x({text:false,replies:true});x({text:false,replies:true});
  assert.deepEqual(clicks,['Read more','Inline','답글 보기','Expand','답글 보기','답글 2개 보기']);
  window.history.pushState({},'','/example/status/123/photo/1');
  const xPhoto=createTextExpander(doc,'x');xPhoto({text:false,replies:true});
  assert.equal(clicks.length,10);
  window.history.pushState({},'','/home');
  const xHome=createTextExpander(doc,'x');xHome({text:false,replies:true});
  assert.equal(clicks.length,10);
  window.happyDOM.abort();
});
