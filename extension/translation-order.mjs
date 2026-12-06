export function orderedTargets(elements,viewportHeight,pageMode=false){
  const measured=elements.map(element=>({element,rect:element.getBoundingClientRect()}));
  const rank=rect=>pageMode?0:rect.bottom>0&&rect.top<viewportHeight?0:rect.top>=viewportHeight?1:2;
  return measured.sort((a,b)=>rank(a.rect)-rank(b.rect)||a.rect.top-b.rect.top||a.rect.left-b.rect.left).map(item=>item.element);
}
export class OrderedPreview {
  constructor(length,render){this.length=length;this.render=render;this.next=0;this.items=new Map();this.skipped=new Set();}
  accept(item){
    if(!item||!Number.isInteger(item.id)||item.id<0||item.id>=this.length||typeof item.text!=='string'||!item.text.trim()||item.text.length>20000)return;
    // A skipped row may have scrolled back into view before its result arrives.
    // The render callback still checks current visibility and document identity.
    if(item.id<this.next){if(item.final===true||this.skipped.delete(item.id))this.render(item,item.id);return;}
    if(this.items.has(item.id)&&!this.items.get(item.id).partial&&item.partial)return;
    this.items.set(item.id,item);
    this.advance();
  }
  advance(skip=()=>false){
    while(this.next<this.length){
      if(this.items.has(this.next)){const item=this.items.get(this.next);this.items.delete(this.next);this.render(item,this.next);if(item.partial)break;this.next++;}
      else if(skip(this.next))this.skipped.add(this.next++);
      else break;
    }
  }
}

// Network requests may run in parallel; only the first unfinished page batch
// can paint. Buffered batches retain their reservations until released.
export class PagePreviews {
  constructor(){this.queue=[];this.draining=false;}
  add(length,render){
    const group={items:new Map(),released:false,cancelled:false};
    group.done=new Promise(resolve=>{group.resolve=resolve;});
    group.preview=new OrderedPreview(length,render);
    group.accept=item=>{
      if(group.cancelled)return;
      if(group.released){group.preview.accept(item);return;}
      const previous=group.items.get(item.id);
      if(!previous||previous.partial||!item.partial)group.items.set(item.id,item);
      this.drain();
    };
    group.cancel=()=>{group.cancelled=true;group.items.clear();this.queue=this.queue.filter(item=>item!==group);group.resolve();this.drain();};
    this.queue.push(group);return group;
  }
  drain(){
    if(this.draining)return;this.draining=true;
    try{while(this.queue.length){
      const group=this.queue[0];
      for(const item of group.items.values())group.preview.accept(item);
      group.items.clear();
      if(group.preview.next<group.preview.length)break;
      this.queue.shift();group.released=true;group.resolve();
    }}finally{this.draining=false;}
  }
}
