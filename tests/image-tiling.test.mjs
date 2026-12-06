import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeTileRegions } from '../extension/image-utils.mjs';
import { wrapText } from '../extension/typesetter.mjs';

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

test('wrapText wraps Korean sentences on word boundaries before splitting characters', () => {
  const fakeCtx = { measureText: text => ({ width: text.length * 10 }) };
  const lines = wrapText(fakeCtx, '오늘 방송 진짜 재밌었다', 70);
  assert.deepEqual(lines, ['오늘 방송', '진짜 재밌었다']);
});
