import {normalizeDomains} from './auto-sites.mjs';
import {isStandaloneNickname,readableText} from './non-prose.mjs';
import {TARGET_LANGUAGES} from './target-language.mjs';
import {PROVIDER_IDS,CLI_PRESETS,normalizeEndpoint} from './providers.mjs';
export const VERSION = '1.4.3';
export const HOST = 'com.local.korean_translator';
export const DEFAULTS = Object.freeze({
  enabled: true, youtube: true, x: true, autoExpandText: false, autoExpandReplies: false, autoDomains: [], targetLanguage: 'ko',
  provider: 'chatgpt_oauth', model: '', providerModels: {},
  localEndpoint: 'http://127.0.0.1:11434/v1',
  cliPreset: 'codex', cliCommand: '', cliArgs: '',
  reasoningEffort: 'default',
  batchSize: 12, requestsPerMinute: 12, maxQueue: 120, maxConcurrent: 2,
  requestsPerMinuteUnlimited: false, batchSizeUnlimited: false, maxQueueUnlimited: false, maxConcurrentUnlimited: false,
  imageMode: 'vision', imageTiling: true, imageQuality: 'balanced', imageProvider: 'same', imageModel: '', imageSplitTranslate: false, localInpaintEnabled: false, localInpaintEndpoint: 'http://127.0.0.1:18180', imageEditMode: 'canvas', imageEditProvider: 'auto', imageEditModel: '', ocrLanguage: '', showOriginal: true, style: 'default', fontSize: 16
});
export const LIMITS = Object.freeze({ text: 6000, batch: 24, input: 16000, imageBytes: 3 * 1024 * 1024, output: 120000 });
export const COMPOSER_GUIDANCE_LIMIT = 600;
export function requestLimits(settings){
  return {
    requestsPerMinute:settings.requestsPerMinuteUnlimited?Infinity:settings.requestsPerMinute??DEFAULTS.requestsPerMinute,
    maxConcurrent:settings.maxConcurrentUnlimited?Infinity:settings.maxConcurrent??DEFAULTS.maxConcurrent,
    maxQueue:settings.maxQueueUnlimited?Infinity:settings.maxQueue??DEFAULTS.maxQueue,
    batchSize:settings.batchSizeUnlimited?LIMITS.batch:Math.min(settings.batchSize??DEFAULTS.batchSize,LIMITS.batch)
  };
}
export class AppError extends Error {
  constructor(code, message, details = {}) { super(message); this.code = code; this.details = details; }
}
export function publicError(error) {
  if (error instanceof AppError) return { code: error.code, message: error.message, ...error.details };
  return { code: 'internal_error', message: '처리 중 오류가 발생했습니다. 연결 상태를 확인해 주세요.' };
}
export function normalizeText(text) { return text.replace(/\s+/gu, ' ').trim(); }
export function needsTranslation(text,target='ko') {
  if (typeof text !== 'string') return false;
  if (isStandaloneNickname(text)) return false;
  let stripped = readableText(text).trim();
  if(target!=='ko'){
    if(!/\p{Letter}/u.test(stripped))return false;
    return true;
  }
  const hangul = [...stripped].filter(c=>/\p{Script=Hangul}/u.test(c));
  // Annotation labels are not foreign prose. Keep any actual words after the label.
  if(hangul.length)stripped=stripped.replace(/\b(?:ex|e\.g|i\.e|etc|p\.?s)\.?(?=\s|[():：,.;!?]|$)/giu,'');
  const foreign = [...stripped].filter(c=>/\p{Letter}/u.test(c)&&!/[\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]/u.test(c));
  if(!foreign.length)return false;
  // A Korean sentence may contain a couple of English terms or product names.
  // Foreign-only text and substantive mixed-language phrases remain eligible.
  if(hangul.length&&foreign.every(c=>/\p{Script=Latin}/u.test(c))){
    const words=stripped.match(/\p{Script=Latin}[\p{Script=Latin}\p{Mark}\p{Number}'’\-]*/gu)??[];
    if(words.length<=2&&foreign.length<=30)return false;
  }
  return true;
}
export function validateTexts(texts) {
  if (!Array.isArray(texts) || !texts.length || texts.length > LIMITS.batch) throw new AppError('invalid_input', '번역 묶음 크기가 올바르지 않습니다.');
  let total = 0;
  for (const text of texts) {
    if (typeof text !== 'string' || text.length > LIMITS.text || !text.trim()) throw new AppError('invalid_input', '텍스트는 항목당 6,000자까지 번역할 수 있습니다.');
    total += text.length;
  }
  if (total > LIMITS.input) throw new AppError('input_limit', '한 번에 16,000자까지 번역할 수 있습니다.');
  return texts;
}
export function validateComposerRevision(guidance='',previousTranslations){
  if(typeof guidance!=='string'||guidance.length>COMPOSER_GUIDANCE_LIMIT)throw new AppError('invalid_input','수정 요청은 600자까지 입력할 수 있습니다.');
  const direction=guidance.trim();
  if(!direction)return {};
  if(previousTranslations!==undefined){
    if(!Array.isArray(previousTranslations)||previousTranslations.length!==3
      ||previousTranslations.some(text=>typeof text!=='string'||!text.trim()||text.length>LIMITS.text)){
      throw new AppError('invalid_input','이전 번역을 확인할 수 없습니다. 번역창을 다시 열어 주세요.');
    }
    return {guidance:direction,previousTranslations};
  }
  return {guidance:direction};
}
export function validateSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('invalid_settings', '설정 값이 올바르지 않습니다.');
  const out = {};
  if('targetLanguage' in value){if(typeof value.targetLanguage!=='string'||!Object.hasOwn(TARGET_LANGUAGES,value.targetLanguage))throw new AppError('invalid_settings','출력 언어 설정이 올바르지 않습니다.');out.targetLanguage=value.targetLanguage;}
  if('autoDomains' in value)out.autoDomains=normalizeDomains(value.autoDomains);
  if ('provider' in value) {
    if (typeof value.provider !== 'string' || !PROVIDER_IDS.includes(value.provider)) throw new AppError('invalid_settings', '지원하지 않는 번역 공급자입니다.');
    out.provider = value.provider;
  }
  if ('providerModels' in value) {
    if (!value.providerModels || typeof value.providerModels !== 'object' || Array.isArray(value.providerModels)) throw new AppError('invalid_settings', '공급자별 모델 설정이 올바르지 않습니다.');
    const models = {};
    for (const [key, slug] of Object.entries(value.providerModels)) {
      if (!PROVIDER_IDS.includes(key) || typeof slug !== 'string' || slug.length > 150) throw new AppError('invalid_settings', '공급자별 모델 ID가 올바르지 않습니다.');
      models[key] = slug.trim();
    }
    out.providerModels = models;
  }
  if ('localEndpoint' in value) {
    out.localEndpoint = normalizeEndpoint(value.localEndpoint);
  }
  if ('cliPreset' in value) {
    if (typeof value.cliPreset !== 'string' || !Object.hasOwn(CLI_PRESETS, value.cliPreset)) throw new AppError('invalid_settings', 'CLI 프리셋 설정이 올바르지 않습니다.');
    out.cliPreset = value.cliPreset;
  }
  if ('cliCommand' in value) {
    if (typeof value.cliCommand !== 'string' || value.cliCommand.length > 260 || /[\r\n\0]/.test(value.cliCommand)) throw new AppError('invalid_settings', 'CLI 명령 경로가 올바르지 않습니다.');
    out.cliCommand = value.cliCommand.trim();
  }
  if ('cliArgs' in value) {
    if (typeof value.cliArgs !== 'string' || value.cliArgs.length > 400 || /[\r\n\0]/.test(value.cliArgs)) throw new AppError('invalid_settings', 'CLI 추가 인자가 올바르지 않습니다.');
    out.cliArgs = value.cliArgs.trim();
  }
  if ('reasoningEffort' in value) {
    if (!['default','none','low','medium','high','xhigh','max'].includes(value.reasoningEffort)) throw new AppError('invalid_settings', '추론 강도 설정이 올바르지 않습니다.');
    out.reasoningEffort=value.reasoningEffort;
  }
  if ('style' in value) {
    if (!['default','faithful','community'].includes(value.style)) throw new AppError('invalid_settings', '문체 설정이 올바르지 않습니다.');
    out.style = value.style;
  }
  for (const key of ['enabled', 'youtube', 'x', 'autoExpandText', 'autoExpandReplies', 'showOriginal', 'imageTiling', 'imageSplitTranslate', 'localInpaintEnabled', 'requestsPerMinuteUnlimited','batchSizeUnlimited','maxQueueUnlimited','maxConcurrentUnlimited']) if (key in value) {
    if (typeof value[key] !== 'boolean') throw new AppError('invalid_settings', '설정 값이 올바르지 않습니다.');
    out[key] = value[key];
  }
  for (const [key, min, max] of [['batchSize', 1, 24], ['requestsPerMinute', 1, 30], ['maxQueue', 12, 300], ['maxConcurrent', 1, 4], ['fontSize', 12, 28]]) if (key in value) {
    if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new AppError('invalid_settings', `${key} 값이 범위를 벗어났습니다.`);
    out[key] = value[key];
  }
  if ('model' in value) {
    if (typeof value.model !== 'string' || value.model.length > 150) throw new AppError('invalid_settings', '모델 ID가 올바르지 않습니다.');
    out.model = value.model.trim();
  }
  if ('imageMode' in value) {
    if (!['vision', 'ocr'].includes(value.imageMode)) throw new AppError('invalid_settings', '이미지 처리 방식이 올바르지 않습니다.');
    out.imageMode = value.imageMode;
  }
  if ('imageQuality' in value) {
    if (!['fast', 'balanced', 'high'].includes(value.imageQuality)) throw new AppError('invalid_settings', '이미지 화질 설정이 올바르지 않습니다.');
    out.imageQuality = value.imageQuality;
  }
  if ('imageProvider' in value) {
    if (typeof value.imageProvider !== 'string' || (value.imageProvider !== 'same' && !PROVIDER_IDS.includes(value.imageProvider))) throw new AppError('invalid_settings', '이미지 인식 공급자 설정이 올바르지 않습니다.');
    out.imageProvider = value.imageProvider;
  }
  if ('imageModel' in value) {
    if (typeof value.imageModel !== 'string' || value.imageModel.length > 150) throw new AppError('invalid_settings', '이미지 인식 모델 ID가 올바르지 않습니다.');
    out.imageModel = value.imageModel.trim();
  }
  if ('localInpaintEndpoint' in value) {
    const ep = String(value.localInpaintEndpoint ?? '').trim().replace(/\/+$/, '');
    if (ep && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(ep)) {
      throw new AppError('invalid_settings', '로컬 배경 복원 서버 주소는 127.0.0.1 또는 localhost만 허용됩니다.');
    }
    out.localInpaintEndpoint = ep || 'http://127.0.0.1:18180';
  }
  if ('imageEditMode' in value) {
    if (!['canvas', 'hybrid', 'hybrid_styled', 'all_ai', 'all_ai_styled'].includes(value.imageEditMode)) throw new AppError('invalid_settings', '이미지 식질 방식 설정이 올바르지 않습니다.');
    out.imageEditMode = value.imageEditMode;
  }
  if ('imageEditProvider' in value) {
    if (!['auto', 'openai_api', 'gemini_api'].includes(value.imageEditProvider)) throw new AppError('invalid_settings', '이미지 편집 API 공급자 설정이 올바르지 않습니다.');
    out.imageEditProvider = value.imageEditProvider;
  }
  if ('imageEditModel' in value) {
    if (typeof value.imageEditModel !== 'string' || value.imageEditModel.length > 150) throw new AppError('invalid_settings', '이미지 편집 모델 ID가 올바르지 않습니다.');
    out.imageEditModel = value.imageEditModel.trim();
  }
  if ('ocrLanguage' in value) {
    if (typeof value.ocrLanguage !== 'string' || value.ocrLanguage.length > 40) throw new AppError('invalid_settings', 'OCR 언어가 올바르지 않습니다.');
    out.ocrLanguage = value.ocrLanguage;
  }
  return out;
}
