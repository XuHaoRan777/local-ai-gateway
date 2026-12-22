import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';
import { liveFixture } from './live-fixture.ts';
import {
  baseURL,
  chat,
  example,
  expectResult,
  key,
  marked,
  model,
  request,
  sampleFor,
  sessions,
  speech,
  standard,
  stats,
  studio,
  usage,
  verifiedView,
  view,
} from './public-helpers.ts';

const mark = { 'X-Verify-Capability': '1' };
const workspace = { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' };
const text = (content: string) => ({ messages: [{ role: 'user', content }] });
async function post(
  path: string,
  body: object,
  headers: Record<string, string>,
  status = 200,
  method = 'POST',
) {
  const res = await fetch(baseURL + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, status, path);
  return res.json();
}
async function saved(alias: string) {
  const { models } = await studio('settings', undefined, 'GET');
  return snapshot(models.find((m: SavedModel) => m.alias === alias));
}
export async function edit(alias: string, connection: object, model: object = {}) {
  const previous = await saved(alias);
  await studio(
    'models',
    {
      previous,
      model: { ...previous.model, ...model },
      connection: { ...previous.connection, ...connection },
    },
    'PUT',
  );
}
async function waitForCall(path: string, count: number) {
  for (let i = 0; i < 100; i++) {
    if ((await stats())[path] > count) return;
    await wait(20);
  }
  assert.fail('mock did not receive ' + path);
}

async function configuration() {
  const alias = 'verification-writer';
  const setDefault = await model(alias, 'Chat Completions');
  const setOther = await model('other-writer', 'Chat Completions', false);
  const before = await usage();
  const initial = await stats();
  await post(chat, example(chat), workspace);
  await expectResult('chat', 'unverified');
  const limited = await post(chat, text('verify-length'), { ...workspace, ...mark });
  assert.equal(limited.choices[0].finish_reason, 'length');
  assert.equal((await usage()).calls, before.calls + 2);
  assert.equal((await stats())[chat], initial[chat] + 2);
  const good = await expectResult('chat', 'verified');
  assert.deepEqual(good.conditions, {});
  await post(
    '/studio/chat/completions',
    { ...example(chat), model: alias },
    { ...workspace, ...mark },
  );
  await studio('preview', await saved(alias));
  await studio('connect', { alias: 'illustrator' });
  await request(chat, example(chat));
  await marked(chat, { ...example(chat), status: 'verified' }, 400);
  const noCalls = await stats();
  const noUsage = await usage();
  for (const h of [
    { Authorization: 'obsolete' },
    { Origin: 'http://127.0.0.1:9999' },
    { 'Sec-Fetch-Site': 'same-site' },
  ] as Record<string, string>[]) {
    assert.equal((await fetch(baseURL + view, { headers: h })).status, 403);
    await post(chat, example(chat), { ...mark, ...h }, 403);
  }
  await post(chat, example(chat), { 'X-Verify-Capability': '1, 1' }, 400);
  assert.deepEqual(await stats(), noCalls);
  assert.deepEqual(await usage(), noUsage);
  await setDefault(true);
  assert.deepEqual(await sampleFor('chat'), good);
  await edit(alias, { key });
  assert.deepEqual(await sampleFor('chat'), good);
  const previous = await saved(alias);
  await post(
    '/studio/models',
    { ...previous, previous: { ...previous, model: { ...previous.model, name: 'stale' } } },
    workspace,
    409,
    'PUT',
  );
  // 同名创建先撤销现有默认，再触发唯一键回滚。
  const other = await saved('other-writer');
  await post(
    '/studio/models',
    { model: { ...other.model, primary: true }, connection: standard },
    workspace,
    409,
  );
  assert.deepEqual(await sampleFor('chat'), good);
  const first = await stats();
  const older = marked(chat, text('verify-delayed'));
  await waitForCall(chat, first[chat]);
  await edit(alias, { key: randomUUID() });
  await expectResult('chat', 'stale');
  await older;
  await expectResult('chat', 'stale');
  await marked(chat, text('verify-reject'), 502);
  await expectResult('chat', 'failed', undefined, 'REJECTED');
  assert.equal((await stats())[chat], first[chat] + 2);
  await edit(alias, { timeout: 1 });
  await expectResult('chat', 'stale');
  await marked(chat, text('verify-delayed'), 502);
  await expectResult('chat', 'failed', undefined, 'TRANSPORT');
  await edit(alias, { timeout: 10 });
  await marked(chat, example(chat));
  await edit(alias, {}, { name: 'changed' });
  await edit(alias, {}, { name: alias });
  await expectResult('chat', 'stale');
  await marked(chat, example(chat));
  await edit(alias, { enabled: false }, { enabled: false });
  assert(!(await verifiedView()).verification.some((s) => s.operation === 'chat'));
  await edit(alias, { enabled: true }, { enabled: true });
  await expectResult('chat', 'stale');
  await marked(chat, example(chat));
  const switching = setOther(true);
  const views = await Promise.all(Array.from({ length: 12 }, () => verifiedView()));
  await switching;
  for (const v of views) {
    const selected = v.operations.find((o) => o.operation === 'chat')!.alias;
    assert(v.catalog.some((m) => m.alias === selected));
    assert.equal(
      v.verification.find((s) => s.operation === 'chat')?.status,
      selected === alias ? 'verified' : 'unverified',
    );
  }
  await setDefault(true);
  await expectResult('chat', 'stale');
  await studio('models/' + alias, undefined, 'DELETE');
  await model(alias, 'Chat Completions');
  await expectResult('chat', 'unverified');

  await model('shared-speaker', 'OpenAI Speech');
  shareEndpoint(alias, 'shared-speaker');
  await marked(chat, example(chat));
  const chatSample = await sampleFor('chat');
  const prior = await stats();
  const delayed = marked(speech, { input: 'verify-delayed', voice: 'alloy', format: 'mp3' });
  await waitForCall(speech, prior[speech]);
  await marked(speech, { input: 'newer', voice: 'echo', format: 'mp3' });
  const newer = await expectResult('speech', 'verified', 'mp3');
  assert.deepEqual(newer.conditions, { voice: 'echo', format: 'mp3', sampleRate: null });
  await delayed;
  assert.deepEqual(await sampleFor('speech', 'mp3'), newer);
  await edit('shared-speaker', { key: randomUUID() });
  await expectResult('speech', 'stale', 'mp3');
  assert.deepEqual(await sampleFor('chat'), chatSample);
  const samples = JSON.stringify((await verifiedView()).verification);
  for (const secret of [
    key,
    'http://',
    'private',
    'secret-name',
    'verify-delayed',
    'newer',
    'ticket',
    'template',
    'credential',
    'jobId',
  ])
    assert(!samples.includes(secret));
  assert.equal(
    sql(
      "select count(*) from calls where row_to_json(calls)::text ~ 'verify-delayed|verify-reject|upstream-private|secret-name'",
    ),
    '0',
  );
  console.log(
    'PASS verification visibility, rollback, shared connection, key rotation, ordering, timeout and deletion',
  );
}

type Ticket = { ticket: string; path: string };
function connect(ticket: Ticket, headers: Record<string, string> = {}) {
  return new WebSocket(
    baseURL.replace('http:', 'ws:') + ticket.path,
    ['gateway.v1', 'ticket.' + ticket.ticket],
    { headers },
  );
}
async function refused(ticket: Ticket) {
  const ws = connect(ticket);
  ws.on('error', () => {});
  const [, res] = await once(ws, 'unexpected-response', { signal: AbortSignal.timeout(3000) });
  assert.equal(res.statusCode, 403);
  res.resume();
  ws.terminate();
}
async function session(ticket: Ticket, headers: Record<string, string> = {}) {
  const ws = connect(ticket, headers);
  const events = on(ws, 'message', { close: ['close'], signal: AbortSignal.timeout(100000) });
  async function next(type: string) {
    const { value } = await events.next();
    assert(value, 'missing ' + type);
    const [data, binary] = value;
    if (binary) {
      assert.equal(type, 'audio');
      return;
    }
    const event = JSON.parse(data.toString());
    assert.equal(event.type, type);
    return event;
  }
  const { inputRate } = await next('ready');
  return {
    async turn() {
      ws.send('{"type":"start"}');
      ws.send(Buffer.alloc(inputRate));
      ws.send('{"type":"commit"}');
      await next('transcript');
      await next('audio');
      await next('done');
    },
    async disconnect() {
      ws.close(1000);
      await once(ws, 'close');
    },
    async close() {
      ws.send('{"type":"close"}');
      assert.equal((await once(ws, 'close'))[0], 1000);
    },
    next,
  };
}

async function restoredTargets(alias: string) {
  const ws = baseURL.replace('http:', 'ws:');
  const shared = () => request(sessions, {}, 201);
  const live = liveFixture(ws + '/v1/realtime');
  await live.racing(alias, 'WS /v1/realtime', shared);
  for (const studioMode of [false, true]) {
    const issue = studioMode
      ? () => post('/studio/realtime/sessions', { model: alias }, workspace, 201)
      : shared;
    const headers = studioMode ? { Origin: baseURL } : {};
    const unused = await issue();
    const { open } = liveFixture(ws + unused.path);
    const active = open(await issue(), headers);
    await active.next('ready');
    const before = await stats();
    const calls = sql('select count(*) from calls');
    if (studioMode) {
      await edit(alias, { enabled: false }, { enabled: false });
      await edit(alias, { enabled: true }, { enabled: true });
    } else {
      await model('restore-other', 'OpenAI Realtime');
      await edit(alias, {}, { primary: true });
      await studio('models/restore-other', undefined, 'DELETE');
    }
    const stale = open(unused, headers);
    for (const client of [stale, active]) {
      assert.equal((await client.next('error')).code, 'CONFIG_CHANGED');
      assert.equal((await client.close)[0], 1011);
    }
    assert.deepEqual(await stats(), before);
    assert.equal(sql('select count(*) from calls'), calls);
  }
  console.log('PASS restored defaults and studio targets reject stale tickets and close live sessions');
}

async function live() {
  const alias = 'verify-live';
  await model(alias, 'OpenAI Realtime');
  await restoredTargets(alias);
  const ticket = await marked(sessions, { voice: 'cedar' }, 201);
  const active = await session(ticket, { 'X-Studio': '1', 'X-Verify-Capability': '0' });
  await expectResult('realtime', 'unverified');
  await active.turn();
  await expectResult('realtime', 'unverified');
  await active.close();
  const good = await expectResult('realtime', 'verified');
  assert.deepEqual(good.conditions, { mode: 'manual', voice: 'cedar' });
  const calls = (await usage()).calls;
  await refused({ ...ticket, ticket: '0'.repeat(64) });
  await refused(ticket);
  assert.equal((await usage()).calls, calls);
  const empty = await session(await marked(sessions, {}, 201));
  await empty.close();
  const aborted = await session(await marked(sessions, {}, 201));
  await aborted.turn();
  await aborted.disconnect();
  assert.deepEqual(await sampleFor('realtime'), good);
  const unmarked = await session(await request(sessions, {}, 201), mark);
  await unmarked.turn();
  await unmarked.close();
  const workTicket = await post(
    '/studio/realtime/sessions',
    { model: alias },
    { ...workspace, ...mark },
    201,
  );
  await refused(workTicket);
  const work = await session(workTicket, { Origin: baseURL, ...mark });
  await work.turn();
  await work.close();
  assert.equal((await usage()).calls, calls + 3);
  assert.deepEqual(await sampleFor('realtime'), good);
  for (const [instructions, code] of [
    ['verify-error', 'UPSTREAM_RESPONSE'],
    ['verify-stall', 'HANDSHAKE_TIMEOUT'],
  ]) {
    const ws = connect(await marked(sessions, { instructions }, 201));
    const [data] = await once(ws, 'message', { signal: AbortSignal.timeout(20000) });
    assert.equal(JSON.parse(data.toString()).code, code);
    await expectResult('realtime', 'failed', undefined, code);
  }
  const last = await sampleFor('realtime');
  const idle = await session(await marked(sessions, {}, 201));
  assert.equal((await idle.next('error')).code, 'TIMEOUT');
  assert.deepEqual(await sampleFor('realtime'), last);
  console.log(
    'PASS verification ticket ownership, audio completion, handshake, replay and idle timeout',
  );
}
export async function checkVerification() {
  await configuration();
  await live();
  assert(!(await stats()).leaked);
}
