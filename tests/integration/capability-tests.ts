import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { checks, type Check } from '../../packages/contracts/capability-tests.ts';
import { preset } from '../../packages/contracts/index.ts';
import { asrModel, asrProtocol, type Protocol } from '../../packages/contracts/catalog.ts';
import { omni38 } from '../../packages/contracts/qwen-omni.ts';
import { baseURL, key, mock, standard, stats, studio, verifiedView } from './public-helpers.ts';
import { edit } from './verification.ts';
import { bind } from './purposes.ts';
import { holdCalls, sql } from './legacy-fixture.ts';
import { logFor, metricFor } from './diagnostics.ts';
import { liveFixture } from './live-fixture.ts';
import { access, make, manifest, path, pick, preview, quiet, send } from './test-batches.ts';

const text = 'check-text',
  image = 'check-image',
  file = 'check-file',
  talk = 'check-live';
const remove = (alias: string) => studio('models/' + alias, undefined, 'DELETE');
const settings = () => studio('settings', undefined, 'GET');
const entries = new Set<string>();
async function add(alias: string, protocol: Protocol, upstream = alias, change: object = {}) {
  await studio('models', {
    connection: { ...standard, timeout: 3 },
    model: {
      alias,
      name: alias,
      protocol,
      upstream,
      primary: false,
      enabled: true,
      vision: alias === text,
      system: '',
      template: preset(protocol),
      ...change,
    },
  });
  entries.add(alias);
}
async function batch(alias: string, ...ids: Check[]) {
  const data = await preview();
  return make(
    data,
    ids.map((id) => pick(data, id, alias)),
  );
}
async function runGroup(alias: string, ...ids: Check[]) {
  const b = await batch(alias, ...ids);
  for (const [i, id] of ids.entries()) {
    await b.start(i);
    const item = await b.end(i);
    const call = await metricFor(item.requestId!);
    assert.equal(call.space, 'studio');
    assert.equal(call.purpose, checks[id][0]);
    assert.equal(call.metrics.upstreamCalls, 1);
    if (id === 'vision_schema') assert.equal(call.metrics.inputImages, 2);
    if (id === 'image_detect') assert.equal(call.metrics.inputImages, 1);
    if (id === 'speech_stream') assert(call.metrics.outputAudioMs! > 0);
    if (id.endsWith('_stream')) assert(typeof item.firstOutputMs === 'number');
    assert.equal((await b.read()).reservedCalls, i + 1);
  }
  const stored = JSON.stringify(await b.read());
  for (const forbidden of [
    'targetRef',
    'confirmationRef',
    'ticket.',
    'http://mock',
    'choose_slot',
    '春天',
    '终稿1',
    'private-explanation',
    'image reply',
    '早上好',
    key,
  ])
    assert(!stored.includes(forbidden), forbidden);
}
async function configuration() {
  const sample = async () => pick(await preview(), 'chat', text).latest[0].status;
  assert.equal(await sample(), 'passed');
  await edit(text, { key });
  assert.equal(await sample(), 'passed');
  const { models } = await settings();
  const original = models.find((m: any) => m.alias === text);
  const bad = { model: original, previous: {}, connection: original.endpoint };
  assert.equal((await send('/studio/models', 'PUT', bad)).status, 400);
  assert.equal(await sample(), 'passed');
  for (const change of [
    { key: randomUUID() },
    { base: 'http://mock:9090/changed' },
    { enabled: false },
  ]) {
    const data = await preview();
    const old = await batch(text, 'chat');
    await edit(text, change, 'enabled' in change ? { enabled: false } : {});
    if ('enabled' in change) {
      const hidden = (await preview()).cases.find((c) => c.alias === text && c.caseId === 'chat')!;
      assert.equal(hidden.reason, 'model_disabled');
      assert.equal(hidden.latest.length, 0);
    }
    await edit(text, { key, base: standard.base, enabled: true }, { enabled: true });
    const before = await quiet();
    assert.equal(
      (await send(path, 'POST', manifest(data, [pick(data, 'chat', text)]))).status,
      409,
    );
    assert.equal((await old.run()).status, 409);
    assert.equal(await sample(), 'stale');
    assert.deepEqual(await quiet(), before);
    await runGroup(text, 'chat');
  }
  await runGroup(text, 'structured');
  await bind('structured', text);
  const data = await preview();
  const global = pick(data, 'structured');
  assert.equal(global.source, 'assigned');
  const selected = await make(data, [global]);
  await selected.start();
  await selected.end();
  assert.equal(pick(await preview(), 'structured').latest[0].status, 'passed');
  const other = await preview();
  const old = await make(other, [pick(other, 'structured')]);
  await bind('structured', null);
  assert((await preview()).cases.some((c) => c.caseId === 'structured' && c.reason === 'off'));
  await bind('structured', text);
  assert.equal((await old.run()).status, 409);
  assert.equal(pick(await preview(), 'structured').latest[0].status, 'stale');
  assert.equal(pick(await preview(), 'structured', text).latest[0].status, 'passed');
  await bind('structured');
  const obsolete = await batch(text, 'chat');
  await remove(text);
  await add(text, 'Chat Completions', 'gpt-6.3-astra');
  assert.equal((await obsolete.run()).status, 409);
  assert.equal(await sample(), 'unverified');
  const race = await batch(text, 'chat', 'vision');
  const before = await quiet();
  const lock = holdCalls();
  try {
    await once(lock.stdout, 'data');
    const running = race.run();
    for (let i = 0; i < 20; i++) {
      if (
        sql(
          "select count(*) from pg_stat_activity where wait_event_type='Lock' and query like 'insert into calls%'",
        ) === '1'
      )
        break;
      await wait(25);
      assert(i !== 19);
    }
    await race.stop();
    lock.stdin.end('rollback;');
    assert.equal((await running).status, 409);
    assert.equal((await race.run(1)).status, 409);
  } finally {
    if (!lock.stdin.writableEnded) lock.stdin.end('rollback;');
  }
  assert.deepEqual(await quiet(), before);
  console.log(
    'PASS alias recreation, purpose rebinding, stale previews, same values and stop during admission',
  );
}

async function failures() {
  for (const [scenario, id, status] of [
    ['sample-denied', 'chat', 'failed'],
    ['sse-invalid', 'chat_stream', 'failed'],
    ['sse-missing', 'chat_stream', 'incomplete'],
    ['sse-wait', 'chat_stream', 'unknown'],
  ] as const) {
    await edit(text, { key: 'qa-' + scenario, timeout: 1 });
    const b = await batch(text, id, 'structured');
    await b.start();
    const item = await b.end(0, status);
    assert(item.diagnostic?.duplicateChargeRisk);
    if (scenario === 'sse-invalid') assert.equal(item.firstOutputMs, undefined);
    if (scenario === 'sse-missing') assert(item.firstOutputMs !== undefined);
    if (scenario === 'sample-denied') assert.equal((await logFor(item.requestId!)).units.total, 7);
    if (status === 'unknown') assert.equal((await b.run(1)).status, 409);
  }
  await edit(text, { key: 'qa-sse-length' });
  const length = await batch(text, 'chat_stream');
  await length.start();
  const truncated = await length.end(0, 'failed');
  assert.equal(truncated.code, 'INCOMPLETE');
  const log = await logFor(truncated.requestId!);
  assert.equal(log.status, 'succeeded');
  assert.equal(log.units.total, 13);
  await edit(text, { key: 'qa-chat-queued' });
  const queued = await batch(text, 'chat', 'structured');
  assert.equal((await queued.start()).output, undefined);
  assert.equal((await queued.end(0, 'incomplete')).code, 'INCOMPLETE');
  assert.equal((await queued.run(1)).status, 409);
  await edit(text, { key: 'qa-sse-barrier', timeout: 5 });
  const b = await batch(text, 'chat_stream', 'structured');
  const running = b.start();
  for (let i = 0; i < 60 && (await b.read()).items[0].firstOutputMs === undefined; i++)
    await wait(25);
  assert((await b.read()).items[0].firstOutputMs !== undefined);
  await b.stop();
  await running;
  await b.end(0, 'cancelled');
  assert.equal((await b.run(1)).status, 409);
  await edit(text, { key });
  console.log(
    'PASS provider refusal, token retention, before/after first delta failures, timeout and cancellation',
  );
}

async function pictures() {
  const template = preset('OpenAI');
  template.output = {
    generate: {
      background: 'background',
      outputFormat: 'output_format',
      combinations: [{ background: 'transparent', outputFormat: 'png' }],
    },
  };
  await add(image, 'OpenAI', image, { template });
  await runGroup(image, 'image_generate', 'image_edit', 'transparent');
  await edit(image, {}, { template: { ...template, route: '/check-partial', defaultCount: 2 } });
  const b = await batch(image, 'image_generate');
  await b.start();
  const partial = await b.end(0, 'failed');
  assert.equal(partial.code, 'INCOMPLETE');
  assert.equal((await logFor(partial.requestId!)).units.total, 8);
  const poll = {
    method: 'GET',
    route: '/poll/{{taskId}}',
    status: 'status',
    id: 'id',
    done: 'done',
    failed: 'failed',
    interval: 400,
    timeout: 15,
  };
  await edit(image, {}, { template: { ...template, route: '/check-submit', poll } });
  const asyncJob = await batch(image, 'image_generate', 'image_edit');
  const state = await asyncJob.start();
  assert.equal(state.reservedCalls, 1);
  assert.equal((await asyncJob.run(1)).status, 409);
  const item = await asyncJob.end();
  const counts = await stats();
  assert.equal(item.polls, 1);
  assert.equal(item.polls, counts['/poll/check']);
  assert.equal(item.downloads, 2);
  assert.equal(item.downloads, counts.checkDownloads);
  assert.equal(counts['/check-submit'], 1);
  await asyncJob.stop();
  const refused = await batch(image, 'image_generate', 'image_edit');
  await refused.start();
  const query = await refused.end(0, 'unknown');
  assert.equal(query.code, 'REJECTED');
  assert.equal(query.diagnostic?.stage, 'polling');
  assert.equal(query.polls, 1);
  assert.equal((await refused.run(1)).status, 409);
  assert.deepEqual(pick(await preview(), 'image_generate', image).latest[0], item);
  const blank = await batch(image, 'image_generate');
  await blank.start();
  const missing = await blank.end(0, 'failed');
  assert.equal(missing.code, 'INCOMPLETE');
  assert.equal(missing.diagnostic?.upstreamState, 'received');
  assert.deepEqual(pick(await preview(), 'image_generate', image).latest[0], missing);
  console.log(
    'PASS image delivery, transparency, partial results, polling, anonymous download retry and exact counts',
  );
}

async function recordings() {
  await add(file, 'OpenAI Transcription', 'whisper-1');
  const original = (await settings()).transcriptionChecks;
  const wave = Buffer.from(await (await fetch(mock + '/voice.wav')).arrayBuffer());
  for (const [id, flag, status] of [
    ['transcription', 'BASE', 'passed'],
    ['transcription_job', 'BASE', 'passed'],
    ['transcription_detailed', 'DETA', 'passed'],
    ['transcription_detailed', 'PAST', 'failed'],
    ['transcription_job', 'FAIL', 'failed'],
    ['transcription', 'NONE', 'incomplete'],
  ] as const) {
    const bytes = Buffer.from(wave);
    bytes.write(flag, bytes.length - 4);
    const data = await preview();
    const entry = pick(data, id, file);
    const b = await make(data, [entry], 1, bytes);
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)]), 'secret-name.wav');
    const state = await b.start(0, form);
    const result = await b.end(0, status);
    assert(!JSON.stringify(result).includes('secret-name'));
    if (status === 'passed') assert(state.output);
    if (status === 'failed') assert.equal(result.code, 'FORMAT');
  }
  for (const [flag, code] of [
    ['QERR', 'REJECTED'],
    ['Q206', 'INCOMPLETE'],
    ['QHAL', 'INCOMPLETE'],
    ['QSPC', 'NO_TEXT'],
  ]) {
    const data = await preview();
    const bytes = Buffer.from(wave);
    bytes.write(flag, bytes.length - 4);
    const b = await make(
      data,
      [pick(data, 'transcription', file), pick(data, 'transcription_job', file)],
      2,
      bytes,
    );
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)]), 'sample.wav');
    const state = await b.start(0, form);
    assert(!state.output?.trim());
    const item = state.items[0];
    assert.equal(item.code, code);
    assert.equal(item.status, code === 'REJECTED' ? 'failed' : 'incomplete');
    assert.equal((await logFor(item.requestId!)).units.total, 7);
    assert.equal((await b.run(1, form)).status, 409);
  }
  const mismatch = Buffer.from(wave);
  mismatch.write('BASE', mismatch.length - 4);
  for (const changed of [wave.subarray(0, 30), Buffer.alloc(wave.length), mismatch, wave]) {
    const data = await preview();
    const b = await make(data, [pick(data, 'transcription', file)], 1, wave);
    const before = await quiet();
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(changed)]), 'secret-name.wav');
    if (changed === wave) form.set('model', file);
    assert.equal((await b.run(0, form)).status, changed === mismatch ? 409 : 400);
    assert.deepEqual(await quiet(), before);
  }
  assert.deepEqual((await settings()).transcriptionChecks, original);
  console.log(
    'PASS short recordings, long-job protocol, malformed timing, file binding and old tests isolated',
  );
}

async function live() {
  await add(talk, 'OpenAI Realtime');
  await add('check-omni', 'Qwen Omni Realtime', omni38, { voices: ['Theo Calm'] });
  await add('check-asr', asrProtocol, asrModel);
  const headers = { Origin: baseURL };
  const chat = baseURL.replace('http:', 'ws:') + '/v1/realtime';
  const socket = (asr = false) =>
    liveFixture(chat + (asr ? '/transcription' : ''), talk, '', async () => ({ ticket: '' }));
  const quietBefore = await quiet();
  for (const change of ['stop', 'key']) {
    const b = await batch(talk, 'realtime', 'realtime_auto');
    const state = await b.start();
    assert.equal(state.items[0].status, 'ticket');
    assert.equal(state.items[0].calls, 0);
    assert.equal((await b.run(1)).status, 409);
    const ticket = state.ticket!;
    const { refuse } = socket();
    await refuse(ticket, headers, '', ['gateway.v1']);
    await refuse(ticket, headers, '', ['gateway.v1', 'ticket.' + 'a'.repeat(64)]);
    await refuse(ticket);
    for (const h of [
      { Origin: mock },
      { Authorization: 'bad' },
      { 'X-Verify-Capability': '1' },
      { 'X-Owner': 'local' },
      { 'X-Studio': '1' },
      { 'X-Studio-Target': 'x' },
      { 'X-Result': 'passed' },
      { 'X-Source': 'mock' },
      { 'X-Transcription-Key': 'other' },
      { 'Idempotency-Key': 'other' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ])
      await refuse(ticket, { ...headers, ...h });
    await refuse(ticket, headers, '?owner=local');
    await socket(true).refuse(ticket, headers);
    if (change === 'stop') await b.stop();
    else await edit(talk, { key: randomUUID() });
    await refuse(ticket, headers);
    await b.stop();
  }
  assert.deepEqual(await quiet(), quietBefore);
  for (const id of [
    'realtime',
    'realtime_auto',
    'realtime_interrupt',
    'transcript_input',
    'transcript_output',
    'transcript_both',
    'realtime_asr',
  ] as const) {
    const asr = id === 'realtime_asr';
    const b = await batch(
      asr ? 'check-asr' : id.startsWith('transcript') ? 'check-omni' : talk,
      id,
    );
    const state = await b.start();
    const { open, refuse } = socket(asr);
    const ticket = state.ticket!;
    const s = open(ticket, headers);
    const { inputRate } = await s.next('ready');
    await refuse(ticket, headers);
    if (id === 'realtime_interrupt') {
      s.say();
      s.send('interrupt');
      await s.next('interrupted');
    }
    if (id === 'realtime_auto') {
      s.send('start');
      s.socket.send(Buffer.alloc(inputRate * 0.4, 13));
      s.socket.send(Buffer.alloc(inputRate * 1.2));
      await s.next('speech_started');
      await s.next('speech_stopped');
    } else s.say();
    let msg;
    do {
      msg = await s.next();
      assert.notEqual(msg.type, 'error', msg.code);
    } while (msg.type !== 'done');
    await s.end();
    const item = await b.end();
    assert.equal(item.requestId, state.items[0].requestId);
    assert.equal((await logFor(item.requestId!)).source, asr ? 'transcription' : 'realtime');
  }
  for (const action of ['disconnect', 'stop', 'extra', 'change']) {
    const b = await batch(talk, 'realtime', 'realtime_auto');
    const ticket = (await b.start()).ticket!;
    const s = socket().open(ticket, headers);
    await s.next('ready');
    if (action === 'disconnect') s.socket.terminate();
    if (action === 'stop') await b.stop();
    if (action === 'extra') {
      s.say();
      s.say();
    }
    if (action === 'change') await edit(talk, { key: randomUUID() });
    await s.close;
    await b.end(0, action === 'disconnect' ? 'unknown' : 'cancelled');
    assert.equal((await b.run(1)).status, 409);
  }
  console.log(
    'PASS studio tickets, wrong paths and intent, terminal rounds, captions, ASR, turn limits and stop',
  );
}

export async function checkCapabilities() {
  await add(text, 'Chat Completions', 'gpt-6.3-astra');
  const original = await verifiedView();
  await access(text);
  const before = await stats();
  await runGroup(
    text,
    'chat',
    'chat_stream',
    'structured',
    'chat_tools',
    'vision',
    'vision_multi',
    'vision_schema',
    'image_detect',
  );
  const after = await stats();
  const chat = '/v1/chat/completions';
  assert.equal(after[chat] - (before[chat] ?? 0), 8);
  assert.equal(after.sentinel, undefined);
  await configuration();
  await failures();
  await pictures();
  await add('check-float', 'OpenAI Speech', 'invalid-float');
  const invalid = await batch('check-float', 'speech');
  await invalid.start();
  const rejected = await invalid.end(0, 'failed');
  assert.equal(rejected.code, 'FORMAT');
  const { metrics } = await metricFor(rejected.requestId!);
  assert.deepEqual([metrics.upstreamCalls, metrics.firstAudioMs, metrics.outputAudioMs], [1, null, null]);
  await add('check-speech', 'OpenAI Speech');
  await runGroup('check-speech', 'speech', 'speech_stream');
  await add('check-align', 'Qwen TTS', 'qwen-audio-3.1-tts-plus', { voices: ['xunanchuan_v3.1'] });
  await runGroup('check-align', 'speech', 'speech_alignment');
  assert.equal(
    pick(await preview(), 'speech', 'check-align').latest.some(
      (r) => 'downloads' in r && r.downloads === 1,
    ),
    true,
  );
  await recordings();
  await live();
  assert.equal(
    sql(`select count(*) from calls where alias like 'check-%' and
    (owner <> 'studio' or row_to_json(calls)::text ~ 'secret-name|choose_slot|private-response|春天|早上好|模型终稿|http://mock|targetRef|confirmationRef|ticket\.')`),
    '0',
  );
  assert.deepEqual(await verifiedView(), original);
  for (const alias of entries) await remove(alias);
  console.log(
    'PASS desktop capability tests, studio-only usage, sanitized diagnostics and public samples unchanged',
  );
}
