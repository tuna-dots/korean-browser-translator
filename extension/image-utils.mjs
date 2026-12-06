const QUALITY_PROFILES = {
  fast: { maxDim: 1280, jpegQuality: 0.8 },
  balanced: { maxDim: 1600, jpegQuality: 0.86 },
  high: { maxDim: 2048, jpegQuality: 0.91 },
};

export async function imageFrom(url){const image=new Image();image.src=url;await image.decode();return image;}

function encodeCanvas(canvas, quality = 0.86) {
  let result = canvas.toDataURL('image/jpeg', quality);
  if (result.length > 3 * 1024 * 1024 * 4 / 3) result = canvas.toDataURL('image/jpeg', 0.72);
  if (result.length > 3 * 1024 * 1024 * 4 / 3) throw new Error('이미지가 너무 큽니다. 더 작은 이미지를 선택해 주세요.');
  return result;
}

function wrapWithCoordinateRuler(innerCanvas, document = globalThis.document) {
  const pad = 34;
  const w = innerCanvas.width, h = innerCanvas.height;
  const out = document.createElement('canvas');
  out.width = w + pad * 2;
  out.height = h + pad * 2;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(innerCanvas, pad, pad);
  // Crisp inner image border
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad - 0.75, pad - 0.75, w + 1.5, h + 1.5);
  // Draw 0..1000 coordinate ticks & labels on all 4 ruler borders (0..1000 = exact inner image).
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= 1000; v += 100) {
    const x = pad + (v / 1000) * w;
    const y = pad + (v / 1000) * h;
    // Top & bottom X ticks
    ctx.beginPath(); ctx.moveTo(x, pad - 7); ctx.lineTo(x, pad); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, pad + h); ctx.lineTo(x, pad + h + 7); ctx.stroke();
    ctx.fillText(String(v), x, pad / 2 - 2);
    ctx.fillText(String(v), x, pad + h + pad / 2 + 2);
    // Left & right Y ticks
    ctx.beginPath(); ctx.moveTo(pad - 7, y); ctx.lineTo(pad, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pad + w, y); ctx.lineTo(pad + w + 7, y); ctx.stroke();
    ctx.fillText(String(v), pad / 2 - 2, y);
    ctx.fillText(String(v), pad + w + pad / 2 + 2, y);
  }
  return out;
}

export function prepareImage(image, rect = null, viewport = null, document = globalThis.document, options = {}) {
  const profile = QUALITY_PROFILES[options.quality] ?? QUALITY_PROFILES.balanced;
  const maxDim = options.maxDim ?? profile.maxDim;
  const jpegQuality = options.jpegQuality ?? profile.jpegQuality;
  const canvas = document.createElement('canvas');
  let x = 0, y = 0, width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
  if (rect && viewport) {
    const sx = image.width / viewport.width, sy = image.height / viewport.height;
    x = Math.round(rect.x * sx); y = Math.round(rect.y * sy);
    width = Math.round(rect.width * sx); height = Math.round(rect.height * sy);
  }
  if (width <= 0 || height <= 0 || image.width * image.height > 80000000) throw new Error('이미지 크기가 올바르지 않거나 너무 큽니다.');
  const scale = Math.min(1, maxDim / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  const target = options.ruler ? wrapWithCoordinateRuler(canvas, document) : canvas;
  return encodeCanvas(target, jpegQuality);
}

export async function stitchCaptures(captures, fullWidth, fullHeight, document = globalThis.document) {
  if (!Array.isArray(captures) || !captures.length) throw new Error('캡처된 이미지 조각이 없습니다.');
  const firstImg = await imageFrom(captures[0].screenshot);
  const dpr = firstImg.width / captures[0].viewport.width;
  const targetW = Math.max(1, Math.round(fullWidth * dpr));
  const targetH = Math.max(1, Math.round(fullHeight * dpr));
  const maxPixels = 36000000;
  const scale = targetW * targetH > maxPixels ? Math.sqrt(maxPixels / (targetW * targetH)) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetW * scale));
  canvas.height = Math.max(1, Math.round(targetH * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const shot = i === 0 ? firstImg : await imageFrom(cap.screenshot);
    const sxRatio = shot.width / cap.viewport.width;
    const syRatio = shot.height / cap.viewport.height;
    const clip = cap.clip ?? { left: 0, top: 0, right: cap.viewport.width, bottom: cap.viewport.height };
    const visLeft = Math.max(clip.left, cap.rect.left);
    const visTop = Math.max(clip.top, cap.rect.top);
    const visRight = Math.min(clip.right, cap.rect.right);
    const visBottom = Math.min(clip.bottom, cap.rect.bottom);
    const visW = visRight - visLeft;
    const visH = visBottom - visTop;
    if (visW <= 1 || visH <= 1) continue;
    const srcX = visLeft * sxRatio;
    const srcY = visTop * syRatio;
    const srcW = visW * sxRatio;
    const srcH = visH * syRatio;
    const dstX = ((visLeft - cap.rect.left) / cap.rect.width) * canvas.width;
    const dstY = ((visTop - cap.rect.top) / cap.rect.height) * canvas.height;
    const dstW = (visW / cap.rect.width) * canvas.width;
    const dstH = (visH / cap.rect.height) * canvas.height;
    ctx.drawImage(shot, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
  }
  return canvas;
}

export function sliceImageTiles(image, { enabled = true, quality = 'balanced', ruler = false, document = globalThis.document } = {}) {
  const profile = QUALITY_PROFILES[quality] ?? QUALITY_PROFILES.balanced;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const tileTargetH = Math.max(1200, Math.min(1800, Math.round(width * 1.45)));
  // Standard single manga pages/covers have aspect ratio ~1.41 (even at 1400x2050+). Only slice true tall vertical strips/webtoons.
  const aspect = height / Math.max(1, width);
  const shouldTile = enabled && ((height > 1800 && aspect >= 1.78) || height > 3400);
  if (!shouldTile) {
    return [{
      x: 0, y: 0, w: width, h: height,
      dataUrl: prepareImage(image, null, null, document, { quality, ruler }),
    }];
  }
  const maxTiles = 8;
  const overlap = Math.min(220, Math.round(tileTargetH * 0.12));
  const minStep = Math.ceil((height - overlap) / maxTiles);
  const step = Math.max(minStep, tileTargetH - overlap);
  const tiles = [];
  for (let y = 0; y < height && tiles.length < maxTiles; y += step) {
    const h = Math.min(height - y, Math.max(tileTargetH, step + overlap));
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, profile.maxDim / Math.max(width, h));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, y, width, h, 0, 0, canvas.width, canvas.height);
    const target = ruler ? wrapWithCoordinateRuler(canvas, document) : canvas;
    tiles.push({ x: 0, y, w: width, h, dataUrl: encodeCanvas(target, profile.jpegQuality) });
    if (y + h >= height) break;
  }
  return tiles;
}

function boxIntersection(a, b) {
  const ax2 = a[0] + a[2], ay2 = a[1] + a[3];
  const bx2 = b[0] + b[2], by2 = b[1] + b[3];
  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(a[1], b[1]));
  return ix * iy;
}

function boxIoU(a, b) {
  const inter = boxIntersection(a, b);
  if (!inter) return 0;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function normText(s) {
  return String(s ?? '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
}

function isOverlapDuplicate(existing, candidate) {
  const iou = boxIoU(existing.box, candidate.box);
  if (iou >= 0.42) return true;
  const inter = boxIntersection(existing.box, candidate.box);
  if (!inter) return false;
  const areaE = Math.max(1, existing.box[2] * existing.box[3]);
  const areaC = Math.max(1, candidate.box[2] * candidate.box[3]);
  const containment = inter / Math.min(areaE, areaC);
  const eo = normText(existing.original), co = normText(candidate.original);
  const et = normText(existing.translation), ct = normText(candidate.translation);
  const textRelated = (eo && co && (eo.includes(co) || co.includes(eo)))
    || (et && ct && (et.includes(ct) || ct.includes(et)));
  if (containment >= 0.52 && textRelated) return true;
  if (iou >= 0.2 && eo && eo === co) return true;
  return false;
}

export function dedupeRegions(regions) {
  if (!Array.isArray(regions) || regions.length <= 1) return regions ?? [];
  const kept = [];
  for (const region of regions) {
    const dupIndex = kept.findIndex(item => isOverlapDuplicate(item, region));
    if (dupIndex === -1) {
      kept.push(region);
    } else {
      const prev = kept[dupIndex];
      const prevScore = (normText(prev.original).length * 10) + (prev.box[2] * prev.box[3]) * 0.001;
      const nextScore = (normText(region.original).length * 10) + (region.box[2] * region.box[3]) * 0.001;
      if (nextScore > prevScore) kept[dupIndex] = region;
    }
  }
  return kept;
}

export function mergeTileRegions(tileResults, imageWidth, imageHeight) {
  const merged = [];
  const originals = [];
  const translations = [];
  const languages = new Set();
  let targetLanguage = 'ko';
  for (const { tile, result } of tileResults) {
    if (!result) continue;
    if (result.targetLanguage) targetLanguage = result.targetLanguage;
    if (result.sourceLanguage && result.sourceLanguage !== 'und') languages.add(result.sourceLanguage);
    const regions = Array.isArray(result.regions) ? result.regions : [];
    if (regions.length) {
      for (const region of regions) {
        const [rx, ry, rw, rh] = region.box;
        const globalX = ((tile.x + (rx / 1000) * tile.w) / imageWidth) * 1000;
        const globalY = ((tile.y + (ry / 1000) * tile.h) / imageHeight) * 1000;
        const globalW = ((rw / 1000) * tile.w / imageWidth) * 1000;
        const globalH = ((rh / 1000) * tile.h / imageHeight) * 1000;
        const mapped = {
          ...region,
          box: [
            Math.max(0, Math.min(999, Math.round(globalX * 10) / 10)),
            Math.max(0, Math.min(999, Math.round(globalY * 10) / 10)),
            Math.max(1, Math.min(1000, Math.round(globalW * 10) / 10)),
            Math.max(1, Math.min(1000, Math.round(globalH * 10) / 10)),
          ],
        };
        const dupIndex = merged.findIndex(item => isOverlapDuplicate(item, mapped));
        if (dupIndex === -1) merged.push(mapped);
        else if ((mapped.original?.length ?? 0) > (merged[dupIndex].original?.length ?? 0)) merged[dupIndex] = mapped;
      }
    } else if (result.original?.trim()) {
      originals.push(result.original.trim());
      translations.push(result.translation?.trim() ?? '');
    }
  }
  merged.sort((a, b) => Math.abs(a.box[1] - b.box[1]) > 18 ? a.box[1] - b.box[1] : a.box[0] - b.box[0]);
  const finalOriginals = merged.length ? merged.map(r => r.original).filter(Boolean) : originals;
  const finalTranslations = merged.length ? merged.map(r => r.translation).filter(Boolean) : translations;
  const sourceLanguage = languages.size === 1 ? [...languages][0] : languages.size > 1 ? 'mixed' : 'und';
  return {
    original: finalOriginals.join('\n'),
    translation: finalTranslations.join('\n'),
    regions: merged.slice(0, 120),
    sourceLanguage,
    targetLanguage,
  };
}

export function downloadImage(dataUrl,name='번역-식질.png') {const link=document.createElement('a');link.download=name;link.href=dataUrl;link.click();}
