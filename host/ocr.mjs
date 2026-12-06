import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runPowerShell } from './windows.mjs';
import { AppError, LIMITS } from '../shared/policy.mjs';
export async function localOCR(dataUrl, language, folder) {
  const match = typeof dataUrl === 'string' && dataUrl.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/);
  if (!match || dataUrl.length > LIMITS.imageBytes*4/3+100) throw new AppError('invalid_image', 'PNG/JPEG 이미지는 3MB까지 인식할 수 있습니다.');
  const bytes=Buffer.from(match[2],'base64'); const file=path.join(folder,`ocr-${randomUUID()}.${match[1] === 'png' ? 'png' : 'jpg'}`);
  await fs.mkdir(folder,{recursive:true});
  try { await fs.writeFile(file,bytes); return await runPowerShell('ocr.ps1',{operation:'recognize',path:file,language},60000); }
  finally { await fs.unlink(file).catch(()=>{}); }
}
