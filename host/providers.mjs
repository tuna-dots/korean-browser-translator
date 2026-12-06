import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError, LIMITS } from '../shared/policy.mjs';
import { CLI_PRESETS, normalizeEndpoint } from '../shared/providers.mjs';
import { checkedFetch, apiError } from './http.mjs';
import { runPowerShell } from './windows.mjs';

const OPENAI_BASE = 'https://api.openai.com/v1';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GROK_BASE = 'https://api.x.ai/v1';
const CLAUDE_BASE = 'https://api.anthropic.com/v1';
const GEMINI_SAFETY_SETTINGS = Object.freeze([
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
]);

export function providerConnectionKey(settings = {}) {
  const provider=settings.provider??'chatgpt_oauth';
  if(provider==='local_llm')return`${provider}:${settings.localEndpoint??''}`;
  if(provider==='cli')return`${provider}:${settings.cliPreset??'codex'}:${settings.cliCommand??''}:${settings.cliArgs??''}`;
  return provider;
}

export function parseArgString(input = '') {
  const args = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < input.length) current += input[++i];
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) { args.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

function parseDataUrl(dataUrl) {
  const match = typeof dataUrl === 'string' && dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/);
  if (!match) throw new AppError('invalid_image', '이미지 데이터 형식이 올바르지 않습니다.');
  return { mimeType: match[1], base64: match[2] };
}

function splitContent(content) {
  if (typeof content === 'string') return { text: content, images: [] };
  if (Array.isArray(content)) {
    const texts = [];
    const images = [];
    for (const part of content) {
      if (part?.type === 'input_text' && typeof part.text === 'string') texts.push(part.text);
      else if (part?.type === 'input_image' && typeof part.image_url === 'string') images.push(part.image_url);
    }
    return { text: texts.join('\n'), images };
  }
  return { text: String(content ?? ''), images: [] };
}

function normalizeModelItem(slug, displayName = slug) {
  return { slug, display_name: displayName || slug, image: 'unverified' };
}

async function readSSEChunks(body, onData, onActivity = () => {}) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    if (buffer.length > 1000000) throw new AppError('stream_limit', '응답 스트림 크기가 너무 큽니다.');
    let end;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const event = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = event.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') continue;
      onActivity('receiving');
      onData(data);
    }
  }
}

async function readChatCompletionsStream(response, onDelta = () => {}, onActivity = () => {}) {
  const contentType = response.headers?.get?.('content-type') ?? '';
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const json = await response.json();
    const content = json?.choices?.[0]?.message?.content;
    const text = typeof content === 'string'
      ? content
      : Array.isArray(content) ? content.map(p => p?.text ?? '').join('') : '';
    if (!text.trim()) throw new AppError('output_invalid', '번역 응답이 비어 있습니다.');
    onActivity('receiving');
    onDelta(text);
    return text;
  }
  let text = '';
  await readSSEChunks(response.body, data => {
    let parsed;
    try { parsed = JSON.parse(data); } catch { return; }
    if (parsed?.error) throw apiError(parsed.error.code ?? 'response_failed', 0, response.headers?.get?.('x-request-id') ?? '', parsed.error.param);
    const choice = parsed?.choices?.[0];
    const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
    if (typeof delta === 'string' && delta) {
      text += delta;
      if (text.length > LIMITS.output) throw new AppError('output_limit', '번역 응답이 너무 깁니다.');
      onDelta(delta);
    }
  }, onActivity);
  if (!text.trim() || text.length > LIMITS.output) throw new AppError('output_invalid', '번역 응답이 비어 있거나 너무 큽니다.');
  return text;
}

async function readGeminiStream(response, onDelta = () => {}, onActivity = () => {}) {
  const contentType = response.headers?.get?.('content-type') ?? '';
  let refusedReason = '';
  const extract = payload => {
    const candidate = payload?.candidates?.[0];
    const blockReason = payload?.promptFeedback?.blockReason;
    const finishReason = candidate?.finishReason;
    if (blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY'].includes(finishReason)) {
      refusedReason = blockReason || finishReason || 'SAFETY';
    }
    return (candidate?.content?.parts ?? [])
      .filter(part => typeof part?.text === 'string' && part.thought !== true)
      .map(part => part.text)
      .join('');
  };
  const refusalError = () => new AppError(
    'model_refused',
    refusedReason
      ? `모델이 안전 정책(${refusedReason})으로 이 이미지/문장의 번역을 거부했습니다. 다른 공급자나 로컬 LLM을 사용해 주세요.`
      : '모델이 이 묶음의 번역을 거부했습니다. 원문을 유지하고 다른 글은 계속 번역합니다.',
  );
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const payload = await response.json();
    const text = extract(payload);
    if (!text.trim()) {
      if (refusedReason) throw refusalError();
      throw new AppError('output_invalid', '번역 응답이 비어 있습니다.');
    }
    onActivity('receiving');
    onDelta(text);
    return text;
  }
  let text = '';
  await readSSEChunks(response.body, data => {
    let parsed;
    try { parsed = JSON.parse(data); } catch { return; }
    if (parsed?.error) throw apiError(parsed.error.status ?? 'response_failed', parsed.error.code ?? 0);
    const piece = extract(parsed);
    if (piece) {
      text += piece;
      if (text.length > LIMITS.output) throw new AppError('output_limit', '번역 응답이 너무 깁니다.');
      onDelta(piece);
    }
  }, onActivity);
  if (!text.trim()) {
    if (refusedReason) throw refusalError();
    throw new AppError('output_invalid', '번역 응답이 비어 있습니다.');
  }
  if (text.length > LIMITS.output) throw new AppError('output_invalid', '번역 응답이 너무 큽니다.');
  return text;
}

async function readClaudeStream(response, onDelta = () => {}, onActivity = () => {}) {
  const contentType = response.headers?.get?.('content-type') ?? '';
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const payload = await response.json();
    const text = (payload?.content ?? []).filter(part => part?.type === 'text').map(part => part.text).join('');
    if (!text.trim()) throw new AppError('output_invalid', '번역 응답이 비어 있습니다.');
    onActivity('receiving');
    onDelta(text);
    return text;
  }
  let text = '';
  await readSSEChunks(response.body, data => {
    let parsed;
    try { parsed = JSON.parse(data); } catch { return; }
    if (parsed?.type === 'error') {
      throw apiError(parsed.error?.type ?? 'response_failed', 0);
    }
    if (parsed?.type === 'content_block_delta' && parsed?.delta?.type === 'text_delta' && typeof parsed.delta.text === 'string') {
      text += parsed.delta.text;
      if (text.length > LIMITS.output) throw new AppError('output_limit', '번역 응답이 너무 깁니다.');
      onDelta(parsed.delta.text);
    }
  }, onActivity);
  if (!text.trim() || text.length > LIMITS.output) throw new AppError('output_invalid', '번역 응답이 비어 있거나 너무 큽니다.');
  return text;
}

export function extractJsonPayload(raw) {
  const cleaned = String(raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!cleaned) return '';
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) return cleaned.slice(start, end + 1);
  return cleaned;
}

function whereCommand(name) {
  const res = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
  if (res.status !== 0 || !res.stdout) return '';
  const lines = res.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (process.platform === 'win32') {
    const preferred = lines.find(line => /\.(exe|cmd|bat)$/i.test(line));
    return preferred ?? lines[0] ?? '';
  }
  return lines[0] ?? '';
}

export async function detectInstalledClis() {
  const results = [];
  const npmBin = process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : '';
  for (const preset of ['codex', 'gemini', 'claude']) {
    let found = whereCommand(preset);
    if (!found && npmBin) {
      for (const ext of ['.cmd', '.exe']) {
        const candidate = path.join(npmBin, `${preset}${ext}`);
        try { await fs.access(candidate); found = candidate; break; } catch {}
      }
    }
    results.push({ id: preset, name: CLI_PRESETS[preset].name, installed: Boolean(found), path: found });
  }
  return results;
}

export function buildCliInvocation({ cliPreset = 'codex', cliCommand = '', cliArgs = '', model = '' }) {
  const extra = parseArgString(cliArgs);
  const preset = CLI_PRESETS[cliPreset] ?? CLI_PRESETS.codex;
  const executable = cliCommand?.trim() || preset.command;
  if (!executable) throw new AppError('not_connected', '설정에서 실행할 CLI 명령 또는 경로를 입력해 주세요.');
  let args = [];
  if (cliPreset === 'codex') {
    args = ['exec', ...(model ? ['-m', model] : []), ...extra, '-'];
  } else if (cliPreset === 'gemini') {
    args = [...(model ? ['-m', model] : []), ...extra, '-p', ''];
  } else if (cliPreset === 'claude') {
    args = ['-p', ...(model ? ['--model', model] : []), ...extra];
  } else {
    args = [...extra];
  }
  return { executable, args };
}

export async function defaultCliRunner({ executable, args, prompt, signal }) {
  return new Promise((resolve, reject) => {
    const isWindowsBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
    const resolved = !path.isAbsolute(executable) ? (whereCommand(executable) || executable) : executable;
    const useCmd = process.platform === 'win32' && (isWindowsBatch || /\.(cmd|bat)$/i.test(resolved));
    const child = useCmd
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', resolved, ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(resolved, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const onAbort = () => {
      try { child.kill(); } catch {}
      finish(reject, new AppError('cancelled', '번역이 취소되었습니다.'));
    };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(reject, new AppError('request_timeout', 'CLI 번역 응답 시간이 초과되었습니다.'));
    }, 90000);
    child.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8');
      if (stdout.length > LIMITS.output * 2) {
        try { child.kill(); } catch {}
        finish(reject, new AppError('output_limit', 'CLI 응답이 너무 깁니다.'));
      }
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < 4000) stderr += chunk.toString('utf8');
    });
    child.on('error', err => {
      finish(reject, new AppError('not_connected', err.code === 'ENOENT' ? `CLI 명령(${executable})을 찾을 수 없습니다. 설치 경로를 확인해 주세요.` : `CLI 실행 실패: ${err.message}`));
    });
    child.on('close', code => {
      if (code !== 0) {
        finish(reject, new AppError('response_failed', `CLI가 오류 코드(${code})로 종료되었습니다.${stderr.trim() ? ' ' + stderr.trim().slice(0, 160) : ''}`));
        return;
      }
      finish(resolve, stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

export async function listProviderModels(provider, { apiKey = '', localEndpoint = '', cliPreset = 'codex', includeImageModels = false, fetcher = fetch } = {}) {
  if (provider === 'openai_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 OpenAI API 키를 입력해 주세요.');
    const value = await (await checkedFetch(`${OPENAI_BASE}/models`, { headers: { Authorization: `Bearer ${apiKey}` } }, fetcher)).json();
    const list = Array.isArray(value?.data) ? value.data : [];
    const seen = new Set();
    const models = list
      .map(m => m?.id)
      .filter(id => typeof id === 'string' && /^(?:gpt-|o[1-9]|chatgpt-)/i.test(id) && !(includeImageModels ? /(?:audio|realtime|transcribe|tts|whisper|embedding|moderation|sora|search)/i : /(?:audio|realtime|transcribe|tts|whisper|embedding|moderation|image|sora|search)/i).test(id) && !seen.has(id) && seen.add(id))
      .sort((a, b) => a.localeCompare(b))
      .map(id => normalizeModelItem(id, id));
    return models.length ? models : [normalizeModelItem('gpt-4.1-mini', 'gpt-4.1-mini'), normalizeModelItem('gpt-4.1', 'gpt-4.1')];
  }
  if (provider === 'gemini_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 Gemini API 키를 입력해 주세요.');
    const value = await (await checkedFetch(`${GEMINI_BASE}/models?pageSize=100`, { headers: { 'x-goog-api-key': apiKey } }, fetcher)).json();
    const list = Array.isArray(value?.models) ? value.models : [];
    const seen = new Set();
    const models = list
      .filter(m => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map(m => ({ slug: String(m.name ?? '').replace(/^models\//, ''), display_name: m.displayName || String(m.name ?? '').replace(/^models\//, '') }))
      .filter(m => m.slug && !/(?:embedding|aqa|imagen|veo|tts)/i.test(m.slug) && !seen.has(m.slug) && seen.add(m.slug))
      .map(m => normalizeModelItem(m.slug, m.display_name));
    return models.length ? models : [normalizeModelItem('gemini-3.8-flash', 'Gemini 3.8 Flash'), normalizeModelItem('gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite')];
  }
  if (provider === 'grok_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 Grok (xAI) API 키를 입력해 주세요.');
    const value = await (await checkedFetch(`${GROK_BASE}/models`, { headers: { Authorization: `Bearer ${apiKey}` } }, fetcher)).json();
    const list = Array.isArray(value?.data) ? value.data : [];
    const seen = new Set();
    const models = list
      .map(m => m?.id)
      .filter(id => typeof id === 'string' && id && !/image|video/i.test(id) && !seen.has(id) && seen.add(id))
      .sort((a, b) => a.localeCompare(b))
      .map(id => normalizeModelItem(id, id));
    return models.length ? models : [normalizeModelItem('grok-3-mini', 'Grok 3 Mini'), normalizeModelItem('grok-3', 'Grok 3')];
  }
  if (provider === 'claude_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 Claude (Anthropic) API 키를 입력해 주세요.');
    const value = await (await checkedFetch(`${CLAUDE_BASE}/models?limit=100`, { headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } }, fetcher)).json();
    const list = Array.isArray(value?.data) ? value.data : [];
    const seen = new Set();
    const models = list
      .filter(m => typeof m?.id === 'string' && !seen.has(m.id) && seen.add(m.id))
      .map(m => normalizeModelItem(m.id, m.display_name || m.id));
    return models.length ? models : [normalizeModelItem('claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5'), normalizeModelItem('claude-3-5-haiku-latest', 'Claude 3.5 Haiku')];
  }
  if (provider === 'local_llm') {
    const endpoint = normalizeEndpoint(localEndpoint || 'http://127.0.0.1:11434/v1');
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const seen = new Set();
    try {
      const value = await (await checkedFetch(`${endpoint}/models`, { headers }, fetcher)).json();
      const list = Array.isArray(value?.data) ? value.data : Array.isArray(value?.models) ? value.models : [];
      const models = list
        .map(m => typeof m === 'string' ? m : (m?.id ?? m?.name ?? m?.slug ?? ''))
        .filter(id => id && !seen.has(id) && seen.add(id))
        .map(id => normalizeModelItem(id, id));
      if (models.length) return models;
    } catch {}
    // Ollama native fallback (/api/tags)
    const origin = new URL(endpoint).origin;
    const value = await (await checkedFetch(`${origin}/api/tags`, { headers }, fetcher)).json();
    const list = Array.isArray(value?.models) ? value.models : [];
    return list
      .map(m => m?.name ?? m?.model ?? '')
      .filter(id => id && !seen.has(id) && seen.add(id))
      .map(id => normalizeModelItem(id, id));
  }
  if (provider === 'cli') {
    const defaults = {
      codex: [normalizeModelItem('', 'CLI 기본 모델 사용'), normalizeModelItem('gpt-5.4', 'gpt-5.4'), normalizeModelItem('gpt-5-mini', 'gpt-5-mini')],
      gemini: [normalizeModelItem('', 'CLI 기본 모델 사용'), normalizeModelItem('gemini-2.5-flash', 'Gemini 2.5 Flash'), normalizeModelItem('gemini-2.5-pro', 'Gemini 2.5 Pro')],
      claude: [normalizeModelItem('', 'CLI 기본 모델 사용'), normalizeModelItem('sonnet', 'Claude Sonnet'), normalizeModelItem('haiku', 'Claude Haiku')],
      custom: [normalizeModelItem('', 'CLI 기본 모델 사용')],
    };
    return defaults[cliPreset] ?? defaults.custom;
  }
  return [];
}

export async function requestProvider({
  provider, model, apiKey = '', localEndpoint = '', cliPreset = 'codex', cliCommand = '', cliArgs = '',
  content, instructions, reasoningEffort, format, signal, onDelta = () => {}, onActivity = () => {},
  fetcher = fetch, cliRunner = defaultCliRunner, completeOpenAIResponse,
}) {
  const timeoutMs = provider === 'local_llm' ? 180000 : 90000;
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]);
  const { text: userText, images } = splitContent(content);

  if (provider === 'openai_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 OpenAI API 키를 입력해 주세요.');
    const body = { model, instructions, input: [{ role: 'user', content }], store: false, stream: true };
    if (format) body.text = { format };
    if (reasoningEffort && reasoningEffort !== 'default') body.reasoning = { effort: reasoningEffort };
    onActivity('sent');
    const response = await checkedFetch(`${OPENAI_BASE}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: requestSignal,
    }, fetcher);
    return await completeOpenAIResponse(response, onDelta, onActivity);
  }

  if (provider === 'gemini_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 Gemini API 키를 입력해 주세요.');
    const parts = [];
    if (userText) parts.push({ text: userText });
    for (const dataUrl of images) {
      const { mimeType, base64 } = parseDataUrl(dataUrl);
      parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
    }
    const body = {
      system_instruction: { parts: [{ text: instructions }] },
      contents: [{ role: 'user', parts }],
      safetySettings: GEMINI_SAFETY_SETTINGS,
      generationConfig: { responseMimeType: 'application/json' },
    };
    const cleanModel = String(model ?? '').trim().replace(/^models\//, '');
    onActivity('sent');
    const url = `${GEMINI_BASE}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
    const response = await checkedFetch(url, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: requestSignal,
    }, fetcher);
    return await readGeminiStream(response, onDelta, onActivity);
  }

  if (provider === 'grok_api' || provider === 'local_llm') {
    const isLocal = provider === 'local_llm';
    if (!isLocal && !apiKey) throw new AppError('not_connected', '설정에서 Grok (xAI) API 키를 입력해 주세요.');
    const base = isLocal ? normalizeEndpoint(localEndpoint || 'http://127.0.0.1:11434/v1') : GROK_BASE;
    const isOllama = isLocal && /^https?:\/\/(?:127\.0\.0\.1|localhost):11434(?:\/|$)/i.test(base);
    if (isOllama && process.platform === 'win32' && fetcher === fetch) {
      // Auto-start local Ollama daemon if user hasn't opened it after a reboot.
      const origin = new URL(base).origin;
      const alive = await fetcher(`${origin}/api/tags`, { signal: AbortSignal.timeout(1200) }).then(r => r.ok).catch(() => false);
      if (!alive) {
        const localAppData = process.env.LOCALAPPDATA || '';
        const ollamaExe = localAppData ? path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe') : '';
        if (ollamaExe) {
          const cliExists = await fs.access(ollamaExe).then(() => true).catch(() => false);
          if (cliExists) {
            try {
              const launcher = spawn('powershell.exe', [
                '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
                '-Command', "Start-Process -FilePath $env:KBT_OLLAMA_EXE -ArgumentList @('serve') -WindowStyle Hidden",
              ], {
                windowsHide: true,
                stdio: 'ignore',
                env: { ...process.env, KBT_OLLAMA_EXE: ollamaExe },
              });
              launcher.unref();
              for (let i = 0; i < 12; i++) {
                await new Promise(r => setTimeout(r, 400));
                if (await fetcher(`${origin}/api/tags`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false)) break;
              }
            } catch {}
          }
        }
      }
    }
    if (isOllama) {
      // Use Ollama native /api/chat with think:false & num_ctx:8192 so Qwen3-VL / reasoning models return fast JSON instead of burning all tokens thinking.
      const origin = new URL(base).origin;
      const userMsg = { role: 'user', content: userText };
      if (images.length) userMsg.images = images.map(url => parseDataUrl(url).base64);
      const body = {
        model,
        stream: true,
        think: false,
        format: 'json',
        options: { num_ctx: 8192, temperature: 0.1 },
        messages: [
          { role: 'system', content: instructions },
          userMsg,
        ],
      };
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      onActivity('sent');
      let response = null;
      try {
        response = await checkedFetch(`${origin}/api/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: requestSignal,
        }, fetcher);
      } catch (err) {
        if (err instanceof AppError && (err.code === 'network_error' || err.code === 'model_not_found' || err.details?.status === 404)) {
          response = null;
        } else throw err;
      }
      if (response) {
        const contentType = response.headers?.get?.('content-type') ?? '';
        if (contentType.includes('application/json') && !contentType.includes('ndjson')) {
          const rawText = await response.text();
          let text = '';
          for (const line of rawText.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const parsed = JSON.parse(trimmed);
              if (parsed?.error) throw new AppError('response_failed', `Ollama 오류: ${parsed.error}`);
              const chunk = parsed?.message?.content;
              if (typeof chunk === 'string' && chunk) text += chunk;
            } catch (e) { if (e instanceof AppError) throw e; }
          }
          if (!text.trim()) throw new AppError('output_invalid', '로컬 모델 응답이 비어 있습니다.');
          onActivity('receiving');
          onDelta(text);
          return text;
        }
        const decoder = new TextDecoder();
        let buf = '';
        let text = '';
        for await (const chunk of response.body) {
          buf += decoder.decode(chunk, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            let parsed;
            try { parsed = JSON.parse(line); } catch { continue; }
            if (parsed?.error) throw new AppError('response_failed', `Ollama 오류: ${parsed.error}`);
            const piece = parsed?.message?.content;
            if (typeof piece === 'string' && piece) {
              onActivity('receiving');
              text += piece;
              if (text.length > LIMITS.output) throw new AppError('output_limit', '번역 응답이 너무 깁니다.');
              onDelta(piece);
            }
          }
        }
        if (!text.trim()) throw new AppError('output_invalid', '로컬 모델 응답이 비어 있습니다.');
        return text;
      }
    }
    const messageContent = images.length
      ? [{ type: 'text', text: userText }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))]
      : userText;
    const body = {
      model,
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: messageContent },
      ],
      stream: true,
    };
    if (!images.length && !isLocal) body.response_format = { type: 'json_object' };
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    onActivity('sent');
    const response = await checkedFetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: requestSignal,
    }, fetcher);
    return await readChatCompletionsStream(response, onDelta, onActivity);
  }

  if (provider === 'claude_api') {
    if (!apiKey) throw new AppError('not_connected', '설정에서 Claude (Anthropic) API 키를 입력해 주세요.');
    const messageContent = images.length
      ? [
          ...images.map(dataUrl => {
            const { mimeType, base64 } = parseDataUrl(dataUrl);
            return { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64 } };
          }),
          { type: 'text', text: userText },
        ]
      : userText;
    const body = {
      model,
      max_tokens: 4096,
      system: instructions,
      messages: [{ role: 'user', content: messageContent }],
      stream: true,
    };
    onActivity('sent');
    const response = await checkedFetch(`${CLAUDE_BASE}/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: requestSignal,
    }, fetcher);
    return await readClaudeStream(response, onDelta, onActivity);
  }

  if (provider === 'cli') {
    if (images.length) {
      throw new AppError('vision_unsupported', 'CLI 공급자는 직접 이미지 입력을 지원하지 않습니다. 이미지 설정에서 "Windows 로컬 OCR → 텍스트 번역"을 선택하거나 Vision 지원 API를 사용해 주세요.');
    }
    const { executable, args } = buildCliInvocation({ cliPreset, cliCommand, cliArgs, model });
    const combinedPrompt = `${instructions}\n\n---\n${userText}\n`;
    onActivity('sent');
    const raw = await cliRunner({ executable, args, prompt: combinedPrompt, signal });
    const extracted = extractJsonPayload(raw);
    if (!extracted) throw new AppError('output_invalid', 'CLI에서 유효한 JSON 번역 응답을 받지 못했습니다.');
    onActivity('receiving');
    onDelta(extracted);
    return extracted;
  }

  throw new AppError('invalid_settings', `지원하지 않는 번역 공급자입니다: ${provider}`);
}

export const IMAGE_EDIT_DEFAULTS = Object.freeze({
  openai_api: 'gpt-image-1',
  gemini_api: 'gemini-3.1-flash-image-preview',
});

export function pickLiveProviderModel(provider, models = [], kind = 'vision') {
  const slugs = models.map(m => m?.slug).filter(Boolean);
  if (!slugs.length) return '';
  if (kind === 'image_edit') {
    if (provider === 'gemini_api') {
      const imageModels = slugs.filter(s => /(?:image|nano-banana)/i.test(s) && !/imagen/i.test(s));
      const preferred = imageModels.find(s => /3\.\d.*flash.*image|nano-banana-2/i.test(s))
        ?? imageModels.find(s => /flash.*image/i.test(s))
        ?? imageModels.find(s => /pro.*image/i.test(s))
        ?? imageModels[0];
      return preferred ?? '';
    }
    if (provider === 'openai_api') {
      const imageModels = slugs.filter(s => /^gpt-image-/i.test(s));
      return imageModels.find(s => /^gpt-image-1(?:\.5)?$/i.test(s)) ?? imageModels[0] ?? '';
    }
    return '';
  }
  if (provider === 'gemini_api') {
    const textModels = slugs.filter(s => !/(?:image|nano-banana|tts|audio|live|robotics|computer-use|deep-research|embedding)/i.test(s));
    const scored = [
      s => /^gemini-flash-latest$/i.test(s),
      s => /^gemini-4-hydrogen$/i.test(s),
      s => /^gemini-3\.8-flash$/i.test(s),
      s => /^gemini-3\.\d+-flash$/i.test(s),
      s => /^gemini-3-flash/i.test(s),
      s => /^gemini-.*flash(?!-lite)/i.test(s),
      s => /^gemini-.*flash/i.test(s),
      s => /^gemini-/i.test(s),
    ];
    for (const test of scored) {
      const hit = textModels.find(test);
      if (hit) return hit;
    }
    return textModels[0] ?? slugs[0];
  }
  if (provider === 'openai_api') {
    const textModels = slugs.filter(s => !/image/i.test(s));
    return textModels.find(s => /^gpt-4\.1-mini$/i.test(s)) ?? textModels.find(s => /^gpt-4\.1$/i.test(s)) ?? textModels.find(s => /^gpt-4o/i.test(s)) ?? textModels[0] ?? '';
  }
  return slugs[0];
}

export async function requestImageEdit({
  provider,
  model,
  apiKey = '',
  dataUrl,
  original = '',
  translation = '',
  targetLanguage = 'ko',
  quality = 'balanced',
  styleMode = 'clean_plate',
  signal,
  fetcher = fetch,
}) {
  if (!['openai_api', 'gemini_api'].includes(provider)) {
    throw new AppError('image_edit_unsupported', '이미지 AI 크롭 편집은 OpenAI API 또는 Google Gemini API에서 지원합니다.');
  }
  if (!apiKey) {
    const label = provider === 'openai_api' ? 'OpenAI API' : 'Google Gemini API';
    throw new AppError('not_connected', `이미지 편집을 사용하려면 설정에서 ${label} 키를 입력해 주세요.`);
  }
  const { mimeType, base64 } = parseDataUrl(dataUrl);
  const resolvedModel = (model || IMAGE_EDIT_DEFAULTS[provider] || '').trim().replace(/^models\//, '');
  const targetLabel = targetLanguage === 'ko' ? 'Korean' : targetLanguage === 'en' ? 'English' : targetLanguage;
  const editPrompt = styleMode === 'styled_text'
    ? [
      `This is a 1:1 square cropped region from a manga, comic, or poster illustration.`,
      `1. Cleanly erase the original lettering (${original ? JSON.stringify(original.slice(0, 240)) : 'foreign text'}) and seamlessly reconstruct the underlying background artwork.`,
      `2. Typeset ONLY the exact ${targetLabel} text verbatim, character-for-character with ZERO spelling mistakes or garbled syllables: ${JSON.stringify(String(translation).slice(0, 500))}.`,
      `3. Faithfully preserve the original decorative typography style (font mood, glow, outline, gradient, shadow, angle). Keep all new lettering comfortably inside the original text zone so edges are never clipped.`,
      `4. Keep the exact framing, scale, 1:1 aspect ratio, alignment, faces, eyes, hair, and non-text details pixel-consistent with the input image. Do NOT zoom, stretch, shift, or add extra words or watermarks.`,
    ].join('\n')
    : [
      `This is a 1:1 square cropped region from a manga, comic, or poster illustration.`,
      `Task: Cleanly erase ALL visible text, lettering, speech text, outlines, and glowing halos around the text (${original ? `specifically: ${JSON.stringify(original.slice(0, 240))}` : 'all lettering'}) inside the central area, and seamlessly reconstruct the underlying background artwork (skin, hair, clothing, smoke, shading, gradients, or speech bubble fill).`,
      `STRICT RULES:`,
      `1. Output ONLY a completely text-free, clean illustration. Do NOT draw, write, or generate ANY text, Korean/Japanese/English letters, numbers, symbols, speech bubbles, or watermarks anywhere in the image.`,
      `2. Keep the exact framing, scale, 1:1 aspect ratio, alignment, colors, lighting, and every non-text detail (faces, eyes, hands, clothes, borders) pixel-consistent with the input image. Do NOT zoom, shift, crop, or recompose.`,
      `3. If any outer border strip contains flat padding, keep its position unchanged so alignment stays exact.`,
    ].join('\n');

  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000);

  if (provider === 'openai_api') {
    const bytes = Buffer.from(base64, 'base64');
    const form = new FormData();
    form.append('model', resolvedModel);
    form.append('image', new Blob([bytes], { type: mimeType }), mimeType === 'image/jpeg' ? 'crop.jpg' : 'crop.png');
    form.append('prompt', editPrompt);
    form.append('size', 'auto');
    form.append('quality', quality === 'fast' ? 'low' : quality === 'high' ? 'high' : 'medium');
    form.append('output_format', 'jpeg');
    form.append('output_compression', '88');
    const response = await checkedFetch(`${OPENAI_BASE}/images/edits`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: requestSignal,
    }, fetcher);
    const json = await response.json();
    const outB64 = json?.data?.[0]?.b64_json;
    if (typeof outB64 !== 'string' || !outB64.length) {
      throw new AppError('image_edit_refused', '이미지 편집 모델에서 결과 이미지를 받지 못했습니다.');
    }
    let finalMime = 'image/jpeg', finalData = outB64;
    if (finalData.length > 680000 && process.platform === 'win32') {
      const compressed = await runPowerShell('compress-image.ps1', { base64: finalData, maxDim: 768, quality: 84 }, 20000).catch(() => null);
      if (compressed?.data) { finalMime = compressed.mimeType; finalData = compressed.data; }
    }
    if (finalData.length > 840000) {
      throw new AppError('output_limit', '편집된 이미지 조각이 너무 커서 기본 식질로 대체합니다.');
    }
    return { dataUrl: `data:${finalMime};base64,${finalData}`, provider, model: resolvedModel };
  }

  // Google Gemini native image editing (gemini-3.1-flash-image-preview, gemini-3-pro-image-preview, etc.)
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(resolvedModel)}:generateContent`;
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: editPrompt },
        { inlineData: { mimeType, data: base64 } },
      ],
    }],
    safetySettings: GEMINI_SAFETY_SETTINGS,
    generationConfig: {
      responseModalities: ['IMAGE', 'TEXT'],
    },
  };
  const response = await checkedFetch(url, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: requestSignal,
  }, fetcher);
  const json = await response.json();
  const blockReason = json?.promptFeedback?.blockReason;
  const candidate = json?.candidates?.[0];
  if (blockReason || ['SAFETY', 'IMAGE_SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(candidate?.finishReason)) {
    throw new AppError('image_edit_refused', `이미지 편집 모델이 안전 정책(${blockReason || candidate?.finishReason})으로 이 영역을 거절했습니다.`);
  }
  const parts = candidate?.content?.parts ?? [];
  const imgPart = parts.find(p => !p?.thought && (p?.inlineData?.data || p?.inline_data?.data))
    ?? parts.find(p => p?.inlineData?.data || p?.inline_data?.data);
  let outData = imgPart?.inlineData?.data ?? imgPart?.inline_data?.data;
  let outMime = imgPart?.inlineData?.mimeType ?? imgPart?.inline_data?.mime_type ?? 'image/png';
  if (typeof outData !== 'string' || !outData.length) {
    throw new AppError('image_edit_refused', 'Gemini 이미지 편집 모델이 이미지를 반환하지 않았습니다.');
  }
  if (outData.length > 620000 && process.platform === 'win32') {
    const compressed = await runPowerShell('compress-image.ps1', { base64: outData, maxDim: 768, quality: 86 }, 20000).catch(() => null);
    if (compressed?.data) { outMime = compressed.mimeType; outData = compressed.data; }
  }
  if (outData.length > 840000) {
    throw new AppError('output_limit', '편집된 이미지 조각이 너무 커서 기본 식질로 대체합니다.');
  }
  return { dataUrl: `data:${outMime};base64,${outData}`, provider, model: resolvedModel };
}
