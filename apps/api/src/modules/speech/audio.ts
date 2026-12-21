import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import { Fault, requireThat } from '@gateway/ai-core';
import { speechCapabilities } from '@gateway/contracts/catalog.ts';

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

// Limit the measured pair of placeholder sizes to Qwen Plus downloads.
// Require a completed, independently framed response and the exact PCM layout.
export function qwenDownload(upstream: string, bytes: Buffer, framed: boolean) {
  if (
    upstream !== 'qwen-audio-3.1-tts-plus' ||
    !framed ||
    bytes.length < 44 ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== 0x7fffffbf ||
    bytes.toString('latin1', 8, 16) !== 'WAVEfmt ' ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.readUInt16LE(22) !== 1 ||
    bytes.readUInt16LE(32) !== 2 ||
    bytes.readUInt16LE(34) !== 16 ||
    bytes.toString('latin1', 36, 40) !== 'data' ||
    bytes.readUInt32LE(40) !== 0x7fffff9b
  )
    return bytes;
  valid(bytes.length > 44 && bytes.length % 2 === 0);
  const pcm = bytes.subarray(44);
  valid(!isEncodedMp3(pcm) && pcm.toString('latin1', 0, 4) !== 'RIFF');
  valid(
    speechCapabilities({ protocol: 'Qwen TTS', upstream }).sampleRates.includes(
      bytes.readUInt32LE(24),
    ),
  );
  const result = Buffer.from(bytes);
  result.writeUInt32LE(bytes.length - 8, 4);
  result.writeUInt32LE(bytes.length - 44, 40);
  return result;
}

// RIFF chunks have a size excluding the optional padding byte. Skip metadata, never
// treat bytes beyond the declared container or a partial sample as synthesized audio.
export function validateWave(bytes: Buffer, synthesis: boolean, expectedRate?: number) {
  valid(
    bytes.length >= 44 &&
      bytes.readUInt32LE(4) === bytes.length - 8 &&
      bytes.toString('latin1', 8, 12) === 'WAVE',
  );
  let offset = 12,
    align = 0,
    channels = 0,
    rate = 0,
    codec = '';
  let samples: Buffer | undefined;
  while (offset < bytes.length) {
    valid(offset + 8 <= bytes.length);
    const type = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    offset += 8;
    valid(offset + size <= bytes.length);
    if (type === 'fmt ') {
      valid(size >= 16 && !align);
      let format = bytes.readUInt16LE(offset);
      channels = bytes.readUInt16LE(offset + 2);
      rate = bytes.readUInt32LE(offset + 4);
      const bits = bytes.readUInt16LE(offset + 14);
      align = bytes.readUInt16LE(offset + 12);
      valid(format && channels && rate && align);
      valid(expectedRate === undefined || rate === expectedRate);
      valid(size === 16 || (size >= 18 && bytes.readUInt16LE(offset + 16) <= size - 18));
      if (format === 0xfffe) {
        // WAVEFORMATEXTENSIBLE: validate the subformat GUID before reading the codec tag.
        valid(size >= 40 && bytes.readUInt16LE(offset + 16) >= 22);
        valid(bytes.toString('hex', offset + 26, offset + 40) === '000000001000800000aa00389b71');
        valid(bytes.readUInt16LE(offset + 18) <= bits);
        format = bytes.readUInt16LE(offset + 24);
      }
      codec = bits === 8 ? 'pcm_u8' : 'pcm_' + (format === 3 ? 'f' : 's') + bits + 'le';
      if (synthesis) {
        valid(
          (format === 1 && [8, 16, 24, 32].includes(bits)) ||
            (format === 3 && [32, 64].includes(bits)),
        );
      }
      if (format === 1 || format === 3) {
        valid(
          align === channels * Math.ceil(bits / 8) &&
            bytes.readUInt32LE(offset + 8) === rate * align,
        );
      }
    }
    if (type === 'data') {
      valid(align && size && size % align === 0 && (!synthesis || !samples));
      samples = bytes.subarray(offset, offset + size);
    }
    offset += size + (size & 1);
  }
  valid(offset === bytes.length && samples);
  return {
    samples,
    channels,
    sampleRate: rate,
    codec,
    durationMs: (samples.length * 1000) / (align * rate),
  };
}

const bitrates = [
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
];
// MPEG Layer III frame lengths vary with the bitrate, version and padding flag.
function frameInfo(b: Buffer, offset: number, expectedRate?: number) {
  const second = b[offset + 1],
    third = b[offset + 2];
  const version = (second >> 3) & 3;
  valid(b[offset] === 255 && (second & 0xe6) === 0xe2 && version !== 1);
  const rate =
    [44100, 48000, 32000][(third >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const bitrate = bitrates[version === 3 ? 1 : 0][third >> 4];
  valid(rate && bitrate);
  valid(expectedRate === undefined || rate === expectedRate);
  return {
    rate,
    samples: version === 3 ? 1152 : 576,
    channels: b[offset + 3] >> 6 === 3 ? 1 : 2,
    length: Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / rate) + ((third >> 1) & 1),
  };
}

// Keep only an incomplete frame between reads. Require a real frame before HTTP 200.
export class Mp3Frames {
  private pending: Buffer = Buffer.alloc(0);
  private started = false;
  private size = 0;
  private samples = 0;
  private rate = 0;
  private channels = 0;
  constructor(
    private readonly expectedRate?: number,
    private readonly synthesis = true,
  ) {}
  metadata(final = false): AudioMetadata {
    valid(this.started);
    return {
      format: 'mp3',
      codec: 'mp3',
      sampleRate: this.rate,
      channels: this.channels,
      source: 'native',
      ...(final ? { durationMs: (this.samples * 1000) / this.rate } : {}),
    };
  }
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
      const { length, rate, channels, samples } = frameInfo(b, pos, this.expectedRate);
      if (pos + length > b.length) break;
      valid(!this.synthesis || !this.started || (rate === this.rate && channels === this.channels));
      this.rate = rate;
      this.channels = channels;
      this.samples += samples;
      pos += length;
      this.started = true;
    }
    if (!this.started) pos = 0;
    this.pending = b.subarray(pos);
    if (final) valid(this.started && !this.pending.length);
    return b.subarray(0, pos);
  }
}

function inspectAudio(bytes: Buffer, synthesis: boolean, expectedRate?: number) {
  valid(bytes.length > 0 && bytes.length <= audioLimit);
  if (bytes.toString('latin1', 0, 4) === 'RIFF') {
    validateWave(bytes, synthesis, expectedRate);
    return 'audio/wav';
  }
  new Mp3Frames(expectedRate, synthesis).feed(bytes, true);
  return 'audio/mpeg';
}

export function audioProduct(bytes: Buffer, expectedRate?: number, pcm = false, wrapped = false) {
  valid(bytes.length > 0 && bytes.length <= audioLimit);
  if (bytes.toString('latin1', 0, 4) !== 'RIFF') {
    valid(!pcm);
    const frames = new Mp3Frames(expectedRate);
    frames.feed(bytes, true);
    return { bytes, mime: 'audio/mpeg', metadata: frames.metadata(true) };
  }
  const { samples, ...info } = validateWave(bytes, true, expectedRate);
  if (pcm)
    valid(
      info.channels === 1 &&
        info.codec === 'pcm_s16le' &&
        !isEncodedMp3(samples) &&
        samples.toString('latin1', 0, 4) !== 'RIFF',
    );
  const metadata: AudioMetadata = {
    ...info,
    format: pcm ? 'pcm' : 'wav',
    source: pcm ? 'unwrapped' : wrapped ? 'wrapped' : 'native',
  };
  return {
    bytes: pcm ? samples : bytes,
    mime: pcm ? 'application/octet-stream' : 'audio/wav',
    metadata,
  };
}

export function audioMime(bytes: Buffer, expectedRate?: number) {
  return inspectAudio(bytes, true, expectedRate);
}

// RIFF/ID3 需要四字节。疑似 MP3 等到下一帧头或流结束再判定，
// 否则分片恰巧在第一帧末尾结束时会把一次网络读取误当作文件边界。
export function pendingPcmPrefix(bytes: Buffer) {
  if (bytes.length < 4)
    return bytes[0] === 255 || ['RI', 'ID'].includes(bytes.toString('latin1', 0, 2));
  if (bytes[0] !== 255) return false;
  try {
    return bytes.length < frameInfo(bytes, 0).length + 4;
  } catch (error) {
    if (error instanceof Fault && error.code === 'FORMAT') return false;
    throw error;
  }
}

// A sync prefix can be a PCM sample. Check frame boundaries without requiring
// the tail to be intact: a truncated MP3 is still not raw PCM.
export function isEncodedMp3(bytes: Buffer) {
  if (bytes.toString('latin1', 0, 3) === 'ID3' && [2, 3, 4].includes(bytes[3])) return true;
  if (bytes[0] !== 0xff || bytes.length < 4) return false;
  try {
    const next = frameInfo(bytes, 0).length;
    if (next === bytes.length) return true;
    if (next + 4 > bytes.length) return false;
    frameInfo(bytes, next);
    return true;
  } catch (error) {
    if (error instanceof Fault && error.code === 'FORMAT') return false;
    throw error;
  }
}

export function recordingMime(bytes: Buffer) {
  try {
    const mime = inspectAudio(bytes, false);
    return { mime, ext: mime === 'audio/wav' ? 'wav' : 'mp3' } as const;
  } catch {
    throw new Fault('请上传完整的 MP3 或 WAV 录音', 400, 'FORMAT');
  }
}

// 在基础内容检查之后再判可计时性。兼容上传的压缩 WAV、多 data、变采样率
// MP3 不可用末段样本数或末帧采样率推算全长。未解码的 MP3 不能证明静音。
export function recordingInfo(bytes: Buffer, format: 'wav' | 'mp3') {
  try {
    if (format === 'mp3') {
      const frames = new Mp3Frames();
      frames.feed(bytes, true);
      return { durationMs: frames.metadata(true).durationMs, silent: false };
    }
    const { samples, codec, durationMs } = validateWave(bytes, true);
    const zero = codec === 'pcm_u8' ? 128 : 0;
    return { durationMs, silent: samples.every((byte) => byte === zero) };
  } catch (error) {
    if (error instanceof Fault && error.code === 'FORMAT') return { silent: false };
    throw error;
  }
}
