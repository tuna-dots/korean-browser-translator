import { AppError } from './policy.mjs';

export const PROVIDERS = Object.freeze([
  Object.freeze({
    id: 'chatgpt_oauth',
    name: 'ChatGPT 로그인',
    shortName: 'ChatGPT',
    category: 'oauth',
    auth: 'oauth',
    authType: 'oauth',
    defaultEndpoint: 'https://api.openai.com/v1',
    supportsVision: true,
    supportsCustomModel: false,
    supportsReasoning: true,
    defaultModel: '',
    description: '공식 Sign in with ChatGPT 구독 계정으로 연결합니다.',
  }),
  Object.freeze({
    id: 'openai_api',
    name: 'OpenAI API',
    shortName: 'OpenAI',
    category: 'api',
    auth: 'api_key',
    authType: 'api_key',
    defaultEndpoint: 'https://api.openai.com/v1',
    supportsVision: true,
    supportsCustomModel: true,
    supportsReasoning: true,
    defaultModel: 'gpt-4.1-mini',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
    description: 'OpenAI API 키로 Responses API를 직접 호출합니다.',
  }),
  Object.freeze({
    id: 'gemini_api',
    name: 'Google Gemini API',
    shortName: 'Gemini',
    category: 'api',
    auth: 'api_key',
    authType: 'api_key',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
    supportsVision: true,
    supportsCustomModel: true,
    supportsReasoning: false,
    defaultModel: 'gemini-2.5-flash',
    keyPlaceholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
    description: 'Google AI Studio API 키로 Gemini 모델을 호출합니다.',
  }),
  Object.freeze({
    id: 'grok_api',
    name: 'xAI Grok API',
    shortName: 'Grok',
    category: 'api',
    auth: 'api_key',
    authType: 'api_key',
    defaultEndpoint: 'https://api.x.ai/v1',
    supportsVision: true,
    supportsCustomModel: true,
    supportsReasoning: false,
    defaultModel: 'grok-3-mini',
    keyPlaceholder: 'xai-...',
    docsUrl: 'https://console.x.ai/',
    description: 'xAI API 키로 Grok 모델을 호출합니다.',
  }),
  Object.freeze({
    id: 'claude_api',
    name: 'Anthropic Claude API',
    shortName: 'Claude',
    category: 'api',
    auth: 'api_key',
    authType: 'api_key',
    defaultEndpoint: 'https://api.anthropic.com/v1',
    supportsVision: true,
    supportsCustomModel: true,
    supportsReasoning: false,
    defaultModel: 'claude-sonnet-4-5-20250929',
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Anthropic API 키로 Claude 모델을 호출합니다.',
  }),
  Object.freeze({
    id: 'local_llm',
    name: '로컬 LLM',
    shortName: '로컬',
    category: 'local',
    auth: 'optional_key',
    authType: 'optional_api_key',
    defaultEndpoint: 'http://127.0.0.1:11434/v1',
    supportsVision: true,
    supportsCustomModel: true,
    supportsReasoning: false,
    defaultModel: '',
    keyPlaceholder: '선택 사항 (필요한 서버만 입력)',
    description: 'Ollama, LM Studio, vLLM 등 로컬 OpenAI 호환 서버에 연결합니다.',
  }),
  Object.freeze({
    id: 'cli',
    name: '로컬 AI CLI',
    shortName: 'CLI',
    category: 'cli',
    auth: 'none',
    authType: 'cli',
    defaultEndpoint: '',
    supportsVision: false,
    supportsCustomModel: true,
    supportsReasoning: false,
    defaultModel: '',
    description: 'PC에 설치된 Codex · Gemini · Claude CLI 또는 사용자 지정 CLI를 실행합니다.',
  }),
]);

export const PROVIDER_MAP = Object.freeze(Object.fromEntries(PROVIDERS.map(provider => [provider.id, provider])));
export const PROVIDER_IDS = Object.freeze(PROVIDERS.map(provider => provider.id));
export const KEY_PROVIDERS = Object.freeze(['openai_api', 'gemini_api', 'grok_api', 'claude_api', 'local_llm']);
export const API_KEY_PROVIDER_IDS = KEY_PROVIDERS;
export const CLOUD_API_PROVIDER_IDS = Object.freeze(['openai_api', 'gemini_api', 'grok_api', 'claude_api']);

export const CLI_PRESETS = Object.freeze({
  codex: Object.freeze({ id: 'codex', name: 'Codex CLI', command: 'codex', description: 'codex exec - (표준 입력 프롬프트)' }),
  gemini: Object.freeze({ id: 'gemini', name: 'Gemini CLI', command: 'gemini', description: 'gemini -p "" (표준 입력 프롬프트)' }),
  claude: Object.freeze({ id: 'claude', name: 'Claude Code CLI', command: 'claude', description: 'claude -p (표준 입력 프롬프트)' }),
  custom: Object.freeze({ id: 'custom', name: '사용자 지정 CLI', command: '', description: '직접 지정한 실행 파일에 표준 입력으로 프롬프트를 전달합니다.' }),
});

export function providerInfo(id = 'chatgpt_oauth') {
  return PROVIDER_MAP[id] ?? PROVIDER_MAP.chatgpt_oauth;
}
export function isCompatibleProviderModel(provider, slug) {
  const value = String(slug ?? '').trim();
  if (!value) return false;
  if (provider === 'gemini_api') return !/^(?:gpt-|o[1-9]|chatgpt-|claude-|grok-)/i.test(value);
  if (provider === 'openai_api' || provider === 'chatgpt_oauth') return !/^(?:gemini-|claude-|grok-)/i.test(value);
  if (provider === 'claude_api') return !/^(?:gpt-|o[1-9]|chatgpt-|gemini-|grok-)/i.test(value);
  if (provider === 'grok_api') return !/^(?:gpt-|o[1-9]|chatgpt-|gemini-|claude-)/i.test(value);
  return true;
}
export function providerMetadata(id){return PROVIDER_MAP[id]??null;}
export function isProviderId(id){return typeof id==='string'&&Object.hasOwn(PROVIDER_MAP,id);}

export function normalizeEndpoint(raw) {
  if (typeof raw !== 'string') throw new AppError('invalid_settings', '로컬 서버 주소가 올바르지 않습니다.');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) throw new AppError('invalid_settings', '로컬 서버 주소를 300자 이내로 입력해 주세요.');
  let parsed;
  try { parsed = new URL(trimmed); } catch { throw new AppError('invalid_settings', '올바른 http:// 또는 https:// 주소를 입력해 주세요.'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new AppError('invalid_settings', 'http:// 또는 https:// 주소만 사용할 수 있으며 주소에 비밀번호를 넣을 수 없습니다.');
  }
  return parsed.href.replace(/\/+$/, '');
}

export function maskApiKey(key) {
  if (typeof key !== 'string' || !key.trim()) return '';
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}
