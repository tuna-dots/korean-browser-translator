import {languageInfo} from '../shared/languages.mjs';
export function languageBadge(document, language) {
  const {code,label,name}=languageInfo(language);
  const badge=document.createElement('span');badge.className='kbt-language';badge.dataset.sourceLanguage=code;
  badge.style.cssText='display:inline-flex;align-items:center;gap:3px;vertical-align:1px;margin-inline-end:6px;padding:1px 5px;border:1px solid color-mix(in srgb,currentColor 28%,transparent);background:color-mix(in srgb,currentColor 7%,transparent);border-radius:5px;font:650 10px/1.4 system-ui,sans-serif;letter-spacing:.02em;white-space:nowrap;user-select:none;opacity:.88';
  badge.title=`원문: ${name} (${label})`;badge.setAttribute('role','img');badge.setAttribute('aria-label',`원문 언어: ${name}`);
  const ns='http://www.w3.org/2000/svg';const icon=document.createElementNS(ns,'svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('width','12');icon.setAttribute('height','12');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.7');icon.setAttribute('aria-hidden','true');
  const circle=document.createElementNS(ns,'circle');circle.setAttribute('cx','12');circle.setAttribute('cy','12');circle.setAttribute('r','9');
  const path=document.createElementNS(ns,'path');path.setAttribute('d','M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z');icon.append(circle,path);
  const text=document.createElement('span');text.textContent=label;badge.append(icon,text);return badge;
}
