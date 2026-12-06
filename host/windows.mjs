import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AppError } from '../shared/policy.mjs';
const folder = path.dirname(fileURLToPath(import.meta.url));
export function runPowerShell(script, input, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(folder, script)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = []; let size = 0;
    const timer = setTimeout(() => { child.kill(); reject(new AppError('windows_timeout', 'Windows 처리 시간이 초과되었습니다.')); }, timeout);
    child.stdout.on('data', chunk => { size += chunk.length; if (size > 2e6) child.kill(); else chunks.push(chunk); });
    // Never forward raw PowerShell errors: they can include credential input.
    child.stderr.resume();
    child.on('error', () => { clearTimeout(timer); reject(new AppError('windows_unavailable', 'Windows 보조 기능을 실행할 수 없습니다.')); });
    child.on('close', code => { clearTimeout(timer); if (code !== 0) reject(new AppError('windows_error', script === 'ocr.ps1' ? 'Windows OCR을 사용할 수 없습니다. 설치된 OCR 언어와 이미지 형식을 확인해 주세요.' : 'Windows 자격 증명 보호 기능을 사용할 수 없습니다.')); else { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''))); } catch { reject(new AppError('windows_error', 'Windows 응답을 읽을 수 없습니다.')); } } });
    child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(input));
  });
}
export async function protect(text) { return (await runPowerShell('protect.ps1', { operation: 'protect', value: text })).value; }
export async function unprotect(value) { return (await runPowerShell('protect.ps1', { operation: 'unprotect', value })).value; }
export function openBrowser(url) {
  if (!url.startsWith('https://auth.openai.com/')) throw new AppError('invalid_url', '로그인 주소가 올바르지 않습니다.');
  return runPowerShell('open-browser.ps1', { url });
}
