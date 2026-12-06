import {sourceLanguage} from '../shared/languages.mjs';

// Compact wire format: [id, original-language, translation]. Accept the previous
// object format as well, since models may still produce it.
export function translationItem(value,length){
  if(Array.isArray(value)){
    if(value.length!==3||typeof value[1]!=='string')return null;
    value={id:value[0],source_language:value[1],text:value[2]};
  }
  if(!value||typeof value!=='object'||!Number.isInteger(value.id)||value.id<0||value.id>=length||typeof value.text!=='string'||!value.text.trim()||value.text.length>20000)return null;
  return{id:value.id,text:value.text.trim(),sourceLanguage:sourceLanguage(value.source_language)};
}
