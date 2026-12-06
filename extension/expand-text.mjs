const youtubeMore='ytd-comment-view-model ytd-expander #more, ytd-comment-renderer ytd-expander #more';
const xMore='article button[data-testid="tweet-text-show-more-link"], article [role="button"][data-testid="tweet-text-show-more-link"], article [data-testid="tweet-text-show-more"][aria-expanded="false"]';
const replyRow='[data-testid="cellInnerDiv"]';
const replyAction='button,[role="button"],[role="link"],[tabindex="0"],a[href]';
const xPostPath=/^\/(?:[^/]+\/status|i\/web\/status)\/\d+(?:\/(?:photo|video)\/\d+)?\/?$/;
const replyLabel=/^(?:(?:show|view|see)\s+(?:(?:\d+|more)\s+)?repl(?:y|ies)|more replies|(?:답글|답변)(?:\s*[\d,]+\s*개)?\s*(?:더\s*)?보기|(?:[\d,]+\s*개의?\s*)?(?:답글|답변)\s*(?:더\s*)?(?:보기|표시)|(?:返信|リプライ)(?:を|をさらに)?(?:表示|見る))(?:\s*[.…]+)?$/iu;

function isReplyControl(control){
  const buttonLabel=control.getAttribute('aria-label')??'';
  const visibleLabel=control.innerText??control.textContent??'';
  return [buttonLabel,visibleLabel].some(label=>replyLabel.test(label.trim().replace(/\s+/gu,' ')));
}

function getReplyControls(document){
  const controls=new Set();
  for(const row of document.querySelectorAll(replyRow)){
    const actions=[...row.querySelectorAll(replyAction)].filter(control=>control.closest(replyRow)===row&&isReplyControl(control));
    if(actions.length){
      for(const action of actions){if(!actions.some(other=>other!==action&&other.contains(action)))controls.add(action);}
    }else if(!row.querySelector('article,a[href]')&&isReplyControl(row)){
      // Some conversation rows expose a click handler on a wrapper without a button role.
      const label=[...row.querySelectorAll('span')].findLast(isReplyControl);
      controls.add(label??row);
    }
  }
  return controls;
}

function isNavigatingLink(button,location){
  const link=button.closest('a[href]');if(!link)return false;
  try{
    const destination=new URL(link.href,location.href);
    return destination.origin!==location.origin||destination.pathname!==location.pathname
      ||destination.search!==location.search||Boolean(link.target&&link.target!=='_self');
  }catch{return true;}
}

export function createTextExpander(document,site){
  const textSelector=site==='youtube'?youtubeMore:site==='x'?xMore:null;
  const expanded=new WeakSet();
  return ({text=true,replies=false}={})=>{
    if(document.hidden)return;
    const viewport=document.defaultView;
    const controls=new Map();
    if(text&&textSelector)for(const control of document.querySelectorAll(textSelector))controls.set(control,false);
    if(replies&&site==='x'&&xPostPath.test(viewport.location.pathname)){
      for(const control of getReplyControls(document))controls.set(control,true);
    }
    for(const [control,isReply] of controls){
      const button=isReply?control:control.querySelector('button,[role="button"]')??control;
      if(expanded.has(control)||button.closest('[hidden], [inert], [aria-hidden="true"]')
        ||control.matches('[aria-expanded="true"]')
        ||button.matches(':disabled,[aria-disabled="true"],[aria-expanded="true"]'))continue;
      // X also uses “Show more” for links to a separate post page.
      if(isReply?isNavigatingLink(button,viewport.location):button.closest('a[href]')||site==='x'&&!button.matches('button,[role="button"]'))continue;
      const rect=button.getBoundingClientRect();
      if(!rect.width||!rect.height||rect.bottom<=0||rect.top>=viewport.innerHeight
        ||rect.right<=0||rect.left>=viewport.innerWidth||viewport.getComputedStyle(button).visibility!=='visible')continue;
      expanded.add(control);
      if(isReply&&button.closest('a[href]')){
        // The inline handler may run; the anchor's default jump or reload is unnecessary.
        const preventDefault=event=>event.preventDefault();
        viewport.addEventListener('click',preventDefault);
        try{button.click();}finally{viewport.removeEventListener('click',preventDefault);}
        continue;
      }
      button.click();
    }
  };
}
