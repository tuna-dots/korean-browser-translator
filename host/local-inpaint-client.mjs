import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../shared/policy.mjs';

const hostDir = path.dirname(fileURLToPath(import.meta.url));
let startingPromise = null;

export function normalizeLocalInpaintUrl(raw = 'http://127.0.0.1:18180') {
  const value = String(raw || 'http://127.0.0.1:18180').trim().replace(/\/+$/, '');
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i.test(value)) {
    throw new AppError('invalid_settings', '로컬 배경 복원 서버 주소는 http://127.0.0.1 또는 http://localhost만 허용됩니다.');
  }
  return value;
}

export function resolveVenvPython(localAppData = process.env.LOCALAPPDATA || '') {
  const candidates = [
    localAppData ? path.join(localAppData, 'KoreanBrowserTranslator', 'local-inpaint', 'venv', 'Scripts', 'pythonw.exe') : '',
    localAppData ? path.join(localAppData, 'KoreanBrowserTranslator', 'local-inpaint', 'venv', 'Scripts', 'python.exe') : '',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

export async function probeLocalInpaint(endpoint = 'http://127.0.0.1:18180', fetcher = fetch) {
  const base = normalizeLocalInpaintUrl(endpoint);
  try {
    const res = await fetcher(`${base}/health`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return { running: false, installed: Boolean(resolveVenvPython()), endpoint: base };
    const json = await res.json();
    return { running: true, ready: Boolean(json?.ready), installed: true, provider: json?.provider || 'unknown', model: json?.model || 'lama_fp32.onnx', endpoint: base };
  } catch {
    return { running: false, installed: Boolean(resolveVenvPython()), endpoint: base };
  }
}

export async function ensureLocalInpaintServer(endpoint = 'http://127.0.0.1:18180', fetcher = fetch) {
  const base = normalizeLocalInpaintUrl(endpoint);
  const current = await probeLocalInpaint(base, fetcher);
  if (current.running) return current;
  if (startingPromise) return startingPromise;

  startingPromise = (async () => {
    const pythonExe = resolveVenvPython();
    const scriptPath = path.join(hostDir, 'local-inpaint.py');
    if (!pythonExe || !fs.existsSync(scriptPath)) {
      throw new AppError('local_inpaint_unavailable', '로컬 GPU 배경 복원 엔진(LaMa)이 설치되어 있지 않습니다.');
    }
    const port = new URL(base).port || '18180';
    const env = { ...process.env, KBT_INPAINT_PORT: String(port) };
    if (process.platform !== 'win32' || /pythonw\.exe$/i.test(pythonExe)) {
      const child = spawn(pythonExe, [scriptPath], { detached: true, windowsHide: true, stdio: 'ignore', env });
      child.unref();
    } else {
      spawn('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
        '-Command', 'Start-Process -FilePath $env:KBT_PYTHON_EXE -ArgumentList @($env:KBT_INPAINT_SCRIPT) -WindowStyle Hidden',
      ], {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...env, KBT_PYTHON_EXE: pythonExe, KBT_INPAINT_SCRIPT: scriptPath },
      });
    }

    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 500));
      const status = await probeLocalInpaint(base, fetcher);
      if (status.running) return status;
    }
    throw new AppError('local_inpaint_timeout', '로컬 GPU 배경 복원 서버 시작 시간이 초과되었습니다.');
  })();

  try {
    return await startingPromise;
  } finally {
    startingPromise = null;
  }
}

export async function requestLocalInpaint({ dataUrl, boxFrac = null, endpoint = 'http://127.0.0.1:18180', signal, fetcher = fetch } = {}) {
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl)) {
    throw new AppError('invalid_image', '배경 복원할 이미지 형식이 올바르지 않습니다.');
  }
  const base = normalizeLocalInpaintUrl(endpoint);
  await ensureLocalInpaintServer(base, fetcher);
  const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
  const res = await fetcher(`${base}/inpaint`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, boxFrac }),
    signal: reqSignal,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok || typeof json?.dataUrl !== 'string') {
    throw new AppError('local_inpaint_failed', json?.error ? `로컬 배경 복원 실패: ${json.error}` : '로컬 GPU 배경 복원 처리에 실패했습니다.');
  }
  return { dataUrl: json.dataUrl, width: json.width, height: json.height, provider: json.provider || 'local_lama' };
}
