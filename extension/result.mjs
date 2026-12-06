import{rpc}from './rpc.mjs';
import{languageBadge}from './language-badge.mjs';
import{imageFrom,prepareImage,sliceImageTiles,mergeTileRegions,dedupeRegions}from './image-utils.mjs';
import{TypesetEditor,EDITOR_CSS}from './typeset-editor.mjs';
import{planAiCropRegions}from './typesetter.mjs';
import{requireTarget,targetName}from '../shared/target-language.mjs';
export {prepareImage} from './image-utils.mjs';
const $=id=>document.getElementById(id);let dataUrl='';let sourceImage=null;
function feedback(text,error=false,retry){const message=document.createElement('div');message.textContent=text;$('feedback').replaceChildren(message);$('feedback').classList.toggle('error',error);if(retry){const actions=document.createElement('div');actions.className='actions';const button=document.createElement('button');button.type='button';button.className='primary';button.textContent='재번역';button.onclick=async()=>{if(button.disabled)return;button.disabled=true;button.textContent='재번역 중…';try{await retry();}finally{button.disabled=false;button.textContent='재번역';}};actions.append(button);$('feedback').append(actions);}}
const editorStyle=document.createElement('style');editorStyle.textContent=EDITOR_CSS;document.head.append(editorStyle);
async function show(value){const target=value.targetLanguage??settings.settings?.targetLanguage??'ko';if(value.regions)for(const region of value.regions)requireTarget(region.original,region.translation,target);requireTarget(value.original??'',value.translation??'',target);if(!$('image-input').hidden)$('title').textContent=`이미지 속 글자, ${targetName(target)}로.`;$('result').hidden=false;$('translation').lang=target;$('translation').dir='auto';$('translation').textContent=value.translation||'인식된 글자가 없습니다.';$('language').replaceChildren(languageBadge(document,value.sourceLanguage));$('original').textContent=value.original??'';$('typeset-result').hidden=!value.regions?.length;
  if(value.regions?.length){const image=sourceImage??await imageFrom(dataUrl);new TypesetEditor($('typeset-editor'),image,value.regions,(url)=>{$('preview').src=url;feedback('보정한 식질 이미지를 미리보기에 적용했습니다. PNG 저장으로 보관하세요.');});}
}
function preview(url,image=null){dataUrl=url;sourceImage=image;$('preview').src=url;$('preview').hidden=false;$('translate').disabled=false;}
$('file').onchange=async()=>{const file=$('file').files[0];if(!file)return;try{if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)||file.size>20*1024*1024)throw new Error('지원되는 이미지 형식과 20MB 크기 제한을 확인해 주세요.');const url=URL.createObjectURL(file);try{const loaded=await imageFrom(url);const fullCanvas=document.createElement('canvas');fullCanvas.width=loaded.naturalWidth||loaded.width;fullCanvas.height=loaded.naturalHeight||loaded.height;fullCanvas.getContext('2d').drawImage(loaded,0,0);const fullImage=await imageFrom(fullCanvas.toDataURL('image/png'));preview(prepareImage(fullImage,null,null,document,{quality:settings.settings?.imageQuality??'balanced'}),fullImage);}finally{URL.revokeObjectURL(url);}feedback('미리보기 이미지 영역을 확인한 뒤 번역하세요.');}catch(e){dataUrl='';sourceImage=null;$('translate').disabled=true;feedback(e.message,true);}};
let activeResultStreamId='';let resultStageText='이미지 인식·번역 중…';let resultStartAt=0;let resultTimer=null;
function formatElapsed(ms){const s=Math.max(0,Math.floor(ms/1000));return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
function startResultTicker(label){resultStageText=label;if(!resultStartAt)resultStartAt=Date.now();feedback(`${resultStageText} (${formatElapsed(Date.now()-resultStartAt)})`);if(!resultTimer)resultTimer=setInterval(()=>feedback(`${resultStageText} (${formatElapsed(Date.now()-resultStartAt)})`),1000);}
function stopResultTicker(){clearInterval(resultTimer);resultTimer=null;resultStartAt=0;activeResultStreamId='';}
chrome.runtime.onMessage?.addListener((message,sender)=>{
  if(sender.id!==chrome.runtime.id||message?.type!=='TRANSLATION_PROGRESS'||!activeResultStreamId||message.streamId!==activeResultStreamId)return;
  const labels={queued:'번역 대기열에서 순서를 기다리는 중…',sent:'AI 모델에 이미지를 전송해 분석 중…',receiving:'AI가 글자 위치와 번역을 생성하는 중…',progress:'AI가 번역 결과를 스트리밍하는 중…',retry:'응답 형식을 확인해 재요청하는 중…'};
  if(labels[message.phase])startResultTicker(labels[message.phase]);
});
async function translateImage(retryToken){if(!dataUrl||$('translate').disabled)return;const original=dataUrl;$('translate').disabled=true;$('translate').classList.add('busy');resultStartAt=Date.now();startResultTicker('이미지 준비 및 번역 요청 중…');try{
  const img=sourceImage??await imageFrom(dataUrl);
  const useRuler=$('typeset').checked&&$('mode').value!=='ocr';
  const tiles=retryToken||!$('typeset').checked?[{x:0,y:0,w:img.naturalWidth||img.width,h:img.naturalHeight||img.height,dataUrl:useRuler?prepareImage(img,null,null,document,{quality:settings.settings?.imageQuality??'balanced',ruler:true}):dataUrl}]:sliceImageTiles(img,{enabled:settings.settings?.imageTiling!==false,quality:settings.settings?.imageQuality??'balanced',ruler:useRuler,document});
  let result;
  if(tiles.length===1){
    const streamId=crypto.randomUUID();activeResultStreamId=streamId;
    startResultTicker('AI 모델에 이미지를 전송해 분석 중…');
    result=await rpc(retryToken?'RETRY_TRANSLATION':'RESULT_IMAGE',retryToken?{retryToken,streamId}:{dataUrl:tiles[0].dataUrl,mode:$('mode').value,typeset:$('typeset').checked,streamId});
  }else{
    const tileResults=[];
    for(let i=0;i<tiles.length;i++){
      const streamId=crypto.randomUUID();activeResultStreamId=streamId;
      startResultTicker(`긴 이미지 분할 번역 중… (${i+1}/${tiles.length} 조각)`);
      const part=await rpc('RESULT_IMAGE',{dataUrl:tiles[i].dataUrl,mode:$('mode').value,typeset:true,streamId});
      tileResults.push({tile:tiles[i],result:part});
    }
    result=mergeTileRegions(tileResults,img.naturalWidth||img.width,img.naturalHeight||img.height);
  }
  if(result.regions?.length>1)result.regions=dedupeRegions(result.regions);
  const editMode=settings.settings?.imageEditMode??'canvas';
  const styleMode=(editMode==='hybrid_styled'||editMode==='all_ai_styled')?'styled_text':'clean_plate';
  if($('typeset').checked&&result.regions?.length&&['hybrid','hybrid_styled','all_ai','all_ai_styled'].includes(editMode)){
    const crops=planAiCropRegions(document,img,result.regions,editMode);
    if(crops.length){
      let done=0;
      for(let i=0;i<crops.length;i+=2){
        await Promise.all(crops.slice(i,i+2).map(async crop=>{
          startResultTicker(`${styleMode==='styled_text'?'AI 특수폰트 식질':'AI 배경 복원'} 중… (${done+1}/${crops.length})`);
          try{
            const edited=await rpc('RESULT_IMAGE_EDIT',{dataUrl:crop.dataUrl,original:crop.region.original,translation:crop.region.translation,targetLanguage:result.targetLanguage??'ko',styleMode});
            if(edited?.dataUrl){crop.region.aiPatchImage=await imageFrom(edited.dataUrl);crop.region.aiCropBox=crop.cropBox;crop.region.aiPatchSubRect=crop.patchSubRect;crop.region.aiPatchMode=styleMode;}
          }catch{}
          finally{done++;}
        }));
      }
    }
  }
  stopResultTicker();
  await show(result);
  feedback($('typeset').checked?'이미지 번역·식질을 완료했습니다. 아래에서 보정하고 PNG로 저장할 수 있습니다.':'이미지 번역을 완료했습니다.');
}catch(e){stopResultTicker();feedback(e.message,true,()=>{if(dataUrl!==original){feedback('이미지가 변경되었습니다. 이 이미지 번역을 눌러 주세요.');return;}return translateImage(e.retryToken);});}finally{stopResultTicker();$('translate').disabled=false;$('translate').classList.remove('busy');}}
$('translate').onclick=()=>translateImage();
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('translation').textContent);feedback('번역문을 복사했습니다.');}catch{feedback('복사할 수 없습니다. 번역문을 직접 선택해 주세요.',true);}};
const settings=await chrome.storage.local.get('settings');$('mode').value=settings.settings?.imageMode??'vision';$('translation').style.fontSize=`${settings.settings?.fontSize??16}px`;
$('title').textContent=`이미지 속 글자, ${targetName(settings.settings?.targetLanguage)}로.`;
const key=new URLSearchParams(location.search).get('key');
if(key){const value=await rpc('RESULT_DATA',{key});if(value.error)feedback(value.error,true);else if(value.screenshot){try{const loaded=await imageFrom(value.screenshot);preview(prepareImage(loaded,value.rect,value.viewport,document,{quality:settings.settings?.imageQuality??'balanced'}));feedback('화면에서 가져온 이미지 영역입니다. 확인 후 번역하세요.');}catch(e){feedback(e.message,true);}}else if(value.translation!==undefined){$('title').textContent='선택 텍스트 번역';$('image-input').hidden=true;await show(value).catch(e=>feedback(e.message,true));}}
