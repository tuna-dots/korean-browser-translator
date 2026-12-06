import { Vault } from './vault.mjs';
import { Auth } from './auth.mjs';
import { Scheduler } from './scheduler.mjs';
import { TranslationAPI } from './api.mjs';
import { runPowerShell } from './windows.mjs';
import { localOCR } from './ocr.mjs';
import { AppError, VERSION, validateSettings, LIMITS } from '../shared/policy.mjs';
import {validateRegions} from '../shared/regions.mjs';
import {validateReasoning} from '../shared/reasoning.mjs';
import {providerInfo,isCompatibleProviderModel} from '../shared/providers.mjs';
import {detectInstalledClis} from './providers.mjs';
export class Service {
  constructor(folder, notify = () => {}, deps = {}) {
    this.vault = deps.vault ?? new Vault(folder); this.folder=folder; this.notify=notify;
    this.auth = new Auth(this.vault,{...deps,notify:event=>{ this.api.clear(); this.notify(event); }});
    this.persistTail=Promise.resolve();this.initDone=false;this.translations=new Map();
    this.scheduler = new Scheduler({}, { notify: status => {this.notify({type:'queue',status});if(this.initDone)this.rememberStop(status).catch(()=>this.notify({type:'error',error:{code:'storage_error',message:'일시 정지 상태를 저장할 수 없습니다.'}}));} });
    this.api = new TranslationAPI(this.vault,this.auth,this.scheduler,deps.fetcher,deps.cliRunner);
  }
  async init() {
    const state=await this.vault.load();
    if(state.stop)this.stopKey=JSON.stringify({paused:state.stop.paused,reason:state.stop.reason??null});
    const settings=await this.vault.settings();this.scheduler.configure(settings);
    const provider=settings.provider??'chatgpt_oauth';
    const hasCreds=provider==='chatgpt_oauth'?Boolean(state.active&&settings.model):provider==='cli'?Boolean(settings.cliPreset!=='custom'||settings.cliCommand?.trim()):Boolean(settings.model);
    if(!settings.enabled||state.stop?.paused||!hasCreds)this.scheduler.pause(state.stop?.reason??null);
    this.initDone=true;await this.rememberStop(this.scheduler.status());
  }
  async rememberStop(status){
    const stop={paused:status.paused,reason:status.haltReason};const key=JSON.stringify(stop);if(key===this.stopKey)return;this.stopKey=key;
    const work=this.persistTail.catch(()=>{}).then(async()=>{const state=await this.vault.load();state.stop=stop;await this.vault.save();});this.persistTail=work;await work;
  }
  async status() { return {...await this.vault.snapshot(),version:VERSION,loginPending:!!this.auth.pending,queue:this.scheduler.status()}; }
  async dispatch(message) {
    if(!message || typeof message!=='object' || typeof message.action!=='string') throw new AppError('invalid_message','메시지 형식이 올바르지 않습니다.');
    switch(message.action) {
      case 'ping': return {version:VERSION};
      case 'status': return this.status();
      case 'models': return {models:await this.api.models(message.refresh===true,null,typeof message.provider==='string'?message.provider:'',message.includeImageModels===true)};
      case 'login': this.scheduler.pause(); return this.auth.start(typeof message.accountId==='string'?message.accountId:'');
      case 'cancelLogin': return this.auth.cancel();
      case 'switchAccount': {
        this.auth.cancel(); this.scheduler.pause(); const state=await this.vault.load();
        if(!state.accounts.some(a=>a.id===message.accountId)) throw new AppError('unknown_account','계정을 찾을 수 없습니다.');
        state.active=message.accountId; state.settings.model='';state.settings.reasoningEffort='default'; this.api.clear(); await this.vault.save(); return this.status();
      }
      case 'logout': this.auth.cancel(); this.scheduler.pause(); this.api.clear(); return this.auth.logout(message.accountId);
      case 'setProviderKey': {
        this.scheduler.pause();
        await this.vault.setProviderKey(message.provider, message.apiKey ?? '');
        this.api.clear();
        return this.status();
      }
      case 'detectCli': return { clis: await detectInstalledClis() };
      case 'settings': {
        const update=validateSettings(message.settings); const state=await this.vault.load();
        const prevProvider=state.settings.provider??'chatgpt_oauth';
        const nextProvider=update.provider??prevProvider;
        const nextModel=update.model??state.settings.model;
        const info=providerInfo(nextProvider);
        if(info.supportsReasoning){
          const targetEffort=update.reasoningEffort??state.settings.reasoningEffort??'default';
          if(nextProvider!==prevProvider&&update.reasoningEffort===undefined){
            try{validateReasoning(nextModel,targetEffort);}
            catch{update.reasoningEffort='default';}
          }else{
            validateReasoning(nextModel,targetEffort);
          }
        }
        else if(update.reasoningEffort&&update.reasoningEffort!=='default')update.reasoningEffort='default';
        if(nextProvider==='chatgpt_oauth'&&update.model&&!(await this.api.models()).some(m=>m.slug===update.model)) throw new AppError('model_missing','선택한 모델을 현재 계정에서 사용할 수 없습니다.');
        const providerChanged=nextProvider!==prevProvider||(update.localEndpoint!==undefined&&update.localEndpoint!==state.settings.localEndpoint)||(update.cliPreset!==undefined&&update.cliPreset!==state.settings.cliPreset)||(update.cliCommand!==undefined&&update.cliCommand!==state.settings.cliCommand)||(update.cliArgs!==undefined&&update.cliArgs!==state.settings.cliArgs);
        if(providerChanged||(update.model!==undefined && update.model!==state.settings.model) || (update.style!==undefined && update.style!==state.settings.style) || (update.reasoningEffort!==undefined && update.reasoningEffort!==(state.settings.reasoningEffort??'default')) || (update.targetLanguage!==undefined && update.targetLanguage!==(state.settings.targetLanguage??'ko'))) {this.scheduler.pause();this.api.clear();}
        const nextModels={...(state.settings.providerModels??{}),...(update.providerModels??{})};
        if(update.model!==undefined)nextModels[nextProvider]=update.model;
        for(const [pKey,pModel]of Object.entries(nextModels)){
          if(pModel&&!isCompatibleProviderModel(pKey,pModel))delete nextModels[pKey];
        }
        Object.assign(state.settings,update,{providerModels:nextModels}); await this.vault.save(); this.scheduler.configure(await this.vault.settings());
        if(update.enabled===false) this.scheduler.pause();
        else if(update.enabled===true) { await this.api.context(); this.scheduler.resume(); }
        return this.status();
      }
      case 'pause': this.scheduler.pause(); return this.status();
      case 'resume': await this.api.context(); this.scheduler.resume(); return this.status();
      case 'cancelTranslation': {this.translations.get(message.streamId)?.abort();return{cancelled:true};}
      case 'translate': {
        const streamId=typeof message.streamId==='string'&&/^[a-z0-9-]{1,80}$/i.test(message.streamId)?message.streamId:null;
        const controller=new AbortController();if(streamId)this.translations.set(streamId,controller);
        try{return await this.api.translate(message.texts,{signal:controller.signal,recovery:message.recovery,forceTarget:message.recovery==='target',onActivity:phase=>{if(streamId&&!controller.signal.aborted)this.notify({type:'translation_progress',streamId,phase});},onProgress:(id,item)=>{if(streamId&&!controller.signal.aborted)this.notify({type:'translation_progress',streamId,item:{id,...item}});}});}
        finally{if(streamId&&this.translations.get(streamId)===controller)this.translations.delete(streamId);}
      }
      case 'translateComposer': return this.api.translateComposer(message.text,message.target,message);
      case 'image': {const result=await this.api.image(message.dataUrl,message.typeset===true,phase=>{if(message.streamId)this.notify({type:'translation_progress',streamId:message.streamId,phase});});this.notify({type:'capabilities'});return result;}
      case 'editImageRegion': return this.api.editImageRegion({dataUrl:message.dataUrl,original:message.original,translation:message.translation,targetLanguage:message.targetLanguage,styleMode:message.styleMode});
      case 'localInpaintStatus': return this.api.localInpaintStatus();
      case 'localInpaint': return this.api.localInpaint({dataUrl:message.dataUrl,boxFrac:message.boxFrac});
      case 'ocrLanguages': return runPowerShell('ocr.ps1',{operation:'languages'});
      case 'ocr': {
        const onActivity=phase=>{if(message.streamId)this.notify({type:'translation_progress',streamId:message.streamId,phase});};onActivity('queued');
        if(this.scheduler.paused) throw new AppError('paused','번역이 일시 정지되어 있습니다.');
        if(this.ocrBusy) throw new AppError('ocr_busy','진행 중인 OCR 작업이 끝난 뒤 다시 시도해 주세요.');
        this.ocrBusy=true;
        try {
          const settings=await this.vault.settings(); const recognized=await localOCR(message.dataUrl,settings.ocrLanguage,this.folder);
          if(!recognized.text.trim()) return {original:'',translation:'',mode:'ocr',language:recognized.language,targetLanguage:settings.targetLanguage??'ko'};
          const lines=[]; let remaining=recognized.text;
          if(remaining.length>LIMITS.input) throw new AppError('input_limit','인식한 글자가 16,000자를 넘습니다. 이미지를 나누어 번역해 주세요.');
          while(remaining.length){lines.push(remaining.slice(0,LIMITS.text));remaining=remaining.slice(LIMITS.text);}
          if(message.typeset===true){
            const blocks=recognized.regions??[];if(!blocks.length||blocks.length>120)throw new AppError('image_layout','OCR 글자 위치를 확인할 수 없습니다. 모델 이미지 인식을 선택해 주세요.');
            const translations=[];const sourceLanguages=[];let batch=[],characters=0;
            const flush=async()=>{if(!batch.length)return;const result=await this.api.translate(batch,{forceTarget:true,onActivity});if(result.targetLanguage!==(settings.targetLanguage??'ko'))throw new AppError('cancelled','출력 언어가 변경되어 이미지 번역을 취소했습니다.');translations.push(...result.translations);sourceLanguages.push(...result.sourceLanguages);batch=[];characters=0;};
            for(const block of blocks){if(block.text.length>LIMITS.text)throw new AppError('input_limit','OCR 글자 영역이 너무 큽니다. 이미지를 나누어 번역해 주세요.');if(batch.length>=LIMITS.batch||characters+block.text.length>LIMITS.input)await flush();batch.push(block.text);characters+=block.text.length;}await flush();
            const languages=[...new Set(sourceLanguages)];const regions=validateRegions(blocks.map((block,i)=>({box:block.box,original:block.text,translation:translations[i]})));
            return {original:recognized.text,translation:translations.join('\n'),regions,sourceLanguage:languages.length===1?languages[0]:'mixed',targetLanguage:settings.targetLanguage??'ko',mode:'ocr',language:recognized.language};
          }
          const result=await this.api.translate(lines,{forceTarget:true,onActivity});if(result.targetLanguage!==(settings.targetLanguage??'ko'))throw new AppError('cancelled','출력 언어가 변경되어 이미지 번역을 취소했습니다.');const languages=[...new Set(result.sourceLanguages)];return {original:recognized.text,translation:result.translations.join('\n'),sourceLanguage:languages.length===1?languages[0]:'mixed',targetLanguage:settings.targetLanguage??'ko',mode:'ocr',language:recognized.language};
        } finally {this.ocrBusy=false;}
      }
      case 'clearCache': this.api.cache.clear(); return {cleared:true};
      default: throw new AppError('unknown_action','지원하지 않는 명령입니다.');
    }
  }
  close() {this.initDone=false;this.auth.cancel();this.scheduler.pause();}
}
