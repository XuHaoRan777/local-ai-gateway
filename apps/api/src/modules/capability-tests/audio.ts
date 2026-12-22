import { MPEGDecoder } from 'mpg123-decoder';
import { Fault, requireThat } from '@gateway/ai-core';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { hash } from '@api/database/db.ts';
import { acquire } from '@api/common/concurrency.ts';
import { metered } from '../billing/billing.ts';
import type { resolveModel } from '../models/models.service.ts';
import { validateWave } from '../speech/audio.ts';
import { readRecording } from '../speech/recording.ts';
import { planRecording, speech } from '../speech/speech.service.ts';
import { speechSample } from './samples.ts';
import type { Attempt } from './batch.ts';

type Selection = Awaited<ReturnType<typeof resolveModel>>;

export async function runFile(test: Attempt, selection: Selection, req: GatewayRequest) {
  const { m, c, route, credentialVersion } = selection;
  const { recording } = test.choice;
  const { input } = await readRecording(req, true);
  const { bytes, ext } = input.recording;
  requireThat(
    recording && recording.format === ext && hash(bytes) === recording.digest,
    '录音与确认样本不符，请重新选择',
    409,
    'UNAVAILABLE',
  );
  const run = planRecording(input, selection, true);
  const release = acquire(c);
  try {
    const result = await metered(
      {
        owner: 'studio',
        source: 'transcription',
        purpose: test.choice.purpose,
        request: test.request,
        m,
        c,
        route,
        credentialVersion,
        test,
      },
      (units, progress) => run(units, test.signal, progress),
    );
    const count = Array.from(result.text.trim()).length;
    test.finish(
      count ? 'passed' : 'incomplete',
      count ? undefined : 'NO_TEXT',
      `识别 ${count} 字符`,
    );
    return result.text.slice(0, 2000);
  } finally {
    release();
  }
}

// 在格式、帧长、采样率终验后实际解出样本，避免只看音频容器就判通过。
export async function decodeProduct(bytes: Buffer, rate: number, format: string) {
  if (format === 'wav') {
    const { samples, codec, channels } = validateWave(bytes, true, rate);
    const bits = Number(codec.match(/[0-9]+/)![0]);
    const width = bits / 8;
    for (let i = 0; i < samples.length; i += width) {
      const value = codec.startsWith('pcm_f')
        ? width === 4
          ? samples.readFloatLE(i)
          : samples.readDoubleLE(i)
        : width === 1
          ? samples[i] - 128
          : samples.readIntLE(i, width);
      requireThat(Number.isFinite(value), '无效音频样本', 502, 'FORMAT');
    }
    return samples.length / width / channels;
  }
  const decoder = new MPEGDecoder();
  try {
    await decoder.ready;
    let count = 0;
    for (let i = 0; i < bytes.length; i += 32768) {
      const decoded = decoder.decode(bytes.subarray(i, i + 32768));
      requireThat(
        !decoded.errors.length && (!decoded.samplesDecoded || decoded.sampleRate === rate),
        '解码失败',
        502,
        'FORMAT',
      );
      count += decoded.samplesDecoded;
    }
    requireThat(count, '未解出音频样本', 502, 'FORMAT');
    return count;
  } catch {
    throw new Fault('MP3 不能完整解码', 502, 'FORMAT');
  } finally {
    decoder.free();
  }
}

export async function runSpeech(attempt: Attempt, selection: Selection) {
  const { m, c } = selection;
  let result: string | undefined;
  await speech('studio', attempt.request, speechSample(m, c), {
    signal: attempt.signal,
    test: {
      selection,
      attempt,
      async validate(product) {
        const { bytes, metadata } = product;
        const { format, sampleRate, durationMs } = metadata;
        const count = await decodeProduct(bytes, sampleRate, format);
        result = `${format.toUpperCase()} · ${sampleRate} Hz · ${Math.round(durationMs)} ms · 解码 ${count} 样本/声道`;
      },
    },
  });
  requireThat(result, '未完成音频终验', 502, 'INCOMPLETE');
  attempt.finish('passed', undefined, result);
}
