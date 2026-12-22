import { attachFailure, diagnostic, type CallProgress } from '@api/common/diagnostic.ts';
import type { AlignedInput, AlignedSpeech, SynthesisInput } from '@gateway/contracts/speech.ts';
import { alignedProduct } from './alignment.ts';
import { apiInputs, speechInput } from '@gateway/contracts';
import { speechCapabilities } from '@gateway/contracts/catalog.ts';
import { audioProduct, decodeAudio, isEncodedMp3, qwenDownload, recordingMime, recordingInfo } from './audio.ts';
import { detailedLimits, type TranscriptionOptions } from '@gateway/contracts/transcription.ts';
import type { Units } from '@gateway/contracts/billing.ts';
import { pipeAudio, type AudioSink } from './stream.ts';
import {
  Fault,
  requireThat,
  audioSource,
  readTokenUsage,
  selectVoice,
  speechPlan,
  transcriptionPlan,
  transcriptionText,
  qwenFileText,
  detailedPlan,
  detailedTranscript,
} from '@gateway/ai-core';
import { qwenFileMode } from '@gateway/contracts/qwen-file.ts';
import { send, downloadAudio, synthesizeBinary, testOnly } from '@api/common/http.ts';
import { acquire } from '@api/common/concurrency.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
import { permittedVoice } from '../models/voices.ts';
import { resolveModel } from '../models/models.service.ts';

function wave(pcm: Buffer, rate: number) {
  requireThat(
    pcm.length > 0 &&
      pcm.length % 2 === 0 &&
      !isEncodedMp3(pcm) &&
      Number.isInteger(rate) &&
      rate >= 8000 &&
      rate <= 96000,
    '不支持的 PCM 音频',
    502,
    'FORMAT',
  );
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
type Synthesis = {
  design?: {
    selection: Omit<Selection, 'accept'>;
    providerId: string;
    check: (db: import('pg').PoolClient) => Promise<void>;
  };
  targetRef?: string;
  verify?: boolean;
  signal?: AbortSignal;
  write?: AudioSink;
  test?: {
    selection: Selection;
    attempt: import('../capability-tests/batch.ts').Attempt;
    validate: (product?: ReturnType<typeof audioProduct>) => Promise<void>;
  };
};
function parseSpeech(owner: string, raw: unknown, stream: boolean):
  (SynthesisInput | AlignedInput) & { model?: string } {
  if (owner === 'studio') return speechInput.parse(raw);
  if (!stream && raw && typeof raw === 'object' && Object.hasOwn(raw, 'alignment')) {
    const value = apiInputs.speechAligned.parse(raw);
    if (value.format === 'mp3')
      attachFailure(new Fault('字级时间轴仅支持 WAV 或 PCM', 422, 'FORMAT'), diagnostic('validation', 'not_sent'));
    return { ...value, format: value.format };
  }
  return apiInputs.speech.parse(raw);
}

export async function speech(
  owner: string,
  request: string,
  raw: unknown,
  { signal, write, verify, targetRef, test, design }: Synthesis = {},
) {
  const v = parseSpeech(test ? 'local' : owner, raw, !!write);
  const special = write ? 'speech_stream' : 'alignment' in v ? 'speech_alignment' : undefined;
  const { c, m, key, credentialVersion, accept, route } = (design ? { ...design.selection, accept: undefined } : test?.selection) ?? await resolveModel(
    v.model,
    'speech',
    verify,
    targetRef,
    special,
  );
  requireThat(targetRef === undefined || v.voice, '试听请指定音色');
  v.voice = design?.providerId ?? permittedVoice(m, c.base, v.voice);
  const planModel = design ? { ...m, voices: [design.providerId] } : m;
  const req = speechPlan(c, planModel, key, { ...v, model: m.alias }, !!write);
  const stop = acquire(c);
  try {
    return await metered(
      {
        owner,
        request,
        m,
        c,
        credentialVersion,
        route,
        source: 'speech',
        purpose: special ?? 'speech',
        test: test?.attempt,
        designSpeech: !!design,
        beforeAccept: async db => {
          await design?.check(db);
          requireThat(!signal?.aborted, '合成已取消', 499, 'CANCELLED');
        },
      },
      async (units, progress) => {
        try {
          const report = (body: unknown) => {
            Object.assign(units, reportedTokens(readTokenUsage(body)));
          };
          if ('alignment' in v) {
            let result: AlignedSpeech | undefined;
            await synthesizeBinary(req, c.timeout, progress, {
              signal,
              report,
              stream: async (res) => {
                result = await alignedProduct(res, units, v, key, progress);
              },
            });
            requireThat(result, '缺少完整合成结果', 502, 'INCOMPLETE');
            progress.meter.audio();
            progress.meter.values.outputAudioMs = result.durationMs;
            return result;
          }
          const pcm = v.format === 'pcm';
          if (write) {
            await synthesizeBinary(req, c.timeout, progress, {
              signal,
              report,
              stream: (res) =>
                pipeAudio(res, m.protocol === 'Qwen TTS', units, write, v.sampleRate, pcm, progress),
            });
            await test?.validate();
            return;
          }
          let bytes: Buffer;
          let wrapped = false;
          let expectedRate = v.sampleRate ?? req.body.audio_setting?.sample_rate;
          if (m.protocol === 'OpenAI Speech')
            bytes = await synthesizeBinary(req, c.timeout, progress, { signal, report });
          else {
            if (m.protocol === 'Qwen TTS') progress.meter.expectResults(false);
            const response = await send(req, c.timeout, progress, {
              signal,
              report,
            });
            report(response);
            requireThat(!response?.code && !response?.error, '合成请求被拒绝', 502, 'REJECTED');
            const source = progress.parse(() => audioSource(m, response));
            if (source.kind === 'url') {
              const file = await downloadAudio(source.data, signal, progress.count);
              progress.meter.downloadsComplete();
              bytes = qwenDownload(m.upstream, file.bytes, file.framed);
            } else if (source.kind === 'hex') bytes = Buffer.from(source.data, 'hex');
            else {
              const data = decodeAudio(source.data);
              const riff = data.toString('latin1', 0, 4) === 'RIFF';
              requireThat(source.kind !== 'wav' || riff, '厂商未返回 WAV 音频', 502, 'FORMAT');
              if (source.kind === 'pcm') expectedRate = source.rate;
              wrapped = source.kind === 'pcm' && !riff;
              bytes = source.kind === 'wav' || riff ? data : wave(data, source.rate);
            }
          }
          const product = audioProduct(bytes, expectedRate, pcm, wrapped);
          const { format } = product.metadata;
          // OpenAI and MiniMax send an explicit wire default. Qwen can delegate to the provider.
          const requested = v.format ?? req.body.response_format ?? req.body.audio_setting?.format;
          requireThat(
            requested
              ? format === requested
              : format !== 'pcm' && speechCapabilities(m).formats.includes(format),
            '厂商返回的音频格式与请求不一致',
            502,
            'FORMAT',
          );
          await test?.validate(product);
          progress.meter.audio();
          progress.meter.values.outputAudioMs = product.metadata.durationMs;
          return product;
        } catch (e) {
          if (signal?.aborted) throw new Fault('合成已取消', 499, 'CANCELLED');
          throw e;
        }
      },
      () => {
        if (!accept) return;
        if ('alignment' in v)
          return accept({
            operation: 'speech_alignment',
            conditions: {
              voice: v.voice, format: v.format, sampleRate: v.sampleRate,
              granularity: v.alignment.granularity,
            },
          }, () => !!signal?.aborted);
        const common = {
          voice: selectVoice(m, v.voice, c.base),
          sampleRate: v.sampleRate ?? null,
        };
        if (v.language || v.emotion || v.format === 'pcm')
          return accept(
            {
              operation: write ? 'speech_stream' : 'speech',
              conditions: {
                ...common,
                format: v.format ?? null,
                language: v.language ?? null,
                emotion: v.emotion ?? null,
                instructions: !!v.instructions,
              },
            },
            () => !!signal?.aborted,
          );
        return accept(
          write
            ? {
                operation: 'speech_stream',
                conditions: { ...common, format: v.format ? 'mp3' : null },
              }
            : {
                operation: 'speech',
                conditions: { ...common, format: v.format ?? null },
              },
          () => !!signal?.aborted,
        );
      },
    );
  } finally {
    stop();
  }
}

export function prepareRecording(bytes: Buffer, options?: TranscriptionOptions) {
  const recording = { ...recordingMime(bytes), bytes };
  const info = recordingInfo(bytes, recording.ext);
  if ((options?.timestamps || options?.diarization || options?.subtitle) && !info.durationMs)
    attachFailure(new Fault('该录音布局无法可靠计时', 422, 'UNAVAILABLE'), diagnostic('validation', 'not_sent'));
  return { recording, options, info };
}

type Recording = ReturnType<typeof prepareRecording>;
type Selection = Awaited<ReturnType<typeof resolveModel>>;

export function planRecording(
  { recording, options, info }: Recording, { m, c, key }: Selection, job = false, sample = false,
) {
  const qwen = qwenFileMode(m, c, testOnly) === 'native';
  if (qwen) {
    requireThat(!options && !job, '百炼文件识别仅支持基础同步转写', 422, 'UNAVAILABLE');
    const { durationMs } = info;
    requireThat(durationMs && durationMs <= 300_000,
      '百炼文件识别需要可确定时长且不超过 5 分钟的 MP3 或 WAV', 422, 'UNAVAILABLE');
  }
  const { req, applied } = options
    ? detailedPlan(c, m, key, options)
    : { req: transcriptionPlan(c, m, key, {
        mock: testOnly,
        audio: qwen ? { ext: recording.ext, base64: recording.bytes.toString('base64') } : undefined,
      }), applied: undefined };
  if (job && !options) {
    const limits = detailedLimits(m);
    requireThat(limits, '默认识别模型不支持异步转写', 422, 'UNAVAILABLE');
    if (limits.diarization === 'required') req.body.chunking_strategy = 'auto';
  }
  const run = async (units: Units, signal: AbortSignal | undefined, progress: CallProgress) => {
    progress.meter.recordingMs = info.durationMs;
    const report = (body: unknown) => Object.assign(units, reportedTokens(readTokenUsage(body)));
    try {
      const response = await send(req, c.timeout, progress, {
        recording, signal, strictRecording: qwen || job || sample || !!applied, report,
        reportOnInterruption: job ? report : undefined,
      });
      report(response);
      signal?.throwIfAborted();
      const result = progress.parse(() => applied
        ? detailedTranscript(response, applied, info, key)
        : { text: qwen ? qwenFileText(response, key) : transcriptionText(response, key, job || sample) });
      if (!job) progress.meter.text(result.text);
      return result;
    } catch (error) {
      if (signal?.aborted) throw new Fault('转写已取消', 499, 'CANCELLED');
      throw error;
    }
  };
  return { run, applied };
}

export async function transcribe(
  owner: string, request: string, alias: string | undefined, input: Recording,
  { verify, signal, targetRef, cancelled }: {
    verify: boolean; signal?: AbortSignal; targetRef?: string; cancelled: () => boolean;
  },
) {
  const selection = await resolveModel(
    alias, 'transcription', verify, targetRef, input.options ? 'transcription_detailed' : undefined,
  );
  const { m, c, credentialVersion, accept } = selection;
  const check = () => requireThat(!signal?.aborted, '转写已取消', 499, 'CANCELLED');
  check();
  const { run, applied } = planRecording(input, selection);
  const format = input.recording.ext;
  const stop = acquire(c);
  try {
    return await metered(
      {
        owner, request, m, c, credentialVersion, route: selection.route, source: 'transcription',
        purpose: input.options ? 'transcription_detailed' : 'transcription',
        beforeAccept: async () => check(),
      },
      (units, progress) => run(units, signal, progress),
      () => accept?.(applied
        ? { operation: 'transcription_detailed', conditions: { format, ...applied } }
        : { operation: 'transcription', conditions: { format } }, cancelled),
    );
  } finally {
    stop();
  }
}
