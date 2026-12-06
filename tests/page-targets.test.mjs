import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {collectPageTargets} from '../extension/page-targets.mjs';
import {TranslationDOM,textOf,translationInput,SITE_SELECTORS} from '../extension/dom.mjs';

test('translation restores the exact safe link and short display label from the source',()=>{
  const window=new Window({url:'https://x.com/'});const doc=window.document;
  const href='https://example.com/top/search?q=%E3%83%96&src=twitter';
  doc.body.innerHTML=`<p data-testid="tweetText">Order here →<a target="_blank" href="${href.replace('&','&amp;')}">example.com/top/sea…</a><br>Thank you</p>`;
  const source=doc.querySelector('p'),original=textOf(source),input=translationInput(source,original),view=new TranslationDOM(doc);
  assert.equal(input.text,'Order here →:KBTLINK_1:\nThank you');
  assert.ok(!input.text.includes(href));
  view.render(source,original,'여기서 주문 →:KBTLINK_1:\n감사합니다',false,16,'en','ko',false,input.links);
  const link=doc.querySelector('.kbt-output a');
  assert.equal(link.href,href);assert.equal(link.textContent,'example.com/top/sea…');
  assert.equal(link.rel,'noopener noreferrer');
  view.render(source,original,'여기서 주문하세요',false,16,'en','ko',false,input.links);
  assert.equal(doc.querySelector('.kbt-output a').href,href);
  assert.equal(source.querySelector('a').href,href);
  window.happyDOM.abort();
});
import {needsTranslation} from '../shared/policy.mjs';

test('X profile bio is translated with its original paragraphs and links',()=>{
  const window=new Window({url:'https://x.com/example'});
  const doc=window.document;
  doc.body.innerHTML=`<main>
    <div data-testid="UserName">Example Author</div>
    <div data-testid="UserDescription">I draw comics.<br><br><a href="https://example.com/">My portfolio</a></div>
  </main>`;
  const bio=doc.querySelector('[data-testid="UserDescription"]');
  assert.deepEqual([...doc.querySelectorAll(SITE_SELECTORS)],[bio]);
  const original=textOf(bio);
  const input=translationInput(bio,original);
  assert.equal(input.text,'I draw comics.\n\n:KBTLINK_1:');
  new TranslationDOM(doc).render(bio,original,'만화를 그립니다.\n\n:KBTLINK_1:',true,16,'en','ko',false,input.links);
  const output=doc.querySelector('.kbt-output');
  assert.equal(output.querySelector('.kbt-translation-text').textContent,'만화를 그립니다.\n\nMy portfolio');
  assert.equal(output.querySelector('a').href,'https://example.com/');
  assert.equal(textOf(bio),original);
  window.happyDOM.abort();
});

test('X Community Notes translate the body with source links and skip the note controls',()=>{
  const window=new Window({url:'https://x.com/example/status/123'});
  const doc=window.document;
  doc.body.innerHTML=`<div data-testid="birdwatch-pivot">
    <div><div dir="ltr">Readers added context</div></div>
    <div><button>Show translation</button></div>
    <div id="note" dir="ltr">This process is required for food safety.<br><br><a href="https://example.com/guide">example.com/gui…</a><br><a href="https://example.org/">example.org</a></div>
    <div><div dir="ltr">Is this note helpful?</div><button>Rate it</button></div>
  </div>`;
  const note=doc.querySelector('#note');
  assert.deepEqual([...doc.querySelectorAll(SITE_SELECTORS)],[note]);
  const original=textOf(note);
  const input=translationInput(note,original);
  assert.equal(input.text,'This process is required for food safety.\n\n:KBTLINK_1:\n:KBTLINK_2:');
  new TranslationDOM(doc).render(note,original,'식품 안전을 위해 필요한 절차입니다.\n\n:KBTLINK_1:\n:KBTLINK_2:',true,16,'en','ko',false,input.links);
  const output=note.previousElementSibling.querySelector('.kbt-translation-text');
  assert.equal(output.textContent,'식품 안전을 위해 필요한 절차입니다.\n\nexample.com/gui…\nexample.org');
  assert.deepEqual([...output.querySelectorAll('a')].map(link=>link.href),['https://example.com/guide','https://example.org/']);
  assert.equal(textOf(note),original);
  window.happyDOM.abort();
});

test('FANBOX discovers published Draft.js paragraphs and headings without touching editable drafts',()=>{
  const window=new Window({url:'https://official.fanbox.cc/posts/123'});
  const doc=window.document;
  doc.body.innerHTML=`<article>
    <h1>Published announcement</h1>
    <div class="public-DraftEditor-content" contenteditable="false"><div data-contents="true">
      <div data-block="true"><div class="public-DraftStyleDefault-block"><span>Read our </span><a href="https://example.com/">payment guide</a><span> before continuing.</span></div></div>
      <div data-block="true"><div class="public-DraftStyleDefault-block"><br></div></div>
      <h2 data-block="true"><div class="public-DraftStyleDefault-block"><span>Payment methods</span></div></h2>
      <div data-block="true" contenteditable="true">Leave this draft alone.</div>
    </div></div>
    <div class="public-DraftEditor-content" contenteditable="true"><div data-contents="true">
      <div data-block="true">Leave this editor alone.</div>
    </div></div>
  </article>`;
  const targets=collectPageTargets(doc,SITE_SELECTORS);
  assert.deepEqual(targets.map(textOf),['Published announcement','Read our payment guide before continuing.','Payment methods']);
  assert.equal(translationInput(targets[1]).text,'Read our :KBTLINK_1: before continuing.');
  assert.deepEqual(collectPageTargets(doc,SITE_SELECTORS),targets);
  window.happyDOM.abort();
});

test('X post extraction keeps blank lines from text nodes and explicit breaks alongside emoji images',()=>{
  const window=new Window();const doc=window.document;
  doc.body.innerHTML='<div data-testid="tweetText"><span>First line\n\nSecond line</span><img alt="😭"><br><br><span>Third line</span></div>';
  assert.equal(textOf(doc.querySelector('[data-testid="tweetText"]')),'First line\n\nSecond line😭\n\nThird line');
  doc.body.innerHTML='<div data-testid="tweetText"><p>First line\nSecond line</p><p>Next paragraph</p></div>';
  assert.equal(textOf(doc.querySelector('[data-testid="tweetText"]')),'First line\nSecond line\n\nNext paragraph');
  window.happyDOM.abort();
});

test('chat emoji images survive extraction and custom emoji render as inline images',()=>{
  const window=new Window();const doc=window.document;
  doc.body.innerHTML='<p id="message">Good job!<img alt="👏🏽"><img alt=":party-cat:" src="https://example.com/cat.png"><img alt="Profile photo"></p>';
  const source=doc.querySelector('#message');
  assert.equal(textOf(source),'Good job!👏🏽:party-cat:');
  assert.equal(needsTranslation('👏🏽 :party-cat:'),false);
  new TranslationDOM(doc).render(source,textOf(source),'잘했어요! 👏🏽 :party-cat:');
  const emoji=doc.querySelector('.kbt-output .kbt-emoji');
  assert.equal(emoji.alt,':party-cat:');assert.equal(emoji.src,'https://example.com/cat.png');
  assert.match(doc.querySelector('.kbt-output').textContent,/👏🏽/u);
  window.happyDOM.abort();
});

test('Reddit comments are one request body across paragraphs, links and emphasis; replies stay independent',()=>{
  const window=new Window();const doc=window.document;
  doc.body.innerHTML='<shreddit-comment><header>Moderator</header><div slot="comment"><div class="md" id="t1_parent-comment-rtjson-content"><p>Remember when <a href="/r/example">r/example</a> wasn\'t a meme?</p><p>If so, <strong>please upvote this comment!</strong></p><p>If this is a <b>REPOST</b>, please reply with a link.</p></div></div><button>Reply</button><shreddit-comment><div slot="comment"><p>A separate reply.</p></div></shreddit-comment></shreddit-comment>';
  const parent=doc.querySelector('[slot="comment"]');const link=parent.querySelector('a');const bold=parent.querySelector('strong');let clicks=0;link.addEventListener('click',()=>clicks++);
  const targets=collectPageTargets(doc,SITE_SELECTORS);
  const comments=targets.filter(el=>el.dataset.kbtBlock);
  assert.equal(comments.length,2);assert.equal(comments[0],parent);
  assert.equal(textOf(parent),"Remember when r/example wasn't a meme?\n\nIf so, please upvote this comment!\n\nIf this is a REPOST, please reply with a link.");
  assert.equal(parent.querySelectorAll('.kbt-manual').length,0);
  const view=new TranslationDOM(doc);view.render(parent,textOf(parent),'예전 기억나나요?\n\n그렇다면 추천해 주세요.',true,16,'en');
  assert.equal(doc.querySelectorAll('.kbt-language').length,1);assert.equal(parent.querySelector('a'),link);assert.equal(parent.querySelector('strong'),bold);link.click();assert.equal(clicks,1);
  assert.equal(parent.previousSibling.slot,'comment');
  const count=doc.querySelectorAll('.kbt-manual').length;collectPageTargets(doc,SITE_SELECTORS);assert.equal(doc.querySelectorAll('.kbt-manual').length,count);assert.equal(view.isDone(parent),true);
  bold.textContent='please vote!';view.invalidate(parent);assert.equal(doc.querySelector('.kbt-output'),null);
  view.render(parent,textOf(parent),'추천해 주세요.',false,16,'en');assert.ok(parent.classList.contains('kbt-source-off'));view.restoreAll();assert.equal(parent.querySelector('a'),link);assert.equal(parent.classList.contains('kbt-source'),false);
  window.happyDOM.abort();
});

test('old Reddit body and general paragraphs group inline markup without swallowing controls, code or protected site text',()=>{
  const window=new Window();const doc=window.document;
  doc.body.innerHTML='<div class="comment"><div class="usertext-body"><div class="md"><p>First <em>sentence</em>.</p><p>Second sentence.</p></div></div><button>Reply</button></div><p id="general">If so, <b>please upvote</b> this comment!<br>Thank you.</p><pre>Do not translate code.</pre><div contenteditable="true"><p>Do not translate editor.</p></div><div data-testid="tweetText">Existing site text.</div>';
  const targets=collectPageTargets(doc,SITE_SELECTORS);
  assert.equal(targets.length,2);assert.equal(textOf(targets[0]),'First sentence.\n\nSecond sentence.');assert.equal(textOf(targets[1]),'If so, please upvote this comment!\nThank you.');
  for(const selector of ['button','pre','[contenteditable]','[data-testid]'])assert.equal(doc.querySelector(selector).querySelector('.kbt-manual'),null);
  window.happyDOM.abort();
});

test('ignored Korean bodies do not fall back to translating their isolated English links or bold labels',()=>{
  const window=new Window();const doc=window.document;
  doc.body.innerHTML='<shreddit-comment><div slot="comment"><p>호흡 근육 단련하는 거임.(<b>ex</b> 횡경막)</p><p>이거 <a href="/">YouTube</a> 보고 쓴 댓글임.</p></div></shreddit-comment><p id="general">오늘 정말 <strong>amazing</strong> 했어!</p>';
  assert.deepEqual(collectPageTargets(doc,SITE_SELECTORS),[]);assert.equal(doc.querySelector('.kbt-manual'),null);
  doc.querySelector('#general strong').textContent='I really enjoyed this';
  const targets=collectPageTargets(doc,SITE_SELECTORS);assert.equal(targets.length,1);assert.equal(targets[0].id,'general');assert.equal(targets[0].querySelector('.kbt-manual'),null);window.happyDOM.abort();
});
