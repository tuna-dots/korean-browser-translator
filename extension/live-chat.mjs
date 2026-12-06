export const LIVE_CHAT_ROWS='yt-live-chat-text-message-renderer,yt-live-chat-paid-message-renderer,yt-live-chat-membership-item-renderer';
export const isLiveChat=element=>!!element.closest(LIVE_CHAT_ROWS);
// Intersect the message row with every clipping ancestor, including YouTube's
// inner item-scroller. Window coordinates alone include old, hidden messages.
export function visibleChat(element){
  if(!element.isConnected||element.ownerDocument.hidden)return false;
  const win=element.ownerDocument.defaultView;
  const row=element.closest(LIVE_CHAT_ROWS)??element;
  const rect=row.getBoundingClientRect();
  let top=Math.max(0,rect.top),bottom=Math.min(win.innerHeight,rect.bottom),left=Math.max(0,rect.left),right=Math.min(win.innerWidth,rect.right);
  for(let parent=row;parent;parent=parent.parentElement){
    const style=win.getComputedStyle(parent);
    if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0)return false;
    if(parent===row)continue;
    const clipY=/(auto|scroll|hidden|clip)/.test(style.overflowY),clipX=/(auto|scroll|hidden|clip)/.test(style.overflowX);
    if(clipY||clipX){const r=parent.getBoundingClientRect();if(clipY){top=Math.max(top,r.top+parent.clientTop);bottom=Math.min(bottom,r.top+parent.clientTop+parent.clientHeight);}if(clipX){left=Math.max(left,r.left+parent.clientLeft);right=Math.min(right,r.left+parent.clientLeft+parent.clientWidth);}}
  }
  return bottom>top&&right>left;
}
