import { requireThat } from '@gateway/ai-core';
import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import { audioLimit, isEncodedMp3, pendingPcmPrefix } from './audio.ts';

function valid(value: unknown): asserts value {
  requireThat(value, '流式 WAV 布局或样本无效', 502, 'FORMAT');
}

// 只接收 Plus 的单声道 PCM16。有限 RIFF 可以有带填充的元数据块。
// 未定长只识别精确的 44 字节布局与成对长度值，必须另有 SSE stop。
export class PcmStream {
  private header = Buffer.alloc(16);
  private used = 0;
  private state: 'riff' | 'chunk' | 'fmt' | 'skip' | 'samples' = 'riff';
  private left = 12;
  private size = 0;
  private end = 0;
  private formatted = false;
  private data = false;
  private odd?: number;
  private prefix?: Buffer;
  private count = 0;
  constructor(private readonly rate: number) {}

  // 已收到的数据区字节数，包含还在检查的前缀与半个样本，不含文件头或元数据。
  get sampleBytes() {
    return this.count + (this.prefix?.length ?? 0) + Number(this.odd !== undefined);
  }

  metadata(): AudioMetadata {
    return {
      format: 'pcm',
      codec: 'pcm_s16le',
      sampleRate: this.rate,
      channels: 1,
      source: 'unwrapped',
    };
  }

  private nextHeader() {
    const b = this.header;
    this.used = 0;
    if (this.state === 'riff') {
      valid(b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE');
      this.end = b.readUInt32LE(4) + 8;
      if (this.end === 0x7fffffbf + 8) this.end = Infinity;
      valid(this.end === Infinity || (this.end >= 46 && this.end <= audioLimit));
    } else if (this.state === 'chunk') {
      const tag = b.toString('latin1', 0, 4);
      const length = b.readUInt32LE(4);
      if (this.end === Infinity)
        valid(
          (this.size === 20 && tag === 'fmt ') ||
            (this.size === 44 && tag === 'data' && length === 0x7fffff9b),
        );
      else valid(this.size + length + (length & 1) <= this.end);
      if (tag === 'fmt ') {
        valid(!this.formatted && length === 16);
        this.state = 'fmt';
        this.left = 16;
        return;
      }
      if (tag === 'data') {
        valid(
          !this.data && this.formatted && length && (this.end === Infinity || length % 2 === 0),
        );
        this.data = true;
        this.state = 'samples';
        this.left = this.end === Infinity ? Infinity : length;
        return;
      }
      if (length) {
        this.state = 'skip';
        this.left = length + (length & 1);
        return;
      }
    } else if (this.state === 'fmt') {
      valid(
        b.readUInt16LE(0) === 1 &&
          b.readUInt16LE(2) === 1 &&
          b.readUInt32LE(4) === this.rate &&
          b.readUInt32LE(8) === this.rate * 2 &&
          b.readUInt16LE(12) === 2 &&
          b.readUInt16LE(14) === 16,
      );
      this.formatted = true;
    }
    this.state = 'chunk';
    this.left = 8;
  }

  feed(bytes: Buffer, final = false) {
    requireThat(this.size + bytes.length <= audioLimit, '音频过大', 502, 'LIMIT');
    valid(!this.end || this.size + bytes.length <= this.end);
    let output: Buffer = Buffer.alloc(0);
    for (let offset = 0; offset < bytes.length;) {
      const n = Math.min(this.left, bytes.length - offset);
      if (this.state === 'samples') {
        const part = bytes.subarray(offset, offset + n);
        const data = this.odd === undefined ? part : Buffer.concat([Buffer.of(this.odd), part]);
        this.odd = data.length % 2 ? data.at(-1) : undefined;
        output = data.subarray(0, data.length & ~1);
      } else if (this.state !== 'skip') {
        bytes.copy(this.header, this.used, offset, offset + n);
        this.used += n;
      }
      this.size += n;
      offset += n;
      this.left -= n;
      if (!this.left) this.nextHeader();
      valid(this.size <= this.end || !this.end);
    }
    if (!this.count) {
      if (this.prefix) output = Buffer.concat([this.prefix, output]);
      if (!final && pendingPcmPrefix(output)) {
        this.prefix = Buffer.from(output);
        return Buffer.alloc(0);
      }
      this.prefix = undefined;
      valid(!isEncodedMp3(output) && output.toString('latin1', 0, 4) !== 'RIFF');
    }
    this.count += output.length;
    if (final)
      valid(
        this.count &&
          this.odd === undefined &&
          (this.end === Infinity ||
            (this.size === this.end && this.state === 'chunk' && !this.used)),
      );
    return output;
  }
}
