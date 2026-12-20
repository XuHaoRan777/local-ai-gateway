import type { IncomingMessage } from 'node:http';
import { Fault, readTokenUsage, requireThat } from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import { reportedTokens } from '../billing/billing.ts';
import { decodeAudio, Mp3Frames } from './audio.ts';

export type AudioSink = (chunk: Buffer) => Promise<void>;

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
      if (value === '[DONE]') continue;
      let event;
      try {
        event = JSON.parse(value);
      } catch {
        throw new Fault('流式音频事件格式错误', 502, 'FORMAT');
      }
      requireThat(event?.output && !event.code, '合成事件异常', 502, 'REJECTED');
      const { audio, finish_reason: reason } = event.output;
      // Provider reports cumulative counters, never sum consecutive SSE snapshots.
      Object.assign(units, reportedTokens(readTokenUsage(event)));
      if (audio?.data) yield decodeAudio(audio.data);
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
) {
  const frames = new Mp3Frames(sampleRate);
  try {
    for await (const chunk of sse ? dashScope(response, units) : response) {
      const audio = frames.feed(chunk);
      if (audio.length) await write(audio);
    }
    const last = frames.feed(Buffer.alloc(0), true);
    if (last.length) await write(last);
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault('音频传输中断', 502, 'TRANSPORT');
  }
}
