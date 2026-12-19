import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from './legacy-fixture.ts';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { preset } from '../../packages/contracts/index.ts';
import type { Protocol } from '../../packages/contracts/catalog.ts';
import type { Report } from '../../packages/contracts/billing.ts';

const base = 'http://127.0.0.1:18787/',
  suffix = randomUUID().slice(0, 8),
  key = randomUUID();
const privateText = 'private-' + randomUUID();
async function call(path: string, body?: unknown, token?: string, idem?: string, method?: string) {
  const r = await fetch(base + (token ? 'v1/' : 'studio/') + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(token
        ? { authorization: 'Bearer ' + token }
        : { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' }),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = r.headers.get('content-type')?.startsWith('audio/')
    ? await r.arrayBuffer()
    : ((await r.json()) as any);
  if (r.status >= 500) throw Error(path + ' ' + JSON.stringify(data));
  return { status: r.status, data, request: r.headers.get('x-request-id')! };
}
async function ok(path: string, body?: unknown, token?: string, method?: string) {
  const r = await call(path, body, token, undefined, method);
  assert(r.status < 300, path + ' ' + JSON.stringify(r.data));
  return r.data;
}
const name = '视觉工坊 ' + suffix;
const { secret } = await ok('tokens', { name, scopes: ['image', 'text', 'speech', 'realtime'] });
const owner = (await ok('usage', undefined, secret)).owner;
const report = (query = '', who = owner): Promise<Report> => ok('billing?owner=' + who + query);
const usage = () => ok('usage', undefined, secret);
const conn = {
  name: '模拟厂商 ' + suffix,
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 18,
  parallel: 6,
  key,
  vendor: 'OpenAI',
};
const add = async (protocol: Protocol, alias: string) => {
  const m = {
    name: protocol + ' ' + suffix,
    alias: alias + '-' + suffix,
    upstream: 'fixture',
    enabled: true,
    primary: false,
    protocol,
    template: preset(protocol),
    vision: false,
    system: '',
  };
  await ok('models', { model: m, connection: conn });
  return m;
};
const model = await add('OpenAI', 'illustration'),
  image = model.alias;
const chat = (await add('Chat Completions', 'dialogue')).alias;
const voice = (await add('OpenAI Speech', 'narrator')).alias;
const live = (await add('OpenAI Realtime', 'radio')).alias;
const gen = (prompt: string, idem?: string) =>
  call('images/generations', { model: image, prompt }, secret, idem);
const text = (content = privateText) =>
  call('chat/completions', { model: chat, messages: [{ role: 'user', content }] }, secret);
async function untilDone() {
  for (let i = 0; i < 80; i++) {
    const t = await usage();
    if (!t.active) return t;
    await wait(120);
  }
  throw Error('settlement timeout');
}
const stats = async () =>
  Number(
    ((await (await fetch('http://127.0.0.1:19090/stats')).json()) as any)['/v1/images/generations'] || 0,
  );
// Simulate an upgrade with a zero budget and a price left behind in this run's QA database.
assert.match(owner, /^[0-9a-f-]{36}$/);
assert.match(image, /^illustration-[0-9a-f]{8}$/);
sql(`insert into budgets(owner,amount) values('${owner}',0);
     insert into prices(alias,rate) values('${image}','{"unit":"image","price":"0.30"}');`);

const initial = await usage();
assert.equal(initial.calls, 0);
assert.equal(initial.tokens, null);
assert.equal(initial.reported, 0);
for (const path of ['price', 'budget', 'cost']) {
  assert.equal((await call('billing/' + path, {}, undefined, undefined, 'PUT')).status, 404);
}
assert.equal((await call('billing/adjustments?id=' + randomUUID())).status, 404);
assert.equal((await call('billing', undefined, secret)).status, 404);
assert.equal(
  (await call('billing/budget', { owner, amount: null }, secret, undefined, 'PUT')).status,
  404,
);

const prev = await stats();
const results = await Promise.all(Array.from({ length: 10 }, () => gen('slow', 'same')));
assert(results.every((x) => x.status === 202 && x.data.jobId === results[0].data.jobId));
assert.equal((await usage()).active, 1);
const first = await untilDone();
assert.equal(first.calls, 1);
assert.equal(first.success, 1);
assert.equal(first.tokens, '12');
assert.equal(first.inputTokens, '0');
assert.equal(first.outputTokens, null);
assert.equal(first.reported, 1);
assert.equal(await stats(), prev + 1);
const imageLog = (await report('&id=' + results[0].data.jobId)).logs[0];
assert(results.some((x) => x.request === imageLog.request));
assert.deepEqual(imageLog.units, { input: 0, total: 12 });
console.log('PASS legacy budget ignored, concurrent image replay counted once');

for (const content of [
  privateText,
  'no-usage',
  'split-only',
  'input-only',
  'output-only',
  'zero-usage',
]) {
  const res = await text(content);
  assert.equal(res.status, 200);
  const row = (await report('&id=' + res.request)).logs[0];
  if (content === 'split-only') assert.equal(row.units.total, 7);
  if (content === 'zero-usage') assert.equal(row.units.total, 0);
  if (content.endsWith('-only') && content !== 'split-only') assert.equal(row.units.total, undefined);
}
const afterText = await usage();
assert.equal(afterText.tokens, '139');
assert.equal(afterText.inputTokens, '114');
assert.equal(afterText.outputTokens, '26');
assert.equal(afterText.reported, 4);
await ok('audio/speech', { model: voice, input: '春🌱' }, secret);
await ok('assist', { alias: chat, text: privateText, mode: '优化提示词' });
const helper = (await report('&alias=' + chat, 'studio')).logs[0];
assert.equal(helper.source, 'assistant');
assert.equal(helper.units.total, 120);
const beforeTicket = await usage();
const { ticket } = await ok('realtime/sessions', { model: live }, secret);
assert.deepEqual(await usage(), beforeTicket);
const socket = new WebSocket('ws://127.0.0.1:18787/v1/realtime', ['gateway.v1', 'ticket.' + ticket]);
const [msg] = await once(socket, 'message');
assert.equal(JSON.parse(msg.toString()).type, 'ready');
socket.close();
const after = await untilDone();
assert.equal(after.tokens, '139');
assert.equal(after.reported, 4);
assert.equal(after.calls, 9);
assert.equal(after.success, 9);
assert.equal(after.blocked, 0);
console.log('PASS all four modalities, helper isolation, zero, missing and per-call fallback');

const group = await report('&group=model');
assert.equal(group.groups.length, 4);
assert.equal(group.totals.tokens, after.tokens);
assert.equal(group.groups[0].key, chat);
assert.equal(group.groups[0].tokens, '127');
assert.equal(group.groups[1].tokens, '12');
for (const alias of [voice, live]) {
  assert.equal(group.groups.find((x) => x.key === alias)?.tokens, null);
  assert.deepEqual(group.logs.find((x) => x.alias === alias)?.units, {});
}
assert.equal((await report('&group=project')).groups[0].label, name);
assert.equal((await report('&group=vendor')).groups[0].tokens, after.tokens);
assert.equal((await report('&month=2000-01')).totals.tokens, null);
for (const [source, count] of [
  ['chat', 6],
  ['speech', 1],
  ['realtime', 1],
] as const) {
  const filtered = await report('&source=' + source);
  assert.equal(filtered.totals.calls, count);
  assert.deepEqual(
    filtered.logs,
    group.logs.filter((log) => log.source === source),
  );
  assert.equal(filtered.groups.length, 1);
}
assert.equal((await report('&source=chat&alias=' + chat, 'studio')).logs.length, 0);
assert.deepEqual(await report('&group=model'), group);

// A full page of newer assistant calls must not hide the older personal chat turns.
sql(`insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
      started,month,ended,status,units)
     select gen_random_uuid(),'studio','studio','test','test','${chat}','fixture','text',
       case when n<=26 then 'chat' else 'assistant' end, t,'2002-03',t,'succeeded','{"total":1}'
     from generate_series(1,51) n, lateral
       (select timestamptz '2002-03-05 00:00:00+08' + n * interval '1 minute' t) times`);
const history = '&month=2002-03&source=chat';
const recent = await report(history, 'studio');
const older = await report(history + '&page=2', 'studio');
assert.equal(recent.totals.calls, 26);
assert.equal(recent.groups[0].tokens, '26');
assert.equal(recent.logs.length, 25);
assert.equal(older.logs.length, 1);
assert.equal(new Set([...recent.logs, ...older.logs].map((r) => r.id)).size, 26);
assert([...recent.logs, ...older.logs].every((r) => r.owner === 'studio' && r.source === 'chat'));
assert.equal((await report('&month=2002-03', 'studio')).totals.calls, 51);
console.log(
  'PASS source filters before pagination, unchanged unfiltered reports and owner isolation',
);
for (const word of [
  privateText,
  secret,
  key,
  'hidden',
  '"cost"',
  '"rate"',
  '"held"',
  '"reserved"',
  '"amount"',
  '"currency"',
  '"original"',
  '"available"',
  '"budgets"',
  '"prices"',
  '"reconciled"',
]) {
  assert(!JSON.stringify([group, after]).includes(word));
}
assert.equal(
  sql(`select count(*) from calls where owner='${owner}' and
  (cost is not null or rate is not null or reserved is not null or original is not null)`),
  '0',
);
assert.equal(sql(`select count(*) from budgets where owner='${owner}' and amount=0`), '1');
assert.equal(sql(`select count(*) from prices where alias='${image}'`), '1');
// A previous month's reconciled charge remains in storage, while reports show only its tokens.
const legacyId = randomUUID();
sql(`insert into calls (id,request,owner,project,vendor,connection,alias,upstream,kind,source,
       started,month,ended,status,units,rate,reserved,original,cost,reconciled)
     values ('${legacyId}',gen_random_uuid(),'${owner}','legacy','vendor','conn','${image}',
       'fixture','image','image','2001-01-13','2001-01','2001-01-13','succeeded',
       '{"total":31,"images":1,"requested":1}','{"unit":"image","price":"0.30"}',0.3,0.3,0.2,now());
     insert into adjustments(call_id,previous,amount) values('${legacyId}',0.3,0.2);`);
const past = await report('&month=2001-01');
assert.equal(past.totals.tokens, '31');
assert.deepEqual(past.logs[0].units, { total: 31 });
for (const key of ['cost', 'rate', 'reserved', 'original', 'reconciled', 'adjustments'])
  assert(!(key in past.logs[0]));
assert.equal(
  sql(`select count(*) from calls c join adjustments a on a.call_id=c.id
       where c.id='${legacyId}' and c.cost=0.2 and a.amount=0.2 and a.previous=0.3`),
  '1',
);
await gen('disconnect');
await untilDone();
await gen('reject');
const failed = await untilDone();
assert.equal(failed.failed, 2);
assert.equal(failed.tokens, after.tokens);
await ok('tokens/' + owner, undefined, undefined, 'DELETE');
assert.equal((await report('&group=project')).groups[0].label, name);
console.log('PASS usage filters and groups, metadata privacy, disabled price APIs and retained history');
