import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import { PcmStream } from './pcm-stream.ts';
import type { IncomingMessage } from 'node:http';
import { Fault, readTokenUsage, requireThat } from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import { reportedTokens } from '../billing/billing.ts';
import { decodeAudio, Mp3Frames } from './audio.ts';

export type AudioSink = (chunk: Buffer, metadata: AudioMetadata) => Promise<void>;

async function* dashScope(response: IncomingMessage, units: Units) {
  const decoder = new TextDecoder();
  let tail = '',
    received = 0;
  for await (const part of response) {
    received += part.length;
    requireThat(received <= 64 * 1024 * 1024, '流式响应过大', 502, 'LIMIT');
    tail += decoder.decode(part, { stream: true });
    const lines = tail.split(/\r?\n/);
    tail = lines.pop()!;
    requireThat(tail.length <= 4 * 1024 * 1024, '音频事件过大', 502, 'LIMIT');
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const value = line.slice(5).trim();
      requireThat(value !== '[DONE]', '缺少合成结束信号', 502, 'INCOMPLETE');
      let event;
      try {
        event = JSON.parse(value);
      } catch {
        throw new Fault('流式音频事件格式错误', 502, 'FORMAT');
      }
      Object.assign(units, reportedTokens(readTokenUsage(event)));
      requireThat(event?.output && !event.code && !event.error, '合成事件异常', 502, 'REJECTED');
      const { audio, finish_reason: reason } = event.output;
      requireThat(
        reason == null || reason === 'null' || reason === 'stop',
        '合成提前结束',
        502,
        'INCOMPLETE',
      );
      if (audio?.data != null && audio.data !== '') yield decodeAudio(audio.data);
      if (reason === 'stop') return;
    }
  }
  throw new Fault('流式合成提前结束', 502, 'INCOMPLETE');
}

export async function pipeAudio(
  response: IncomingMessage,
  sse: boolean,
  units: Units,
  write: AudioSink,
  sampleRate?: number,
  pcm = false,
) {
  const frames = pcm ? new PcmStream(sampleRate!) : new Mp3Frames(sampleRate);
  try {
    for await (const chunk of sse ? dashScope(response, units) : response) {
      const audio = frames.feed(chunk);
      if (audio.length) await write(audio, frames.metadata());
    }
    const last = frames.feed(Buffer.alloc(0), true);
    if (last.length) await write(last, frames.metadata());
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault('音频传输中断', 502, 'TRANSPORT');
  }
}
