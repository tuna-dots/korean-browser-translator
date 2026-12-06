// Only request starts and actual translated results refresh the progress clock.
export class TranslationActivity {
  constructor(now=()=>Date.now(),stallMs=2000){this.now=now;this.stallMs=stallMs;this.jobs=new Map();this.errorUntil=0;this.retries=new Map();this.retrying=false;}
  offerRetry(run,error){if(error?.retryAfterMs&&!error.retryAt)error.retryAt=Date.now()+error.retryAfterMs;this.retries.set(run,error);}
  async retryAll(prepare=async()=>{},inform=()=>{}){
    if(this.retrying||!this.retries.size)return;
    this.retrying=true;
    try{
      await prepare();
      const jobs=[...this.retries];
      for(const [run,error]of jobs){
        const reason=retryAdvice(error);if(reason){inform(reason);continue;}
        this.retries.delete(run);
        try{await run();}catch(next){this.retries.set(run,next);inform(next.message);}
      }
      if(!this.retries.size)this.errorUntil=0;
    }catch(error){inform(error.message);}finally{this.retrying=false;}
  }
  accept({type,id}){
    if(type==='start'){this.jobs.set(id,{phase:'queued',at:this.now()});this.errorUntil=0;}
    else if(['progress','receiving','queued','sent','retry'].includes(type)){if(this.jobs.has(id))this.jobs.set(id,{phase:type,at:this.now()});}
    else if(['finish','error','cancel'].includes(type)&&this.jobs.delete(id)&&type==='error')this.errorUntil=this.now()+10000;
  }
  clear(){this.jobs.clear();this.errorUntil=0;this.retries.clear();}
  state(){
    if(this.jobs.size){const jobs=[...this.jobs.values()];if(jobs.some(job=>['progress','receiving'].includes(job.phase)&&this.now()-job.at<this.stallMs))return 'working';return jobs.every(job=>job.phase==='queued')?'queued':'waiting';}
    return this.retries.size||this.now()<this.errorUntil?'error':'idle';
  }
}
export function retryAdvice(error){
  const code=error?.code??'';
  if(error?.retryAt>Date.now())return `서버가 요청한 대기 시간이 남아 있습니다. ${Math.ceil((error.retryAt-Date.now())/1000)}초 후 다시 눌러 주세요.`;
  if(code.includes('usage')||['http_429','rate_limit_exceeded'].includes(code))return '사용량·요청 한도 오류입니다. 사용량이 회복된 뒤 번역을 다시 시작해 주세요. 같은 요청을 바로 반복하지 않았습니다.';
  if(['http_401','http_403','invalid_token','invalid_grant','not_connected','plan_disabled','model_missing','model_not_found','reasoning_unsupported','model_refused','forbidden','invalid_input','invalid_image'].includes(code))return error.message+' 설정이나 원문을 수정한 뒤 번역을 다시 실행해 주세요.';
  return '';
}
export function mountActivity(document,activity,onRetry=async()=>{}){
  const host=document.createElement('div');host.dataset.kbtOutput='activity';
  host.style.cssText='position:fixed!important;right:18px!important;bottom:18px!important;z-index:2147483647!important;pointer-events:none!important;';
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{all:initial}
    .badge{display:flex;align-items:center;gap:8px;padding:8px 13px;border-radius:999px;background:rgba(13,19,33,.86);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(148,163,184,.22);color:#f1f5f9;font:600 12px/1.35 "Pretendard Variable",Pretendard,system-ui,"Malgun Gothic",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.08)}
    .badge[hidden]{display:none}
    .retry{display:none;pointer-events:auto;background:none;color:#fecaca;border:0;padding:2px 4px;font:inherit;cursor:pointer;border-radius:999px}
    .retry:hover:not(:disabled){color:#ffffff}
    .retry:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
    .retry:disabled{cursor:wait;opacity:.6}
    .retry .ring{display:inline-block;vertical-align:middle;margin-right:7px}
    [data-state="error"]{border-color:rgba(248,113,113,.42);background:rgba(30,15,24,.9)}
    [data-state="error"]>.ring,[data-state="error"]>.label{display:none}
    [data-state="error"]>.retry{display:flex;align-items:center}
    .ring{width:15px;height:15px;border:2px solid rgba(148,163,184,.28);border-top-color:#38bdf8;border-radius:50%;box-sizing:border-box;animation:turn .85s linear infinite;animation-play-state:paused;flex-shrink:0}
    [data-state="working"] .ring{animation-play-state:running;border-top-color:#38bdf8}
    [data-state="waiting"] .ring{border-top-color:#fbbf24}
    [data-state="error"] .ring{border-top-color:#f87171}
    @keyframes turn{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:reduce){.ring{animation:none}}
  </style><div class="badge" role="status" aria-live="polite" hidden><span class="ring" aria-hidden="true"></span><span class="label"></span><button class="retry" type="button" aria-label="실패한 번역 재시도"><span class="ring" aria-hidden="true"></span>번역 오류 · 재시도</button></div>`;
  const retry=root.querySelector('.retry');retry.onclick=async()=>{if(retry.disabled)return;retry.disabled=true;try{await onRetry();}finally{retry.disabled=false;render();}};
  const badge=root.querySelector('.badge'),label=root.querySelector('.label');let previous;
  const render=()=>{const state=activity.state();if(state===previous)return;previous=state;badge.hidden=state==='idle';badge.dataset.state=state;label.textContent=({working:'번역 수신 중',queued:'전송 대기',waiting:'응답 대기',error:'번역 오류',idle:''})[state];};
  (document.body??document.documentElement).append(host);render();
  return {render,host};
}
