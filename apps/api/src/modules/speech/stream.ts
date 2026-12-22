import type { CallProgress } from '@api/common/diagnostic.ts';
import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import { PcmStream } from './pcm-stream.ts';
import type { IncomingMessage } from 'node:http';
import {
  Fault,
  parseUniqueObject,
  readTokenUsage,
  requireThat,
  sseEvents,
  type SpeechTimeline,
} from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import { reportedTokens } from '../billing/billing.ts';
import { decodeAudio, Mp3Frames } from './audio.ts';

export type AudioSink = (chunk: Buffer, metadata: AudioMetadata) => Promise<void>;

function sameId(previous: string | undefined, value: unknown) {
  if (value === undefined) return previous;
  requireThat(
    typeof value === 'string' && value.trim() && (previous === undefined || previous === value),
    '合成事件标识冲突',
    502,
    'FORMAT',
  );
  return value;
}

export async function* dashScope(
  response: IncomingMessage,
  units: Units,
  timeline?: SpeechTimeline,
) {
  let requestId: string | undefined, audioId: string | undefined;
  let stopped = false,
    done = false;
  for await (const frame of sseEvents(response, 64 * 1024 * 1024)) {
    if (frame.data.trim() === '[DONE]') {
      requireThat(frame.event !== 'error', '合成事件异常', 502, 'REJECTED');
      requireThat(stopped && !done, '合成结束信号异常', 502, 'INCOMPLETE');
      done = true;
      continue;
    }
    let event;
    try {
      event = parseUniqueObject(frame.data);
    } catch {
      throw new Fault('流式音频事件格式错误', 502, 'FORMAT');
    }
    requireThat(event, '流式音频事件格式错误', 502, 'FORMAT');
    Object.assign(units, reportedTokens(readTokenUsage(event)));
    requireThat(
      frame.event !== 'error' &&
        !('code' in event && event.code) &&
        !('error' in event && event.error),
      '合成事件异常',
      502,
      'REJECTED',
    );
    requireThat(
      !stopped && 'output' in event && event.output && typeof event.output === 'object',
      '合成事件顺序或内容异常',
      502,
      'FORMAT',
    );
    const output = event.output as {
      audio?: { data?: string; id?: unknown };
      finish_reason?: unknown;
      sentence?: unknown;
      type?: unknown;
    };
    const { audio, finish_reason: reason } = output;
    requireThat(
      reason == null || reason === 'null' || reason === 'stop',
      '合成提前结束',
      502,
      'INCOMPLETE',
    );
    const chunk = audio?.data != null && audio.data !== '' ? decodeAudio(audio.data) : undefined;
    if (timeline) {
      requireThat(
        !Array.isArray(output) &&
          (audio === undefined || (audio && typeof audio === 'object' && !Array.isArray(audio))),
        '合成事件内容异常',
        502,
        'FORMAT',
      );
      requestId = sameId(requestId, 'request_id' in event ? event.request_id : undefined);
      audioId = sameId(audioId, audio?.id);
      timeline.observe(output, !!chunk);
    }
    if (chunk) yield chunk;
    stopped = reason === 'stop';
  }
  requireThat(stopped, '流式合成提前结束', 502, 'INCOMPLETE');
}

export async function pipeAudio(
  response: IncomingMessage,
  sse: boolean,
  units: Units,
  write: AudioSink,
  sampleRate?: number,
  pcm = false,
  progress?: CallProgress,
) {
  const frames = pcm ? new PcmStream(sampleRate!) : new Mp3Frames(sampleRate);
  const emit = async (audio: Buffer) => {
    if (!audio.length) return;
    progress?.meter.audio();
    await write(audio, frames.metadata());
    if (!progress) return;
    if (frames instanceof Mp3Frames)
      progress.meter.values.outputAudioMs = frames.metadata(true).durationMs;
    else progress.meter.pcm('output', audio.length, sampleRate!);
  };
  try {
    for await (const chunk of sse ? dashScope(response, units) : response) {
      const audio = frames.feed(chunk);
      if (audio.length) await emit(audio);
    }
    if (response.complete) progress?.received();
    const last = frames.feed(Buffer.alloc(0), true);
    await emit(last);
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault('音频传输中断', 502, 'TRANSPORT');
  }
}
