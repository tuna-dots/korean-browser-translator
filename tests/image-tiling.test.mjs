import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeTileRegions, dedupeRegions } from '../extension/image-utils.mjs';
import { wrapText, fitText } from '../extension/typesetter.mjs';

test('mergeTileRegions maps tile-local coordinates to full image and deduplicates overlap boxes', () => {
  const imageW = 800;
  const imageH = 3200;
  const tile1 = { x: 0, y: 0, w: 800, h: 1700 };
  const tile2 = { x: 0, y: 1500, w: 800, h: 1700 };
  const merged = mergeTileRegions([
    {
      tile: tile1,
      result: {
        sourceLanguage: 'ja',
        targetLanguage: 'ko',
        regions: [
          { box: [100, 100, 300, 100], original: 'おはよう', translation: '좋은 아침', align: 'center', color: '#000' },
          // Box sitting in the overlap zone (y ~ 1550..1650)
          { box: [200, 912, 400, 59], original: 'こんにちは', translation: '안녕하세요', align: 'center', color: '#000' },
        ],
      },
    },
    {
      tile: tile2,
      result: {
        sourceLanguage: 'ja',
        targetLanguage: 'ko',
        regions: [
          // Same overlap box detected in tile2 (y ~ 1550..1650 -> local y ~ 50..150 -> ~29..88 in 0..1000)
          { box: [200, 29, 400, 59], original: 'こんにちは！', translation: '안녕하세요!', align: 'center', color: '#000' },
          { box: [150, 800, 350, 100], original: 'またね', translation: '또 봐요', align: 'center', color: '#000' },
        ],
      },
    },
  ], imageW, imageH);

  assert.equal(merged.sourceLanguage, 'ja');
  assert.equal(merged.regions.length, 3);
  assert.equal(merged.regions[0].translation, '좋은 아침');
  assert.equal(merged.regions[1].translation, '안녕하세요!');
  assert.equal(merged.regions[2].translation, '또 봐요');
  // Bottom box y should map near (1500 + 0.8 * 1700) / 3200 * 1000 = 893.8
  assert.ok(merged.regions[2].box[1] > 880 && merged.regions[2].box[1] < 910);
});

test('dedupeRegions removes nested substring fragments while preserving distinct adjacent vertical columns', () => {
  const input = [
    { box: [45, 362, 175, 115], original: 'マイ', translation: '마이', align: 'center', color: 'auto' },
    { box: [48, 360, 295, 588], original: 'マイクロビキニ', translation: '마이크로 비키니', align: 'center', color: 'auto' },
    { box: [25, 682, 180, 292], original: 'きて!!', translation: '입어줘!!', align: 'center', color: 'auto' },
    { box: [868, 828, 102, 74], original: 'DOJIN R-18 ADULT ONLY', translation: '동인 R-18 성인 전용', align: 'center', color: 'auto' },
    { box: [880, 875, 78, 24], original: 'ADULT ONLY', translation: '성인 전용', align: 'center', color: 'auto' },
  ];
  const out = dedupeRegions(input);
  assert.deepEqual(out.map(r => r.translation), ['마이크로 비키니', '입어줘!!', '동인 R-18 성인 전용']);
});

test('wrapText wraps Korean sentences on word boundaries before splitting characters', () => {
  const fakeCtx = { measureText: text => ({ width: text.length * 10 }) };
  const lines = wrapText(fakeCtx, '오늘 방송 진짜 재밌었다', 70);
  assert.deepEqual(lines, ['오늘 방송', '진짜 재밌었다']);
});

test('wrapText balances line widths across multi-line Korean manga dialogue without orphan words', () => {
  const fakeCtx = { measureText: text => ({ width: text.length * 10 }) };
  const lines = wrapText(fakeCtx, '잠깐만 선생님 지금 바로 출발하는 거야?', 140);
  assert.equal(lines.length, 2);
  // Balanced split avoids leaving a tiny single-word orphan like "거야?" on line 2.
  assert.ok(lines[1].length >= 8, `expected balanced second line, got: ${JSON.stringify(lines)}`);
  assert.equal(lines.join(' '), '잠깐만 선생님 지금 바로 출발하는 거야?');
});

test('fitText shrinks font size to avoid splitting intact Korean words mid-word', () => {
  let fontSize = 20;
  const fakeCtx = {
    set font(value) {
      const m = String(value).match(/(\d+(?:\.\d+)?)px/);
      if (m) fontSize = Number(m[1]);
    },
    get font() { return `700 ${fontSize}px sans-serif`; },
    measureText: text => ({ width: text.length * fontSize }),
  };
  const { size, lines } = fitText(fakeCtx, '선생님, 오늘도 야근이야?', 140, 220, 38, 700);
  assert.ok(size <= 28, `expected font size <= 28 so "야근이야?" fits whole, got ${size}`);
  assert.deepEqual(lines, ['선생님,', '오늘도', '야근이야?']);
});

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Vault } from '../host/vault.mjs';
import { Service } from '../host/service.mjs';

function memCrypto() {
  return {
    protect: async text => Buffer.from(text, 'utf8').toString('base64'),
    unprotect: async data => Buffer.from(data, 'base64').toString('utf8'),
  };
}

function sseJson(obj) {
  const payload = `data: ${JSON.stringify({ type: 'response.completed', response: { output: [{ content: [{ type: 'output_text', text: JSON.stringify(obj) }] }] } })}\n\n`;
  return new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(payload)); c.close(); },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('image typeset preserves valid Korean regions when copyright footer stays English, and retries once when first scan returns empty regions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-poster-'));
  let calls = 0;
  const fetcher = async (url, options = {}) => {
    calls++;
    if (calls === 1) {
      // First scan misses stylized poster title -> empty regions
      return sseJson({ original: '', translation: '', source_language: 'und', regions: [] });
    }
    if (calls === 2) {
      // Empty-region retry detects both stylized title and copyright footer
      const body = JSON.parse(options.body);
      assert.match(body.input[0].content[0].text, /stylized graphic titles/i);
      return sseJson({
        original: '魔法少女 ヘヴィキャリバー\n© NEXON Games & Yostar',
        translation: '마법소녀 헤비 캘리버\n© NEXON Games & Yostar',
        source_language: 'ja',
        regions: [
          { box: [150, 720, 700, 140], original: '魔法少女 ヘヴィキャリバー', translation: '마법소녀 헤비 캘리버', align: 'center', color: '#ffffff' },
          { box: [300, 940, 400, 40], original: '© NEXON Games & Yostar', translation: '© NEXON Games & Yostar', align: 'center', color: '#111111' },
        ],
      });
    }
    // Correction attempt for copyright footer still returns English copyright unchanged
    return sseJson({ translations: [[0, 'en', '© NEXON Games & Yostar']] });
  };
  try {
    const service = new Service(dir, () => {}, { vault: new Vault(dir, memCrypto()), fetcher });
    await service.init();
    await service.dispatch({ action: 'setProviderKey', provider: 'openai_api', apiKey: 'sk-test1234' });
    await service.dispatch({ action: 'settings', settings: { provider: 'openai_api', model: 'gpt-4.1-mini', enabled: true } });
    const result = await service.dispatch({ action: 'image', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', typeset: true });
    assert.equal(result.regions.length, 1);
    assert.equal(result.regions[0].translation, '마법소녀 헤비 캘리버');
    assert.equal(result.translation, '마법소녀 헤비 캘리버');
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('dedicated imageProvider/imageModel overrides text provider and editImageRegion supports Gemini and OpenAI APIs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-img-edit-'));
  const seen = [];
  const fetcher = async (url, options = {}) => {
    seen.push({ url: String(url), method: options.method ?? 'GET', isForm: options.body instanceof FormData });
    if (String(url).includes('generativelanguage.googleapis.com') && String(url).includes('/models?pageSize=')) {
      return new Response(JSON.stringify({
        models: [
          { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.1-flash-image-preview', displayName: 'Gemini 3.1 Flash Image', supportedGenerationMethods: ['generateContent'] },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('generativelanguage.googleapis.com') && String(url).includes(':streamGenerateContent')) {
      if (String(url).includes('gemini-2.5-flash')) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'models/gemini-2.5-flash is not found' } }), { status: 404, headers: { 'content-type': 'application/json' } });
      }
      const reqBody = JSON.parse(options.body);
      assert.ok(Array.isArray(reqBody.safetySettings) && reqBody.safetySettings.some(s => s.category === 'HARM_CATEGORY_SEXUALLY_EXPLICIT' && s.threshold === 'BLOCK_NONE'));
      const chunk = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: 'thinking about manga bubbles...' }, { text: JSON.stringify({ original: 'ネル!!', translation: '네루!!', source_language: 'ja', regions: [{ box: [600, 50, 412, 250], original: 'ネル!!', translation: '네루!!', align: 'center', color: '#ffffff' }] }) }] } }] })}\n\n`;
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(chunk)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (String(url).includes('generativelanguage.googleapis.com') && String(url).includes(':generateContent')) {
      const editBody = JSON.parse(options.body);
      const promptText = editBody.contents?.[0]?.parts?.[0]?.text ?? '';
      seen.push({ url: String(url), kind: 'gemini_edit', prompt: promptText });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, inlineData: { mimeType: 'image/png', data: 'RFJBRlQ=' } }, { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/images/edits')) {
      return new Response(JSON.stringify({ data: [{ b64_json: '/9j/4AAQ' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('Unexpected URL: ' + url);
  };
  try {
    const service = new Service(dir, () => {}, { vault: new Vault(dir, memCrypto()), fetcher });
    await service.init();
    await service.dispatch({ action: 'setProviderKey', provider: 'openai_api', apiKey: 'sk-test-openai' });
    await service.dispatch({ action: 'setProviderKey', provider: 'gemini_api', apiKey: 'AIzaTestGeminiKey' });
    await service.dispatch({
      action: 'settings',
      settings: {
        provider: 'openai_api',
        model: 'gpt-4.1-mini',
        imageProvider: 'gemini_api',
        imageModel: 'gemini-3.8-flash',
        imageEditMode: 'hybrid',
        imageEditProvider: 'gemini_api',
        imageEditModel: 'gemini-3.1-flash-image-preview',
        enabled: true,
      },
    });
    const imgRes = await service.dispatch({ action: 'image', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', typeset: true });
    assert.equal(imgRes.provider, 'gemini_api');
    assert.equal(imgRes.model, 'gemini-3.8-flash');
    assert.equal(imgRes.regions[0].translation, '네루!!');

    const gemEdit = await service.dispatch({ action: 'editImageRegion', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', original: 'ネル!!', translation: '네루!!', targetLanguage: 'ko' });
    assert.equal(gemEdit.provider, 'gemini_api');
    assert.equal(gemEdit.model, 'gemini-3.1-flash-image-preview');
    assert.match(gemEdit.dataUrl, /^data:image\/png;base64,/);
    assert.match(seen.findLast(s => s.kind === 'gemini_edit').prompt, /Do NOT draw, write, or generate ANY text/i);

    await service.dispatch({ action: 'settings', settings: { imageEditMode: 'hybrid_styled', enabled: true } });
    const gemStyled = await service.dispatch({ action: 'editImageRegion', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', original: 'ネル!!', translation: '네루!!', targetLanguage: 'ko', styleMode: 'styled_text' });
    assert.equal(gemStyled.provider, 'gemini_api');
    assert.match(seen.findLast(s => s.kind === 'gemini_edit').prompt, /decorative typography style/i);

    await service.dispatch({ action: 'settings', settings: { imageEditProvider: 'openai_api', imageEditModel: 'gpt-image-1', enabled: true } });
    const oaiEdit = await service.dispatch({ action: 'editImageRegion', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', original: 'ネル!!', translation: '네루!!', targetLanguage: 'ko' });
    assert.equal(oaiEdit.provider, 'openai_api');
    assert.equal(oaiEdit.model, 'gpt-image-1');
    assert.match(oaiEdit.dataUrl, /^data:image\/jpeg;base64,/);
    assert.ok(seen.some(s => s.url.includes('/images/edits') && s.isForm === true));

    // Poisoned cross-provider model AND retired 404 model both auto-recover via live /models catalog.
    const rawState = await service.vault.load();
    rawState.settings.providerModels.gemini_api = 'gpt-5.4';
    rawState.settings.imageModel = '';
    const cleanImgRes = await service.dispatch({ action: 'image', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', typeset: true });
    assert.equal(cleanImgRes.provider, 'gemini_api');
    assert.equal(cleanImgRes.model, 'gemini-3.8-flash');

    rawState.settings.imageModel = 'gemini-2.5-flash';
    const recoveredImgRes = await service.dispatch({ action: 'image', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', typeset: true });
    assert.equal(recoveredImgRes.model, 'gemini-3.8-flash');
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('imageSplitTranslate extracts text via local Vision (stripping <think>) and translates via main text provider', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbt-split-'));
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes('127.0.0.1:11434/api/chat')) {
      const body = JSON.parse(options.body);
      assert.equal(body.think, false);
      assert.equal(body.model, 'qwen3-vl:8b');
      const ndjson = JSON.stringify({
        message: {
          content: '<think>checking manga cover</think>{"original":"ネル!!\\nマイクロビキニ","source_language":"ja","regions":[{"box":[666,23,983,293],"original":"ネル!!","align":"center","color":"#ffffff"},{"box":[39,363,370,966],"original":"マイクロビキニ","align":"center","color":"#ff3377"}]}',
        },
        done: true,
      }) + '\n';
      return new Response(ndjson, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
    }
    if (String(url).includes('api.openai.com/v1/responses')) {
      return sseJson({ translations: [[0, 'ja', '네루!!'], [1, 'ja', '마이크로 비키니']] });
    }
    throw new Error('Unexpected URL: ' + url);
  };
  try {
    const service = new Service(dir, () => {}, { vault: new Vault(dir, memCrypto()), fetcher });
    await service.init();
    await service.dispatch({ action: 'setProviderKey', provider: 'openai_api', apiKey: 'sk-test-main' });
    await service.dispatch({
      action: 'settings',
      settings: {
        provider: 'openai_api',
        model: 'gpt-4.1-mini',
        imageProvider: 'local_llm',
        imageModel: 'qwen3-vl:8b',
        imageSplitTranslate: true,
        localInpaintEnabled: true,
        localInpaintEndpoint: 'http://127.0.0.1:18180',
        enabled: true,
      },
    });
    const res = await service.dispatch({ action: 'image', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', typeset: true });
    assert.equal(res.mode, 'vision_split');
    assert.equal(res.regions.length, 2);
    assert.equal(res.regions[0].translation, '네루!!');
    assert.deepEqual(res.regions[0].box, [666, 23, 317, 270]);
    assert.equal(res.regions[1].translation, '마이크로 비키니');
    assert.deepEqual(res.regions[1].box, [39, 363, 331, 603]);
    assert.ok(calls.some(u => u.includes('127.0.0.1:11434/api/chat')));
    assert.ok(calls.some(u => u.includes('api.openai.com/v1/responses')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
