import { expected } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { getEventListeners, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import {
  createGateway,
  GatewayError,
  type Result,
  type LiveSession,
} from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, checkResponse } from '../unit/public-contract.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  mock,
  stats,
  usage,
  request,
  model,
  chat,
  images,
  speech,
  edits,
  example,
  studio,
  verifiedView,
  expectResult,
} from './public-helpers.ts';

const sdk = createGateway(baseURL);
const verify = { verify: true };
const stream = speech + '/stream';
const recognize = '/v1/audio/transcriptions';
const wsRoute = 'WS /v1/realtime';

function check<T>(route: string, result: Result<T>) {
  const op = api.paths[route];
  checkResponse(op.get ?? op.post, result.status, result.contentType, result.data);
  return result.data;
}

async function denied(promise: Promise<unknown>, status: number, code?: string, modelInput = false) {
  await assert.rejects(promise, (error) => {
    assert(error instanceof GatewayError && error.kind === 'http');
    const fields = error.details;
    assert.equal(fields.status, status);
    assert.equal(fields.originalRequestId, undefined);
    if (status === 422 || status === 429)
      assert.deepEqual(fields.diagnostic, expected('selection', 'not_sent', status === 429));
    if (status === 404)
      assert.deepEqual(fields.diagnostic, modelInput ? expected('validation', 'not_sent') : undefined);
    if (code) assert.equal(fields.code, code);
    assert(fields.message && fields.requestId && fields.requestId === fields.xRequestId);
    assert.equal(fields.retryable, status === 429);
    return true;
  });
}

async function snapshot() {
  return [
    await stats(),
    await usage(),
    await verifiedView(),
    sql('select (select count(*) from jobs),(select count(*) from calls)'),
  ];
}

async function settled() {
  for (let i = 0; i < 100; i++) {
    const row = (await sdk.usage()).data;
    if (!row.active) return row;
    await wait(50);
  }
  assert.fail('SDK call did not settle');
}

async function examples() {
  const { cwd, dispose } = consumer();
  function run(name: string, action: string, ...args: string[]) {
    const res = spawnSync(process.execPath, ['examples/' + name + '.ts', baseURL, action, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 35000,
    });
    assert.equal(res.status, action === 'invalid' ? 1 : 0, name + ' ' + action);
    assert(!/ticket\.|gateway\.v1|[a-f0-9]{64}|清晨|OpenAI live OK/.test(res.stdout + res.stderr));
    if (action === 'invalid') {
      assert.match(res.stderr, /http 400 INVALID/);
      assert.match(res.stderr, /validation/);
      assert.match(res.stderr, /not_sent/);
      assert.match(res.stderr, /duplicateChargeRisk: false/);
    }
    return res.stdout;
  }
  try {
    const before = await snapshot();
    for (const name of ['direct', 'sdk']) {
      assert.match(run(name, 'discover'), /chat true callable/);
      run(name, 'invalid');
    }
    assert.deepEqual(await snapshot(), before);
    const beforeImages = await settled();
    const key = randomUUID();
    const generated = run('direct', 'output', key);
    assert.match(generated, /succeeded.*transparentRatio/);
    assert.equal(run('sdk', 'output', key), generated);
    await assert.rejects(sdk.output(generated.split(/\s/)[0], { signal: AbortSignal.abort() }), { kind: 'cancelled' });
    const asset = (await sdk.output(generated.split(/\s/)[0])).data.results[0];
    const editKey = randomUUID();
    const edited = run('sdk', 'output', editKey, asset);
    assert.match(edited, /succeeded.*semiTransparentRatio/);
    assert.equal(run('direct', 'output', editKey, asset), edited);
    assert.equal((await settled()).calls, beforeImages.calls + 2);
    for (const action of ['chat', 'live']) {
      const results = [];
      for (const name of ['direct', 'sdk']) {
        const prior = await settled();
        const route = action === 'chat' ? chat : wsRoute;
        const count = (await stats())[route] ?? 0;
        results.push(run(name, action));
        const after = await settled();
        assert.equal(after.calls, prior.calls + 1);
        assert.equal(after.success, prior.success + 1);
        assert.equal(Number(after.tokens) - Number(prior.tokens), action === 'chat' ? 120 : 11);
        assert.equal((await stats())[route], count + 1);
      }
      assert.equal(results[0], results[1]);
    }
  } finally {
    dispose();
  }
  console.log(
    'PASS external Node 24 HTTP, WebSocket and SDK examples, same responses, upstream and usage deltas',
  );
}

async function discovery() {
  const setWriter = await model('sdk-writer', 'Chat Completions');
  await setWriter(false);
  const noDefault = await snapshot();
  assert.equal(
    (await sdk.capabilities()).data.operations.find((x) => x.operation === 'chat')?.status,
    'unconfigured',
  );
  await denied(sdk.chat(example(chat), verify), 422, 'UNAVAILABLE');
  assert.deepEqual(await snapshot(), noDefault);
  await setWriter(true);
  const before = await snapshot();
  for (const [path, result] of [
    ['/health', await sdk.health()],
    ['/v1/models', await sdk.models()],
    ['/v1/models?view=capabilities', await sdk.capabilities()],
    ['/v1/models?view=verification', await sdk.verification()],
    ['/v1/voices', await sdk.voices()],
    ['/v1/usage', await sdk.usage()],
    ['/v1/usage?view=metrics', await sdk.usageMetrics()],
  ] as const)
    assert.deepEqual(check<unknown>(path.split('?')[0], result), await request(path));
  const { operations } = (await sdk.capabilities()).data;
  assert.equal(operations.find((x) => x.operation === 'vision')?.adapted, false);
  assert.equal(operations.find((x) => x.operation === 'chat')?.status, 'callable');
  await denied(sdk.chat({ messages: [] }, verify), 400, 'INVALID');
  await denied(sdk.speech({ input: 'x', sampleRate: 16000 }, verify), 422, 'OPTIONS');
  const large = new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'sample.wav');
  await denied(sdk.transcribe(large, verify), 413);
  await denied(sdk.chat({ ...example(chat), model: 'writer' }, verify), 400, 'INVALID');
  assert.deepEqual(await snapshot(), before);
  await examples();
  await expectResult('chat', 'unverified');
  const reply = check(chat, await sdk.chat(example(chat), verify));
  const raw = await request(chat, example(chat));
  assert.deepEqual(reply.choices, raw.choices);
  assert.deepEqual(reply.usage, raw.usage);
  await expectResult('chat', 'verified');
}

async function finished(jobId: string) {
  for (let i = 0; i < 120; i++) {
    const job = check('/v1/jobs/{jobId}', await sdk.job(jobId));
    if (['succeeded', 'failed', 'needs_review'].includes(job.status)) return job;
    await wait(100);
  }
  assert.fail('job did not finish');
}

async function imageTasks() {
  const reference = await (await fetch(mock + '/image')).blob();
  const { assetId, mime } = check(
    '/v1/assets',
    await sdk.upload(new File([reference], 'ref.png', { type: 'image/png' })),
  );
  assert.equal(mime, 'image/png');
  const before = await settled();
  const sent = await stats();
  const key = randomUUID();
  const body = { prompt: 'slow' };
  const receipt = await sdk.generate(body, { idempotencyKey: key });
  const { jobId } = check(images, receipt);
  assert.equal(receipt.originalRequestId, receipt.xRequestId);
  assert(receipt.originalRequestId);
  assert.equal((await sdk.job(jobId)).originalRequestId, receipt.xRequestId);
  assert(['queued', 'submitting', 'running'].includes((await sdk.job(jobId)).data.status));
  await assert.rejects(sdk.job(jobId, { signal: AbortSignal.abort() }), { kind: 'cancelled' });
  const replay = await sdk.generate(body, { idempotencyKey: key, verify: true });
  assert.equal(replay.data.jobId, jobId);
  assert.notEqual(replay.xRequestId, receipt.xRequestId);
  assert.equal(replay.originalRequestId, receipt.xRequestId);
  await denied(
    sdk.generate({ ...body, operation: 'generate' }, { idempotencyKey: key }),
    409,
    'CONFLICT',
  );
  const job = await finished(jobId);
  assert.equal(job.status, 'succeeded');
  assert.equal((await settled()).calls, before.calls + 1);
  assert.equal((await stats())[images], sent[images] + 1);
  await expectResult('image_generate', 'unverified');
  for (const part of ['content', 'thumb'] as const) {
    const asset = job.results[0];
    const file = await sdk[part](asset);
    const raw = await request('/v1/assets/' + asset + '/' + part);
    assert.equal(file.contentType, raw.mime);
    assert.deepEqual(check('/v1/assets/{assetId}/' + part, file), raw.bytes);
  }
  const edit = { prompt: 'ordered', referenceAssetIds: [assetId, job.results[0]], count: 2 };
  const options = { idempotencyKey: randomUUID(), verify: true };
  const submitted = await sdk.edit(edit, options);
  const edited = check(edits, submitted);
  const partial = await finished(edited.jobId);
  assert.equal(partial.status, 'succeeded');
  assert.deepEqual(partial.params.referenceAssetIds, edit.referenceAssetIds);
  assert.equal(partial.results.length, 1);
  assert(partial.error);
  const editReplay = await sdk.edit(edit, options);
  assert.equal(editReplay.data.jobId, edited.jobId);
  assert.equal(editReplay.originalRequestId, submitted.xRequestId);
  for (const result of [await sdk.job(edited.jobId), await sdk.output(edited.jobId)]) {
    assert.equal(result.originalRequestId, submitted.xRequestId);
    assert.deepEqual(result.diagnostic, expected('result', 'received'));
  }
  await expectResult('image_edit', 'failed', undefined, 'INCOMPLETE');
  assert.equal((await stats())[edits], sent[edits] + 1);
  assert.equal((await settled()).calls, before.calls + 2);
  for (const [prompt, status] of [
    ['reject', 'failed'],
    ['disconnect', 'needs_review'],
  ]) {
    const accepted = await sdk.generate({ prompt }, verify);
    assert.equal((await finished(accepted.data.jobId)).status, status);
    const report = await sdk.output(accepted.data.jobId);
    assert.deepEqual(report.diagnostic, expected('upstream', prompt === 'reject' ? 'rejected' : 'possible'));
    assert.equal(report.originalRequestId, accepted.xRequestId);
  }
  assert.equal((await stats())[images], sent[images] + 3);
  assert.equal((await settled()).calls, before.calls + 4);

  const privateJob = await studio('images/generations', { prompt: 'studio', model: 'sdk-image' });
  let row;
  for (let i = 0; i < 100; i++) {
    row = await studio('jobs/' + privateJob.jobId, undefined, 'GET');
    if (row.status === 'succeeded') break;
    await wait(100);
  }
  assert.equal(row.status, 'succeeded');
  const asset = row.results[0];
  const guard = await snapshot();
  await denied(sdk.job(row.jobId), 404, 'NOT_FOUND');
  await denied(sdk.content(asset), 404, 'NOT_FOUND');
  await denied(sdk.thumb(asset), 404, 'NOT_FOUND');
  await denied(sdk.edit({ prompt: 'test', referenceAssetIds: [asset] }, verify), 404, 'NOT_FOUND', true);
  for (const path of [
    '/jobs/' + row.jobId,
    '/assets/' + asset + '/content',
    '/assets/' + asset + '/thumb',
  ]) {
    const res = await fetch(baseURL + '/v1' + path, {
      headers: { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
    });
    assert.equal(res.status, 404);
    await res.body?.cancel();
  }
  assert.deepEqual(await snapshot(), guard);
  console.log(
    'PASS SDK image recovery, ordered references, partial and uncertain outcomes, studio job and asset isolation',
  );
}

async function sound() {
  const full = check(
    speech,
    await sdk.speech({ input: 'sample', voice: 'alloy', format: 'wav' }, verify),
  );
  assert.deepEqual(full, (await request(speech, { input: 'sample', format: 'wav' })).bytes);
  const file = new File([new Uint8Array(full)], 'sample.wav', { type: 'audio/wav' });
  assert.equal(check(recognize, await sdk.transcribe(file, verify)).text, '早上好');
  await expectResult('transcription', 'verified', 'wav');
  const raw = await request(stream, { input: 'sample' });
  const prior = await settled();
  const sent = await stats();
  const audio = await sdk.speechStream({ input: 'early-audio' }, verify);
  assert(audio.xRequestId);
  const first = (await audio.data.next()).value!;
  assert.deepEqual(first, raw.bytes.subarray(0, 417));
  assert.equal((await usage()).active, 1);
  await fetch(mock + '/finish-audio');
  const parts = [first];
  for await (const part of audio.data) parts.push(part);
  assert.deepEqual(check(stream, { ...audio, data: Buffer.concat(parts) }), raw.bytes);
  const good = await expectResult('speech_stream', 'verified', null);
  const ctrl = new AbortController();
  const cancelled = await sdk.speechStream(
    { input: 'cancel-audio' },
    { signal: ctrl.signal, verify: true },
  );
  await cancelled.data.next();
  ctrl.abort();
  await assert.rejects(cancelled.data.next(), { kind: 'cancelled' });
  await settled();
  assert.deepEqual(await expectResult('speech_stream', 'verified', null), good);
  await denied(sdk.speechStream({ input: 'broken-audio' }), 502);
  const broken = await sdk.speechStream({ input: 'late-failure' });
  await broken.data.next();
  await assert.rejects(broken.data.next(), { kind: 'stream' });
  const after = await settled();
  assert.equal(after.calls, prior.calls + 4);
  assert.equal(after.failed, prior.failed + 3);
  assert.equal((await stats())[speech], sent[speech] + 4);
  assert.equal((await stats()).cancelledAudio, sent.cancelledAudio + 1);
  console.log(
    'PASS SDK transcription, WAV, first MP3 frame before upstream end, HTTP vs stream failure and cancellation',
  );
}

async function refused(
  session: LiveSession,
  headers: Record<string, string> = {},
  protocols = ['gateway.v1', 'ticket.' + session.ticket],
) {
  const socket = new WebSocket(baseURL.replace('http:', 'ws:') + '/v1/realtime', protocols, {
    headers,
  });
  socket.on('error', () => {});
  const [, res] = await once(socket, 'unexpected-response', { signal: AbortSignal.timeout(3000) });
  assert.equal(res.statusCode, 403);
  res.resume();
  socket.terminate();
}

async function realtime() {
  const before = await snapshot();
  const ticket = await sdk.ticket({ voice: 'cedar', instructions: 'hold-first' }, verify);
  const session = check('/v1/realtime/sessions', ticket);
  for (const headers of [
    { Host: 'example.invalid' },
    { Origin: 'http://127.0.0.1:9999' },
    { Authorization: 'obsolete' },
    { 'Sec-Fetch-Site': 'same-site' },
  ] as Record<string, string>[])
    await refused(session, headers);
  const protocol = 'ticket.' + session.ticket;
  await refused(session, {}, [protocol, 'gateway.v1']);
  await refused(session, {}, ['gateway.v2', protocol]);
  await refused(session, {}, ['gateway.v1']);
  assert.deepEqual(await snapshot(), before);
  const events: string[] = [];
  const signal = AbortSignal.timeout(8000);
  const closed = await sdk.connect(
    session,
    (event, send) => {
      events.push(event.type);
      if (event.type === 'ready' || event.type === 'interrupted') {
        send('start');
        send(new Uint8Array(session.inputRate));
        send('commit');
      } else if (event.type === 'audio' && !events.includes('interrupted')) send('interrupt');
      else if (event.type === 'done') send('close');
    },
    { signal },
  );
  assert.equal(closed, 1000);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.deepEqual(events, [
    'ready',
    'transcript',
    'audio',
    'interrupted',
    'transcript',
    'audio',
    'done',
  ]);
  assert.deepEqual((await expectResult('realtime', 'verified')).conditions, {
    mode: 'manual',
    voice: 'cedar',
  });
  const end = await settled();
  assert.equal(end.calls, before[1].calls + 1);
  assert.equal(Number(end.tokens) - Number(before[1].tokens), 11);
  assert.equal((await stats())[wsRoute], before[0][wsRoute] + 1);
  await assert.rejects(
    sdk.connect(session, () => {}),
    { kind: 'http', details: { status: 403, originalRequestId: ticket.xRequestId } },
  );
  const old = await sdk.ticket({}, { ...verify, errorDetails: true });
  await model('sdk-new-radio', 'OpenAI Realtime');
  const unchanged = await snapshot();
  let ready = false;
  await assert.rejects(
    sdk.connect(old.data, () => {
      ready = true;
    }),
    (error) => {
      assert(error instanceof GatewayError && error.kind === 'realtime');
      assert.equal(error.details.code, 'CONFIG_CHANGED');
      assert.deepEqual(error.details.diagnostic, expected('selection', 'not_sent'));
      assert.equal(error.details.originalRequestId, old.xRequestId);
      assert.equal(error.details.requestId, old.xRequestId);
      assert.equal(error.details.closeCode, 1011);
      assert(error.details.message && !('retryable' in error.details));
      assert(!JSON.stringify(error).includes(old.data.ticket));
      return true;
    },
  );
  assert(!ready);
  assert.deepEqual(await snapshot(), unchanged);
  console.log(
    'PASS SDK handshake 403, interrupt and completion, single call, replay and CONFIG_CHANGED/1011',
  );
}

export async function checkSdk() {
  await model('sdk-radio', 'OpenAI Realtime');
  await model('sdk-speaker', 'OpenAI Speech');
  await model('sdk-image', 'OpenAI');
  await discovery();
  await imageTasks();
  await sound();
  await realtime();
}
