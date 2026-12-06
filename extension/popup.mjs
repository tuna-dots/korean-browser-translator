import { rpc } from './rpc.mjs';
import { targetName } from '../shared/target-language.mjs';
import { providerInfo } from '../shared/providers.mjs';
const $ = id => document.getElementById(id);
let status;
function error(err) { $('feedback').textContent = err.message; $('feedback').classList.add('error'); }
async function refresh() {
  status = await rpc('HOST', { action: 'status' });
  const paused = Boolean(status.queue.paused);
  const info = providerInfo(status.settings.provider);
  $('running').textContent = paused ? '일시 정지' : '번역 중';
  $('running').dataset.state = paused ? 'paused' : 'running';
  $('toggle').textContent = paused ? '번역 시작' : '일시 정지';
  if ($('provider-chip')) $('provider-chip').textContent = info.shortName;
  $('model').textContent = status.settings.model || (info.id === 'cli' ? `${status.settings.cliPreset || 'CLI'} 기본` : '모델을 선택해 주세요');
  $('target-language').textContent = targetName(status.settings.targetLanguage);
  $('style').value = status.settings.style;
  $('feedback').classList.remove('error');
  if (!status.connected) $('feedback').textContent = `설정에서 ${info.name} 연결을 완료해 주세요.`;
  else if (status.queue.haltReason) { $('feedback').textContent = status.queue.haltReason.message; $('feedback').classList.add('error'); }
  else $('feedback').textContent = '';
}
$('settings').onclick = () => chrome.runtime.openOptionsPage();
$('toggle').onclick = async () => { try { await rpc('HOST', { action: status.queue.paused ? 'resume' : 'pause' }); await refresh(); } catch (e) { error(e); } };
$('style').onchange = async () => { try { const wasRunning = !status.queue.paused; await rpc('HOST', { action: 'settings', settings: { style: $('style').value } }); if (wasRunning) await rpc('HOST', { action: 'resume' }); await refresh(); } catch (e) { error(e); } };
for (const [id, action] of [['page', 'page'], ['selection', 'selection'], ['restore', 'restore'], ['image', 'image-file'], ['screen-image', 'image-screen'], ['all-images', 'all-images']]) {
  $(id)?.addEventListener('click', async () => { try { if (action === 'restore') await rpc('HOST', { action: 'pause' }); await rpc('TAB_ACTION', { action }); window.close(); } catch (e) { error(e); } });
}
await refresh().catch(error);
