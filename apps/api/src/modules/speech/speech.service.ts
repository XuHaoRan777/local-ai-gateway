import type { CallProgress } from '@api/common/diagnostic.ts';
import type { SynthesisInput } from '@gateway/contracts/speech.ts';
import { apiInputs, speechInput } from '@gateway/contracts';
import { speechCapabilities } from '@gateway/contracts/catalog.ts';
import {
  audioProduct,
  decodeAudio,
  isEncodedMp3,
  qwenDownload,
  recordingMime,
  recordingDuration,
} from './audio.ts';
import type { Units } from '@gateway/contracts/billing.ts';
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
  test?: {
    selection: Selection;
    attempt: import('../capability-tests/batch.ts').Attempt;
    validate: (product: ReturnType<typeof audioProduct>) => Promise<void>;
  };
};
export async function speech(
  owner: string,
  request: string,
  raw: unknown,
  { signal, verify, targetRef, test, design }: Synthesis = {},
) {
  const v: SynthesisInput & { model?: string } =
    owner === 'studio' && !test ? speechInput.parse(raw) : apiInputs.speech.parse(raw);
  const { c, m, key, credentialVersion, accept, route } =
    (design ? { ...design.selection, accept: undefined } : test?.selection) ??
    (await resolveModel(v.model, 'speech', verify, targetRef));
  requireThat(targetRef === undefined || v.voice, '试听请指定音色');
  v.voice = design?.providerId ?? permittedVoice(m, c.base, v.voice);
  const planModel = design ? { ...m, voices: [design.providerId] } : m;
  const req = speechPlan(c, planModel, key, { ...v, model: m.alias });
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
        purpose: 'speech',
        test: test?.attempt,
        designSpeech: !!design,
        beforeAccept: async (db) => {
          await design?.check(db);
          requireThat(!signal?.aborted, '合成已取消', 499, 'CANCELLED');
        },
      },
      async (units, progress) => {
        try {
          const report = (body: unknown) => {
            Object.assign(units, reportedTokens(readTokenUsage(body)));
          };
          const pcm = v.format === 'pcm';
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
        const common = {
          voice: selectVoice(m, v.voice, c.base),
          sampleRate: v.sampleRate ?? null,
        };
        if (v.language || v.emotion || v.format === 'pcm')
          return accept(
            {
              operation: 'speech',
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
          { operation: 'speech', conditions: { ...common, format: v.format ?? null } },
          () => !!signal?.aborted,
        );
      },
    );
  } finally {
    stop();
  }
}

export function prepareRecording(bytes: Buffer) {
  const recording = { ...recordingMime(bytes), bytes };
  return { recording, durationMs: recordingDuration(bytes, recording.ext) };
}

type Recording = ReturnType<typeof prepareRecording>;
type Selection = Awaited<ReturnType<typeof resolveModel>>;

export function planRecording(
  { recording, durationMs }: Recording,
  { m, c, key }: Selection,
  sample = false,
) {
  const qwen = qwenFileMode(m, c, testOnly) === 'native';
  if (qwen) {
    requireThat(
      durationMs && durationMs <= 300_000,
      '百炼文件识别需要可确定时长且不超过 5 分钟的 MP3 或 WAV',
      422,
      'UNAVAILABLE',
    );
  }
  const req = transcriptionPlan(c, m, key, {
    mock: testOnly,
    audio: qwen ? { ext: recording.ext, base64: recording.bytes.toString('base64') } : undefined,
  });
  const run = async (units: Units, signal: AbortSignal | undefined, progress: CallProgress) => {
    progress.meter.recordingMs = durationMs;
    const report = (body: unknown) => Object.assign(units, reportedTokens(readTokenUsage(body)));
    try {
      const response = await send(req, c.timeout, progress, {
        recording,
        signal,
        strictRecording: qwen || sample,
        report,
      });
      report(response);
      signal?.throwIfAborted();
      const result = progress.parse(() => ({
        text: qwen ? qwenFileText(response, key) : transcriptionText(response, key, sample),
      }));
      progress.meter.text(result.text);
      return result;
    } catch (error) {
      if (signal?.aborted) throw new Fault('转写已取消', 499, 'CANCELLED');
      throw error;
    }
  };
  return run;
}

export async function transcribe(
  owner: string,
  request: string,
  alias: string | undefined,
  input: Recording,
  {
    verify,
    signal,
    targetRef,
    cancelled,
  }: {
    verify: boolean;
    signal?: AbortSignal;
    targetRef?: string;
    cancelled: () => boolean;
  },
) {
  const selection = await resolveModel(alias, 'transcription', verify, targetRef);
  const { m, c, credentialVersion, accept } = selection;
  const check = () => requireThat(!signal?.aborted, '转写已取消', 499, 'CANCELLED');
  check();
  const run = planRecording(input, selection);
  const format = input.recording.ext;
  const stop = acquire(c);
  try {
    return await metered(
      {
        owner,
        request,
        m,
        c,
        credentialVersion,
        route: selection.route,
        source: 'transcription',
        purpose: 'transcription',
        beforeAccept: async () => check(),
      },
      (units, progress) => run(units, signal, progress),
      () => accept?.({ operation: 'transcription', conditions: { format } }, cancelled),
    );
  } finally {
    stop();
  }
}
