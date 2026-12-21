import type { Transcription } from '../../../contracts/realtime.ts';
import { modelAuth } from '../../../contracts/presets.ts';
import type { Connection, Model } from '../../../contracts/index.ts';
import { specs } from '../../../contracts/catalog.ts';
import { qwenOmni } from '../../../contracts/qwen-audio.ts';
import { omni38 } from '../../../contracts/qwen-omni.ts';
import { requestBase, requireThat } from '../providers/request.ts';
import { readTokenUsage } from '../text/index.ts';
import { gemVoice, selectVoice } from '../speech/index.ts';

export function livePlan(
  c: Connection,
  m: Model,
  key: string,
  voiceId?: string,
  override?: string,
  transcription?: Transcription,
) {
  if (transcription)
    requireThat(m.protocol === 'Qwen Omni Realtime' && m.upstream === omni38, '该模型不支持分轮转录', 422, 'UNAVAILABLE');
  const req = requestBase(c, m, key),
    voice = selectVoice(m, voiceId, c.base),
    instructions = override ?? (m.system || undefined);
  const gem = m.protocol === 'Gemini Live',
    qwen = m.protocol === 'Qwen Omni Realtime';
  const format = { type: 'audio/pcm', rate: 24000 };
  const qwenVoice =
    m.upstream === omni38
      ? {
          audio: {
            input: {
              format: {
                type: 'pcm',
                sample_rate: 16000,
                sample_format: 's16le',
                channels: 1,
                packing: 'interleaved',
                channel_layout: 'mono',
              },
            },
            output: { voice, format: { type: 'pcm', sample_rate: 24000 } },
          },
        }
      : { voice };
  const setup = gem
    ? {
        setup: {
          model: 'models/' + m.upstream.replace(/^models\//, ''),
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: gemVoice(voice) },
          ...(instructions ? { systemInstruction: { parts: [{ text: instructions }] } } : {}),
          realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
          outputAudioTranscription: {},
        },
      }
    : {
        type: 'session.update',
        session: qwen
          ? {
              modalities: ['text', 'audio'], ...qwenVoice, turn_detection: null, instructions,
              ...(transcription && transcription !== 'output'
                ? { input_audio_transcription: { model: 'qwen3-asr-flash-realtime' } }
                : {}),
            }
          : {
              type: 'realtime',
              output_modalities: ['audio'],
              audio: { input: { format, turn_detection: null }, output: { format, voice } },
              instructions,
            },
      };
  const url = new URL(qwen ? qwenOmni.endpoint(m.upstream, req.url) : req.url);
  if (!gem) url.searchParams.set('model', m.upstream);
  else if (modelAuth(c.auth, m) === 'x-goog-api-key') {
    // API keys in the Gemini Live handshake never appear in the local ticket or browser.
    url.searchParams.set('key', key);
    delete req.headers['x-goog-api-key'];
  }
  return {
    url: url.href,
    headers: req.headers,
    setup,
    inputRate: specs[m.protocol].inputRate!,
    outputRate: 24000,
    gem,
  };
}
export type LivePlan = ReturnType<typeof livePlan>;
export function events(
  plan: LivePlan,
  type: 'start' | 'audio' | 'commit' | 'interrupt',
  audio?: string,
) {
  if (plan.gem) {
    const value =
      type === 'start' || type === 'interrupt'
        ? { activityStart: {} }
        : type === 'commit'
          ? { activityEnd: {} }
          : { audio: { data: audio, mimeType: 'audio/pcm;rate=16000' } };
    return [{ realtimeInput: value }];
  }
  if (type === 'start') return [];
  if (type === 'interrupt') return [{ type: 'response.cancel' }];
  if (type === 'audio') return [{ type: 'input_audio_buffer.append', audio }];
  return [{ type: 'input_audio_buffer.commit' }, { type: 'response.create' }];
}
export type LiveEvent =
  | { type: 'configure' | 'ready' | 'interrupted' }
  | { type: 'done' | 'usage'; usage: Record<string, number> }
  | { type: 'audio' | 'transcript'; data: string };
export function incoming(plan: LivePlan, msg: any): LiveEvent[] {
  requireThat(
    !msg?.error && msg?.type !== 'error' && !msg?.goAway,
    '实时模型拒绝请求或会话已到期',
    502,
    'LIVE',
  );
  const out: LiveEvent[] = [];
  if (plan.gem) {
    if (msg.setupComplete) out.push({ type: 'ready' });
    const s = msg.serverContent;
    if (s?.interrupted) {
      out.push({ type: 'interrupted' });
      if (s.turnComplete) out.push({ type: 'done', usage: {} });
      return out;
    }
    for (const part of s?.modelTurn?.parts ?? []) {
      const a = part.inlineData;
      if (a?.data && a.mimeType?.startsWith('audio/pcm')) out.push({ type: 'audio', data: a.data });
    }
    if (s?.outputTranscription?.text)
      out.push({ type: 'transcript', data: s.outputTranscription.text });
    if (s?.turnComplete) out.push({ type: 'done', usage: readTokenUsage(msg) });
    else if (msg.usageMetadata) out.push({ type: 'usage', usage: readTokenUsage(msg) });
  } else {
    switch (msg.type) {
      case 'session.created':
        out.push({ type: 'configure' });
        break;
      case 'session.updated':
        out.push({ type: 'ready' });
        break;
      case 'response.output_audio.delta':
      case 'response.audio.delta':
        out.push({ type: 'audio', data: msg.delta });
        break;
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta':
        out.push({ type: 'transcript', data: msg.delta });
        break;
      case 'response.done':
        if (msg.response?.status === 'cancelled') {
          out.push({ type: 'interrupted' });
          break;
        }
        requireThat(
          !msg.response?.status || msg.response.status === 'completed',
          '实时语音响应未完成',
          502,
          'LIVE',
        );
        out.push({ type: 'done', usage: readTokenUsage(msg.response) });
        break;
    }
  }
  return out;
}
