import { metered } from './billing.ts';
import { randomUUID } from 'node:crypto';
import { chatInput, speechInput, type Connection, type Model } from '../../packages/contracts/index.ts';
import { kindOf, type Capability } from '../../packages/contracts/catalog.ts';
import { Fault, requireThat } from '../../packages/model-core/request.ts';
import { readText, textPlan } from '../../packages/model-core/text.ts';
import { audioSource, speechPlan } from '../../packages/model-core/audio.ts';
import { one, decrypt } from './db.ts';
import { send, downloadAudio, synthesizeBinary } from './http.ts';
import { release, reserve } from './concurrency.ts';

export async function resolveModel(alias: string, kind: Capability) {
  const row = await one(
    'select m.cfg model,c.cfg conn,c.secret from models m join connections c on m.cid=c.id where m.alias=$1',
    [alias],
  );
  const m: Model = row?.model,
    c: Connection = row?.conn;
  requireThat(
    m?.enabled && c.enabled && kindOf(m) === kind,
    '未找到该用途的可用模型',
    422,
    'UNAVAILABLE',
  );
  return { m, c, key: c.auth === 'none' ? '' : decrypt(row.secret, c.id!) };
}
export function acquire(c: Connection) {
  const id = randomUUID();
  if (!reserve(id, c.id!, c.parallel)) throw new Fault('连接繁忙，请稍后再试', 429, 'BUSY', true);
  return () => release(id);
}
export async function chat(owner: string, request: string, raw: unknown) {
  const input = chatInput.parse(raw);
  const { m, c, key } = await resolveModel(input.model, 'text');
  const plan = textPlan(c, m, key, input);
  const stop = acquire(c);
  try {
    return await metered({ owner, request, m, c, source: 'chat' }, async (units) => {
      const { text, usage, reason } = readText(m, await send(plan, c.timeout));
      Object.assign(units, {
        input: usage.prompt_tokens,
        output: usage.completion_tokens,
        total: usage.total_tokens,
      });
      requireThat(!key || !text.includes(key), '返回内容包含连接凭据', 502, 'FORMAT');
      return {
        id: 'chatcmpl-' + randomUUID(),
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: m.alias,
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: reason }],
        usage,
      };
    });
  } finally {
    stop();
  }
}
export function wave(pcm: Buffer, rate: number) {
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
export function audioMime(bytes: Buffer) {
  const magic = bytes.subarray(0, 12).toString('latin1');
  requireThat(bytes.length > 44 && bytes.length <= 32 * 1024 * 1024, '音频过大或为空', 502, 'FORMAT');
  if (magic.startsWith('RIFF') && magic.endsWith('WAVE')) return 'audio/wav';
  if (magic.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)) return 'audio/mpeg';
  throw new Fault('厂商未返回有效的 MP3 或 WAV 音频', 502, 'FORMAT');
}
export async function speech(owner: string, request: string, raw: unknown) {
  const v = speechInput.parse(raw);
  const { c, m, key } = await resolveModel(v.model, 'speech');
  const req = speechPlan(c, m, key, v);
  const stop = acquire(c);
  try {
    return await metered(
      { owner, request, m, c, source: 'speech', units: { characters: Array.from(v.input).length } },
      async () => {
        let bytes: Buffer;
        if (m.protocol === 'OpenAI Speech') bytes = await synthesizeBinary(req, c.timeout);
        else {
          const source = audioSource(m, await send(req, c.timeout));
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
