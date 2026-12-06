import {translationItem} from './translation-item.mjs';
// Complete items use onItem. Optional onPartial decodes compact text prefixes;
// neither is committed/cached until the full response succeeds.
export function translationStream(length,onItem,onPartial){
  let buffer='',cursor=0,start=-1,depth=0,string=false,escape=false,ready=false,ended=false;const emitted=new Set();
  return delta=>{
    if(ended)return;
    buffer+=delta;if(buffer.length>120000)return;
    if(!ready){const match=/"translations"\s*:\s*\[/.exec(buffer);if(!match)return;cursor=match.index+match[0].length;ready=true;}
    for(;cursor<buffer.length;cursor++){
      const c=buffer[cursor];
      if(string){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')string=false;continue;}
      if(c==='"'){string=true;continue;}
      if(c==='{'||c==='['){if(depth===0)start=cursor;depth++;}
      else if((c==='}'||c===']')&&depth>0){depth--;if(depth!==0)continue;
        try{const item=translationItem(JSON.parse(buffer.slice(start,cursor+1)),length);if(item&&!emitted.has(item.id)){emitted.add(item.id);onItem(item.id,{text:item.text,sourceLanguage:item.sourceLanguage});}}catch{}
      }else if(c===']'&&depth===0){ended=true;return;}
    }
    // Compact tuples put identity/language before the text. Decode only a valid
    // JSON string prefix; incomplete escapes and surrogate pairs stay buffered.
    if(onPartial&&start>=0&&depth===1&&string&&buffer[start]==='['){
      const prefix=/^\[\s*(\d+)\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*"/.exec(buffer.slice(start));
      if(!prefix)return;
      const id=Number(prefix[1]);if(id>=length||emitted.has(id))return;
      let tail=buffer.slice(start+prefix[0].length);
      tail=tail.replace(/\\u[\da-f]{0,3}$/i,'').replace(/(?<!\\)(?:\\\\)*\\$/,match=>match.slice(0,-1));
      try{
        let text=JSON.parse('"'+tail+'"');
        if(/[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);
        const item=translationItem([id,JSON.parse(prefix[2]),text],length);
        if(item&&item.text.length>=8)onPartial(id,{text:item.text,sourceLanguage:item.sourceLanguage,partial:true});
      }catch{} // Broken JSON never becomes a preview or a successful result.
    }
  };
}
