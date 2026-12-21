import assert from 'node:assert/strict';
import { once, on } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { createGateway, type Transcription } from '../../packages/sdk/index.ts';
import type { RealtimeTarget } from '../../packages/contracts/realtime.ts';
import { omni38 } from '../../packages/contracts/qwen-omni.ts';
import { api, matches } from '../unit/public-contract.ts';
import { consumer } from '../sdk-consumer.ts';
import {
  baseURL,
  key,
  marked,
  model,
  request,
  sessions,
  standard,
  stats,
  studio,
  usage,
  verifiedView,
} from './public-helpers.ts';
import { holdCalls, sql } from './legacy-fixture.ts';
import { edit } from './verification.ts';
import { guardCases, rejectChat, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const alias = 'rt-captions';
const protocol = 'Qwen Omni Realtime';
const wsURL = baseURL.replace('http:', 'ws:') + '/v1/realtime';
const route = 'WS /api-ws/v1/realtime';
const body = { transcription: 'both' as const, voice: 'Theo Calm' };
const view = '/v1/models?view=realtime_transcripts';
const catalog = async () => {
  const data = (await sdk.transcriptCatalog()).data;
  assert.deepEqual(data, await request(view));
  assert(matches(api.components.schemas.TranscriptCatalog, data));
  assert.doesNotMatch(
    JSON.stringify(data),
    /targetRef|mock:9090|本人终稿|模型终稿|ticket|hold-first/,
  );
  return data;
};
const sample = async (direction = 'both') =>
  (await catalog()).verification.find((s) => s.conditions.transcription === direction)!;
const target = async () =>
  (await studio('settings', undefined, 'GET')).realtimeTargets.find(
    (t: RealtimeTarget) => t.alias === alias,
  ) as RealtimeTarget | undefined;
const state = async () => [await stats(), await usage(), sql('select count(*) from calls')];
const issue = (extra = {}) => marked(sessions, { ...body, ...extra }, 201);
type Ticket = { ticket: string };
const offer = (t: Ticket) => ['gateway.v1', 'ticket.' + t.ticket];
async function refuse(t: Ticket, headers = {}, path = '', protocols = offer(t)) {
  const socket = new WebSocket(wsURL + path, protocols, { headers });
  socket.on('error', () => {});
  const [, res] = await once(socket, 'unexpected-response', { signal: AbortSignal.timeout(4000) });
  assert.equal(res.statusCode, 403);
  res.resume();
  socket.terminate();
}
function open(t: Ticket, headers = {}) {
  const socket = new WebSocket(wsURL, offer(t), { headers });
  const stream = on(socket, 'message', { signal: AbortSignal.timeout(22000), close: ['close'] });
  const close = once(socket, 'close');
  const send = (type: string) => socket.send(JSON.stringify({ type }));
  const next = async (type?: string) => {
    const { value } = await stream.next();
    assert(value, 'closed before ' + type);
    const [data, binary] = value;
    const msg = binary ? { type: 'audio' } : JSON.parse(data.toString());
    if (type) assert.equal(msg.type, type, JSON.stringify(msg));
    return msg;
  };
  const say = () => {
    send('start');
    socket.send(Buffer.alloc(6400, 8));
    send('commit');
  };
  async function end() {
    send('close');
    assert.equal((await close)[0], 1000);
  }
  return { socket, send, next, close, say, end };
}
async function studioTicket(ref: string | undefined, status: number, name = alias, headers = {}) {
  const res = await fetch(baseURL + '/studio/realtime/sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Sec-Fetch-Site': 'same-origin',
      'X-Studio': '1',
      ...(ref ? { 'X-Studio-Target': ref } : {}),
      ...headers,
    },
    body: JSON.stringify({ ...body, model: name }),
  });
  assert.equal(res.status, status);
  return res.json();
}

async function preflight() {
  const before = await state();
  const absent = async (status: string) => {
    assert.equal((await catalog()).operations[0].status, status);
    await marked(sessions, body, 422);
  };
  await model(alias, protocol, true, { ...standard, timeout: 2 });
  await absent('unsupported');
  assert(!(await target()));
  await edit(alias, {}, { primary: false, upstream: omni38, voices: ['Theo Calm'] });
  await absent('unconfigured');
  await edit(alias, { enabled: false }, { enabled: false, primary: true });
  await absent('disabled');
  assert(!(await target()));
  await edit(alias, { enabled: true }, { enabled: true });
  await model('rt-alt', 'OpenAI Realtime', false);
  sql("update models set cfg=jsonb_set(cfg,'{primary}','true') where alias='rt-alt'");
  await absent('unsupported');
  sql("update models set cfg=jsonb_set(cfg,'{primary}','false') where alias='rt-alt'");
  const current = (await target())!;
  assert.deepEqual(current.directions, ['input', 'output', 'both']);
  assert.equal(current.operation, 'realtime_transcript');
  const [op] = (await catalog()).operations;
  assert(op.status === 'callable' && op.alias === alias && op.limits.voices.includes(body.voice));
  await guardCases(body, sessions);
  for (const headers of [{ 'X-Studio': '1' }, { 'X-Studio-Target': current.targetRef }] as Record<
    string,
    string
  >[])
    await rejectChat(body, headers, 400, sessions);
  for (const bad of [
    { model: alias },
    { owner: 'studio' },
    { verify: true },
    { other: 1 },
    { transcription: 'all' },
    { targetRef: current.targetRef },
  ])
    await marked(sessions, { ...body, ...bad }, 400);
  await marked(sessions, { ...body, voice: 'unknown' }, 422);
  await assert.rejects(sdk.ticket(body), { kind: 'invalid' });
  await assert.rejects(sdk.transcriptTicket({ ...body, toJSON: () => ({}) } as typeof body), {
    kind: 'invalid',
  });
  await studioTicket(undefined, 400);
  await studioTicket(current.targetRef, 409, 'rt-alt');
  await studioTicket(current.targetRef, 403, alias, { 'Sec-Fetch-Site': 'none' });
  await studioTicket(current.targetRef, 403, alias, { Origin: 'http://localhost:1234' });
  await studioTicket(current.targetRef, 400, alias, { 'X-Verify-Capability': '1' });
  await edit(alias, { key: randomUUID() });
  await studioTicket(current.targetRef, 409);
  const t = await studioTicket((await target())!.targetRef, 201);
  await refuse(t);
  const ticket = await issue();
  await refuse(ticket, {}, '?transcription=input');
  await refuse(ticket, {}, '', []);
  await refuse({ ticket: '0'.repeat(64) });
  await refuse(ticket, {}, '', offer(ticket).reverse());
  for (const h of [
    { Host: 'bad.test' },
    { Origin: 'http://localhost:1234' },
    { Authorization: 'obsolete' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'X-Verify-Capability': '0' },
    { 'X-Studio': '1' },
    { 'X-Studio-Target': 'fake' },
  ])
    await refuse(ticket, h);
  assert.deepEqual(await state(), before);
  const client = open(t, { Origin: baseURL });
  await client.next('ready');
  await client.end();
  await refuse(t, { Origin: baseURL });
  return ticket;
}

async function rounds(transcription: Transcription, auto: boolean) {
  const before = await stats();
  const baseline = await verifiedView();
  const ticket = await sdk.transcriptTicket(
    { ...body, transcription, mode: auto ? 'auto' : 'manual' },
    { verify: true },
  );
  assert.equal(ticket.data.transcription, transcription);
  await assert.rejects(
    sdk.connect(ticket.data, () => {}),
    { kind: 'invalid' },
  );
  let audio = 0,
    done = 0;
  const finals: string[] = [],
    partials: string[] = [];
  const code = await sdk.connectTranscript(ticket.data, (e, send) => {
    if (e.type === 'ready') {
      assert.equal(e.transcription, transcription);
      send('start');
      send(Buffer.alloc(6400, 8));
      if (auto) send(Buffer.alloc(19200));
      else send('commit');
    } else if (e.type === 'caption') {
      assert.equal(e.turnId, done + 1);
      if (e.phase === 'final') {
        assert.equal(e.update, 'replace');
        finals.push(e.direction);
      } else {
        assert.equal(e.update, e.direction === 'input' ? 'replace' : 'append');
        partials.push(e.text);
      }
    } else if (e.type === 'audio') audio += e.data.byteLength;
    else if (e.type === 'done') {
      assert.equal(e.turnId, ++done);
      if (done === 2) send('close');
      else {
        if (!auto) send('start');
        send(Buffer.alloc(6400, 9));
        send('commit');
      }
    }
  });
  assert.equal(code, 1000);
  assert.equal(done, 2);
  assert.equal(audio, 12800);
  const expected = transcription === 'both' ? ['output', 'input'] : [transcription];
  assert.deepEqual(finals, [...expected, ...expected]);
  assert.equal(
    partials.filter((x) => x === 'Qwen live OK').length,
    transcription === 'input' ? 0 : 2,
  );
  assert.equal(partials.filter((x) => x === '早上好').length, transcription === 'output' ? 0 : 2);
  const after = await stats();
  assert.equal(after[route], before[route] + 1);
  assert.equal(
    after.omniRecognition,
    (before.omniRecognition ?? 0) + (transcription === 'output' ? 0 : 1),
  );
  assert.equal(after.omniCommit, (before.omniCommit ?? 0) + 2);
  assert.equal(after.omniReply, (before.omniReply ?? 0) + 2);
  assert.deepEqual(await verifiedView(), baseline);
  assert.equal((await sample(transcription)).status, 'verified');
  await waitUntil(async () => !(await usage()).active);
  assert.match(ticket.xRequestId!, /^[a-f0-9-]{36}$/);
  assert.equal(
    sql(`select source,units->>'total',status from calls where request='${ticket.xRequestId}'`),
    'realtime|22|succeeded',
  );
}

async function failures() {
  const good = await sample();
  const unmarked = open(await request(sessions, body, 201));
  await unmarked.next('ready');
  unmarked.say();
  while ((await unmarked.next()).type !== 'done') {
    /* complete a real turn without a mark */
  }
  await unmarked.end();
  assert.deepEqual(await sample(), good);
  for (const controls of [
    { type: 'start', transcription: 'input' },
    { type: 'commit', owner: 'studio' },
    { type: 'close', verify: true },
    { type: 'start', mode: 'auto' },
    { type: 'start', operation: 'realtime_asr' },
  ]) {
    const s = open(await issue());
    await s.next('ready');
    s.socket.send(JSON.stringify(controls));
    assert.equal((await s.next('error')).code, 'FRAME');
  }
  for (const action of ['disconnect', 'close', 'interrupt', 'record']) {
    const s = open(await issue({ instructions: 'slow-final' }));
    await s.next('ready');
    const before = await stats();
    if (action === 'record') {
      s.send('start');
      s.socket.send(Buffer.alloc(3200));
      await s.end();
      assert.equal((await stats()).omniCommit, before.omniCommit);
    } else {
      s.say();
      while ((await s.next()).type !== 'audio') {
        /* wait for model */
      }
      if (action === 'disconnect') {
        s.socket.terminate();
        await s.close;
      } else {
        if (action === 'interrupt') s.send('interrupt');
        await s.end();
      }
    }
    assert.deepEqual(await sample(), good);
  }
  for (const [instructions, code] of [
    ['bad-frame', 'UPSTREAM_RESPONSE'],
    ['disconnect', 'UPSTREAM_CLOSED'],
    ['no-audio', 'UPSTREAM_RESPONSE'],
    ['empty-final', 'UPSTREAM_RESPONSE'],
    ['asr-failed', 'UPSTREAM_RESPONSE'],
    ['no-final', 'TIMEOUT'],
    ['verify-error', 'UPSTREAM_RESPONSE'],
    ['verify-stall', 'HANDSHAKE_TIMEOUT'],
  ]) {
    const previous = await sample();
    const result = await sdk.transcriptTicket({ ...body, instructions }, { verify: true });
    const s = open(result.data);
    if (!instructions.startsWith('verify-')) {
      await s.next('ready');
      s.say();
    }
    let msg;
    do {
      msg = await s.next();
      assert.notEqual(msg.type, 'done');
    } while (msg.type !== 'error');
    assert.equal(msg.code, code, instructions);
    assert.equal(msg.requestId, result.xRequestId);
    assert(!JSON.stringify(msg).includes(key));
    const current = await sample();
    assert(current.status === 'failed');
    assert.equal(current.code, code);
    assert('checkedAt' in previous && current.checkedAt !== previous.checkedAt);
    if (instructions === 'no-final') {
      await waitUntil(async () => !(await usage()).active);
      assert.equal(sql(`select units->>'total' from calls where request='${msg.requestId}'`), '11');
    }
  }
}

async function congestion() {
  const prior = await sample();
  const ticket = await sdk.transcriptTicket(
    { ...body, instructions: 'congested' },
    { verify: true },
  );
  const s = open(ticket.data);
  await s.next('ready');
  s.say();
  let msg;
  do {
    msg = await s.next();
    assert(!['done', 'audio'].includes(msg.type));
  } while (msg.type !== 'error');
  assert.equal(msg.code, 'CONGESTION');
  assert.equal((await s.close)[0], 1011);
  await waitUntil(async () => !(await usage()).active);
  assert.deepEqual(await sample(), prior);
  // 重新占满两个名额，证明错误分支也释放并发。
  const a = open(await issue()),
    b = open(await issue());
  await Promise.all([a.next('ready'), b.next('ready')]);
  await Promise.all([a.end(), b.end()]);
}

async function racing() {
  const ticket = await issue();
  const before = await stats();
  async function race() {
    const ws = new WebSocket(wsURL, offer(ticket));
    ws.on('error', () => {});
    return new Promise<WebSocket | undefined>((resolve) => {
      ws.once('unexpected-response', (_, res) => {
        assert.equal(res.statusCode, 403);
        res.resume();
        ws.terminate();
        resolve(undefined);
      });
      ws.once('message', (data) => {
        assert.equal(JSON.parse(data.toString()).type, 'ready');
        resolve(ws);
      });
    });
  }
  const winners = (await Promise.all([race(), race()])).filter(Boolean);
  assert.equal(winners.length, 1);
  const second = open(await issue());
  await second.next('ready');
  const busy = open(await issue());
  assert.equal((await busy.next('error')).code, 'BUSY');
  assert.equal((await stats())[route], before[route] + 2);
  winners[0]!.close();
  await second.end();
  await waitUntil(async () => !(await usage()).active);
  const initial = await state();
  for (const change of [
    undefined,
    "update models set cfg=jsonb_set(cfg,'{enabled}','false') where alias='rt-captions'",
  ]) {
    const t = await issue(),
      lock = holdCalls(change);
    try {
      await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      const s = open(t);
      await waitUntil(
        async () =>
          sql(
            "select count(*) from pg_stat_activity where wait_event_type='Lock' and (query like 'insert into calls%' or query like 'select c.secret from models%')",
          ) === '1',
      );
      if (!change) {
        s.socket.terminate();
        await s.close;
        await wait(100);
      }
      lock.stdin.end('commit;\n');
      if (change) {
        assert.equal((await s.next('error')).code, 'CONFIG_CHANGED');
        sql("update models set cfg=jsonb_set(cfg,'{enabled}','true') where alias='rt-captions'");
      }
    } finally {
      if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    }
  }
  assert.deepEqual(await state(), initial);
}

async function interrupts() {
  for (const instructions of ['slow-ack', 'hold-first', 'slow-final']) {
    const s = open(await issue({ instructions }));
    await s.next('ready');
    s.say();
    await s.next('turn_started');
    if (instructions !== 'slow-ack') {
      while ((await s.next()).type !== 'audio') {
        /* pending */
      }
    }
    s.send('interrupt');
    if (instructions === 'slow-ack') {
      s.say();
      s.send('interrupt');
    }
    s.say();
    let cuts = 0;
    const last = instructions === 'slow-ack' ? 3 : 2;
    while (true) {
      const e = await s.next();
      assert.notEqual(e.text, 'late');
      if (e.type === 'interrupted') cuts++;
      if (e.type === 'done') {
        assert.equal(e.turnId, last);
        break;
      }
      assert.notEqual(e.type, 'error');
    }
    assert.equal(cuts, last - 1);
    await s.end();
  }
  const slow = open(await issue({ instructions: 'slow-final' }));
  await slow.next('ready');
  slow.say();
  await slow.next('turn_started');
  const newer = open(await issue({ instructions: 'verify-error' }));
  await newer.next('error');
  while ((await slow.next()).type !== 'done') {
    /* wait */
  }
  await slow.end();
  assert.equal((await sample()).status, 'failed');
}

async function invalidation() {
  for (const change of ['default', 'disable', 'address', 'credential', 'delete']) {
    const s = open(await issue());
    await s.next('ready');
    const ticket = await issue();
    const old = (await target())!;
    const before = await stats();
    if (change === 'delete') await studio('models/' + alias, undefined, 'DELETE');
    if (change === 'default') await edit('rt-alt', {}, { primary: true });
    if (change === 'disable') await edit(alias, { enabled: false }, { enabled: false });
    if (change === 'address') await edit(alias, { base: 'http://mock:9090/v1' });
    if (change === 'credential') await edit(alias, { key: randomUUID() });
    await studioTicket(old.targetRef, 409);
    assert.equal((await open(ticket).next('error')).code, 'CONFIG_CHANGED');
    assert.equal((await s.next('error')).code, 'CONFIG_CHANGED');
    assert.deepEqual(await stats(), before);
    // 改址时故意指向模拟厂商不提供的路径，断开旧连接后恢复，避免波及下一项。
    if (change === 'address') await edit(alias, { base: standard.base });
    if (change === 'default' || change === 'disable')
      await edit(alias, { enabled: true }, { enabled: true, primary: true });
  }
  await studio('models/rt-alt', undefined, 'DELETE');
}

export async function checkRealtimeTranscripts() {
  const expired = await preflight();
  await racing();
  await rounds('both', true);
  await rounds('both', false);
  await rounds('input', false);
  await rounds('output', false);
  await interrupts();
  const { cwd, dispose } = consumer();
  try {
    writeFileSync(join(cwd, 'sample.pcm'), Buffer.alloc(6400, 9));
    for (const name of ['sdk', 'direct']) {
      const out = execFileSync(
        process.execPath,
        ['examples/' + name + '.ts', baseURL, 'captions', 'sample.pcm'],
        { cwd, encoding: 'utf8', timeout: 15000 },
      );
      assert.match(out, /interrupted 1/);
      assert.match(out, /2 input final replace/);
      assert.match(out, /2 output final replace/);
      assert.doesNotMatch(out, /本人终稿|模型终稿|ticket\./);
    }
  } finally {
    dispose();
  }
  await failures();
  await congestion();
  await invalidation();
  await refuse(expired);
  assert.equal(
    sql(
      "select count(*) from calls where alias='rt-captions' and row_to_json(calls)::text ~ '终稿|hold-first|mock:9090|slow-ack'",
    ),
    '0',
  );
  assert(!(await stats()).leaked);
  console.log(
    'PASS realtime captions: single connection, independent finals, interruption, tickets, invalidation and usage',
  );
}
