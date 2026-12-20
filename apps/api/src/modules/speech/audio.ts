import { Fault, requireThat } from '@gateway/ai-core';

export const audioLimit = 32 * 1024 * 1024;
function valid(ok: unknown): asserts ok {
  requireThat(ok, '音频格式无效或内容不完整', 502, 'FORMAT');
}
export function decodeAudio(data: string) {
  valid(
    typeof data === 'string' &&
      data.length > 0 &&
      data.length % 4 !== 1 &&
      (!data.includes('=') || data.length % 4 === 0) &&
      /^[a-z0-9+/]+={0,2}$/i.test(data),
  );
  const bytes = Buffer.from(data, 'base64');
  valid(bytes.toString('base64').replace(/=+$/, '') === data.replace(/=+$/, ''));
  return bytes;
}

// RIFF chunks have a size excluding the optional padding byte. Skip metadata, never
// treat bytes beyond the declared container or a partial sample as synthesized audio.
function validateWave(bytes: Buffer) {
  valid(
    bytes.length >= 44 &&
      bytes.readUInt32LE(4) === bytes.length - 8 &&
      bytes.toString('ascii', 8, 12) === 'WAVE',
  );
  let offset = 12,
    align = 0,
    hasAudio = false;
  while (offset < bytes.length) {
    valid(offset + 8 <= bytes.length);
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    offset += 8;
    valid(offset + size <= bytes.length);
    if (type === 'fmt ') {
      valid(size >= 16 && !align);
      const format = bytes.readUInt16LE(offset),
        channels = bytes.readUInt16LE(offset + 2);
      const rate = bytes.readUInt32LE(offset + 4);
      align = bytes.readUInt16LE(offset + 12);
      valid(format && channels && rate && align);
      if (format === 1 || format === 3) {
        valid(
          align === channels * Math.ceil(bytes.readUInt16LE(offset + 14) / 8) &&
            bytes.readUInt32LE(offset + 8) === rate * align,
        );
      }
    }
    if (type === 'data') {
      valid(align && size && size % align === 0);
      hasAudio = true;
    }
    offset += size + (size & 1);
  }
  valid(offset === bytes.length && hasAudio);
}

const bitrates = [
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
];
// MPEG Layer III frame lengths vary with the bitrate, version and padding flag.
function frameSize(b: Buffer, offset: number) {
  const second = b[offset + 1],
    third = b[offset + 2];
  const version = (second >> 3) & 3;
  valid(b[offset] === 255 && (second & 0xe6) === 0xe2 && version !== 1);
  const rate =
    [44100, 48000, 32000][(third >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const bitrate = bitrates[version === 3 ? 1 : 0][third >> 4];
  valid(rate && bitrate);
  return Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / rate) + ((third >> 1) & 1);
}

// Keep only an incomplete frame between reads. Require a real frame before HTTP 200.
export class Mp3Frames {
  private pending: Buffer = Buffer.alloc(0);
  private started = false;
  private size = 0;
  feed(chunk: Buffer, final = false) {
    this.size += chunk.length;
    requireThat(this.size <= audioLimit, '音频过大', 502, 'LIMIT');
    const b = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    let pos = 0;
    if (!this.started && b.toString('latin1', 0, 3) === 'ID3') {
      if (b.length < 10) {
        valid(!final);
        this.pending = b;
        return Buffer.alloc(0);
      }
      const size = b.subarray(6, 10);
      valid(size.every((x) => x < 128));
      pos = 10 + size.reduce((n, x) => 128 * n + x, 0) + (b[3] === 4 && b[5] & 16 ? 10 : 0);
      valid(pos <= 1024 * 1024);
    }
    while (pos + 4 <= b.length) {
      if (this.started && b.toString('latin1', pos, pos + 3) === 'TAG') {
        valid(b.length - pos <= 128);
        if (final) {
          valid(b.length - pos === 128);
          pos += 128;
        }
        break;
      }
      const length = frameSize(b, pos);
      if (pos + length > b.length) break;
      pos += length;
      this.started = true;
    }
    if (!this.started) pos = 0;
    this.pending = b.subarray(pos);
    if (final) valid(this.started && !this.pending.length);
    return b.subarray(0, pos);
  }
}

export function audioMime(bytes: Buffer) {
  valid(bytes.length > 0 && bytes.length <= audioLimit);
  if (bytes.toString('latin1', 0, 4) === 'RIFF') {
    validateWave(bytes);
    return 'audio/wav';
  }
  new Mp3Frames().feed(bytes, true);
  return 'audio/mpeg';
}

export function recordingMime(bytes: Buffer) {
  try {
    const mime = audioMime(bytes);
    return { mime, ext: mime === 'audio/wav' ? 'wav' : 'mp3' };
  } catch {
    throw new Fault('请上传完整的 MP3 或 WAV 录音', 400, 'FORMAT');
  }
}
