const themeKey='translationPanelTheme';
const panelStyle=`
  :host{all:initial;position:fixed;right:clamp(10px,2vw,22px);bottom:76px;z-index:2147483647;width:min(460px,calc(100vw - 20px));}
  section{--bg:#0e1422;--surface:#151d2f;--soft:#1c263d;--top:#16233d;--ink:#f1f5f9;--muted:#94a3b8;--line:rgba(148,163,184,.18);--line-strong:rgba(148,163,184,.28);--accent:#38bdf8;--accent-btn:#2563eb;--accent-btn-2:#0891b2;--button-ink:#ffffff;--shadow:rgba(2,6,23,.65);
    color-scheme:dark;color:var(--ink);background:var(--bg);border:1px solid var(--line-strong);border-radius:20px;box-shadow:0 22px 60px var(--shadow),inset 0 1px 0 rgba(255,255,255,.06);font:14px/1.55 "Pretendard Variable",Pretendard,system-ui,"Malgun Gothic",sans-serif;word-break:keep-all;max-height:min(74dvh,calc(100dvh - 86px));overflow:auto;overscroll-behavior:contain;}
  section[data-theme="light"]{--bg:#ffffff;--surface:#f7f9fd;--soft:#eef2f8;--top:#eef4ff;--ink:#0f172a;--muted:#64748b;--line:rgba(15,23,42,.1);--line-strong:rgba(15,23,42,.16);--accent:#2563eb;--accent-btn:#2563eb;--accent-btn-2:#06b6d4;--button-ink:#ffffff;--shadow:rgba(15,23,42,.22);color-scheme:light;box-shadow:0 18px 50px var(--shadow);}
  header{padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:linear-gradient(135deg,var(--top),var(--bg));border-bottom:1px solid var(--line);position:sticky;top:0;z-index:1;backdrop-filter:blur(10px);}
  h2{font-size:15.5px;font-weight:750;letter-spacing:-.02em;margin:0;overflow-wrap:anywhere;}
  .header-actions,.actions,.variant-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .theme{display:flex;background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:2px;gap:2px;}
  button,select{font:inherit;font-size:13px;font-weight:600;color:var(--ink);background:var(--soft);border:1px solid var(--line-strong);border-radius:10px;padding:7px 12px;min-height:36px;box-sizing:border-box;transition:background-color .15s ease,border-color .15s ease,transform .1s ease;}
  button{cursor:pointer;}button:active:not(:disabled){transform:translateY(.5px);}button:disabled,select:disabled{opacity:.55;cursor:wait;}
  button:hover:not(:disabled){border-color:var(--accent);}button:focus-visible,select:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 38%,transparent);}
  .theme button{background:transparent;border:0;border-radius:999px;padding:4px 10px;min-height:28px;font-size:11.5px;color:var(--muted);}
  .theme button[aria-pressed="true"]{background:var(--soft);color:var(--ink);font-weight:700;box-shadow:0 1px 2px rgba(0,0,0,.18);}
  .close{background:transparent;border-color:var(--line);font-size:12px;min-height:32px;padding:4px 10px;color:var(--muted);}
  .close:hover{color:var(--ink);}
  .body{padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere;}.body:empty,.actions:empty,.composer-status:empty{display:none;}
  .actions{padding:0 16px 14px;}.actions select{min-width:0;max-width:100%;}.actions.composer-controls{padding:12px 16px 0;}
  .composer-direction{display:grid;gap:5px;flex-basis:100%;color:var(--muted);font-size:12px;font-weight:600;}
  .composer-direction textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:56px;padding:9px 11px;border:1px solid var(--line-strong);border-radius:10px;background:var(--surface);color:var(--ink);font:inherit;font-size:13px;font-weight:400;}
  .composer-direction textarea::placeholder{color:var(--muted);}
  .composer-direction textarea:focus-visible{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 32%,transparent);}
  .retry,.insert-translation{background:linear-gradient(135deg,var(--accent-btn),var(--accent-btn-2) 140%);color:var(--button-ink);border-color:transparent;font-weight:700;box-shadow:0 4px 12px -4px rgba(37,99,235,.5);}
  .source{display:block;margin-top:8px;font-size:11px;color:var(--muted);}
  .composer-variant{padding:13px 14px;background:var(--surface);border:1px solid var(--line);border-radius:14px;}
  .composer-variant+.composer-variant{margin-top:10px;}.variant-label{display:inline-block;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent);font-size:11.5px;font-weight:700;margin-bottom:6px;}
  .variant-text{font-size:15px;line-height:1.55;}.composer-variant .source{font-size:12px;margin:7px 0 10px;line-height:1.45;}
  .variant-actions{justify-content:flex-end;}.variant-actions button{font-size:12px;min-height:34px;padding:6px 11px;}
  .composer-status{margin:8px 16px 0;color:var(--muted);font-size:12.5px;overflow-wrap:anywhere;}
  .progress-box{margin:12px 16px 4px;padding:12px 14px;background:var(--surface);border:1px solid var(--line);border-radius:14px;display:grid;gap:8px;}
  .progress-box[hidden]{display:none;}
  .progress-top{display:flex;align-items:center;justify-content:space-between;gap:10px;}
  .progress-stage{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13.5px;color:var(--ink);min-width:0;}
  .progress-timer{font-variant-numeric:tabular-nums;font-size:12px;font-weight:600;color:var(--muted);flex-shrink:0;}
  .progress-dot{width:14px;height:14px;border-radius:50%;box-sizing:border-box;flex-shrink:0;border:2px solid color-mix(in srgb,var(--accent) 26%,transparent);border-top-color:var(--accent);animation:kbt-spin .85s linear infinite;}
  .progress-box[data-state="waiting"] .progress-dot{border-top-color:#fbbf24;border-color:rgba(251,191,36,.28);border-top-color:#fbbf24;}
  .progress-box[data-state="done"] .progress-dot{animation:none;border:0;background:#10b981;box-shadow:0 0 0 3px rgba(16,185,129,.22);}
  .progress-box[data-state="error"] .progress-dot{animation:none;border:0;background:#ef4444;box-shadow:0 0 0 3px rgba(239,68,68,.22);}
  .progress-track{height:6px;border-radius:999px;background:color-mix(in srgb,var(--ink) 10%,transparent);overflow:hidden;position:relative;}
  .progress-fill{height:100%;width:12%;border-radius:999px;background:linear-gradient(90deg,var(--accent-btn),var(--accent));transition:width .35s cubic-bezier(.22,1,.36,1);position:relative;}
  .progress-box[data-state="working"] .progress-fill::after,.progress-box[data-state="waiting"] .progress-fill::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);animation:kbt-shimmer 1.4s ease-in-out infinite;}
  .progress-box[data-state="done"] .progress-fill{background:linear-gradient(90deg,#059669,#10b981);}
  .progress-box[data-state="error"] .progress-fill{background:linear-gradient(90deg,#dc2626,#f87171);}
  .progress-detail{font-size:12.5px;line-height:1.45;color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere;}
  @keyframes kbt-spin{to{transform:rotate(360deg)}}
  @keyframes kbt-shimmer{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
  @media(prefers-reduced-motion:reduce){.progress-dot,.progress-fill::after{animation:none!important}}
`;

let currentTheme='dark';
let changedTheme=false;
let themeLoad;

export function createTranslationPanel(document,title){
  const host=document.createElement('div');host.dataset.kbtOutput='panel';
  const root=host.attachShadow({mode:'closed'});
  const create=tag=>document.createElement(tag);
  const style=create('style');style.textContent=panelStyle;
  const section=create('section');section.setAttribute('role','dialog');section.setAttribute('aria-label',title);
  const header=create('header');const heading=create('h2');heading.textContent=title;
  const controls=create('div');controls.className='header-actions';
  const theme=create('div');theme.className='theme';theme.setAttribute('role','group');theme.setAttribute('aria-label','보조창 테마');
  let closeTimer;
  let elapsedTimer;
  let progressStart=0;
  function stopElapsed(){
    clearInterval(elapsedTimer);
    elapsedTimer=undefined;
  }
  function cancelAutoClose(){
    clearTimeout(closeTimer);
    closeTimer=undefined;
  }
  function close(){
    cancelAutoClose();
    stopElapsed();
    host.remove();
  }
  function closeAfterCompletion(delay=1800){
    if(!host.isConnected)return;
    cancelAutoClose();
    closeTimer=setTimeout(close,delay);
  }
  function formatElapsed(ms){
    const total=Math.max(0,Math.floor(ms/1000));
    const min=Math.floor(total/60),sec=total%60;
    return `${min}:${String(sec).padStart(2,'0')}`;
  }
  function updateTheme(){
    section.dataset.theme=currentTheme;
    for(const button of theme.children)button.setAttribute('aria-pressed',String(button.value===currentTheme));
  }
  for(const [value,label] of [['dark','다크'],['light','라이트']]){
    const button=create('button');button.type='button';button.value=value;button.textContent=label;
    button.onclick=()=>{
      currentTheme=value;changedTheme=true;updateTheme();
      chrome.storage.local.set({[themeKey]:value}).catch(()=>{});
    };
    theme.append(button);
  }
  const closeButton=create('button');closeButton.type='button';closeButton.className='close';closeButton.textContent='닫기';closeButton.onclick=close;
  controls.append(theme,closeButton);header.append(heading,controls);
  const progressBox=create('div');progressBox.className='progress-box';progressBox.hidden=true;
  const progressTop=create('div');progressTop.className='progress-top';
  const progressStage=create('div');progressStage.className='progress-stage';
  const progressDot=create('span');progressDot.className='progress-dot';progressDot.setAttribute('aria-hidden','true');
  const progressTitle=create('span');
  progressStage.append(progressDot,progressTitle);
  const progressTimer=create('span');progressTimer.className='progress-timer';
  progressTop.append(progressStage,progressTimer);
  const progressTrack=create('div');progressTrack.className='progress-track';
  const progressFill=create('div');progressFill.className='progress-fill';
  progressTrack.append(progressFill);
  const progressDetail=create('div');progressDetail.className='progress-detail';
  progressBox.append(progressTop,progressTrack,progressDetail);

  function setProgress({stage='',detail='',percent=15,state='working',resetTimer=false}={}){
    cancelAutoClose();
    progressBox.hidden=false;
    progressBox.dataset.state=state;
    progressTitle.textContent=stage||'처리 중…';
    progressDetail.textContent=detail||'';
    progressDetail.hidden=!detail;
    const clamped=Math.max(4,Math.min(100,Math.round(Number(percent)||0)));
    progressFill.style.width=`${clamped}%`;
    if(resetTimer||!progressStart)progressStart=Date.now();
    progressTimer.textContent=formatElapsed(Date.now()-progressStart);
    if(state==='working'||state==='waiting'){
      if(!elapsedTimer)elapsedTimer=setInterval(()=>{if(!host.isConnected){stopElapsed();return;}progressTimer.textContent=formatElapsed(Date.now()-progressStart);},1000);
    }else{
      stopElapsed();
    }
  }
  function clearProgress(){
    stopElapsed();
    progressStart=0;
    progressBox.hidden=true;
  }

  const body=create('div');body.className='body';body.setAttribute('aria-live','polite');
  const actions=create('div');actions.className='actions';
  section.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();close();}});
  section.append(header,progressBox,body,actions);root.append(style,section);updateTheme();
  document.documentElement.append(host);
  themeLoad??=Promise.resolve(chrome.storage.local.get(themeKey)).then(saved=>{
    if(!changedTheme&&saved?.[themeKey]==='light')currentTheme='light';
  }).catch(()=>{});
  void themeLoad.then(()=>{if(host.isConnected)updateTheme();});
  return {host,body,actions,close,closeAfterCompletion,cancelAutoClose,setProgress,clearProgress};
}
