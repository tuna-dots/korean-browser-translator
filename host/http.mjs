import { AppError } from '../shared/policy.mjs';
import {refusedErrorCodes} from './translation-format.mjs';
export async function checkedFetch(url, options = {}, fetcher = fetch) {
  let response;const signal=options.signal??AbortSignal.timeout(30000);
  try { response = await fetcher(url, { ...options, redirect: 'error', signal }); }
  catch (error) {
    if(signal.aborted&&signal.reason?.name==='TimeoutError')throw new AppError('request_timeout','번역 요청 시간이 초과되었습니다. 다시 시도해 주세요.');
    if (signal.aborted) throw new AppError('cancelled', '요청이 취소되었습니다.');
    throw new AppError('network_error', 'OpenAI 연결에 실패했습니다. 네트워크를 확인해 주세요.');
  }
  if (!response.ok) {
    let body = {}; try { body = await response.json(); } catch {}
    const raw = body.error?.code ?? body.error;
    const code = typeof raw === 'string' && /^[\w.-]{1,100}$/.test(raw) ? raw : `http_${response.status}`;
    const requestId = response.headers.get('x-request-id') ?? '';
    const error=apiError(code, response.status, requestId, body.error?.param);
    const after=response.headers.get('retry-after');
    if(after!==null)error.details.retryAfterMs=/^\d+(\.\d+)?$/.test(after)?Number(after)*1000:Math.max(0,Date.parse(after)-Date.now());
    throw error;
  }
  return response;
}
export function apiError(code, status = 0, requestId = '', param = '') {
  if(refusedErrorCodes.has(code)&&![401,429].includes(status))return new AppError('model_refused','모델이 이 묶음의 번역을 거부했습니다. 원문을 유지하고 다른 글은 계속 번역합니다.',{status,requestId:/^[\w-]{0,200}$/.test(requestId)?requestId:'',reason:code});
  if((status===400||status===0&&!code.includes('usage')&&code!=='invalid_token')&&typeof param==='string'&&(param==='reasoning'||param.startsWith('reasoning.')))return new AppError('reasoning_unsupported','이 모델 또는 계정 연결에서 선택한 추론 설정을 사용할 수 없습니다. 설정의 추론 강도를 모델 기본값으로 바꾸거나 다른 지원 강도를 선택해 주세요.',{status,requestId:/^[\w-]{0,200}$/.test(requestId)?requestId:'',param:param.slice(0,100)});
  let message = 'OpenAI 요청이 실패했습니다. 설정 화면에서 연결 상태를 확인해 주세요.';
  if (code.includes('usage_limit') || code.includes('usage_unavailable') || status === 429) message = '사용량 또는 요청 한도에 도달했습니다. 자동 번역을 중지했습니다. ChatGPT 사용량을 확인한 뒤 다시 시작해 주세요.';
  else if (status === 401 || ['invalid_grant', 'invalid_token'].includes(code)) message = '계정 연결을 갱신해야 합니다. 설정에서 다시 로그인해 주세요.';
  else if (code.includes('unsupported') || status === 400) message = '선택한 모델 또는 요청 기능을 지원하지 않습니다. 모델을 확인하거나 이미지 번역에서 로컬 OCR을 선택해 주세요.';
  else if (status === 403) message = '이 계정에서 구독 사용 권한 또는 선택 모델 접근을 허용하지 않습니다.';
  else if (code === 'model_not_found' || status === 404) message = '선택한 모델을 사용할 수 없습니다. 모델 목록을 새로고침해 주세요.';
  return new AppError(code, message, { status, requestId: /^[\w-]{0,200}$/.test(requestId) ? requestId : '', param: typeof param === 'string' ? param.slice(0,100) : '' });
}
export function shouldHalt(error) {
  if(error?.code==='model_refused')return false;
  return error instanceof AppError && (error.code.includes('usage_limit') || error.code.includes('usage_unavailable') || error.details.status === 429 || error.details.status === 401 || error.details.status === 403 || error.details.status === 404 || ['invalid_grant', 'invalid_token', 'model_missing', 'not_connected', 'plan_disabled', 'reasoning_unsupported'].includes(error.code));
}
export function transientDelay(error) {
  if(shouldHalt(error)||error?.code==='model_refused')return null;
  if(!['network_error','request_timeout','stream_interrupted'].includes(error?.code)&&![500,502,503,504].includes(error?.details?.status))return null;
  const delay=error.details?.retryAfterMs;
  if(delay!==undefined&&(!Number.isFinite(delay)||delay>10000))return null;
  return Math.max(750+Math.random()*250,delay??0);
}
