const activityListeners=new Set();
export function observeTranslationActivity(listener){activityListeners.add(listener);return()=>activityListeners.delete(listener);}
function emit(event){for(const listener of activityListeners){try{listener(event);}catch{}}}
const translations=new Set(['AUTO_TRANSLATE','TEXT_TRANSLATE','TITLE_TRANSLATE','RETRY_TRANSLATION','IMAGE_TRANSLATE']);
export async function rpc(type, payload = {}) {
  const tracked=translations.has(type);
  const id=tracked?(payload.streamId??crypto.randomUUID()):undefined;
  if(tracked){payload={...payload,streamId:id};emit({type:'start',id});}
  if(type==='CANCEL_TRANSLATION')emit({type:'cancel',id:payload.streamId});
  try {
  const response = await chrome.runtime.sendMessage({type,...payload});
  if(!response?.ok) {const value=response?.error??{},error=new Error(value.message??'번역기 연결에 실패했습니다.');error.code=value.code??'connection_error';for(const key of ['retryToken','partialTranslations','failedIndices','sourcePreview','retryAfterMs'])if(value[key]!==undefined)error[key]=value[key];throw error;}
  if(tracked)emit({type:'finish',id});
  return response.result;
  }catch(error){if(tracked)emit({type:error.code==='cancelled'?'cancel':'error',id});throw error;}
}
