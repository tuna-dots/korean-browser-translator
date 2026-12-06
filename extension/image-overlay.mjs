import {rpc} from './rpc.mjs';
import {imageFrom,prepareImage,stitchCaptures,sliceImageTiles,mergeTileRegions,downloadImage} from './image-utils.mjs';
import {typesetImage} from './typesetter.mjs';
import {TypesetEditor,EDITOR_CSS} from './typeset-editor.mjs';
import {languageBadge} from './language-badge.mjs';
import {requireTarget,targetName} from '../shared/target-language.mjs';
export class ImageOverlays {
  constructor(document,notice,getSettings=()=>({imageTiling:true,imageQuality:'balanced'})){this.document=document;this.notice=notice;this.getSettings=getSettings;this.jobs=new Map();this.live=new Map();this.contextTarget=null;this.epoch=0;
    document.addEventListener('contextmenu',event=>this.contextTarget=event.target.closest?.('img')??null,true);
    this.update=()=>{if(this.frame)return;this.frame=requestAnimationFrame(()=>{this.frame=null;this.refresh();});};addEventListener('scroll',this.update,true);addEventListener('resize',this.update);
    this.resize=new ResizeObserver(this.update);
  }
  prepare(src){
    const candidates=[...this.document.images].filter(img=>img.currentSrc===src||img.src===src);const image=candidates.includes(this.contextTarget)?this.contextTarget:candidates.find(img=>{const r=img.getBoundingClientRect();return r.width&&r.height&&r.bottom>0&&r.top<innerHeight;});if(!image)return {};
    const r=image.getBoundingClientRect();if(!r.width||!r.height||image.naturalWidth*image.naturalHeight>80000000)return {};
    const job=crypto.randomUUID();this.jobs.set(job,{image,src:image.currentSrc||image.src,epoch:this.epoch,savedScrollX:scrollX,savedScrollY:scrollY});while(this.jobs.size>10)this.jobs.delete(this.jobs.keys().next().value);
    // Same-origin/CORS-enabled images can be read directly at their original resolution.
    try{
      const probe=document.createElement('canvas');probe.width=1;probe.height=1;const pctx=probe.getContext('2d');pctx.drawImage(image,0,0,1,1);probe.toDataURL('image/png');
      return {job,directImage:true,dataUrl:prepareImage(image,null,null,this.document,{quality:this.getSettings().imageQuality})};
    }catch{}
    if(r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight)return {job,rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
    return {job,scrollCapture:true,imageRect:{width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
  }
  scrollForCapture(jobId,stepIndex=0){
    const job=this.jobs.get(jobId);if(!job||!job.image.isConnected)return {done:true};
    const r0=job.image.getBoundingClientRect();
    const imgTopDoc=r0.top+scrollY;
    const imgHeight=r0.height;
    const stepSize=Math.max(200,Math.floor(innerHeight*0.82));
    const offset=stepIndex*stepSize;
    if(stepIndex>0&&offset>=imgHeight)return {done:true};
    const targetY=Math.max(0,Math.round(imgTopDoc+offset-Math.min(40,innerHeight*0.05)));
    window.scrollTo({top:targetY,behavior:'instant'});
    const r=job.image.getBoundingClientRect();
    const nextOffset=(stepIndex+1)*stepSize;
    return {
      done:false,
      hasMore:nextOffset<imgHeight&&r.bottom>innerHeight+4,
      rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},
      viewport:{width:innerWidth,height:innerHeight},
      fullWidth:r.width,
      fullHeight:r.height,
    };
  }
  restoreScroll(jobId){
    const job=this.jobs.get(jobId);if(!job)return;
    window.scrollTo({left:job.savedScrollX??0,top:job.savedScrollY??0,behavior:'instant'});
  }
  async start(message,retryJob,retryToken){const job=retryJob??this.jobs.get(message.job);if(!job)return;if(job.epoch!==this.epoch||!job.image.isConnected||(job.image.currentSrc||job.image.src)!==job.src){this.notice('이미지가 변경되었습니다. 현재 이미지에서 우클릭 번역을 다시 실행해 주세요.');return;}this.jobs.delete(message.job);this.notice('이미지 글자를 번역하고 식질하는 중입니다…');
    try{
      const settings=this.getSettings();
      let image;
      if(message.directImage&&job.image.complete&&job.image.naturalWidth){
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
      const tiles=retryToken?[{x:0,y:0,w:image.naturalWidth||image.width,h:image.naturalHeight||image.height,dataUrl:message.dataUrl??prepareImage(image,null,null,this.document,{quality:settings.imageQuality})}]:sliceImageTiles(image,{enabled:settings.imageTiling!==false,quality:settings.imageQuality,document:this.document});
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
        result=mergeTileRegions(tileResults,image.naturalWidth||image.width,image.naturalHeight||image.height);
      }
      if(job.epoch!==this.epoch||!job.image.isConnected||(job.image.currentSrc||job.image.src)!==job.src)return;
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
      if(!image.isConnected||(image.currentSrc||image.src)!==state.src){this.remove(image);continue;}
      const r=image.getBoundingClientRect();
      state.host.style.left=`${r.left}px`;state.host.style.top=`${r.top}px`;state.host.style.width=`${r.width}px`;state.host.style.height=`${r.height}px`;
      const visible=r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
      state.host.style.display=visible?'block':'none';
      if(visible){
        // Keep the toolbar pinned inside the visible slice of tall/scrolled images.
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
