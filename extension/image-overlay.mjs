import {rpc} from './rpc.mjs';
import {imageFrom,prepareImage,stitchCaptures,sliceImageTiles,mergeTileRegions,dedupeRegions,downloadImage} from './image-utils.mjs';
import {typesetImage,planAiCropRegions} from './typesetter.mjs';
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

function findAllMedia(root, out = []) {
  for (const el of root.querySelectorAll('img,canvas')) {
    if (!el.closest?.('[data-kbt-output]')) out.push(el);
  }
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) findAllMedia(el.shadowRoot, out);
  }
  return out;
}

function findBackgroundImageTarget(doc) {
  let best = null, bestArea = 0;
  for (const el of doc.querySelectorAll('div,section,figure,a,main')) {
    if (el.closest?.('[data-kbt-output]')) continue;
    const area = visibleArea(el);
    if (area <= bestArea || area < 40000) continue;
    const bg = getComputedStyle(el).backgroundImage;
    if (bg && bg !== 'none' && bg.includes('url(')) {
      best = el; bestArea = area;
    }
  }
  return best;
}

export class ImageOverlays {
  constructor(document,notice,getSettings=()=>({imageTiling:true,imageQuality:'balanced'}),progress=null){this.document=document;this.notice=notice;this.getSettings=getSettings;this.progress=progress;this.jobs=new Map();this.live=new Map();this.activeStreams=new Map();this.contextTarget=null;this.epoch=0;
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
    const allMedia=findAllMedia(this.document);
    const imgs=allMedia.filter(el=>{if(el.tagName!=='IMG')return false;const r=el.getBoundingClientRect();return r.width>=24&&r.height>=24;});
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
      const readerImgs=[...this.document.querySelectorAll('#comicImages img, .comic-image img, [id*="comic"] img, [class*="reader"] img')].filter(el=>visibleArea(el)>0);
      if(readerImgs.length){
        readerImgs.sort((a,b)=>visibleArea(b)-visibleArea(a));
        return readerImgs[0];
      }
      const media=allMedia.filter(el=>{
        const r=el.getBoundingClientRect();
        return r.width>=100&&r.height>=100&&visibleArea(el)>0;
      });
      media.sort((a,b)=>visibleArea(b)-visibleArea(a));
      if(media[0])return media[0];
      const bgTarget=findBackgroundImageTarget(this.document);
      if(bgTarget)return bgTarget;
    }
    return null;
  }
  prepare(src,fallbackLargest=false){
    const image=this.findTarget(src,fallbackLargest);
    if(!image){
      if(!fallbackLargest)return {};
      const job=crypto.randomUUID();
      this.jobs.set(job,{image:this.document.documentElement,src:`viewport:${job}`,viewportOverlay:true,epoch:this.epoch,scroller:null,savedScrollX:scrollX,savedScrollY:scrollY});
      return {job,viewportFallback:true,srcUrl:`viewport:${job}`,rect:{x:0,y:0,width:innerWidth,height:innerHeight},viewport:{width:innerWidth,height:innerHeight}};
    }
    const r=image.getBoundingClientRect();const {w:natW,h:natH}=mediaSize(image);
    if(!r.width||!r.height||natW*natH>80000000)return {};
    const scroller=findScrollContainer(image);
    const job=crypto.randomUUID();
    const isDirectMedia=image.tagName==='IMG'||image.tagName==='CANVAS';
    const resolvedSrc=image.tagName==='CANVAS'?`canvas:${job}`:image.tagName==='IMG'?(image.currentSrc||image.src||src||''):`bg:${job}`;
    this.jobs.set(job,{
      image,src:resolvedSrc,epoch:this.epoch,scroller,
      savedScrollX:scroller?scroller.scrollLeft:scrollX,
      savedScrollY:scroller?scroller.scrollTop:scrollY,
    });
    while(this.jobs.size>10)this.jobs.delete(this.jobs.keys().next().value);
    if(isDirectMedia){
      // Same-origin/CORS-enabled images and untainted canvases can be read directly at original resolution.
      try{
        const probe=this.document.createElement('canvas');probe.width=1;probe.height=1;const pctx=probe.getContext('2d');pctx.drawImage(image,0,0,1,1);probe.toDataURL('image/png');
        return {job,directImage:true,srcUrl:resolvedSrc,dataUrl:prepareImage(image,null,null,this.document,{quality:this.getSettings().imageQuality})};
      }catch{}
    }
    const fullyVisible=r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    if(fullyVisible)return {job,srcUrl:resolvedSrc,rect:{x:r.x,y:r.y,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
    return {job,srcUrl:resolvedSrc,scrollCapture:true,imageRect:{width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight}};
  }
  prepareAll(maxCount=24){
    const readerImgs=[...this.document.querySelectorAll('#comicImages img, .comic-image img, [id*="comic"] img, [class*="reader"] img')];
    const pool=readerImgs.length?readerImgs:findAllMedia(this.document);
    const seen=new Set();
    const candidates=[];
    for(const el of pool){
      if(seen.has(el)||this.live.has(el)||el.closest?.('[data-kbt-output]'))continue;
      seen.add(el);
      const r=el.getBoundingClientRect();
      const {w:natW,h:natH}=mediaSize(el);
      if(r.width<150||r.height<150||natW*natH>80000000)continue;
      candidates.push({el,top:r.top+scrollY,left:r.left+scrollX});
    }
    candidates.sort((a,b)=>Math.abs(a.top-b.top)>24?a.top-b.top:a.left-b.left);
    const selected=candidates.slice(0,maxCount);
    const items=[];
    for(const {el} of selected){
      const r=el.getBoundingClientRect();
      const scroller=findScrollContainer(el);
      const job=crypto.randomUUID();
      const isDirectMedia=el.tagName==='IMG'||el.tagName==='CANVAS';
      const resolvedSrc=el.tagName==='CANVAS'?`canvas:${job}`:el.tagName==='IMG'?(el.currentSrc||el.src||''):`bg:${job}`;
      this.jobs.set(job,{
        image:el,src:resolvedSrc,epoch:this.epoch,scroller,
        savedScrollX:scroller?scroller.scrollLeft:scrollX,
        savedScrollY:scroller?scroller.scrollTop:scrollY,
      });
      let directImage=false,dataUrl=null;
      if(isDirectMedia){
        try{
          const probe=this.document.createElement('canvas');probe.width=1;probe.height=1;const pctx=probe.getContext('2d');pctx.drawImage(el,0,0,1,1);probe.toDataURL('image/png');
          directImage=true;dataUrl=prepareImage(el,null,null,this.document,{quality:this.getSettings().imageQuality});
        }catch{}
      }
      const fullyVisible=r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
      items.push({
        job,directImage,dataUrl,srcUrl:resolvedSrc,
        rect:fullyVisible?{x:r.x,y:r.y,width:r.width,height:r.height}:null,
        viewport:fullyVisible?{width:innerWidth,height:innerHeight}:null,
        scrollCapture:!directImage&&!fullyVisible,
      });
    }
    while(this.jobs.size>40)this.jobs.delete(this.jobs.keys().next().value);
    return {items,savedScrollX:scrollX,savedScrollY:scrollY};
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
  reportProgress(info,retry,error){
    if(this.progress)this.progress(info,retry,error);
    else this.notice(info.detail||info.stage,retry,error,info.done===true);
  }
  handleStreamPhase(streamId,phase){
    const ctx=this.activeStreams.get(streamId);
    if(!ctx)return;
    const phaseMeta={
      queued:{label:'번역 대기 중',detail:'요청 대기열에서 순서를 기다리는 중입니다…',frac:0.18,state:'waiting'},
      sent:{label:'AI 분석 요청 중',detail:'AI 모델에 이미지를 보내 글자와 위치를 분석하는 중입니다…',frac:0.42,state:'working'},
      receiving:{label:'번역 결과 수신 중',detail:'AI가 글자 영역과 번역문을 생성하는 중입니다…',frac:Math.min(0.88,(ctx.lastFrac??0.58)+0.04),state:'working'},
      progress:{label:'번역 결과 수신 중',detail:'AI가 번역문을 스트리밍하는 중입니다…',frac:Math.min(0.88,(ctx.lastFrac??0.6)+0.04),state:'working'},
      retry:{label:'응답 보정 재요청 중',detail:'응답 형식을 확인하고 한 번 더 요청하는 중입니다…',frac:0.55,state:'waiting'},
    }[phase];
    if(!phaseMeta)return;
    ctx.lastFrac=phaseMeta.frac;
    const pct=ctx.rangeStart+(ctx.rangeEnd-ctx.rangeStart)*phaseMeta.frac;
    this.reportProgress({
      stage:`${ctx.prefix}${phaseMeta.label}`,
      detail:ctx.tileLabel?`${ctx.tileLabel} · ${phaseMeta.detail}`:phaseMeta.detail,
      percent:pct,
      state:phaseMeta.state,
    });
  }
  async start(message,retryJob,retryToken){const job=retryJob??this.jobs.get(message.job);if(!job)return {ok:false};const isImg=job.image.tagName==='IMG';const currentSrc=isImg?(job.image.currentSrc||job.image.src):job.src;if(job.epoch!==this.epoch||!job.image.isConnected||(isImg&&currentSrc&&job.src&&currentSrc!==job.src)){if(!message.batchLabel)this.notice('이미지가 변경되었습니다. 현재 이미지에서 번역을 다시 실행해 주세요.');return {ok:false};}this.jobs.delete(message.job);
    const batchMode=Boolean(message.batchLabel);
    const batchIdx=Number.isInteger(message.batchIndex)?message.batchIndex:0;
    const batchTotal=Number.isInteger(message.batchTotal)&&message.batchTotal>0?message.batchTotal:1;
    const spanStart=batchMode?(batchIdx/batchTotal)*100:26;
    const spanEnd=batchMode?((batchIdx+1)/batchTotal)*100:88;
    const prefix=batchMode?`${message.batchLabel} · `:'2단계 · ';
    this.reportProgress({
      stage:`${prefix}이미지 분석 준비 중`,
      detail:batchMode?'이미지 해상도와 영역을 준비하는 중입니다…':'이미지를 불러와 번역 요청을 준비하는 중입니다…',
      percent:batchMode?Math.max(8,spanStart):28,
      state:'working',
      resetTimer:!batchMode&&Boolean(retryToken),
    });
    try{
      const settings=this.getSettings();
      let image;
      if(message.directImage&&(job.image.tagName==='CANVAS'||(job.image.complete&&job.image.naturalWidth))){
        image=job.image;
      }else if(Array.isArray(message.captures)&&message.captures.length){
        this.reportProgress({stage:`${prefix}캡처 이미지 이어붙이는 중`,detail:`캡처한 ${message.captures.length}개 구간을 한 장으로 합치는 중입니다…`,percent:spanStart+(spanEnd-spanStart)*0.08,state:'working'});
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
      const useRuler=settings.imageMode!=='ocr';
      const tiles=retryToken?[{x:0,y:0,w:imgW,h:imgH,dataUrl:message.dataUrl??prepareImage(image,null,null,this.document,{quality:settings.imageQuality,ruler:useRuler})}]:sliceImageTiles(image,{enabled:settings.imageTiling!==false,quality:settings.imageQuality,ruler:useRuler,document:this.document});
      let result;
      if(tiles.length===1){
        const streamId=crypto.randomUUID();
        this.activeStreams.set(streamId,{prefix,tileLabel:'',rangeStart:spanStart,rangeEnd:spanEnd,lastFrac:0.2});
        this.reportProgress({stage:`${prefix}AI 분석 요청 중`,detail:'AI 모델에 이미지를 보내 글자와 위치를 분석하는 중입니다…',percent:spanStart+(spanEnd-spanStart)*0.22,state:'working'});
        try{
          result=await rpc(retryToken?'RETRY_TRANSLATION':'IMAGE_TRANSLATE',retryToken?{retryToken,streamId}:{job:message.job,dataUrl:tiles[0].dataUrl,streamId});
        }finally{this.activeStreams.delete(streamId);}
      }else{
        const tileResults=[];
        for(let i=0;i<tiles.length;i++){
          if(job.epoch!==this.epoch||!job.image.isConnected)return;
          const tStart=spanStart+(spanEnd-spanStart)*(i/tiles.length);
          const tEnd=spanStart+(spanEnd-spanStart)*((i+1)/tiles.length);
          const tileLabel=`${i+1}/${tiles.length} 조각`;
          const streamId=crypto.randomUUID();
          this.activeStreams.set(streamId,{prefix,tileLabel,rangeStart:tStart,rangeEnd:tEnd,lastFrac:0.2});
          this.reportProgress({stage:`${prefix}분할 번역 중 (${tileLabel})`,detail:`큰 이미지를 ${tiles.length}조각으로 나누어 번역하고 있습니다…`,percent:tStart+(tEnd-tStart)*0.15,state:'working'});
          let part;
          try{
            part=await rpc('IMAGE_TRANSLATE',{job:message.job,dataUrl:tiles[i].dataUrl,tileIndex:i,tileCount:tiles.length,streamId});
          }finally{this.activeStreams.delete(streamId);}
          tileResults.push({tile:tiles[i],result:part});
        }
        result=mergeTileRegions(tileResults,imgW,imgH);
      }
      const latestSrc=isImg?(job.image.currentSrc||job.image.src):job.src;
      if(job.epoch!==this.epoch||!job.image.isConnected||(isImg&&latestSrc&&job.src&&latestSrc!==job.src))return;
      if(result.regions?.length>1)result.regions=dedupeRegions(result.regions);
      if(!result.regions?.length){if(!batchMode)this.reportProgress({stage:'인식된 글자 없음',detail:'이미지에서 식질할 글자를 찾지 못했습니다.',percent:100,state:'done',done:true});return {ok:true,empty:true};}
      for(const region of result.regions)requireTarget(region.original,region.translation,result.targetLanguage??'ko');
      let aiEditedCount=0,aiFailedCount=0,aiLastError='';
      const editMode=settings.imageEditMode??'canvas';
      const styleMode=(editMode==='hybrid_styled'||editMode==='all_ai_styled')?'styled_text':'clean_plate';
      const aiActionLabel=styleMode==='styled_text'?'AI 특수폰트 식질':'AI 배경 복원';
      if(['hybrid','hybrid_styled','all_ai','all_ai_styled'].includes(editMode)){
        const crops=planAiCropRegions(this.document,image,result.regions,editMode);
        if(crops.length){
          let completed=0;
          const runCrop=async crop=>{
            this.reportProgress({stage:batchMode?`${message.batchLabel} · ${aiActionLabel} 중`:`3단계 · ${aiActionLabel} 중 (${completed+1}/${crops.length})`,detail:styleMode==='styled_text'?'1:1 비율을 유지한 채 원본 특수폰트 스타일로 식질하는 중…':'복잡한 배경 영역의 원문 글자만 지우고 배경을 복원하는 중…',percent:batchMode?Math.min(96,spanEnd):Math.min(93,82+Math.round((completed/crops.length)*11)),state:'working'});
            try{
              const edited=await rpc('IMAGE_EDIT_REGION',{job:message.job,dataUrl:crop.dataUrl,original:crop.region.original,translation:crop.region.translation,targetLanguage:result.targetLanguage??'ko',styleMode});
              if(edited?.dataUrl){
                crop.region.aiPatchImage=await imageFrom(edited.dataUrl);
                crop.region.aiCropBox=crop.cropBox;
                crop.region.aiPatchSubRect=crop.patchSubRect;
                crop.region.aiPatchMode=styleMode;
                aiEditedCount++;
              }else{aiFailedCount++;}
            }catch(err){aiFailedCount++;if(err?.message)aiLastError=err.message;}
            finally{completed++;}
          };
          for(let i=0;i<crops.length;i+=2){
            if(job.epoch!==this.epoch||!job.image.isConnected)return;
            await Promise.all(crops.slice(i,i+2).map(runCrop));
          }
        }
      }
      this.reportProgress({stage:batchMode?`${message.batchLabel} · 식질 렌더링 중`:'3단계 · 식질 렌더링 중',detail:`감지된 ${result.regions.length}개 글자 영역에 선명한 ${targetName(result.targetLanguage)} 식질을 그리는 중입니다…`,percent:batchMode?Math.min(98,spanEnd):95,state:'working'});
      const output=typesetImage(this.document,image,result.regions).toDataURL('image/png');
      const minSize=Math.min(...result.regions.map(r=>r.renderedFontSize||16));
      const denseText=(result.translation?.length??0)>=240&&minSize<=15;
      this.attach(job.image,job.src,image,result,output,job.viewportOverlay===true,denseText);
      if(!batchMode){
        const aiNote=aiEditedCount?` (${aiActionLabel} ${aiEditedCount}개 적용${aiFailedCount?`, ${aiFailedCount}개 기본 대체`:''})`:(aiFailedCount?` (${aiActionLabel} ${aiFailedCount}개 기본 대체${aiLastError?`: ${aiLastError}`:''})`:'');
        const hint=denseText?`글자가 많은 이미지입니다. 툴바의 '텍스트 보기'를 누르면 크고 선명한 글씨로 읽고 복사할 수 있습니다.`:`이미지 위에 ${targetName(result.targetLanguage)} 식질을 적용했습니다.${aiNote}`;
        this.reportProgress({stage:'이미지 식질 완료',detail:hint,percent:100,state:'done',done:true});
      }
      return {ok:true,translated:true};
    }catch(error){if(job.epoch===this.epoch&&!batchMode)this.reportProgress({stage:'이미지 번역 실패',detail:error.message,percent:100,state:'error'},()=>this.start(message,job,error.retryToken),error);return {ok:false,error:error.message};}
  }
  attach(target,src,image,result,dataUrl,viewportOverlay=false,denseText=false){
    this.remove(target);if(this.live.size>=20)this.remove(this.live.keys().next().value);
    const host=this.document.createElement('div');host.dataset.kbtOutput='image';host.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;';const shadow=host.attachShadow({mode:'closed'});
    const style=this.document.createElement('style');style.textContent=`:host{all:initial;color-scheme:light dark}img{display:block;width:100%;height:100%;object-fit:fill;pointer-events:none}img[hidden],.reader[hidden]{display:none}.reader{position:absolute;inset:0;box-sizing:border-box;padding:58px 20px 20px;overflow:auto;pointer-events:auto;background:rgba(13,19,33,.94);backdrop-filter:blur(12px);color:#f1f5f9;font:500 15.5px/1.72 "Pretendard Variable",Pretendard,"Noto Sans KR","Malgun Gothic",sans-serif;white-space:pre-wrap;word-break:keep-all;user-select:text;border:1px solid rgba(56,189,248,.35);border-radius:10px;box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}.reader-bar{position:sticky;top:-42px;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid rgba(148,163,184,.2);font-size:12.5px;color:#94a3b8}.reader-copy{min-height:30px;padding:4px 10px;font-size:12px;background:rgba(37,99,235,.88);border-color:transparent;color:#fff}.reader-copy:hover{background:#2563eb}.toolbar{position:absolute;right:8px;top:8px;z-index:2;display:flex;gap:5px;align-items:center;flex-wrap:wrap;padding:5px 7px;background:rgba(15,23,42,.88);backdrop-filter:blur(12px);color:#f1f5f9;border:1px solid rgba(148,163,184,.24);border-radius:12px;font:600 12px "Pretendard Variable",Pretendard,system-ui;pointer-events:auto;box-shadow:0 8px 24px rgba(0,0,0,.35);transition:opacity .18s ease,padding .18s ease}.toolbar.collapsed{padding:3px;opacity:.34;background:rgba(15,23,42,.72)}.toolbar.collapsed:hover{opacity:1}.toolbar.collapsed>*:not(.expand-btn){display:none}.expand-btn{display:none;min-height:26px;padding:3px 9px;font-size:11.5px;border-radius:8px}.toolbar.collapsed .expand-btn{display:inline-flex;align-items:center;gap:4px}button{font:600 12px "Pretendard Variable",Pretendard,system-ui;min-height:34px;background:rgba(30,41,59,.85);color:#f1f5f9;border:1px solid rgba(148,163,184,.25);border-radius:8px;padding:6px 10px;cursor:pointer;transition:background-color .15s ease,border-color .15s ease}button.accent{background:linear-gradient(135deg,#2563eb,#0891b2);border-color:transparent;color:#fff}button:hover{background:rgba(51,65,85,.95);border-color:#38bdf8}button.accent:hover{filter:brightness(1.08)}button:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}dialog{box-sizing:border-box;background:#ffffff;color:#0f172a;border:1px solid rgba(15,23,42,.14);border-radius:18px;padding:22px;max-width:960px;width:calc(100vw - 32px);max-height:92vh;overflow:auto;pointer-events:auto;box-shadow:0 24px 64px rgba(15,23,42,.35)}@media(prefers-color-scheme:dark){dialog{background:#131a29;color:#f1f5f9;border-color:rgba(148,163,184,.22);box-shadow:0 24px 64px rgba(0,0,0,.7)}}dialog::backdrop{background:rgba(2,6,23,.65);backdrop-filter:blur(4px)}dialog h2{font:750 18px "Pretendard Variable",Pretendard,system-ui;margin:0 0 14px;letter-spacing:-.02em}dialog .close{float:right;background:transparent;color:inherit;border-color:rgba(148,163,184,.28)}${EDITOR_CSS}`;
    const overlay=this.document.createElement('img');overlay.src=dataUrl;overlay.alt=result.translation.slice(0,12000);
    const reader=this.document.createElement('div');reader.className='reader';reader.hidden=true;
    const readerBar=this.document.createElement('div');readerBar.className='reader-bar';
    const readerHint=this.document.createElement('span');readerHint.textContent=`번역 텍스트 (${targetName(result.targetLanguage)})`;
    const copyBtn=this.document.createElement('button');copyBtn.type='button';copyBtn.className='reader-copy';copyBtn.textContent='전체 복사';
    const readerText=this.document.createElement('div');readerText.textContent=result.translation||result.regions.map(r=>r.translation).join('\n\n');
    copyBtn.onclick=async()=>{try{await navigator.clipboard.writeText(readerText.textContent);copyBtn.textContent='복사됨';setTimeout(()=>{copyBtn.textContent='전체 복사';},1500);}catch{copyBtn.textContent='드래그해 복사';}};
    readerBar.append(readerHint,copyBtn);reader.append(readerBar,readerText);
    const toolbar=this.document.createElement('div');toolbar.className='toolbar';toolbar.append(languageBadge(this.document,result.sourceLanguage));
    const state={host,shadow,overlay,reader,toolbar,target,src,image,result,dataUrl,original:false,reading:false,collapsed:false,viewportOverlay};
    const button=(label,onclick,cls='')=>{const el=this.document.createElement('button');el.textContent=label;if(cls)el.className=cls;el.onclick=onclick;toolbar.append(el);return el;};
    const expandBtn=button('도구',()=>{state.collapsed=false;toolbar.classList.remove('collapsed');},'expand-btn');
    expandBtn.title='식질 도구 툴바 다시 펼치기';
    const readerToggle=button('텍스트 보기',()=>{
      state.reading=!state.reading;
      reader.hidden=!state.reading;
      if(state.reading){state.original=false;overlay.hidden=true;toggle.textContent='원본 보기';readerToggle.textContent='식질 보기';}
      else{overlay.hidden=false;readerToggle.textContent='텍스트 보기';}
    },denseText?'accent':'');
    button('보정',()=>this.edit(state));button('PNG 저장',()=>downloadImage(state.dataUrl));
    const toggle=button('원본 보기',()=>{
      state.original=!state.original;
      if(state.original){state.reading=false;reader.hidden=true;readerToggle.textContent='텍스트 보기';}
      overlay.hidden=state.original;
      toggle.textContent=state.original?'식질 보기':'원본 보기';
    });
    button('숨기기',()=>{state.collapsed=true;toolbar.classList.add('collapsed');});
    button('닫기',()=>this.remove(target));
    shadow.append(style,overlay,reader,toolbar);this.document.documentElement.append(host);this.live.set(target,state);if(!viewportOverlay)this.resize.observe(target);this.refresh();
  }
  edit(state){
    if(state.dialog?.isConnected){state.dialog.showModal();return;}const dialog=this.document.createElement('dialog');const close=this.document.createElement('button');close.className='close';close.textContent='닫기';close.onclick=()=>dialog.close();const title=this.document.createElement('h2');title.textContent='이미지 식질 보정';dialog.setAttribute('aria-label',title.textContent);const container=this.document.createElement('div');dialog.append(close,title,container);state.shadow.append(dialog);state.dialog=dialog;
    new TypesetEditor(container,state.image,state.result.regions,(dataUrl,regions)=>{state.dataUrl=dataUrl;state.overlay.src=dataUrl;state.result.regions=regions;state.original=false;state.overlay.hidden=false;dialog.close();});dialog.showModal();
  }
  refresh(){
    for(const [image,state]of this.live){
      if(state.viewportOverlay){
        state.host.style.left='0px';state.host.style.top='0px';state.host.style.width=`${innerWidth}px`;state.host.style.height=`${innerHeight}px`;state.host.style.display='block';
        state.toolbar.style.top='14px';state.toolbar.style.bottom='auto';
        continue;
      }
      const isImg=image.tagName==='IMG';
      const curSrc=isImg?(image.currentSrc||image.src):state.src;
      if(!image.isConnected||(isImg&&curSrc&&state.src&&curSrc!==state.src)){this.remove(image);continue;}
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
