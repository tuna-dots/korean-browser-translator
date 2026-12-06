export function sourceLanguage(value) {
  if (value === 'mixed') return 'mixed';
  if (typeof value !== 'string' || value.length > 35 || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value)) return 'und';
  try { return Intl.getCanonicalLocales(value)[0]; } catch { return 'und'; }
}
export function languageInfo(value) {
  const code = sourceLanguage(value);
  if (code === 'mixed') return {code, label:'MIX', name:'여러 언어'};
  if (code === 'und') return {code, label:'?', name:'언어 확인 불가'};
  const base = code.split('-')[0];
  let name = code;
  try { name = new Intl.DisplayNames(['ko'], {type:'language'}).of(code) ?? code; } catch {}
  return {code, label:base.toUpperCase(), name};
}
