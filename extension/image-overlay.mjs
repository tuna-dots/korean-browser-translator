import {rpc} from './rpc.mjs';
import {imageFrom,prepareImage,stitchCaptures,sliceImageTiles,mergeTileRegions,downloadImage} from './image-utils.mjs';
import {typesetImage} from './typesetter.mjs';
import {TypesetEditor,EDITOR_CSS} from './typeset-editor.mjs';
import {languageBadge} from './language-badge.mjs';
import {requireTarget,targetName} from '../shared/target-language.mjs';

function mediaSize(el){
  if(!el)return {w:0,h:0};
  if(el.tagName==='CANVAS')return {w:el.width,h:el.height};
  return {w:el.naturalWidth||el.width||0,h:el.naturalHeight||el.height||0};
}

function visibleArea(el){
  const r=el.getBoundingClientRect();
  const w=Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left));
  const h=Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top));
  return w*h;
}

function findScrollContainer(el){
  let node=el?.parentElement;
  while(node&&node!==document.documentElement&&node!==document.body){
    const style=getComputedStyle(node);
    if(/(auto|scroll|overlay)/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+16)return node;
    node=node.parentElement;
  }
  return null;
}

function samePath(a,b){
  if(!a||!b)return false;
  if(a===b)return true;
  try{
    const ua=new URL(a,location.href),ub=new URL(b,location.href);
    if(ua.href===ub.href)return true;
    const pa=decodeURIComponent(ua.pathname),pb=decodeURIComponent(ub.pathname);
    return pa.length>4&&pa===pb;
  }catch{return false;}
}

export class ImageOverlays {
  constructor(document,notice,getSettings=()=>({imageTiling:true,imageQuality:'balanced'})){this.document=document;this.notice=notice;this.getSettings=getSettings;this.jobs=new Map();this.live=new Map();this.contextTarget=null;this.epoch=0;
    document.addEventListener('contextmenu',event=>{
      let hit=event.target?.closest?.('img,canvas')??null;
      if(!hit&&typeof document.elementsFromPoint==='function'){
        const stack=document.elementsFromPoint(event.clientX,event.clientY);
        hit=stack.find(el=>el.tagName==='IMG'||el.tagName==='CANVAS')??null;
      }
      this.contextTarget=hit;
    },true);
    this.update=()=>{if(this.frame)return;this.frame=requestAnimationFrame(()=>{this.frame=null;this.refresh();});};addEventListener('scroll',this.update,true);addEventListener('resize',this.update);
    this.resize=new ResizeObserver(this.update);
  }
  findTarget(src,fallbackLargest=false){
    const imgs=[...this.document.images].filter(img=>{const r=img.getBoundingClientRect();return r.width>=32&&r.height>=32;});
    if(src){
      const exact=imgs.filter(img=>img.currentSrc===src||img.src===src);
      if(exact.includes(this.contextTarget))return this.contextTarget;
      const visExact=exact.find(img=>visibleArea(img)>0);
      if(visExact)return visExact;
      if(exact[0])return exact[0];
      const byPath=imgs.filter(img=>samePath(img.currentSrc||img.src,src));
      if(byPath.includes(this.contextTarget))return this.contextTarget;
      const visPath=byPath.find(img=>visibleArea(img)>0);
      if(visPath)return visPath;
      if(byPath[0])return byPath[0];
    }
    if(this.contextTarget?.isConnected&&visibleArea(this.contextTarget)>0)return this.contextTarget;
    if(fallbackLargest||src){
      const media=[...imgs,...this.document.querySelectorAll('canvas')].filter(el=>{
        if(el.closest?.('[data-kbt-output]'))return false;
        const r=el.getBoundingClientRect();
        return r.width>=120&&r.height>=120&&visibleArea(el)>0;
      });
      media.sort((a,b)=>visibleArea(b)-visibleArea(a));
      if(media[0])return media[0];
    }
    return null;
  }
  prepare(src,fallbackLargest=false){
    const image=this.findTarget(src,fallbackLargest);if(!image)return {};
    const r=image.getBoundingClientRect();const {w:natW,h:natH}=mediaSize(image);
    if(!r.width||!r.height||natW*natH>80000000)return {};
    const scroller=findScrollContainer(image);
    const job=crypto.randomUUID();
    const resolvedSrc=image.tagName==='CANVAS'?`canvas:${job}`:(image.currentSrc||image.src||src||'');
    this.jobs.set(job,{
      image,src:resolvedSrc,epoch:this.epoch,scroller,
      savedScrollX:scroller?scroller.scrollLeft:scrollX,
      savedScrollY:scroller?scroller.scrollTop:scrollY,
    });
    while(this.jobs.size>10)this.jobs.delete(this.jobs.keys().next().value);
    // Same-origin/CORS-enabled images and untainted canvases can be read directly at original resolution.
    try{
      const probe=this.document.createElement('canvas');probe.width=1;probe.height=1;const pctx=probe.getContext('2d');pctx.drawImage(image,0,0,1,1);probe.toDataURL('image/png');
      return {job,directImage:true,srcUrl:resolvedSrc,dataUrl:prepareImage(image,null,null,this.document,{quality:this.getSettings().imageQuality})};
    }catch{}
    const fullyVisible=r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    if(fullyVisible)return {job,srcUrl:resolvedSrc,rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
    return {job,srcUrl:resolvedSrc,scrollCapture:true,imageRect:{width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
  }
  scrollForCapture(jobId,stepIndex=0){
    const job=this.jobs.get(jobId);if(!job||!job.image.isConnected)return {done:true};
    const scroller=job.scroller?.isConnected?job.scroller:null;
    const viewH=scroller?scroller.clientHeight:innerHeight;
    const r0=job.image.getBoundingClientRect();
    const scrollerTop=scroller?scroller.getBoundingClientRect().top:0;
    const currentScroll=scroller?scroller.scrollTop:scrollY;
    const imgTopInScroll=r0.top-scrollerTop+currentScroll;
    const imgHeight=r0.height;
    const stepSize=Math.max(200,Math.floor(viewH*0.8));
    const offset=stepIndex*stepSize;
    if(stepIndex>0&&offset>=imgHeight)return {done:true};
    const targetY=Math.max(0,Math.round(imgTopInScroll+offset-Math.min(36,viewH*0.04)));
    if(scroller)scroller.scrollTop=targetY;
    else window.scrollTo({top:targetY,behavior:'instant'});
    const r=job.image.getBoundingClientRect();
    const clipTop=scroller?Math.max(0,scroller.getBoundingClientRect().top):0;
    const clipBottom=scroller?Math.min(innerHeight,scroller.getBoundingClientRect().bottom):innerHeight;
    const clipLeft=scroller?Math.max(0,scroller.getBoundingClientRect().left):0;
    const clipRight=scroller?Math.min(innerWidth,scroller.getBoundingClientRect().right):innerWidth;
    const nextOffset=(stepIndex+1)*stepSize;
    const maxScroll=scroller?(scroller.scrollHeight-scroller.clientHeight):(document.documentElement.scrollHeight-innerHeight);
    const actualScroll=scroller?scroller.scrollTop:scrollY;
    const reachedEnd=actualScroll>=maxScroll-2&&stepIndex>0;
    return {
      done:false,
      hasMore:!reachedEnd&&nextOffset<imgHeight&&r.bottom>clipBottom+4,
      rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},
      clip:{left:clipLeft,top:clipTop,right:clipRight,bottom:clipBottom},
      viewport:{width:innerWidth,height:innerHeight},
      fullWidth:r.width,
      fullHeight:r.height,
    };
  }
  restoreScroll(jobId){
    const job=this.jobs.get(jobId);if(!job)return;
    if(job.scroller?.isConnected){
      job.scroller.scrollLeft=job.savedScrollX??0;
      job.scroller.scrollTop=job.savedScrollY??0;
    }else{
      window.scrollTo({left:job.savedScrollX??0,top:job.savedScrollY??0,behavior:'instant'});
    }
  }
  async start(message,retryJob,retryToken){const job=retryJob??this.jobs.get(message.job);if(!job)return;const currentSrc=job.image.tagName==='CANVAS'?job.src:(job.image.currentSrc||job.image.src);if(job.epoch!==this.epoch||!job.image.isConnected||(currentSrc&&job.src&&currentSrc!==job.src)){this.notice('이미지가 변경되었습니다. 현재 이미지에서 우클릭 번역을 다시 실행해 주세요.');return;}this.jobs.delete(message.job);this.notice('이미지 글자를 번역하고 식질하는 중입니다…');
    try{
      const settings=this.getSettings();
      let image;
      if(message.directImage&&(job.image.tagName==='CANVAS'||(job.image.complete&&job.image.naturalWidth))){
        image=job.image;
      }else if(Array.isArray(message.captures)&&message.captures.length){
        const stitched=await stitchCaptures(message.captures,message.fullWidth,message.fullHeight,this.document);
        image=await imageFrom(stitched.toDataURL('image/png'));
      }else if(message.originalImage){
        image=await imageFrom(message.originalImage);
      }else if(message.screenshot){
        const dataUrl=prepareImage(await imageFrom(message.screenshot),message.rect,message.viewport,this.document,{quality:settings.imageQuality});
        image=await imageFrom(dataUrl);
      }else if(message.dataUrl){
        image=await imageFrom(message.dataUrl);
      }else{
        throw new Error('원본 이미지를 불러오지 못했습니다.');
      }
      const {w:imgW,h:imgH}=mediaSize(image);
      const tiles=retryToken?[{x:0,y:0,w:imgW,h:imgH,dataUrl:message.dataUrl??prepareImage(image,null,null,this.document,{quality:settings.imageQuality})}]:sliceImageTiles(image,{enabled:settings.imageTiling!==false,quality:settings.imageQuality,document:this.document});
      let result;
      if(tiles.length===1){
        result=await rpc(retryToken?'RETRY_TRANSLATION':'IMAGE_TRANSLATE',retryToken?{retryToken}:{job:message.job,dataUrl:tiles[0].dataUrl});
      }else{
        const tileResults=[];
        for(let i=0;i<tiles.length;i++){
          if(job.epoch!==this.epoch||!job.image.isConnected)return;
          this.notice(`큰 이미지를 분할해 번역하는 중입니다… (${i+1}/${tiles.length} 조각)`);
          const part=await rpc('IMAGE_TRANSLATE',{job:message.job,dataUrl:tiles[i].dataUrl,tileIndex:i,tileCount:tiles.length});
          tileResults.push({tile:tiles[i],result:part});
        }
        result=mergeTileRegions(tileResults,imgW,imgH);
      }
      const latestSrc=job.image.tagName==='CANVAS'?job.src:(job.image.currentSrc||job.image.src);
      if(job.epoch!==this.epoch||!job.image.isConnected||(latestSrc&&job.src&&latestSrc!==job.src))return;
      if(!result.regions?.length){this.notice('이미지에서 식질할 글자를 찾지 못했습니다.',undefined,undefined,true);return;}
      for(const region of result.regions)requireTarget(region.original,region.translation,result.targetLanguage??'ko');
      const output=typesetImage(this.document,image,result.regions).toDataURL('image/png');this.attach(job.image,job.src,image,result,output);this.notice(`이미지 위에 ${targetName(result.targetLanguage)} 식질을 적용했습니다. 스크롤하며 보거나 툴바에서 보정·저장·원본 보기를 사용할 수 있습니다.`,undefined,undefined,true);
    }catch(error){if(job.epoch===this.epoch)this.notice(error.message,()=>this.start(message,job,error.retryToken),error);}
  }
  attach(target,src,image,result,dataUrl){
    this.remove(target);if(this.live.size>=20)this.remove(this.live.keys().next().value);
    const host=this.document.createElement('div');host.dataset.kbtOutput='image';host.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;';const shadow=host.attachShadow({mode:'closed'});
    const style=this.document.createElement('style');style.textContent=`:host{all:initial;color-scheme:light dark}img{display:block;width:100%;height:100%;object-fit:fill;pointer-events:none}img[hidden]{display:none}.toolbar{position:absolute;right:8px;top:8px;display:flex;gap:5px;align-items:center;padding:5px 7px;background:rgba(15,23,42,.88);backdrop-filter:blur(12px);color:#f1f5f9;border:1px solid rgba(148,163,184,.24);border-radius:12px;font:600 12px "Pretendard Variable",Pretendard,system-ui;pointer-events:auto;box-shadow:0 8px 24px rgba(0,0,0,.35)}button{font:600 12px "Pretendard Variable",Pretendard,system-ui;min-height:36px;background:rgba(30,41,59,.85);color:#f1f5f9;border:1px solid rgba(148,163,184,.25);border-radius:8px;padding:6px 10px;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}button:hover{background:rgba(51,65,85,.95);border-color:#38bdf8}button:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}dialog{box-sizing:border-box;background:#ffffff;color:#0f172a;border:1px solid rgba(15,23,42,.14);border-radius:18px;padding:22px;max-width:960px;width:calc(100vw - 32px);max-height:92vh;overflow:auto;pointer-events:auto;box-shadow:0 24px 64px rgba(15,23,42,.35)}@media(prefers-color-scheme:dark){dialog{background:#131a29;color:#f1f5f9;border-color:rgba(148,163,184,.22);box-shadow:0 24px 64px rgba(0,0,0,.7)}}dialog::backdrop{background:rgba(2,6,23,.65);backdrop-filter:blur(4px)}dialog h2{font:750 18px "Pretendard Variable",Pretendard,system-ui;margin:0 0 14px;letter-spacing:-.02em}dialog .close{float:right;background:transparent;color:inherit;border-color:rgba(148,163,184,.28)}${EDITOR_CSS}`;
    const overlay=this.document.createElement('img');overlay.src=dataUrl;overlay.alt=result.translation.slice(0,12000);const toolbar=this.document.createElement('div');toolbar.className='toolbar';toolbar.append(languageBadge(this.document,result.sourceLanguage));
    const state={host,shadow,overlay,toolbar,target,src,image,result,dataUrl,original:false};
    const button=(label,onclick)=>{const el=this.document.createElement('button');el.textContent=label;el.onclick=onclick;toolbar.append(el);return el;};
    button('보정',()=>this.edit(state));button('PNG 저장',()=>downloadImage(state.dataUrl));const toggle=button('원본 보기',()=>{state.original=!state.original;overlay.hidden=state.original;toggle.textContent=state.original?'식질 보기':'원본 보기';});button('닫기',()=>this.remove(target));
    shadow.append(style,overlay,toolbar);this.document.documentElement.append(host);this.live.set(target,state);this.resize.observe(target);this.refresh();
  }
  edit(state){
    if(state.dialog?.isConnected){state.dialog.showModal();return;}const dialog=this.document.createElement('dialog');const close=this.document.createElement('button');close.className='close';close.textContent='닫기';close.onclick=()=>dialog.close();const title=this.document.createElement('h2');title.textContent='이미지 식질 보정';dialog.setAttribute('aria-label',title.textContent);const container=this.document.createElement('div');dialog.append(close,title,container);state.shadow.append(dialog);state.dialog=dialog;
    new TypesetEditor(container,state.image,state.result.regions,(dataUrl,regions)=>{state.dataUrl=dataUrl;state.overlay.src=dataUrl;state.result.regions=regions;state.original=false;state.overlay.hidden=false;dialog.close();});dialog.showModal();
  }
  refresh(){
    for(const [image,state]of this.live){
      const curSrc=image.tagName==='CANVAS'?state.src:(image.currentSrc||image.src);
      if(!image.isConnected||(curSrc&&state.src&&curSrc!==state.src)){this.remove(image);continue;}
      const r=image.getBoundingClientRect();
      state.host.style.left=`${r.left}px`;state.host.style.top=`${r.top}px`;state.host.style.width=`${r.width}px`;state.host.style.height=`${r.height}px`;
      const visible=r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
      state.host.style.display=visible?'block':'none';
      if(visible){
        if(r.height>innerHeight*0.75||r.bottom>innerHeight-56){
          const visBottom=Math.min(r.bottom,innerHeight-12);
          const localTop=Math.max(8,Math.min(r.height-54,visBottom-r.top-52));
          state.toolbar.style.top=`${Math.round(localTop)}px`;
          state.toolbar.style.bottom='auto';
        }else{
          state.toolbar.style.top='auto';
          state.toolbar.style.bottom='-52px';
        }
      }
    }
  }
  remove(target){const state=this.live.get(target);if(!state)return;state.dialog?.close();state.host.remove();this.resize.unobserve(target);this.live.delete(target);}
  restoreAll(){this.epoch++;this.jobs.clear();for(const target of [...this.live.keys()])this.remove(target);}
  close(){this.restoreAll();this.resize.disconnect();removeEventListener('scroll',this.update,true);removeEventListener('resize',this.update);if(this.frame)cancelAnimationFrame(this.frame);}
}
