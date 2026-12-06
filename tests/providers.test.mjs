import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Vault } from '../host/vault.mjs';
import { Service } from '../host/service.mjs';
import { resolveVenvPython } from '../host/local-inpaint-client.mjs';

function memCrypto() {
  return {
    protect: async text => Buffer.from(text, 'utf8').toString('base64'),
    unprotect: async data => Buffer.from(data, 'base64').toString('utf8'),
  };
}

function sseResponse(lines, headers = {}) {
  const payload = lines.join('\n\n') + '\n\n';
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } });
}

test('resolveVenvPython prefers pythonw.exe over python.exe', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-python-'));
  const scriptsDir = path.join(dir, 'KoreanBrowserTranslator', 'local-inpaint', 'venv', 'Scripts');
  try {
    await fs.mkdir(scriptsDir, { recursive: true });
    await Promise.all([
      fs.writeFile(path.join(scriptsDir, 'python.exe'), ''),
      fs.writeFile(path.join(scriptsDir, 'pythonw.exe'), ''),
    ]);
    assert.equal(resolveVenvPython(dir), path.join(scriptsDir, 'pythonw.exe'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('vault stores API keys encrypted and never leaks plaintext keys in snapshot', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-vault-'));
  try {
    const vault = new Vault(dir, memCrypto());
    await vault.setProviderKey('openai_api', 'sk-proj-supersecret9876');
    await vault.setProviderKey('gemini_api', 'AIzaSyTestSecret4321');
    const snap = await vault.snapshot();
    const serialized = JSON.stringify(snap);
    assert.equal(serialized.includes('supersecret'), false);
    assert.equal(serialized.includes('AIzaSyTestSecret'), false);
    assert.equal(snap.providerKeys.openai_api.configured, true);
    assert.equal(snap.providerKeys.openai_api.hint, '••••9876');
    assert.equal(snap.providerKeys.gemini_api.hint, '••••4321');
    assert.equal(await vault.getProviderKey('openai_api'), 'sk-proj-supersecret9876');
    await vault.setProviderKey('openai_api', '');
    assert.equal((await vault.snapshot()).providerKeys.openai_api.configured, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Gemini API sends x-goog-api-key header (never in URL), streams text and translates images', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-gemini-'));
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.includes('/models?')) {
      return Response.json({ models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }] });
    }
    if (url.includes(':streamGenerateContent')) {
      const body = JSON.parse(options.body);
      const isImage = body.contents[0].parts.some(p => p.inline_data);
      const jsonText = isImage
        ? JSON.stringify({ original: 'HELLO', translation: '안녕하세요', source_language: 'en', regions: [{ box: [100, 100, 400, 200], original: 'HELLO', translation: '안녕하세요', align: 'center', color: '#000000' }] })
        : JSON.stringify({ translations: [[0, 'en', '제미나이 번역 결과']] });
      return sseResponse([`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: jsonText }] } }] })}`]);
    }
    throw new Error('Unexpected URL: ' + url);
  };
  try {
    const service = new Service(dir, () => {}, { vault: new Vault(dir, memCrypto()), fetcher });
    await service.init();
    await service.dispatch({ action: 'setProviderKey', provider: 'gemini_api', apiKey: 'AIzaSecretKey9999' });
    await service.dispatch({ action: 'settings', settings: { provider: 'gemini_api', model: 'gemini-2.5-flash', enabled: true } });
    const { models } = await service.dispatch({ action: 'models', refresh: true });
    assert.equal(models[0].slug, 'gemini-2.5-flash');
    const tr = await service.dispatch({ action: 'translate', texts: ['Hello Gemini'] });
    assert.deepEqual(tr.translations, ['제미나이 번역 결과']);
    const img = await service.dispatch({ action: 'image', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', typeset: true });
    assert.equal(img.translation, '안녕하세요');
    assert.equal(img.regions.length, 1);
    assert.ok(calls.every(c => !c.url.includes('AIzaSecretKey9999')));
    assert.ok(calls.every(c => c.options.headers['x-goog-api-key'] === 'AIzaSecretKey9999'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Grok, Claude, Local LLM (with Ollama fallback) and CLI providers translate cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-multi-'));
  const fetcher = async (url, options = {}) => {
    if (url.startsWith('https://api.x.ai/v1/chat/completions')) {
      return sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: '{"translations":[[0,"en","그록 번역"]]}' } }] })}`,
        'data: [DONE]',
      ]);
    }
    if (url.startsWith('https://api.anthropic.com/v1/messages')) {
      assert.equal(options.headers['x-api-key'], 'sk-ant-test1234');
      assert.equal(options.headers['anthropic-version'], '2023-06-01');
      return sseResponse([
        `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: '{"translations":[[0,"en","클로드 번역"]]}' } })}`,
      ]);
    }
    if (url === 'http://127.0.0.1:11434/v1/models') {
      return new Response('Not Found', { status: 404 });
    }
    if (url === 'http://127.0.0.1:11434/api/tags') {
      return Response.json({ models: [{ name: 'qwen3:8b' }] });
    }
    if (url === 'http://127.0.0.1:11434/v1/chat/completions') {
      return Response.json({ choices: [{ message: { content: '{"translations":[[0,"en","로컬 모델 번역"]]}' } }] });
    }
    throw new Error('Unexpected URL: ' + url);
  };
  const cliCalls = [];
  const cliRunner = async ({ executable, args, prompt }) => {
    cliCalls.push({ executable, args, prompt });
    return '```json\n{"translations":[[0,"en","CLI 번역 완료"]]}\n```';
  };
  try {
    const service = new Service(dir, () => {}, { vault: new Vault(dir, memCrypto()), fetcher, cliRunner });
    await service.init();

    // Grok
    await service.dispatch({ action: 'setProviderKey', provider: 'grok_api', apiKey: 'xai-test1234' });
    await service.dispatch({ action: 'settings', settings: { provider: 'grok_api', model: 'grok-3-mini', enabled: true } });
    assert.deepEqual((await service.dispatch({ action: 'translate', texts: ['Hello Grok'] })).translations, ['그록 번역']);

    // Claude
    await service.dispatch({ action: 'setProviderKey', provider: 'claude_api', apiKey: 'sk-ant-test1234' });
    await service.dispatch({ action: 'settings', settings: { provider: 'claude_api', model: 'claude-sonnet-4-5-20250929', enabled: true } });
    assert.deepEqual((await service.dispatch({ action: 'translate', texts: ['Hello Claude'] })).translations, ['클로드 번역']);

    // Local LLM with Ollama /api/tags fallback
    await service.dispatch({ action: 'settings', settings: { provider: 'local_llm', localEndpoint: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b', enabled: true } });
    const localModels = await service.dispatch({ action: 'models', refresh: true });
    assert.equal(localModels.models[0].slug, 'qwen3:8b');
    assert.deepEqual((await service.dispatch({ action: 'translate', texts: ['Hello Local'] })).translations, ['로컬 모델 번역']);

    // CLI backend
    await service.dispatch({ action: 'settings', settings: { provider: 'cli', cliPreset: 'codex', model: '', enabled: true } });
    assert.deepEqual((await service.dispatch({ action: 'translate', texts: ['Hello CLI'] })).translations, ['CLI 번역 완료']);
    assert.equal(cliCalls.length, 1);
    assert.equal(cliCalls[0].executable, 'codex');
    assert.ok(cliCalls[0].prompt.includes('Hello CLI'));
    await assert.rejects(() => service.dispatch({ action: 'image', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', typeset: true }), /로컬 OCR/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
