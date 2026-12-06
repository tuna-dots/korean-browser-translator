import {textOf} from './dom.mjs';
import {needsTranslation} from '../shared/policy.mjs';
import {targetName} from '../shared/target-language.mjs';
export const VIDEO_TITLES='ytd-watch-metadata h1 yt-formatted-string,ytd-video-primary-info-renderer h1 yt-formatted-string';
export class VideoTitles{
  constructor(document,view,translate,settings,notice){Object.assign(this,{document,view,translate,settings,notice});this.buttons=new Map();this.epoch=0;}
  scan(){
    if(!['www.youtube.com','m.youtube.com'].includes(this.document.location.hostname))return;
    for(const [el,button]of this.buttons)if(!el.isConnected||!button.isConnected){button.remove();this.buttons.delete(el);}
    for(const el of this.document.querySelectorAll(VIDEO_TITLES)){
      if(this.buttons.has(el))continue;
      const button=this.document.createElement('button');button.type='button';button.className='kbt-title-button';button.dataset.kbtOutput='title-button';button.textContent='번역';button.setAttribute('aria-label',`영상 제목을 ${targetName(this.settings().targetLanguage)}로 번역`);
      const run=async(retryToken)=>{
        if(button.disabled||!el.isConnected)return;
        if(this.view.isDone(el)){this.view.restore(el);el.after(button);button.textContent='번역';return;}
        const original=textOf(el);if(!needsTranslation(original,this.settings().targetLanguage))return;
        const epoch=this.epoch;button.disabled=true;button.textContent='번역 중…';
        try{const result=await this.translate(original,retryToken);if(epoch===this.epoch&&el.isConnected&&textOf(el)===original){const settings=this.settings();this.view.render(el,original,result.translations[0],settings.showOriginal,settings.fontSize,result.sourceLanguages?.[0],settings.targetLanguage);if(this.view.isDone(el)){el.before(button);button.textContent='원문';}}}
        catch(error){if(epoch===this.epoch)this.notice(error.message,async()=>{if(epoch!==this.epoch||!el.isConnected||textOf(el)!==original){this.notice('현재 영상 제목의 번역 버튼을 다시 눌러 주세요.');return;}await run(error.retryToken);if(epoch===this.epoch&&this.view.isDone(el))this.notice('영상 제목을 재번역했습니다.',undefined,undefined,true);},error);}
        finally{if(epoch===this.epoch){button.disabled=false;if(!this.view.isDone(el))button.textContent='번역';}}
      };
      button.onclick=()=>run();
      el.after(button);this.buttons.set(el,button);
    }
    for(const [el,button]of this.buttons){this.view.invalidate(el);const done=this.view.isDone(el),label=done?'원문':'번역';button.setAttribute('aria-label',`영상 제목을 ${targetName(this.settings().targetLanguage)}로 번역`);if(!button.disabled&&button.textContent!==label)button.textContent=label;if(done&&button.nextSibling!==el)el.before(button);else if(!done&&el.nextSibling!==button)el.after(button);button.hidden=!needsTranslation(textOf(el),this.settings().targetLanguage);}
  }
  reset(){this.epoch++;for(const button of this.buttons.values()){button.disabled=false;button.textContent='번역';}}
}
