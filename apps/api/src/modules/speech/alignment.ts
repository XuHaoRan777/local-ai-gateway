import type { CallProgress } from '@api/common/diagnostic.ts';
import type { IncomingMessage } from 'node:http';
import { Fault, requireThat, SpeechTimeline } from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import type { AlignedInput, AlignedSpeech } from '@gateway/contracts/speech.ts';
import { audioProduct } from './audio.ts';
import { PcmStream } from './pcm-stream.ts';
import { dashScope } from './stream.ts';

export async function alignedProduct(
  response: IncomingMessage,
  units: Units,
  { sampleRate, format }: AlignedInput,
  key: string,
  progress?: CallProgress,
): Promise<AlignedSpeech> {
  const wave = new PcmStream(sampleRate);
  const timeline = new SpeechTimeline(() => wave.sampleBytes);
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of dashScope(response, units, timeline)) {
      wave.feed(chunk);
      chunks.push(chunk);
    }
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault('合成传输中断', 502, 'TRANSPORT');
  }
  if (response.complete) progress?.received();
  wave.feed(Buffer.alloc(0), true);
  // 只在 SSE 正常 stop、完整收尾且 PcmStream 已核实成对占位值和样本布局后填写长度。
  const file = Buffer.concat(chunks);
  if (file.readUInt32LE(4) === 0x7fffffbf) {
    file.writeUInt32LE(file.length - 8, 4);
    file.writeUInt32LE(file.length - 44, 40);
  }
  const { bytes: samples, metadata } = audioProduct(file, sampleRate, true);
  // 第二个文件头可以跨任意数量的 SSE 块，不能把它当作静音或采样数据。
  for (let pos = samples.indexOf('RIFF'); pos >= 0; pos = samples.indexOf('RIFF', pos + 4)) {
    requireThat(
      samples.toString('latin1', pos + 8, pos + 12) !== 'WAVE',
      '合成结果包含多个 WAV 文件',
      502,
      'FORMAT',
    );
  }
  const durationMs = metadata.durationMs!;
  const alignment = timeline.finish(durationMs);
  requireThat(
    !key ||
      !alignment.characters
        .map((c) => c.text)
        .join('')
        .includes(key),
    '字级文本异常',
    502,
    'FORMAT',
  );
  return {
    audio: {
      base64: (format === 'pcm' ? samples : file).toString('base64'),
      sampleRate,
      channels: 1,
      codec: 'pcm_s16le',
      ...(format === 'pcm' ? { format, source: 'unwrapped' } : { format, source: 'native' }),
    },
    durationMs,
    alignment,
  };
}
