import type { AlignedInput, AlignedSpeech, SynthesisInput } from '@gateway/contracts/speech.ts';
import { alignedProduct } from './alignment.ts';
import { apiInputs, speechInput } from '@gateway/contracts';
import { speechCapabilities } from '@gateway/contracts/catalog.ts';
import { audioProduct, decodeAudio, isEncodedMp3, qwenDownload, recordingMime } from './audio.ts';
import { pipeAudio, type AudioSink } from './stream.ts';
import {
  Fault,
  requireThat,
  audioSource,
  readTokenUsage,
  selectVoice,
  speechPlan,
  transcriptionPlan,
} from '@gateway/ai-core';
import { send, downloadAudio, synthesizeBinary } from '@api/common/http.ts';
import { acquire } from '@api/common/concurrency.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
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
  targetRef?: string;
  verify?: boolean;
  signal?: AbortSignal;
  write?: AudioSink;
};
function parseSpeech(owner: string, raw: unknown, stream: boolean):
  (SynthesisInput | AlignedInput) & { model?: string } {
  if (owner === 'studio') return speechInput.parse(raw);
  if (!stream && raw && typeof raw === 'object' && Object.hasOwn(raw, 'alignment')) {
    const value = apiInputs.speechAligned.parse(raw);
    requireThat(value.format !== 'mp3', '字级时间轴仅支持 WAV 或 PCM', 422, 'FORMAT');
    return { ...value, format: value.format };
  }
  return apiInputs.speech.parse(raw);
}

export async function speech(
  owner: string,
  request: string,
  raw: unknown,
  { signal, write, verify, targetRef }: Synthesis = {},
) {
  const v = parseSpeech(owner, raw, !!write);
  const { c, m, key, credentialVersion, accept } = await resolveModel(
    v.model,
    'speech',
    verify,
    targetRef,
  );
  requireThat(targetRef === undefined || v.voice, '试听请指定音色');
  const req = speechPlan(c, m, key, { ...v, model: m.alias }, !!write);
  const stop = acquire(c);
  try {
    return await metered(
      {
        owner,
        request,
        m,
        c,
        credentialVersion,
        source: 'speech',
        beforeAccept: async () => requireThat(!signal?.aborted, '合成已取消', 499, 'CANCELLED'),
      },
      async (units) => {
        try {
          const report = (body: unknown) => {
            Object.assign(units, reportedTokens(readTokenUsage(body)));
          };
          if ('alignment' in v) {
            let result: AlignedSpeech | undefined;
            await synthesizeBinary(req, c.timeout, {
              signal,
              report,
              stream: async (res) => {
                result = await alignedProduct(res, units, v, key);
              },
            });
            requireThat(result, '缺少完整合成结果', 502, 'INCOMPLETE');
            return result;
          }
          const pcm = v.format === 'pcm';
          if (write) {
            await synthesizeBinary(req, c.timeout, {
              signal,
              report,
              stream: (res) =>
                pipeAudio(res, m.protocol === 'Qwen TTS', units, write, v.sampleRate, pcm),
            });
            return;
          }
          let bytes: Buffer;
          let wrapped = false;
          let expectedRate = v.sampleRate ?? req.body.audio_setting?.sample_rate;
          if (m.protocol === 'OpenAI Speech')
            bytes = await synthesizeBinary(req, c.timeout, { signal, report });
          else {
            const response = await send(req, c.timeout, false, {
              signal,
              report,
            });
            report(response);
            requireThat(!response?.code && !response?.error, '合成请求被拒绝', 502, 'REJECTED');
            const source = audioSource(m, response);
            if (source.kind === 'url') {
              const file = await downloadAudio(source.data, signal);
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

export async function transcribe(
  owner: string,
  request: string,
  alias: string | undefined,
  bytes: Buffer,
  {
    cancelled,
    targetRef,
    signal,
  }: {
    cancelled?: () => boolean;
    targetRef?: string;
    signal?: AbortSignal;
  } = {},
) {
  const recording = { ...recordingMime(bytes), bytes };
  const { m, c, key, credentialVersion, accept } = await resolveModel(
    alias,
    'transcription',
    !!cancelled,
    targetRef,
  );
  requireThat(!signal?.aborted, '试转写已取消', 499, 'CANCELLED');
  const req = transcriptionPlan(c, m, key);
  const stop = acquire(c);
  try {
    return await metered(
      { owner, request, m, c, credentialVersion, source: 'transcription' },
      async (units) => {
        const response = await send(req, c.timeout, false, {
          recording,
          signal,
        }).catch((error) => {
          if (signal?.aborted) throw new Fault('试转写已取消', 499, 'CANCELLED');
          throw error;
        });
        Object.assign(units, reportedTokens(readTokenUsage(response)));
        const text = response?.text;
        requireThat(
          typeof text === 'string' && (!key || !text.includes(key)),
          '厂商未返回有效的识别文本',
          502,
          'FORMAT',
        );
        return { text };
      },
      () =>
        accept?.({ operation: 'transcription', conditions: { format: recording.ext } }, cancelled),
    );
  } finally {
    stop();
  }
}
