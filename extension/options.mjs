import { rpc } from './rpc.mjs';
import { DEFAULTS } from '../shared/policy.mjs';
import { normalizeDomains, domainOrigins } from '../shared/auto-sites.mjs';
import { TARGET_LANGUAGES } from '../shared/target-language.mjs';
import { reasoningEfforts, REASONING_LABELS, validateReasoning } from '../shared/reasoning.mjs';
import { PROVIDER_MAP, KEY_PROVIDERS, providerInfo } from '../shared/providers.mjs';

const $ = id => document.getElementById(id);
let status;
let dirty = false;
let refreshing = false;
let currentModels = [];
let lastShownHalt = '';

const manifestVersion = chrome.runtime?.getManifest?.()?.version;
if (manifestVersion && $('app-version')) $('app-version').textContent = `v${manifestVersion}`;

const keys = Object.keys(DEFAULTS).filter(k => k !== 'providerModels');
$('targetLanguage').replaceChildren(...Object.entries(TARGET_LANGUAGES).map(([code, name]) => new Option(name, code)));

const limitNames = { requestsPerMinute: '분당 요청', batchSize: '묶음 크기', maxQueue: '대기 항목', maxConcurrent: '동시 요청' };
const examples = {
  default: '오늘 방송 진짜 좋았어요. 다음 방송도 기대할게요!',
  faithful: '이번 방송은 정말 멋졌어요. 다음 방송이 무척 기다려져요!',
  community: '이번 방송 ㄹㅇ 좋았다. 다음 방송 벌써 기다려짐!',
};
const IMAGE_EDIT_PRESETS = {
  gemini_api: [
    ['', '자동 (활성 이미지 편집 모델 자동 선택)'],
    ['gemini-3.1-flash-image-preview', 'gemini-3.1-flash-image-preview (Nano Banana · 권장)'],
    ['gemini-3-pro-image-preview', 'gemini-3-pro-image-preview (고화질)'],
    ['gemini-3.1-flash-lite-image', 'gemini-3.1-flash-lite-image (빠름)'],
  ],
  openai_api: [
    ['', '자동 (gpt-image-1 자동 선택)'],
    ['gpt-image-1', 'gpt-image-1 (권장)'],
    ['gpt-image-1-mini', 'gpt-image-1-mini (빠름 · 저렴)'],
    ['gpt-image-1.5', 'gpt-image-1.5 (고품질)'],
  ],
  auto: [
    ['', '자동 (저장된 Gemini · OpenAI 활성 편집 모델)'],
    ['gemini-3.1-flash-image-preview', 'Gemini · gemini-3.1-flash-image-preview'],
    ['gemini-3-pro-image-preview', 'Gemini · gemini-3-pro-image-preview'],
    ['gpt-image-1', 'OpenAI · gpt-image-1'],
    ['gpt-image-1-mini', 'OpenAI · gpt-image-1-mini'],
  ],
};
let liveImageEditModels = {};

function updateImageEditUI() {
  const providerEl = $('imageEditProvider');
  const presetEl = $('imageEditModelPreset');
  const modelEl = $('imageEditModel');
  const badgeEl = $('image-edit-key-badge');
  if (!providerEl || !presetEl || !modelEl) return;
  const prov = providerEl.value || 'auto';
  const liveList = liveImageEditModels[prov];
  const presets = liveList?.length
    ? [['', '자동 (활성 이미지 편집 모델 자동 선택)'], ...liveList.map(m => [m.slug, `${m.display_name}${m.display_name !== m.slug ? ` · ${m.slug}` : ''}`])]
    : (IMAGE_EDIT_PRESETS[prov] ?? IMAGE_EDIT_PRESETS.auto);
  const currentModel = modelEl.value.trim();
  presetEl.replaceChildren(...presets.map(([val, label]) => new Option(label, val)));
  if (presets.some(([val]) => val === currentModel)) presetEl.value = currentModel;
  else presetEl.value = '';
  if (badgeEl) {
    const pKeys = status?.providerKeys ?? {};
    const hasOpenAI = Boolean(pKeys.openai_api?.configured);
    const hasGemini = Boolean(pKeys.gemini_api?.configured);
    if (prov === 'openai_api') {
      badgeEl.textContent = hasOpenAI ? 'OpenAI 키 준비됨' : 'OpenAI 키 미등록';
      badgeEl.dataset.state = hasOpenAI ? 'running' : 'paused';
    } else if (prov === 'gemini_api') {
      badgeEl.textContent = hasGemini ? 'Gemini 키 준비됨' : 'Gemini 키 미등록';
      badgeEl.dataset.state = hasGemini ? 'running' : 'paused';
    } else {
      const ready = [hasGemini ? 'Gemini' : '', hasOpenAI ? 'OpenAI' : ''].filter(Boolean);
      badgeEl.textContent = ready.length ? `${ready.join(' · ')} 키 준비됨` : 'OpenAI/Gemini 키 미등록';
      badgeEl.dataset.state = ready.length ? 'running' : 'paused';
    }
  }
}

async function loadImageModels(refresh = false) {
  const visionSelect = $('imageModelSelect');
  const visionNote = $('image-model-note');
  const imgProv = $('imageProvider')?.value || 'same';
  const resolvedVisionProv = imgProv === 'same' ? ($('provider')?.value || status?.settings?.provider || 'chatgpt_oauth') : imgProv;
  if (visionSelect) {
    try {
      const { models } = await host('models', { provider: resolvedVisionProv, refresh, includeImageModels: true });
      const visionList = (models ?? []).filter(m => m.slug && !/(?:image|nano-banana|tts|audio|live|embedding)/i.test(m.slug));
      visionSelect.replaceChildren(new Option('자동 (활성 최신 모델 자동 선택)', ''));
      for (const m of visionList) {
        visionSelect.add(new Option(`${m.display_name}${m.display_name !== m.slug ? ` · ${m.slug}` : ''}`, m.slug));
      }
      const cur = $('imageModel')?.value.trim() || '';
      if (cur && visionList.some(m => m.slug === cur)) visionSelect.value = cur;
      else visionSelect.value = '';
      if (visionNote) visionNote.textContent = `${providerInfo(resolvedVisionProv).shortName} 활성 Vision 모델 ${visionList.length}개 확인됨`;
      // Also cache live image-edit models if this provider supports image editing
      if (resolvedVisionProv === 'gemini_api' || resolvedVisionProv === 'openai_api') {
        const editList = (models ?? []).filter(m => /(?:image|nano-banana)/i.test(m.slug));
        if (editList.length) liveImageEditModels[resolvedVisionProv] = editList;
      }
    } catch (e) {
      if (visionNote) visionNote.textContent = e.message || '이미지 모델 목록을 불러오지 못했습니다.';
    }
  }
  const editProv = $('imageEditProvider')?.value || 'auto';
  const editTargets = editProv === 'auto'
    ? ['gemini_api', 'openai_api'].filter(p => status?.providerKeys?.[p]?.configured)
    : (status?.providerKeys?.[editProv]?.configured ? [editProv] : []);
  const combined = [];
  for (const p of editTargets) {
    try {
      const { models } = await host('models', { provider: p, refresh, includeImageModels: true });
      const editList = (models ?? []).filter(m => /(?:image|nano-banana)/i.test(m.slug));
      if (editList.length) {
        liveImageEditModels[p] = editList;
        combined.push(...editList);
      }
    } catch {}
  }
  if (editProv === 'auto' && combined.length) liveImageEditModels.auto = combined;
  updateImageEditUI();
}

function setDirty(flag) {
  dirty = flag;
  if ($('save-hint')) {
    $('save-hint').textContent = flag
      ? '저장하지 않은 변경 사항이 있습니다. 저장 버튼을 눌러 적용하세요.'
      : '모든 설정이 저장되어 있습니다.';
  }
}

// Multi-layer Tab Navigation
const navTabs = [...document.querySelectorAll('.settings-nav [role="tab"]')];
const tabPanels = [...document.querySelectorAll('.tab-panel[role="tabpanel"]')];
function switchTab(tabId) {
  for (const btn of navTabs) btn.setAttribute('aria-selected', String(btn.dataset.tab === tabId));
  for (const panel of tabPanels) panel.hidden = panel.id !== `panel-${tabId}`;
}
for (const btn of navTabs) btn.addEventListener('click', () => switchTab(btn.dataset.tab));

function updateLimits() {
  for (const [key, name] of Object.entries(limitNames)) {
    const button = $(key + 'Unlimited'), off = button.getAttribute('aria-pressed') === 'true';
    $(key).disabled = off;
    button.textContent = off ? '한도 켜기' : '한도 끄기';
    button.setAttribute('aria-label', `${name} ${off ? '한도 켜기' : '한도 끄기'}`);
    $(key + '-state').textContent = off
      ? (key === 'batchSize' ? '최대 24개로 묶음 · 글자 수에 따라 더 작아집니다.' : '앱의 이 한도는 꺼져 있습니다.')
      : key === 'batchSize' ? '요청 한 번에 함께 보낼 댓글 개수입니다.' : '입력한 한도를 적용합니다.';
  }
}

function feedback(message, error = false) {
  $('feedback').textContent = message;
  $('feedback').classList.toggle('error', error);
}

async function action(button, fn) {
  button.disabled = true;
  try { return await fn(); }
  catch (error) { feedback(error.message, true); }
  finally { button.disabled = false; }
}

const host = (act, payload = {}) => rpc('HOST', { action: act, ...payload });

function updateProviderUI(providerId) {
  const info = providerInfo(providerId);
  $('provider').value = info.id;
  if ($('active-provider-pill')) $('active-provider-pill').textContent = info.name;
  for (const card of document.querySelectorAll('.provider-card')) {
    card.setAttribute('aria-pressed', String(card.dataset.provider === info.id));
  }
  const isOAuth = info.id === 'chatgpt_oauth';
  const isCloudApi = ['openai_api', 'gemini_api', 'grok_api', 'claude_api'].includes(info.id);
  const isLocal = info.id === 'local_llm';
  const isCli = info.id === 'cli';
  $('section-chatgpt_oauth').hidden = !isOAuth;
  $('section-api').hidden = !isCloudApi;
  $('section-local_llm').hidden = !isLocal;
  $('section-cli').hidden = !isCli;
  if ($('custom-model-wrap')) $('custom-model-wrap').hidden = !info.supportsCustomModel;

  if (isCloudApi) {
    $('api-provider-title').textContent = `${info.name} 키`;
    $('api-provider-desc').textContent = info.description;
    $('apiKeyInput').placeholder = info.keyPlaceholder || 'API 키 입력';
    $('apiKeyInput').value = '';
    if (info.docsUrl) {
      $('api-docs-link').href = info.docsUrl;
      $('api-docs-link').textContent = `${info.shortName} API 키 발급 페이지 열기`;
    }
    const keyInfo = status?.providerKeys?.[info.id];
    $('api-key-badge').textContent = keyInfo?.configured ? `저장됨 · ${keyInfo.hint}` : '미등록';
    $('api-key-badge').dataset.state = keyInfo?.configured ? 'running' : 'paused';
  }
  if (isLocal) {
    const keyInfo = status?.providerKeys?.local_llm;
    $('local-key-badge').textContent = keyInfo?.configured ? `키 저장됨 · ${keyInfo.hint}` : '키 없음';
  }
}

function updateProviderDots(state) {
  const pKeys = state.providerKeys ?? {};
  const map = {
    chatgpt_oauth: Boolean(state.oauthConnected ?? state.connected),
    openai_api: Boolean(pKeys.openai_api?.configured),
    gemini_api: Boolean(pKeys.gemini_api?.configured),
    grok_api: Boolean(pKeys.grok_api?.configured),
    claude_api: Boolean(pKeys.claude_api?.configured),
    local_llm: Boolean(state.settings?.localEndpoint),
    cli: Boolean(state.settings?.cliPreset !== 'custom' || state.settings?.cliCommand),
  };
  for (const [id, on] of Object.entries(map)) {
    const dot = document.querySelector(`[data-dot="${id}"]`);
    if (dot) dot.classList.toggle('on', on);
  }
}

function fillReasoning(model, selected = $('reasoningEffort').value || 'default', reset = false) {
  const provider = $('provider').value || 'chatgpt_oauth';
  const info = providerInfo(provider);
  const levels = info.supportsReasoning ? reasoningEfforts(model) : ['default'];
  const field = $('reasoningEffort');
  const unsupported = !levels.includes(selected);
  field.replaceChildren(...levels.map(level => new Option(REASONING_LABELS[level], level)));
  if (unsupported && !reset) {
    const missing = new Option(`${REASONING_LABELS[selected] ?? selected} · 사용 불가`, selected);
    missing.disabled = true;
    field.add(missing);
  }
  field.value = unsupported && reset ? 'default' : selected;
  field.setAttribute('aria-invalid', String(unsupported && !reset));
  $('reasoning-note').textContent = !info.supportsReasoning
    ? '현재 공급자는 모델 기본 추론 설정으로 요청합니다.'
    : unsupported && !reset ? '이 모델에서 현재 추론 강도를 사용할 수 없습니다. 모델 기본값 또는 지원하는 강도를 선택해 주세요.'
    : !model ? '모델을 선택하면 지원하는 추론 강도가 표시됩니다.'
    : levels.length === 1 ? '이 모델의 추론 지원 정보를 확인하지 못했습니다. 모델 기본값으로 요청합니다.'
    : levels.includes('none') ? '짧은 채팅은 추론 끄기로 속도를 우선할 수 있습니다. 추론을 줄이면 복잡한 문장의 번역 품질이 달라질 수 있습니다.'
    : '이 모델은 추론 끄기를 지원하지 않습니다. 속도가 중요하면 낮음을 선택하세요.';
  if (unsupported && reset) feedback('변경한 모델이 이전 추론 강도를 지원하지 않아 모델 기본값을 선택했습니다. 설정 저장 후 적용됩니다.');
}

function fillSettings(settings) {
  for (const key of keys) {
    const el = $(key);
    if (!el) continue;
    if (key === 'autoDomains') el.value = (settings[key] ?? []).join('\n');
    else if (el.hasAttribute('data-limit-toggle')) el.setAttribute('aria-pressed', String(settings[key] === true));
    else if (el.type === 'checkbox') el.checked = Boolean(settings[key]);
    else el.value = settings[key] ?? '';
  }
  updateProviderUI(settings.provider ?? 'chatgpt_oauth');
  if ($('customModel')) {
    const hasOption = [...$('model').options].some(opt => opt.value === (settings.model ?? ''));
    $('customModel').value = !hasOption && settings.model ? settings.model : '';
  }
  updateLimits();
  updateImageEditUI();
  $('style-example').textContent = examples[settings.style] ?? examples.default;
  fillReasoning(settings.model, settings.reasoningEffort);
}

function renderState(state, fill = false) {
  status = state;
  if (fill || !dirty) fillSettings({ ...DEFAULTS, ...state.settings });
  updateProviderDots(state);
  updateProviderUI($('provider').value || state.settings?.provider || 'chatgpt_oauth');
  updateImageEditUI();

  const active = state.accounts.find(a => a.id === state.active);
  $('account-status').textContent = active?.connected
    ? `${active.email || active.label} · ${active.label} · ${active.planEnabled ? '구독 사용 권한 연결됨' : '구독 사용 권한 없음'}`
    : 'ChatGPT 계정을 연결해 주세요.';
  $('accounts').replaceChildren();
  if (!state.accounts.length) $('accounts').add(new Option('저장된 계정 없음', ''));
  for (const account of state.accounts) {
    $('accounts').add(new Option(`${account.email || '계정'} · ${account.label}${account.connected ? '' : ' (로그아웃)'}`, account.id));
  }
  $('accounts').value = state.active;
  $('relogin').disabled = !state.active;
  $('logout').disabled = !state.active;
  $('login').disabled = state.loginPending;
  $('cancel-login').hidden = !state.loginPending;

  const paused = Boolean(state.queue.paused);
  $('running').textContent = paused ? '일시 정지' : '번역 중';
  $('running').dataset.state = paused ? 'paused' : 'running';
  for (const key of ['requests', 'cacheHits', 'queued']) $(key).textContent = state.queue[key] ?? 0;
  const nextHalt = state.queue.haltReason?.message ?? '';
  if (nextHalt && nextHalt !== lastShownHalt) {
    lastShownHalt = nextHalt;
    feedback(nextHalt, true);
  } else if (!nextHalt) {
    lastShownHalt = '';
  }
}

async function loadModels(refresh = false, preferSaved = false) {
  const provider = $('provider').value || status?.settings?.provider || 'chatgpt_oauth';
  const info = providerInfo(provider);
  if (provider === 'chatgpt_oauth' && (!status?.oauthConnected || !status?.oauthPlanEnabled)) {
    $('model').replaceChildren(new Option('ChatGPT 계정 연결 후 선택', ''));
    return;
  }
  if (['openai_api', 'gemini_api', 'grok_api', 'claude_api'].includes(provider) && !status?.providerKeys?.[provider]?.configured) {
    $('model').replaceChildren(new Option(`${info.shortName} API 키 저장 후 새로고침`, ''));
    $('model-note').textContent = `'연결 · 공급자' 탭에서 ${info.name} 키를 먼저 저장하세요.`;
    return;
  }
  const { models } = await host('models', { refresh });
  currentModels = models;
  let selected = (!preferSaved && dirty) ? ($('customModel')?.value.trim() || $('model').value) : (status?.settings?.providerModels?.[provider] || status?.settings?.model || info.defaultModel || '');
  // Guard against leaking another provider's model ID (e.g. gpt-* sent to Gemini API or gemini-* sent to OpenAI).
  const wrongPrefix = (provider === 'gemini_api' && /^(?:gpt-|o[1-9]|claude-|grok-)/i.test(selected))
    || ((provider === 'openai_api' || provider === 'chatgpt_oauth') && /^(?:gemini-|claude-|grok-)/i.test(selected))
    || (provider === 'claude_api' && /^(?:gpt-|o[1-9]|gemini-|grok-)/i.test(selected))
    || (provider === 'grok_api' && /^(?:gpt-|o[1-9]|gemini-|claude-)/i.test(selected));
  if (wrongPrefix) {
    selected = info.defaultModel && models.some(m => m.slug === info.defaultModel) ? info.defaultModel : (models[0]?.slug ?? '');
  }
  $('model').replaceChildren(new Option(provider === 'cli' ? 'CLI 기본 모델 사용' : '모델을 직접 선택해 주세요', ''));
  for (const model of models) {
    if (provider === 'cli' && !model.slug) continue;
    $('model').add(new Option(`${model.display_name}${model.display_name !== model.slug ? ` · ${model.slug}` : ''}`, model.slug));
  }
  const existsInList = models.some(m => m.slug === selected);
  if (selected && !existsInList) {
    if (info.supportsCustomModel) {
      $('model').add(new Option(`${selected} · 사용자 입력`, selected));
    } else {
      const missing = new Option(`${selected} · 사용 불가`, selected);
      missing.disabled = true;
      $('model').add(missing);
      feedback('선택한 모델이 목록에서 사라졌습니다. 새 모델을 직접 선택해 주세요.', true);
    }
  }
  $('model').value = selected;
  if ($('customModel') && (existsInList || preferSaved || wrongPrefix)) $('customModel').value = '';
  $('model-note').textContent = `${info.name} · 사용 가능 모델 ${models.length}개`;
  fillReasoning(selected);
  const choice = models.find(m => m.slug === selected);
  $('vision-status').textContent = !info.supportsVision
    ? 'CLI 공급자는 직접 이미지 입력을 지원하지 않습니다. Windows 로컬 OCR을 선택해 주세요.'
    : choice?.image === 'verified' ? '이 모델로 이미지 인식 요청을 완료했습니다.'
    : choice?.image === 'unsupported' ? '이 모델의 이미지 입력이 거절되었습니다. 로컬 OCR을 선택해 주세요.'
    : '이 모델의 이미지 입력은 실제 이미지 요청 후 확인됩니다.';
}

async function detectClis() {
  const container = $('cli-detected');
  if (!container) return;
  container.replaceChildren();
  try {
    const { clis } = await host('detectCli');
    for (const cli of clis ?? []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip${cli.installed ? ' installed' : ''}`;
      btn.textContent = cli.installed ? `● ${cli.name} 설치됨` : `${cli.name} 미설치`;
      btn.title = cli.path || 'PATH에서 찾지 못함';
      btn.onclick = () => {
        $('cliPreset').value = cli.id;
        if (cli.path) $('cliCommand').value = cli.path;
        setDirty(true);
      };
      container.append(btn);
    }
  } catch {}
}

async function refresh(fill = false) {
  if (refreshing) return;
  refreshing = true;
  try { renderState(await host('status'), fill); }
  finally { refreshing = false; }
}

// Provider card selection
for (const card of document.querySelectorAll('.provider-card')) {
  card.addEventListener('click', async () => {
    const next = card.dataset.provider;
    if (!PROVIDER_MAP[next]) return;
    const prev = $('provider').value;
    updateProviderUI(next);
    if (next !== prev) {
      const remembered = status?.settings?.providerModels?.[next] ?? PROVIDER_MAP[next].defaultModel ?? '';
      try {
        const saved = await host('settings', { settings: { provider: next, model: remembered, enabled: false } });
        status = saved;
        if ($('customModel')) $('customModel').value = '';
        await loadModels(true, true).catch(() => {});
        if (next === 'cli') await detectClis();
        setDirty(true);
        feedback(`${PROVIDER_MAP[next].name} 공급자로 전환했습니다. 모델 확인 후 ‘설정 저장·번역 시작’을 눌러 주세요.`);
      } catch (e) {
        feedback(e.message, true);
      }
    }
  });
}

// Local endpoint preset chips
for (const chip of document.querySelectorAll('[data-endpoint]')) {
  chip.addEventListener('click', () => {
    $('localEndpoint').value = chip.dataset.endpoint;
    setDirty(true);
  });
}

// Cloud & Local API key save/clear
$('save-api-key').onclick = () => action($('save-api-key'), async () => {
  const provider = $('provider').value;
  const apiKey = $('apiKeyInput').value.trim();
  if (!apiKey) throw new Error('저장할 API 키를 입력해 주세요.');
  const state = await host('setProviderKey', { provider, apiKey });
  $('apiKeyInput').value = '';
  renderState(state);
  await loadModels(true, true);
  feedback(`${providerInfo(provider).name} 키를 안전하게 암호화해 저장했습니다. ‘번역 · 모델’ 탭에서 모델을 선택하세요.`);
});

$('save-image-key')?.addEventListener('click', () => action($('save-image-key'), async () => {
  const target = $('imageKeyTarget')?.value;
  const apiKey = $('imageKeyInput')?.value.trim();
  if (!['gemini_api', 'openai_api'].includes(target)) throw new Error('저장할 이미지 API 공급자를 선택해 주세요.');
  if (!apiKey) throw new Error('저장할 API 키를 입력해 주세요.');
  const state = await host('setProviderKey', { provider: target, apiKey });
  $('imageKeyInput').value = '';
  renderState(state);
  await loadImageModels(true);
  feedback(`${providerInfo(target).name} 키를 저장하고 사용 가능한 모델 목록을 불러왔습니다.`);
}));

$('clear-api-key').onclick = () => action($('clear-api-key'), async () => {
  const provider = $('provider').value;
  const state = await host('setProviderKey', { provider, apiKey: '' });
  $('apiKeyInput').value = '';
  renderState(state);
  feedback(`${providerInfo(provider).name} 키를 삭제했습니다.`);
});

$('save-local-key').onclick = () => action($('save-local-key'), async () => {
  const apiKey = $('localApiKeyInput').value.trim();
  const state = await host('setProviderKey', { provider: 'local_llm', apiKey });
  $('localApiKeyInput').value = '';
  renderState(state);
  feedback('로컬 서버 API 키를 저장했습니다.');
});

$('clear-local-key').onclick = () => action($('clear-local-key'), async () => {
  const state = await host('setProviderKey', { provider: 'local_llm', apiKey: '' });
  $('localApiKeyInput').value = '';
  renderState(state);
  feedback('로컬 서버 API 키를 삭제했습니다.');
});

$('detect-cli').onclick = () => action($('detect-cli'), () => detectClis());

for (const key of keys) {
  $(key)?.addEventListener('change', () => {
    setDirty(true);
    if (key === 'style') $('style-example').textContent = examples[$('style').value] ?? examples.default;
  });
}
$('customModel')?.addEventListener('input', () => setDirty(true));
for (const key of Object.keys(limitNames)) {
  $(key + 'Unlimited').onclick = () => {
    const button = $(key + 'Unlimited');
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    setDirty(true);
    updateLimits();
  };
}
$('model').addEventListener('change', () => {
  if ($('customModel')) $('customModel').value = '';
  fillReasoning($('model').value, undefined, true);
});
$('imageProvider')?.addEventListener('change', () => {
  setDirty(true);
  void loadImageModels(true);
});
$('imageModelSelect')?.addEventListener('change', () => {
  if ($('imageModel')) $('imageModel').value = $('imageModelSelect').value;
  setDirty(true);
});
$('refresh-image-models')?.addEventListener('click', () => action($('refresh-image-models'), async () => {
  await loadImageModels(true);
  feedback('이미지 인식 및 편집 모델 목록을 새로고침했습니다.');
}));
$('imageEditProvider')?.addEventListener('change', () => {
  updateImageEditUI();
  setDirty(true);
  void loadImageModels(true);
});
$('imageEditModelPreset')?.addEventListener('change', () => {
  if ($('imageEditModel')) $('imageEditModel').value = $('imageEditModelPreset').value;
  setDirty(true);
});
$('imageEditModel')?.addEventListener('input', () => {
  updateImageEditUI();
  setDirty(true);
});
$('reasoningEffort').addEventListener('change', () => fillReasoning($('model').value));

$('save').onclick = () => action($('save'), async () => {
  const settings = {};
  for (const key of keys) {
    const el = $(key);
    if (!el) continue;
    settings[key] = el.hasAttribute('data-limit-toggle')
      ? el.getAttribute('aria-pressed') === 'true'
      : el.type === 'checkbox' ? el.checked
      : el.type === 'number' ? Number(el.value)
      : el.value;
  }
  const info = providerInfo(settings.provider);
  const custom = $('customModel')?.value.trim();
  if (info.supportsCustomModel && custom) settings.model = custom;
  try {
    settings.autoDomains = normalizeDomains(settings.autoDomains.split(/[\n,]+/u).map(line => line.trim()).filter(Boolean));
    $('autoDomains-error').textContent = '';
    $('autoDomains').setAttribute('aria-invalid', 'false');
  } catch (error) {
    switchTab('automation');
    $('autoDomains-error').textContent = error.message;
    $('autoDomains').setAttribute('aria-invalid', 'true');
    $('autoDomains').focus();
    throw error;
  }
  if (info.supportsReasoning) validateReasoning(settings.model, settings.reasoningEffort);
  else settings.reasoningEffort = 'default';
  // This call stays in the Save button's user gesture; no RPC occurs before it.
  if (settings.autoDomains.length && !await chrome.permissions.request({ origins: domainOrigins(settings.autoDomains) })) {
    throw new Error('사이트 접근을 허용해야 자동 번역 사이트를 저장할 수 있습니다.');
  }
  const result = await host('settings', { settings });
  setDirty(false);
  renderState(result, true);
  feedback(settings.enabled
    ? '설정을 저장하고 번역을 시작했습니다. 열린 페이지를 새로고침하면 적용됩니다.'
    : '설정을 저장했습니다. 자동 번역은 꺼져 있습니다.');
});

$('pause').onclick = () => action($('pause'), async () => { renderState(await host('pause')); feedback('번역을 일시 정지했습니다.'); });
$('login').onclick = () => action($('login'), async () => { await host('login'); await refresh(); feedback('열린 브라우저에서 계정 선택과 권한 동의를 완료해 주세요.'); });
$('relogin').onclick = () => action($('relogin'), async () => { await host('login', { accountId: status.active }); await refresh(); feedback('브라우저에서 다시 로그인해 주세요.'); });
$('cancel-login').onclick = () => action($('cancel-login'), async () => { await host('cancelLogin'); await refresh(); feedback('로그인을 취소했습니다.'); });
$('logout').onclick = () => action($('logout'), async () => { const result = await host('logout', { accountId: status.active }); setDirty(false); await refresh(true); $('model').replaceChildren(new Option('계정 연결 후 직접 선택', '')); feedback(result.message, !result.revoked); });
$('accounts').onchange = () => action($('accounts'), async () => { setDirty(false); renderState(await host('switchAccount', { accountId: $('accounts').value }), true); await loadModels(true); feedback('계정을 변경했습니다. 번역 모델을 선택하고 시작해 주세요.'); });
$('refresh-models').onclick = () => action($('refresh-models'), () => loadModels(true));
$('test-model').onclick = () => action($('test-model'), async () => {
  if (dirty) throw new Error('먼저 아래 ‘설정 저장·번역 시작’ 버튼으로 설정을 저장해 주세요.');
  $('test-result').textContent = '번역 확인 중…';
  const result = await rpc('TRANSLATE_TEXT', { texts: [status.settings.targetLanguage === 'en' ? '방송에 참여해 주셔서 감사합니다!' : 'Thank you for joining the live stream!'] });
  $('test-result').lang = result.targetLanguage ?? status.settings.targetLanguage ?? 'ko';
  $('test-result').dir = 'auto';
  $('test-result').textContent = result.translations[0];
});
$('clear-cache').onclick = () => action($('clear-cache'), async () => { await host('clearCache'); feedback('번역 캐시를 비웠습니다.'); });
$('image-open').onclick = () => rpc('TAB_ACTION', { action: 'image-file' }).catch(e => feedback(e.message, true));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') {
    if (changes.connected || changes.activeAccount) refresh().then(() => loadModels(true)).catch(e => feedback(e.message, true));
    else if (changes.queue) refresh().catch(() => {});
  }
});

await refresh(true)
  .then(async () => {
    await loadModels(true).catch(() => {});
    void loadImageModels(false).catch(() => {});
    if ($('provider').value === 'cli') await detectClis();
  })
  .catch(e => {
    feedback(e.message, true);
    $('account-status').textContent = '로컬 보조 프로그램에 연결할 수 없습니다.';
    switchTab('guide');
    $('setup-help').open = true;
  });

await host('ocrLanguages')
  .then(({ languages }) => {
    for (const language of languages) $('ocrLanguage').add(new Option(`${language.name} · ${language.tag}`, language.tag));
    $('ocrLanguage').value = status?.settings.ocrLanguage ?? '';
  })
  .catch(() => { $('vision-status').textContent += ' Windows OCR은 현재 사용할 수 없습니다.'; });

setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 4000);
