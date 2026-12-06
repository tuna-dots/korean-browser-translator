import {AppError} from './policy.mjs';

export function normalizeDomain(value){
  if(typeof value!=='string'||value.length>2048||!value.trim())throw new AppError('invalid_settings','자동 번역할 도메인 주소를 입력해 주세요.');
  const raw=value.trim();let url;
  try{url=new URL(raw.includes('://')?raw:`https://${raw}`);}catch{throw new AppError('invalid_settings','도메인 주소를 확인해 주세요. 예: reddit.com');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/[\s*\\]/u.test(raw))throw new AppError('invalid_settings','http 또는 https 사이트의 도메인 주소를 입력해 주세요.');
  const host=url.hostname.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
  if(host.length>253||!host.includes('.')||!host.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))throw new AppError('invalid_settings','올바른 도메인 주소를 입력해 주세요. 예: reddit.com');
  return host;
}
export function normalizeDomains(values){
  if(!Array.isArray(values)||values.length>100)throw new AppError('invalid_settings','자동 번역 사이트는 최대 100개까지 등록할 수 있습니다.');
  return [...new Set(values.map(normalizeDomain))];
}
export const domainMatches=(host,domain)=>host===domain||host.endsWith('.'+domain);
export const domainOrigins=domains=>domains.flatMap(domain=>[`https://*.${domain}/*`,`http://*.${domain}/*`]);
export function builtInSite(host){
  if(['www.youtube.com','m.youtube.com','youtube.com'].includes(host))return 'youtube';
  if(['x.com','www.x.com','twitter.com','www.twitter.com'].includes(host))return 'x';
  return '';
}
export function autoSiteAllowed(host,settings){
  return !!settings[builtInSite(host)]||(settings.autoDomains??[]).some(domain=>domainMatches(host,domain));
}
