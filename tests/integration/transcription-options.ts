import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createGateway } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { sql, holdCalls } from './legacy-fixture.ts';
import {
  baseURL,
  key,
  mock,
  model,
  request,
  marked,
  stats,
  usage,
  studio,
  standard,
  verifiedView,
} from './public-helpers.ts';
import { edit } from './verification.ts';
import { beforeAcceptance, guardCases, rejectChat, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const path = '/v1/audio/transcriptions';
const view = '/v1/models?view=transcription';
const alias = 'asr-options';
const auto = { language: 'auto' } as const;
const hot = { language: 'zh', keywords: ['取景样词', 'Codexu'], punctuation: true } as const;
const both = { language: 'zh', timestamps: 'both', subtitle: 'srt' } as const;
const catalog = async () => {
  const data = (await sdk.transcriptionCatalog()).data;
  assert.deepEqual(data, await request(view));
  assert.deepEqual(Object.keys(data).sort(), ['operations', 'verification']);
  return data;
};
const sample = async (format = 'wav') =>
  (await catalog()).verification.find((e) => e.conditions.format === format)!;
const calls = async () => (await stats())[path] ?? 0;
const state = async () => [await calls(), await usage(), sql('select count(*) from calls')];

function file(bytes: Buffer, flag?: string) {
  const data = Buffer.from(bytes);
  if (flag) data.write(flag, data.length - 4);
  return new File([new Uint8Array(data)], 'secret-name.other', {
    type: 'application/octet-stream',
  });
}

function form(bytes: Buffer, options: unknown = auto, flag?: string) {
  const body = new FormData();
  body.set('file', file(bytes, flag));
  body.set('options', typeof options === 'string' ? options : JSON.stringify(options));
  return body;
}

async function preflight(wav: Buffer) {
  const before = await state();
  const absent = async (status: string, visible = false) => {
    const {
      operations: [op],
      verification,
    } = await catalog();
    assert.equal(op.status, status);
    assert.equal(!!op.alias, visible);
    assert(!('limits' in op));
    assert.deepEqual(verification, []);
    await marked(path, form(wav), 422);
  };
  await model(alias, 'OpenAI Transcription', true, { ...standard, parallel: 6 });
  await absent('unsupported', true);
  await edit(alias, {}, { upstream: 'gpt-transcribe', primary: false });
  await absent('unconfigured');
  await edit(alias, { enabled: false }, { enabled: false, primary: true });
  await absent('disabled');
  await edit(alias, { enabled: true }, { enabled: true });
  await model('asr-spare', 'OpenAI Transcription', false);
  sql("update models set cfg=jsonb_set(cfg,'{primary}','true') where alias='asr-spare'");
  try {
    await absent('unsupported');
  } finally {
    await studio('models/asr-spare', undefined, 'DELETE');
  }
  const {
    operations: [op],
  } = await catalog();
  assert(op.status === 'callable' && op.alias === alias && op.providerSupport && op.adapted);
  assert.equal(op.limits.keywords?.maxCount, 32);
  assert.deepEqual(op.limits.timestamps, []);
  for (const query of ['&view=transcription', 's'])
    assert.deepEqual(await request(view + query), await request('/v1/models'));
  for (const headers of [
    { Authorization: 'old' },
    { Origin: mock },
    { 'Sec-Fetch-Site': 'cross-site' },
  ] as Record<string, string>[]) {
    // 与公共测试辅助函数一致，隔离跨 Docker 端口的连接，不重放请求。
    const denied = await fetch(baseURL + view, { headers: { ...headers, Connection: 'close' } });
    assert.equal(denied.status, 403);
    await denied.arrayBuffer();
  }
  await guardCases(form(wav), path);
  await rejectChat(form(wav), { 'X-Studio-Target': 'bad' }, 400, path);
  for (const field of ['model', 'owner', 'project', 'targetRef', 'options', 'file']) {
    const data = form(wav);
    data.append(field, field === 'file' ? file(wav) : 'other');
    await marked(path, data, 400);
  }
  for (const bad of [
    null,
    3,
    [],
    {},
    'bad',
    '{"language":"zh","language":"en"}',
    { extra: true },
    { model: alias },
    { language: 'ZH' },
    { diarization: false },
    { subtitle: 'vtt' },
    { timestamps: 'word', subtitle: 'srt' },
    { diarization: true, timestamps: 'word' },
    { keywords: [] },
    { keywords: ['a', 'a'] },
    { keywords: [' '] },
    { keywords: ['<w>'] },
    { keywords: ['ok\nword'] },
    { keywords: ['🎤'.repeat(65)] },
    { keywords: Array.from({ length: 33 }, (_, i) => String(i)) },
  ])
    await marked(path, form(wav, bad), 400);
  for (const unsupported of [
    { punctuation: false },
    { punctuation: true },
    { timestamps: 'word' },
    { subtitle: 'srt' },
    { diarization: true },
    { timestamps: 'both', keywords: ['hi'] },
  ])
    await marked(path, form(wav, unsupported), 422);
  const missing = form(wav);
  missing.delete('file');
  await marked(path, missing, 400);
  await marked(path, form(wav.subarray(0, -1)), 400);
  await marked(path, form(Buffer.alloc(12 * 1024 * 1024 + 1)), 413).catch((cause) => {
    throw new Error('Detailed ASR oversized multipart rejection failed', { cause });
  });
  const encoded = new Response(form(wav));
  encoded.headers.set('Connection', 'close');
  const raw = Buffer.from(await encoded.arrayBuffer());
  for (const end of [raw.indexOf('name="options"') + 20, raw.length - 6]) {
    const response = await fetch(baseURL + path, {
      method: 'POST',
      headers: encoded.headers,
      body: raw.subarray(0, end),
    });
    assert.equal(response.status, 400);
    await response.arrayBuffer();
  }
  await beforeAcceptance(form(wav), path);
  assert.equal((await sample()).status, 'unverified');
  assert.deepEqual(await state(), before);
}

async function accepted(body: FormData, code?: string, known = true) {
  const count = await calls(),
    before = await usage();
  const result = await marked(path, body, code ? 502 : 200);
  const after = await usage();
  assert.equal(await calls(), count + 1);
  assert.equal(after.calls, before.calls + 1);
  assert.equal(after.failed, before.failed + Number(!!code));
  assert.equal(after.reported, before.reported + Number(known));
  assert.equal(Number(after.tokens), Number(before.tokens) + (known ? 7 : 0));
  if (code) {
    assert.equal(result.code, code);
    assert(!/错误正文|should-not-escape|取景样词|secret-name/.test(JSON.stringify(result)));
    const last = await sample();
    assert(last.status === 'failed' && last.code === code);
  }
  return result;
}

async function failures(wav: Buffer) {
  for (const [flag, code] of [
    ['DENY', 'REJECTED'],
    ['MIXD', 'REJECTED'],
    ['STAT', 'REJECTED'],
    ['PART', 'INCOMPLETE'],
    ['RNGE', 'INCOMPLETE'],
    ['LEAK', 'FORMAT'],
    ['MISS', 'FORMAT'],
    ['FAIL', 'FORMAT'],
    ['JSON', 'FORMAT'],
  ])
    await accepted(form(wav, auto, flag), code, flag !== 'JSON');
  await edit(alias, { timeout: 1 });
  await accepted(form(wav, auto, 'WAIT'), 'TRANSPORT', false);
  await edit(alias, { timeout: 10 });
  assert.equal((await sample()).status, 'stale');
  const slow = async () => {
    const count = await calls();
    const result = marked(path, form(wav, auto, 'LATE'), 502);
    await waitUntil(async () => (await calls()) > count);
    return { result };
  };
  const first = await slow();
  await marked(path, form(wav, hot, 'HOTS'));
  const good = await sample();
  assert.equal(good.status, 'verified');
  await first.result;
  assert.deepEqual(await sample(), good);
  const changed = await slow();
  await edit(alias, { key: randomUUID() });
  await changed.result;
  assert.equal((await sample()).status, 'stale');
}

async function cancel(wav: Buffer) {
  const before = await usage(),
    count = await calls(),
    prior = await sample();
  const closed = (await stats()).asrClosed ?? 0;
  const active = new AbortController(),
    queued = new AbortController();
  const run = (signal: AbortSignal) =>
    assert.rejects(sdk.transcribeDetailed(file(wav, 'WAIT'), auto, { signal, verify: true }), {
      kind: 'cancelled',
    });
  const pending = Array.from({ length: 5 }, () => run(active.signal));
  try {
    await waitUntil(async () => (await calls()) === count + 5);
    pending.push(run(queued.signal));
    await waitUntil(async () => (await usage()).active === 6);
    assert.equal((await marked(path, form(wav), 429)).code, 'BUSY');
    queued.abort();
    await waitUntil(async () => (await usage()).active === 5);
  } finally {
    active.abort();
    queued.abort();
    await Promise.all(pending);
  }
  await waitUntil(async () => !(await usage()).active && (await stats()).asrClosed >= closed + 5);
  assert.equal(await calls(), count + 5);
  const unknown = await usage();
  assert.equal(unknown.failed, before.failed + 6);
  assert.equal(unknown.calls, before.calls + 6);
  assert.equal(unknown.reported, before.reported);
  assert.equal(unknown.tokens, before.tokens);
  assert.deepEqual(await sample(), prior);

  // 上游已传完含用量的拒绝正文，连接仍在等待最后一个 HTTP 分块。
  const received = (await stats()).asrUsage ?? 0;
  const control = new AbortController();
  const paid = assert.rejects(
    sdk.transcribeDetailed(file(wav, 'BILL'), auto, { signal: control.signal, verify: true }),
    { kind: 'cancelled' },
  );
  await waitUntil(async () => (await stats()).asrUsage > received);
  await wait(80);
  control.abort();
  await paid;
  await waitUntil(async () => !(await usage()).active);
  const after = await usage();
  assert.equal(after.calls, unknown.calls + 1);
  assert.equal(after.failed, unknown.failed + 1);
  assert.equal(await calls(), count + 6);
  assert.equal(after.reported, unknown.reported + 1);
  assert.equal(Number(after.tokens), Number(unknown.tokens) + 7);
  assert.equal(
    sql("select code from calls where alias='asr-options' order by started desc limit 1"),
    'CANCELLED',
  );
  assert.deepEqual(await sample(), prior);
}

async function timing(wav: Buffer) {
  await edit(alias, {}, { upstream: 'whisper-1' });
  const before = await state();
  const compressed = Buffer.from(wav);
  compressed.writeUInt16LE(6, 20);
  for (const options of [
    { diarization: true },
    { punctuation: true, language: 'zh' },
    { keywords: ['ok'] },
  ])
    await marked(path, form(wav, options), 422);
  await request(path, form(compressed, both), 422, undefined, true, 'validation');
  assert.deepEqual(await state(), before);
  const plain = await accepted(form(wav, { language: 'zh' }, 'LANG'));
  assert(!('detectedLanguages' in plain) && !('durationMs' in plain));
  assert.equal(plain.applied.languageField, 'language');
  const result = await accepted(form(wav, both, 'BOTH'));
  assert.equal(result.durationMs, 1000);
  assert.deepEqual(result.detectedLanguages, ['chinese']);
  assert.deepEqual(result.words[2], { text: '再见', startMs: 650, endMs: 940 });
  assert.equal(
    result.subtitle,
    '1\n00:00:00,050 --> 00:00:00,360\n早上好。\n\n2\n00:00:00,620 --> 00:00:00,950\n再见！\n',
  );
  const count = await calls();
  assert.deepEqual((await sdk.transcribeDetailed(file(wav, 'BOTH'), both)).data, result);
  const word = await sdk.transcribeDetailed(file(wav, 'WORD'), { timestamps: 'word' });
  assert.deepEqual(word.data.words, result.words);
  assert(!('segments' in word.data));
  assert.equal(await calls(), count + 2);
  const { cwd, dispose } = consumer();
  try {
    writeFileSync(join(cwd, 'sample.wav'), wav);
    for (const example of ['direct', 'sdk']) {
      const output = execFileSync(
        process.execPath,
        ['examples/' + example + '.ts', baseURL, 'transcribe', 'sample.wav'],
        { cwd, encoding: 'utf8', timeout: 35000 },
      );
      assert.match(output, /recognized 2 segments [1-9]\d* SRT/);
      assert(!output.includes('早上好'));
    }
  } finally {
    dispose();
  }
  assert.equal(await calls(), count + 4);
  for (const flag of ['PAST', 'GAPS', 'LOST'])
    await accepted(form(wav, { timestamps: 'segment' }, flag), 'FORMAT');
  await edit(alias, {}, { upstream: 'gpt-4o-transcribe-diarize' });
  const prior = await state();
  for (const bad of [
    auto,
    { diarization: true, language: 'zh' },
    { diarization: true, timestamps: 'both' },
    { diarization: true, keywords: ['secret'] },
  ])
    await marked(path, form(wav, bad), 422);
  assert.deepEqual(await state(), prior);
  const split = await accepted(form(wav, { diarization: true, subtitle: 'srt' }));
  assert.deepEqual(
    split.segments.map((s: { speaker: string }) => s.speaker),
    ['A', 'B'],
  );
  assert.match(split.subtitle, /A: 早上好。[\s\S]+B: 再见！/);
  assert.equal(split.applied.timestamps, 'segment');
}

async function changedBeforeAccept(wav: Buffer) {
  // 已选模，但事务的 FOR SHARE 尚未取得行锁。仅修改隔离模型，随后整项删除。
  const before = await state();
  for (const change of [
    "update models set cfg=jsonb_set(cfg,'{name}','\"changed\"') where alias='asr-options'",
    "update connections set cfg=jsonb_set(cfg,'{timeout}','13') where id=(select cid from models where alias='asr-options')",
    "update connections set secret=null where id=(select cid from models where alias='asr-options')",
  ]) {
    const lock = holdCalls(change);
    try {
      await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      const pending = marked(path, form(wav, { diarization: true }), 409);
      await waitUntil(
        async () =>
          sql(
            "select count(*) from pg_stat_activity where query like 'select c.secret from models%' and wait_event_type='Lock'",
          ) === '1',
      );
      lock.stdin.end('commit;\n');
      assert.equal((await pending).code, 'UNAVAILABLE');
    } finally {
      if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    }
  }
  assert.deepEqual(await state(), before);
}

export async function checkDetailedTranscription(wav: Buffer, mp3: Buffer) {
  await preflight(wav);
  console.log('PASS detailed ASR discovery, access, multipart rejection and preflight isolation');
  const studioSamples = async () =>
    (await studio('settings', undefined, 'GET')).transcriptionChecks;
  const basic = await verifiedView(),
    studioBefore = await studioSamples();
  const result = await accepted(form(wav, hot, 'HOTS'));
  assert.deepEqual(result.detectedLanguages, ['zh']);
  assert.deepEqual(result.applied, {
    language: 'zh',
    languageField: 'languages[]',
    keywordCount: 2,
    keywordField: 'keywords[]',
    punctuation: 'prompt',
    timestamps: null,
    diarization: false,
    subtitle: null,
  });
  const checked = await sample();
  assert(
    checked.status === 'verified' &&
      checked.source === 'mock' &&
      checked.conditions.keywordCount === 2,
  );
  assert(!JSON.stringify(checked).includes('取景样词'));
  assert.equal((await sample('mp3')).status, 'unverified');
  const english = (
    await sdk.transcribeDetailed(file(wav, 'ENGL'), { language: 'en', punctuation: true })
  ).data;
  assert.deepEqual(english.detectedLanguages, ['zh']);
  assert.equal(english.applied.language, 'en');
  assert.equal((await request(path, form(wav, auto, 'NONE'))).outcome, 'unrecognized');
  assert.equal((await request(path, form(Buffer.from(wav).fill(0, 44)))).outcome, 'silence');
  assert.deepEqual(await sample(), checked);
  assert.equal((await marked(path, form(mp3, auto, 'NONE'))).outcome, 'unrecognized');
  assert.equal((await sample('mp3')).status, 'verified');
  assert.deepEqual(await verifiedView(), basic);
  assert.deepEqual(await studioSamples(), studioBefore);
  await cancel(wav);
  console.log('PASS detailed ASR acceptance, sample isolation and cancellation');
  await failures(wav);
  await timing(wav);
  const history = await studio('billing?alias=' + alias, undefined, 'GET');
  assert(!/secret-name|早上好|取景样词|Codexu|should-not-escape|-->/.test(JSON.stringify(history)));
  assert.equal(
    sql(
      "select count(*) from calls where row_to_json(calls)::text ~ 'secret-name|早上好|取景样词|Codexu|should-not-escape|-->'",
    ),
    '0',
  );
  assert(!JSON.stringify(history).includes(key));
  await changedBeforeAccept(wav);
  await studio('models/' + alias, undefined, 'DELETE');
  assert(!(await stats()).leaked);
  console.log(
    'PASS detailed ASR multipart, SDK, captions, isolation, pre-accept rollback, token accounting and queued abort',
  );
}
