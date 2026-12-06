import {AppError} from './policy.mjs';
import {isStandaloneNickname,readableText} from './non-prose.mjs';
export {readableText} from './non-prose.mjs';

export const TARGET_LANGUAGES=Object.freeze({ko:'한국어',en:'영어',ja:'일본어','zh-Hans':'중국어 간체','zh-Hant':'중국어 번체',es:'스페인어',fr:'프랑스어',de:'독일어',pt:'포르투갈어',it:'이탈리아어',ru:'러시아어',vi:'베트남어',th:'태국어',id:'인도네시아어',ar:'아랍어',hi:'힌디어'});
export const targetName=code=>TARGET_LANGUAGES[code??'ko']??TARGET_LANGUAGES.ko;
const scripts={ko:/\p{Script=Hangul}/u,ja:/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,'zh-Hans':/\p{Script=Han}/u,'zh-Hant':/\p{Script=Han}/u,ru:/\p{Script=Cyrillic}/u,th:/\p{Script=Thai}/u,ar:/\p{Script=Arabic}/u,hi:/\p{Script=Devanagari}/u};
function preservedToken(original,translation){
  const source=readableText(original).trim(),result=readableText(translation).trim();
  if(source!==result)return false;
  // Only recognizable identifiers/acronyms. Ordinary short sentences and names
  // are not broadly exempted from the target-language check.
  return /^(?:AI|API|USB|CPU|GPU|GPT|SNS|URL|HTML|CSS|SQL|VR|AR|PC|OpenAI|ChatGPT)$/i.test(source)
    ||/^(?=.{1,32}$)(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d._+\/-]+$/.test(source);
}
export function targetMatches(source,target='ko'){
  if(typeof source!=='string')return false;
  if(target.startsWith('zh-'))return source.toLowerCase().startsWith(target.toLowerCase());
  return source.split('-')[0]===target;
}
// Script checks catch clear mismatches (e.g. Chinese instead of Korean). They
// cannot distinguish languages sharing an alphabet, or all Chinese variants.
export function targetMissing(original,translation,target='ko'){
  if(isStandaloneNickname(original))return false;
  if(!/\p{Letter}/u.test(readableText(original)))return false;
  if(preservedToken(original,translation))return false;
  if(/^(?:lol|lmao|rofl|www+|ｗｗ+|草)[!?.\s]*$/iu.test(original.trim())&&!/\p{Letter}/u.test(translation)&&/\p{Extended_Pictographic}/u.test(translation))return false;
  const letters=[...readableText(translation)].filter(char=>/\p{Letter}/u.test(char)&&!/[\p{Script=Common}\p{Script=Inherited}]/u.test(char));
  const script=scripts[target]??/\p{Script=Latin}/u;
  const matched=letters.filter(char=>script.test(char)).length;
  if(!matched)return true;
  // Latin names and acronyms may be preserved in otherwise non-Latin prose.
  const foreign=letters.filter(char=>!script.test(char)&&!(scripts[target]&&/\p{Script=Latin}/u.test(char))).length;
  return foreign>matched;
}
export function requireTarget(original,translation,target='ko'){
  if(targetMissing(original,translation,target))throw new AppError('target_language',`${targetName(target)} 번역을 받지 못했습니다. 다른 언어의 결과를 표시하지 않았습니다. 다시 번역해 주세요.`);
}
export function targetInstruction(target='ko',strict=false){
  const names={ko:'Korean',en:'English',ja:'Japanese','zh-Hans':'Simplified Chinese','zh-Hant':'Traditional Chinese',es:'Spanish',fr:'French',de:'German',pt:'Portuguese',it:'Italian',ru:'Russian',vi:'Vietnamese',th:'Thai',id:'Indonesian',ar:'Arabic',hi:'Hindi'};
  return `The ONLY output language is ${names[target]??'Korean'} (${target}). Every translation must use this target language regardless of source_language. `+(target==='ko'?'Every translated text MUST contain Hangul Korean for readable words/sentences. Standalone technical identifiers, acronyms, URLs, handles, hashtags and emoji may remain unchanged; do not invent Korean words just to label them. ':'')+(strict?'The previous result used the wrong language. Translate again into the specified target. Transliterate readable standalone names when needed; do not copy untranslated source prose. ':'');
}
