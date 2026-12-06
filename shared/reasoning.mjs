import {AppError} from './policy.mjs';
export const REASONING_LABELS=Object.freeze({default:'모델 기본값 · 기존 동작 유지',none:'추론 끄기 · 속도 우선',low:'낮음',medium:'보통',high:'높음',xhigh:'매우 높음',max:'최대'});
const levels=Object.freeze(['none','low','medium','high','xhigh','max']);
const reasoningOnly=Object.freeze(['low','medium','high','xhigh','max']);
// Only expose capabilities documented for these exact model IDs. Unverified
// models retain omission of the parameter, rather than guessed capabilities.
// Sources: https://developers.openai.com/api/docs/models/{model-id}
const supported=new Map([
  ['gpt-6-luna',levels],['gpt-6-sol',levels],
  ['gpt-6-astra',reasoningOnly],['gpt-6.1-sol',reasoningOnly],
  ['gpt-5.6-luna',levels],['gpt-5.6-terra',levels],['gpt-5.6-sol',levels],['gpt-5.6',levels]
]);
export function reasoningEfforts(model){return ['default',...(supported.get(model)??[])];}
export function validateReasoning(model,effort='default'){
  if(!reasoningEfforts(model).includes(effort))throw new AppError('reasoning_unsupported','선택한 모델에서 이 추론 강도를 지원하지 않습니다. 설정에서 모델 기본값 또는 지원하는 강도를 선택해 주세요.');
  return effort;
}
