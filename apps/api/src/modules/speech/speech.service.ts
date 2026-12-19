import { apiInputs, speechInput } from '@gateway/contracts';
import { Fault, requireThat, audioSource, readTokenUsage, speechPlan } from '@gateway/ai-core';
import { send, downloadAudio, synthesizeBinary } from '@api/common/http.ts';
import { acquire } from '@api/common/concurrency.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
import { resolveModel } from '../models/models.service.ts';

function wave(pcm: Buffer, rate: number) {
  requireThat(
    pcm.length > 0 && pcm.length % 2 === 0 && Number.isInteger(rate) && rate >= 8000 && rate <= 96000,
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
function audioMime(bytes: Buffer) {
  const magic = bytes.subarray(0, 12).toString('latin1');
  requireThat(bytes.length > 44 && bytes.length <= 32 * 1024 * 1024, '音频过大或为空', 502, 'FORMAT');
  if (magic.startsWith('RIFF') && magic.endsWith('WAVE')) return 'audio/wav';
  if (magic.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)) return 'audio/mpeg';
  throw new Fault('厂商未返回有效的 MP3 或 WAV 音频', 502, 'FORMAT');
}
export async function speech(owner: string, request: string, raw: unknown) {
  const v =
    owner === 'studio' ? speechInput.parse(raw) : { ...apiInputs.speech.parse(raw), model: undefined };
  const { c, m, key } = await resolveModel(v.model, 'speech');
  const req = speechPlan(c, m, key, { ...v, model: m.alias });
  const stop = acquire(c);
  try {
    return await metered(
      { owner, request, m, c, source: 'speech' },
      async (units) => {
        let bytes: Buffer;
        if (m.protocol === 'OpenAI Speech') bytes = await synthesizeBinary(req, c.timeout);
        else {
          const response = await send(req, c.timeout);
          Object.assign(units, reportedTokens(readTokenUsage(response)));
          const source = audioSource(m, response);
          bytes =
            source.kind === 'url'
              ? await downloadAudio(source.data)
              : source.kind === 'hex'
                ? Buffer.from(source.data, 'hex')
                : wave(Buffer.from(source.data, 'base64'), source.rate);
        }
        return { bytes, mime: audioMime(bytes) };
      },
    );
  } finally {
    stop();
  }
}
