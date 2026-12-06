import { AppError } from '../shared/policy.mjs';
export class FrameDecoder {
  constructor(onMessage, maxBytes = 5 * 1024 * 1024) { this.buffer = Buffer.alloc(0); this.onMessage = onMessage; this.maxBytes = maxBytes; }
  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const size = this.buffer.readUInt32LE();
      if (!size || size > this.maxBytes) throw new AppError('invalid_frame', '메시지 크기가 올바르지 않습니다.');
      if (this.buffer.length < size + 4) break;
      const raw = this.buffer.subarray(4, size + 4); this.buffer = this.buffer.subarray(size + 4);
      this.onMessage(JSON.parse(raw.toString('utf8')));
    }
  }
}
export function encodeFrame(value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  if (body.length > 900000) throw new AppError('output_limit', '응답 크기가 너무 큽니다.');
  const header = Buffer.alloc(4); header.writeUInt32LE(body.length); return Buffer.concat([header, body]);
}
