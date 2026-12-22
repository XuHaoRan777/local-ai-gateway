import { details, expected, logFor, metricFor, noDetails } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as http } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGateway, type TranscriptionJob } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, checkResponse } from '../unit/public-contract.ts';
import { disconnectedRequest, holdCalls, sql } from './legacy-fixture.ts';
import {
  baseURL,
  mock,
  model,
  request,
  seen,
  standard,
  stats,
  studio,
  usage,
  verifiedView,
} from './public-helpers.ts';
import { bind } from './purposes.ts';
import { edit } from './verification.ts';
import { beforeAcceptance, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const newKey = sdk.createTranscriptionKey;
const header = 'X-Transcription-Key';
const mark = { 'X-Verify-Capability': '1' };
const view = '/v1/models?view=transcription_jobs';
const route = '/v1/audio/transcription-jobs';
const cancel = route + '/cancel';
const sync = '/v1/audio/transcriptions';
const alias = 'asr-jobs';
const calls = async () => (await stats())[sync] ?? 0;
const counters = async () => [await calls(), await usage()];
const catalog = async () => {
  const data = (await sdk.transcriptionJobsCatalog()).data;
  assert.deepEqual(data, await request(view));
  return data;
};
const sample = async (mode = 'basic', format = 'wav') =>
  (await catalog()).verification.find(
    (e) => e.conditions.format === format && e.conditions.mode === mode,
  )!;

function file(wav: Buffer, flag?: string) {
  const bytes = Uint8Array.from(wav);
  if (flag) bytes.set(Buffer.from(flag), bytes.length - 4);
  return new File([bytes], 'secret-name.txt');
}

function form(voice: File, options?: object) {
  const body = new FormData();
  body.set('file', voice);
  if (options) body.set('options', JSON.stringify(options));
  return body;
}

async function send(
  path: string,
  status: number,
  key?: string,
  body?: FormData,
  headers: Record<string, string> = {},
) {
  const method = body || path.startsWith(cancel) ? 'post' : 'get';
  const res = await fetch(baseURL + path, {
    method,
    body,
    headers: { ...(key && { [header]: key }), ...headers },
  });
  assert.equal(res.status, status, method + ' ' + path.split('?')[0] + ' HTTP ' + res.status);
  const data = await res.json();
  const endpoint = path.split('?')[0];
  checkResponse(
    api.paths[endpoint][method],
    status,
    res.headers.get('content-type')!.split(';')[0],
    data,
  );
  const id = res.headers.get('x-request-id');
  assert(id);
  assert(!res.headers.has('x-original-request-id'));
  if (!res.ok && body) {
    assert.equal(details(res.headers).upstreamState, 'not_sent');
  } else if (res.ok && method === 'get' && ['failed', 'cancelled'].includes(data.status)) {
    assert.deepEqual(details(res.headers), (await logFor(data.requestId)).diagnostic);
  } else noDetails(res.headers);
  if (res.ok) {
    seen.add(endpoint);
    if (!body) assert.notEqual(data.requestId, id);
  } else assert.equal(data.requestId, id);
  assert(!key || key.length < 32 || !JSON.stringify(data).includes(key));
  return data;
}

async function terminal(key: string) {
  for (let i = 0; i < 200; i++) {
    const data: TranscriptionJob = await send(route, 200, key);
    if (data.status !== 'running') {
      assert(Date.parse(data.expiresAt) > Date.now() + 585000);
      const result = await sdk.getTranscription(key);
      assert.deepEqual(result.data, data);
      assert.equal(result.originalRequestId, data.requestId);
      assert.notEqual(result.xRequestId, data.requestId);
      assert.deepEqual(result.diagnostic ?? null, (await logFor(data.requestId)).diagnostic);
      return data;
    }
    await wait(25);
  }
  return assert.fail('转写未结束');
}

async function missing(key: string) {
  for (const path of [route, cancel]) assert.equal((await send(path, 404, key)).code, 'NOT_FOUND');
}

// 用原始 HTTP 发重复头、带正文的 GET，或在读到响应头后立即断开。
async function raw(
  path: string,
  method: string,
  status: number,
  headers: Record<string, string | string[]>,
  body?: FormData | string,
) {
  const encoded = body && new Response(body);
  const bytes = encoded ? Buffer.from(await encoded.arrayBuffer()) : undefined;
  await new Promise<void>((resolve, reject) => {
    const req = http(
      baseURL + path,
      {
        method,
        headers: {
          ...headers,
          ...(encoded && {
            'Content-Type': encoded.headers.get('content-type')!,
            'Content-Length': bytes!.length,
          }),
        },
      },
      (res) => {
        res.destroy();
        if (res.statusCode === status) resolve();
        else reject(new Error(method + ' ' + path + ' HTTP ' + res.statusCode));
      },
    );
    req.on('error', reject);
    req.end(bytes);
  });
}

async function stalledUploads(wav: Buffer) {
  const before = await counters();
  const started = Date.now();
  const disconnect = randomUUID();
  const pending = Array.from({ length: 8 }, (_, index) => {
    // 先断开已经触发 file limit、却没有结束边界的一路。
    const partial = index === 0 ? Buffer.alloc(24_001_024) : wav;
    const key = newKey();
    const req = http(baseURL + route, {
      method: 'POST',
      agent: false,
      headers: {
        [header]: key,
        'Content-Type': 'multipart/form-data; boundary=slow',
        ...(index === 0 && { 'X-QA-Disconnect': disconnect }),
      },
    });
    const closed = new Promise<void>((resolve) => req.once('close', resolve));
    req.on('error', () => {
      /* 主动断开或服务端超时断开。 */
    });
    const sent = new Promise<void>((resolve, reject) => {
      req.write(
        '--slow\r\nContent-Disposition: form-data; name="file"; filename="voice.wav"\r\n\r\n',
        () => req.write(partial, (error) => (error ? reject(error) : resolve())),
      );
    });
    return { req, closed, sent, key };
  });
  try {
    await Promise.all(pending.map((item) => item.sent));
    await wait(150);
    const key = newKey();
    const full = await fetch(baseURL + route, {
      method: 'POST',
      body: form(file(wav)),
      headers: { [header]: key },
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(full.status, 429);
    assert.equal((await full.json()).code, 'BUSY');
    await missing(key);
    pending[0].req.destroy();
    await pending[0].closed;
    await waitUntil(async () => disconnectedRequest() === disconnect);
    // 其余七个仍未传完，释放一个窗口后即可读入表单并执行内容校验。
    await send(route, 400, key, form(file(wav.subarray(0, -1))));
    assert(Date.now() - started < 29000);
    assert(pending.slice(1).every(({ req }) => !req.destroyed));
    await Promise.race([
      Promise.all(pending.map((item) => item.closed)),
      wait(35000, undefined, { ref: false }).then(() => assert.fail('上传窗口未回收')),
    ]);
    assert(Date.now() - started >= 29000);
    for (const item of pending) await missing(item.key);
    assert.deepEqual(await counters(), before);
  } finally {
    for (const item of pending) item.req.destroy();
  }
}

async function preflight(wav: Buffer) {
  const key = newKey();
  const before = await counters();
  const body = form(file(wav));
  const unavailable = async (status: string) => {
    const data = await catalog();
    assert.equal(data.operations[0].status, status);
    assert.deepEqual(data.verification, []);
    await send(route, 422, key, body, mark);
    await missing(key);
  };
  await model(alias, 'OpenAI Transcription', true, { ...standard, parallel: 6 });
  await unavailable('unsupported');
  await edit(alias, {}, { primary: false, upstream: 'gpt-transcribe' });
  await unavailable('unconfigured');
  await edit(alias, { enabled: false }, { primary: true, enabled: false });
  await unavailable('disabled');
  await edit(alias, { enabled: true }, { enabled: true });
  const [op] = (await catalog()).operations;
  assert(op.status === 'callable' && op.alias === alias && op.adapted && op.providerSupport);
  assert.equal(op.limits.maxBytes, 24000000);
  assert.equal(op.limits.retentionSeconds, 600);
  assert.equal(op.limits.timeoutSeconds, 10);
  assert.equal(op.limits.cancel, 'local');
  assert.equal(op.limits.maxUpstreamCalls, 1);
  assert.deepEqual(op.limits.formats, ['mp3', 'wav']);
  for (const field of ['model', 'owner', 'project', 'targetRef', 'key', 'file']) {
    const extra = form(file(wav));
    extra.append(field, field === 'file' ? file(wav) : alias);
    await send(route, 400, key, extra, mark);
  }
  await send(route, 400, key, body, { 'X-Studio-Target': 'other' });
  await send(route, 400, key, form(file(wav.subarray(0, -1))));
  await send(route, 400, key, form(file(wav), {}));
  await send(route, 422, key, form(file(wav), { timestamps: 'both' }));
  await send(route, 413, key, form(file(Buffer.alloc(24000001))));
  await beforeAcceptance(body, route, { [header]: key });
  await missing(key);
  assert((await catalog()).verification.every((e) => e.status === 'unverified'));
  assert.deepEqual(await counters(), before);
  return key;
}

async function permissions(wav: Buffer, key: string, otherIds: string[]) {
  const voice = file(wav, 'WAIT');
  const initial = await calls();
  const original = await send(route, 202, key, form(voice));
  assert.equal(original.status, 'running');
  await waitUntil(async () => (await usage()).active === 1 && (await calls()) === initial + 1);
  const before = await counters();
  const invalid = newKey();
  for (const [path, method, body] of [
    [route, 'POST', form(voice)],
    [route, 'GET', undefined],
    [cancel, 'POST', undefined],
  ] as const) {
    for (const value of [
      undefined,
      'bad',
      key + '=',
      key.slice(0, -1) + 'B',
      original.requestId,
      ...otherIds,
    ])
      await send(path, 400, value, body);
    await raw(path, method, 400, { [header]: [key, key] }, body);
    await send(path + '?key=' + invalid, 400, undefined, body);
    await raw(path, method, 400, {}, JSON.stringify({ key: invalid }));
    if (!body) await raw(path, method, 400, { [header]: key }, 'body');
    const studioPath = path.replace('/v1/', '/studio/');
    assert.equal(
      (
        await fetch(baseURL + studioPath, {
          method,
          body,
          headers: { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin', [header]: key },
        })
      ).status,
      404,
    );
  }
  const misplaced = form(voice);
  misplaced.set('key', invalid);
  await send(route, 400, undefined, misplaced);
  for (const headers of [
    { Authorization: 'old' },
    { Origin: mock },
    { 'Sec-Fetch-Site': 'cross-site' },
  ] as Record<string, string>[]) {
    await send(view, 403, undefined, undefined, headers);
    await send(route, 403, key, form(voice), headers);
    await send(route, 403, key, undefined, headers);
    await send(cancel, 403, key, undefined, headers);
  }
  await missing(invalid);
  await missing((key[0] === 'A' ? 'B' : 'A') + key.slice(1));
  await send(route, 400, key, form(voice), { 'X-Verify-Capability': '0' });
  await raw(route, 'POST', 400, { [header]: key, 'X-Verify-Capability': ['1', '1'] }, form(voice));
  await send(route, 400, key, form(voice, {}));
  await send(route, 409, key, form(voice, { language: 'auto' }));
  await send(route, 409, key, form(file(wav)));
  assert.deepEqual(await send(route, 202, key, form(voice), mark), original);
  assert.deepEqual(await send(route, 200, key), original);
  assert.deepEqual(await counters(), before);
  assert.equal((await send(cancel, 200, key)).status, 'cancelled');
  const stopped = await terminal(key);
  assert.equal(stopped.status, 'cancelled');
  assert.equal((await send(route, 202, key, form(voice))).status, 'cancelled');
  assert.deepEqual(await terminal(key), stopped);
  assert.equal((await sample()).status, 'unverified');
}

async function longRecording(wav: Buffer) {
  const bytes = Buffer.alloc(24000000);
  wav.copy(bytes);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  const voice = file(bytes, 'LONG');
  const before = await usage(),
    count = await calls();
  await request(sync, form(voice), 413);
  const key = newKey();
  await raw(route, 'POST', 202, { [header]: key, ...mark }, form(voice));
  await raw(route, 'GET', 200, { [header]: key });
  const running = (await sdk.getTranscription(key)).data;
  assert.equal(running.status, 'running');
  assert.equal((await sample()).status, 'unverified');
  const done = await terminal(key);
  assert(done.status === 'succeeded' && done.result.text === '长录音完整');
  assert.equal(done.requestId, running.requestId);
  const recording = await metricFor(done.requestId);
  assert.equal(recording.purpose, 'transcription_job');
  assert.equal(recording.metrics.upstreamCalls, 1);
  assert.notEqual(recording.metrics.firstTextMs, null);
  assert.equal((await sample()).status, 'verified');
  assert.equal((await usage()).calls, before.calls + 1);
  assert.equal(await calls(), count + 1);
  assert.equal(
    sql(
      "select count(*) from calls where source='transcription' and owner='local' and job is null and request='" +
        done.requestId +
        "'",
    ),
    '1',
  );
  assert.equal(
    (await studio('billing?source=transcription&id=' + done.requestId, undefined, 'GET')).totals
      .calls,
    0,
  );
  await request('/v1/jobs/' + done.requestId, undefined, 404);
  const history = await studio('billing?id=' + done.requestId, undefined, 'GET');
  assert.equal(history.logs.length, 1);
  for (const value of [
    history,
    await usage(),
    await catalog(),
    sql("select row_to_json(calls) from calls where alias='asr-jobs'"),
  ]) {
    const text = JSON.stringify(value);
    assert(!text.includes(key) && !/长录音完整|secret-name|RIFF/.test(text));
  }
}

async function compare(wav: Buffer, mp3: Buffer) {
  const old = [await verifiedView(), await request('/v1/models?view=transcription')];
  const hot = { language: 'zh', keywords: ['取景样词', 'Codexu'], punctuation: true } as const;
  const voice = file(wav, 'HOTS');
  const count = await calls(),
    before = await usage();
  const key = newKey();
  const copies = await Promise.all(
    Array.from({ length: 5 }, () =>
      sdk.submitTranscription(
        voice,
        key,
        { ...hot, keywords: [...hot.keywords] },
        { verify: true },
      ),
    ),
  );
  const id = copies[0].data.requestId;
  assert(copies.every((r) => r.status === 202 && r.data.requestId === id && r.originalRequestId === id && !r.diagnostic));
  assert.equal(copies.filter((r) => r.xRequestId === id).length, 1);
  const done = await terminal(key);
  assert(
    done.status === 'succeeded' &&
      'applied' in done.result &&
      done.result.applied.keywordCount === 2,
  );
  const conditions = (await sample('detailed')).conditions;
  assert('keywordCount' in conditions && conditions.keywordCount === 2);
  assert(!JSON.stringify(conditions).includes('取景样词'));
  assert.deepEqual([await verifiedView(), await request('/v1/models?view=transcription')], old);
  await send(route, 409, key, form(voice, { ...hot, keywords: ['one', 'two'] }));
  assert.equal((await sdk.cancelTranscription(key)).data.status, 'succeeded');
  assert.equal(await calls(), count + 1);
  assert.equal((await usage()).calls, before.calls + 1);
  const independent = newKey();
  await send(route, 202, independent, form(voice, hot));
  assert.notEqual((await terminal(independent)).requestId, id);
  assert.equal(await calls(), count + 2);
  const mp3Key = newKey();
  await sdk.submitTranscription(file(mp3), mp3Key, undefined, { verify: true });
  assert.equal((await terminal(mp3Key)).status, 'succeeded');
  assert.equal((await sample('basic', 'mp3')).status, 'verified');
  assert.equal((await sample('detailed', 'mp3')).status, 'unverified');

  await edit(alias, {}, { upstream: 'whisper-1' });
  const noNew = await counters();
  const replay = await send(
    route,
    202,
    key,
    form(voice, {
      punctuation: true,
      keywords: hot.keywords,
      language: 'zh',
    }),
  );
  assert.deepEqual(replay, { requestId: id, status: 'succeeded' });
  assert.deepEqual(await terminal(key), done);
  assert.deepEqual(await counters(), noNew);
  const both = { language: 'zh', timestamps: 'both', subtitle: 'srt' } as const;
  const audio = file(wav, 'BOTH');
  const syncResult = (await sdk.transcribeDetailed(audio, both)).data;
  const job = newKey();
  await send(route, 202, job, form(audio, both), mark);
  const timed = await terminal(job);
  assert(timed.status === 'succeeded');
  assert.deepEqual(timed.result, syncResult);
  assert.equal(syncResult.words?.[2].endMs, 940);
  assert.equal(syncResult.segments?.[1].startMs, 620);
  const withDefault = newKey();
  await send(route, 202, withDefault, form(file(wav), { subtitle: 'srt' }));
  const first = await terminal(withDefault);
  assert.equal(first.status, 'succeeded');
  const again = await send(
    route,
    202,
    withDefault,
    form(file(wav), {
      language: 'auto',
      timestamps: 'segment',
      subtitle: 'srt',
    }),
    mark,
  );
  assert.equal(again.requestId, first.requestId);
  assert.deepEqual(await terminal(withDefault), first);
  assert.equal((await sample('detailed')).status, 'verified');
  const invalid = newKey();
  await send(route, 202, invalid, form(file(wav, 'PAST'), { timestamps: 'segment' }), mark);
  const bad = await terminal(invalid);
  assert(bad.status === 'failed' && bad.error.code === 'FORMAT');
  await basic(wav);
  await edit(alias, {}, { upstream: 'gpt-4o-transcribe-diarize' });
  await basic(wav);
  const split = newKey();
  await send(route, 422, split, form(file(wav), { language: 'auto' }));
  await send(route, 202, split, form(file(wav), { diarization: true }));
  const speakers = await terminal(split);
  assert(speakers.status === 'succeeded' && 'segments' in speakers.result);
  assert.equal(speakers.result.segments?.[1].speaker, 'B');
  await edit(alias, {}, { upstream: 'gpt-transcribe' });
  await basic(wav);
}

async function basic(wav: Buffer) {
  const key = newKey();
  await sdk.submitTranscription(file(wav, 'BASE'), key);
  const result = await terminal(key);
  assert(result.status === 'succeeded');
  assert.deepEqual(result.result, { text: '基础文字' });
}

async function failures(wav: Buffer) {
  for (const [flag, code] of [
    ['DENY', 'REJECTED'],
    ['MIXD', 'REJECTED'],
    ['STAT', 'REJECTED'],
    ['CASE', 'REJECTED'],
    ['PART', 'INCOMPLETE'],
    ['RNGE', 'INCOMPLETE'],
    ['FAIL', 'FORMAT'],
    ['JSON', 'FORMAT'],
    ['LEAK', 'FORMAT'],
    ['HUGE', 'LIMIT'],
    ['WAIT', 'TRANSPORT'],
  ]) {
    if (flag === 'WAIT') await edit(alias, { timeout: 1 });
    const key = newKey();
    const known = flag !== 'WAIT' && flag !== 'JSON';
    const before = await usage(),
      count = await calls();
    const body = form(file(wav, flag));
    const receipt = await send(route, 202, key, body, mark);
    const result = await terminal(key);
    assert(result.status === 'failed' && result.error.code === code, flag);
    assert(!/错误正文|should-not-escape|secret-name/.test(result.error.message));
    const d = (await sdk.getTranscription(key)).diagnostic;
    if (flag === 'DENY') assert.deepEqual(d, expected('upstream', 'rejected'));
    if (['WAIT','PART','RNGE'].includes(flag)) assert.deepEqual(d, expected('upstream', 'possible'));
    if (['FAIL','JSON','LEAK','HUGE'].includes(flag)) assert.deepEqual(d, expected('result', 'received'));
    const last = await sample();
    assert(last.status === 'failed' && last.code === code);
    assert.equal((await send(route, 202, key, body)).requestId, receipt.requestId);
    assert.equal((await send(cancel, 200, key)).status, 'failed');
    assert.deepEqual(await terminal(key), result);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + 1);
    assert.equal(after.reported, before.reported + Number(known));
    assert.equal(Number(after.tokens), Number(before.tokens) + (known ? 7 : 0));
    assert.equal(await calls(), count + 1);
  }
  await edit(alias, { timeout: 10 });
  const start = async () => {
    const key = newKey(),
      count = await calls();
    await send(route, 202, key, form(file(wav, 'LATE')), mark);
    await waitUntil(async () => (await calls()) > count);
    return key;
  };
  const late = await start();
  const fresh = newKey();
  await send(route, 202, fresh, form(file(wav)), mark);
  await terminal(fresh);
  const current = await sample();
  assert.equal(current.status, 'verified');
  assert.equal((await terminal(late)).status, 'failed');
  assert.deepEqual(await sample(), current);
  const changed = await start();
  await edit(alias, { key: randomUUID() });
  await terminal(changed);
  assert.equal((await sample()).status, 'stale');
  const unmarked = newKey();
  await send(route, 202, unmarked, form(file(wav)));
  await terminal(unmarked);
  await send(route, 202, unmarked, form(file(wav)), mark);
  assert.equal((await sample()).status, 'stale');
}

async function cancellation(wav: Buffer) {
  const voice = file(wav, 'WAIT');
  const before = await usage(),
    count = await calls(),
    prior = await sample();
  const closed = (await stats()).asrClosed ?? 0;
  const keys = Array.from({ length: 5 }, () => newKey());
  const queued = newKey(),
    busy = newKey();
  await Promise.all(
    keys.map((key) => sdk.submitTranscription(voice, key, undefined, { verify: true })),
  );
  await waitUntil(async () => (await calls()) === count + 5);
  const receipt = await sdk.submitTranscription(voice, queued, undefined, { verify: true });
  assert.equal((await usage()).active, 6);
  assert.equal((await send(route, 429, busy, form(voice))).code, 'BUSY');
  await missing(busy);
  assert.deepEqual((await sdk.submitTranscription(voice, queued)).data, receipt.data);
  const responses = await Promise.all([
    sdk.cancelTranscription(queued),
    sdk.cancelTranscription(queued),
  ]);
  assert(responses.every((r) => r.data.status === 'cancelled' && !r.diagnostic &&
    r.originalRequestId === receipt.xRequestId && r.xRequestId !== receipt.xRequestId));
  assert.deepEqual((await sdk.getTranscription(queued)).diagnostic, expected('gateway', 'not_sent'));
  assert.deepEqual((await logFor(receipt.xRequestId!)).diagnostic, expected('gateway', 'not_sent'));
  const { metrics } = await metricFor(receipt.xRequestId!);
  assert.equal(metrics.upstreamCalls, 0);
  assert.equal(metrics.firstTextMs, null);
  assert(metrics.queueMs! > 0 && metrics.totalMs! >= metrics.queueMs!);
  assert.equal((await usage()).active, 5);
  await Promise.all(keys.map((key) => sdk.cancelTranscription(key)));
  for (const key of keys) {
    const result = await sdk.getTranscription(key);
    assert.deepEqual(result.diagnostic, expected('upstream', 'possible'));
    assert.deepEqual((await logFor(result.data.requestId)).diagnostic, result.diagnostic);
    const { metrics } = await metricFor(result.data.requestId);
    assert.equal(metrics.upstreamCalls, 1);
    assert(metrics.inputAudioMs! > 0);
    assert.equal(metrics.firstTextMs, null);
  }
  await waitUntil(async () => (await stats()).asrClosed >= closed + 5);
  const unknown = await usage();
  assert.equal(unknown.active, 0);
  assert.equal(unknown.calls, before.calls + 6);
  assert.equal(unknown.failed, before.failed + 6);
  assert.equal(unknown.reported, before.reported);
  assert.equal(unknown.tokens, before.tokens);
  assert.equal(await calls(), count + 5);
  for (const [flag, key] of [
    ['BILL', busy],
    ['PAID', newKey()],
    ['CUTS', newKey()],
  ]) {
    const known = (await stats()).asrUsage ?? 0;
    const start = await usage();
    const sent = await calls();
    const billed = await sdk.submitTranscription(file(wav, flag), key, undefined, { verify: true });
    await waitUntil(async () => (await stats()).asrUsage > known);
    await wait(80);
    await sdk.cancelTranscription(key);
    assert.equal((await terminal(key)).status, 'cancelled');
    const after = await usage();
    assert.equal(after.calls, start.calls + 1);
    assert.equal(after.failed, start.failed + 1);
    assert.equal(after.reported, start.reported + Number(flag !== 'CUTS'));
    assert.equal(Number(after.tokens), Number(start.tokens) + (flag === 'CUTS' ? 0 : 7));
    assert.equal(await calls(), sent + 1);
    assert.equal(
      sql("select code from calls where request='" + billed.data.requestId + "'"),
      'CANCELLED',
    );
    assert.deepEqual(await sample(), prior);
  }
}

async function configuration(wav: Buffer) {
  const key = newKey();
  const before = await counters();
  for (const change of [
    "update models set cfg=jsonb_set(cfg,'{name}','\"changed\"') where alias='asr-jobs'",
    "update connections set cfg=jsonb_set(cfg,'{timeout}','13') where id=(select cid from models where alias='asr-jobs')",
    "update connections set secret=null where id=(select cid from models where alias='asr-jobs')",
  ]) {
    const lock = holdCalls(change);
    try {
      await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      const pending = send(route, 409, key, form(file(wav)), mark);
      await waitUntil(
        async () =>
          sql(
            "select count(*) from pg_stat_activity where query like 'select c.secret from models%' and wait_event_type='Lock'",
          ) === '1',
      );
      lock.stdin.end('commit;\n');
      assert.equal((await pending).code, 'UNAVAILABLE');
      await missing(key);
    } finally {
      if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    }
  }
  assert.deepEqual(await counters(), before);
}

function examples(wav: Buffer) {
  const { cwd, dispose } = consumer();
  try {
    for (const example of ['direct', 'sdk']) {
      for (const stop of [false, true]) {
        const data = Buffer.from(wav);
        data.write(stop ? 'WAIT' : 'BASE', data.length - 4);
        writeFileSync(join(cwd, 'sample.wav'), data);
        const output = execFileSync(
          process.execPath,
          [
            'examples/' + example + '.ts',
            baseURL,
            'transcription-job',
            'sample.wav',
            ...(stop ? ['cancel'] : []),
          ],
          { cwd, encoding: 'utf8', timeout: 35000 },
        );
        assert.match(output, stop ? /cancelled 0/ : /succeeded 4/);
        assert(!/基础文字|[\w-]{43}/.test(output));
      }
    }
  } finally {
    dispose();
  }
}

export async function checkTranscriptionJobs(
  wav: Buffer,
  mp3: Buffer,
  imageId: string,
  ticket: string,
) {
  // SDK 的套接字错误没有异步调用栈。仅记录固定阶段与用时，不重发请求。
  async function stage<T>(name: string, run: () => Promise<T>) {
    const started = Date.now();
    try {
      return await run();
    } catch (cause) {
      throw new Error(`ASR jobs ${name} failed after ${Date.now() - started} ms`, { cause });
    }
  }
  const key = await stage('preflight', () => preflight(wav));
  await stage('stalled uploads', () => stalledUploads(wav));
  await stage('access', () => permissions(wav, key, [imageId, ticket]));
  await stage('long recording', () => longRecording(wav));
  await stage('concurrent replay and formats', () => compare(wav, mp3));
  await stage('provider failures', () => failures(wav));
  await stage('cancellation', () => cancellation(wav));
  const before = await usage();
  examples(wav);
  assert.equal((await usage()).calls, before.calls + 4);
  assert(
    !/secret-name|早上好|取景样词|Codexu|should-not-escape|-->/.test(
      sql("select row_to_json(calls) from calls where alias='asr-jobs'"),
    ),
  );
  await configuration(wav);
  await studio('models/' + alias, undefined, 'DELETE');
  assert(!(await stats()).leaked);
  console.log(
    'PASS ASR jobs credentials, lost responses, 24000000 bytes, replay, cancellation and accounting',
  );
}

export async function rejectUnsupportedJob(wav: Buffer) {
  const key = newKey();
  await send(route, 422, key, form(file(wav)), mark);
  await missing(key);
}

export async function jobsBeforeRestart(wav: Buffer) {
  const success = newKey(),
    active = newKey();
  const count = await calls();
  await send(route, 202, success, form(file(wav)), mark);
  const finished = await terminal(success);
  assert.equal(finished.status, 'succeeded');
  assert.equal((await sample()).status, 'verified');
  const pending = await send(route, 202, active, form(file(wav, 'WAIT')), mark);
  await waitUntil(async () => (await calls()) === count + 2);
  await bind('transcription_job', null);
  assert.equal((await send(route, 202, active, form(file(wav, 'WAIT')))).requestId, pending.requestId);
  assert.equal((await send(route, 202, success, form(file(wav)))).requestId, finished.requestId);
  await send(route, 409, active, form(file(wav, 'DIFF')));
  await send(route, 422, newKey(), form(file(wav)));
  assert.equal((await logFor(pending.requestId)).alias, 'gpt-transcribe');
  await bind('transcription_job', 'gpt-transcribe');
  assert.equal(await calls(), count + 2);
  return async () => {
    await missing(success);
    await missing(active);
    const stopped = (await metricFor(pending.requestId)).metrics;
    assert.equal(stopped.upstreamCalls, 1);
    assert.equal(stopped.firstTextMs, null);
    assert.deepEqual((await logFor(pending.requestId)).diagnostic, expected('gateway', 'possible'));
    assert.equal((await sample()).status, 'unverified');
    assert.equal(await calls(), count + 2);
    assert.equal(
      sql("select status || ':' || code from calls where request='" + pending.requestId + "'"),
      'interrupted:RESTART',
    );
    assert.equal(
      sql("select status from calls where request='" + finished.requestId + "'"),
      'succeeded',
    );
  };
}
