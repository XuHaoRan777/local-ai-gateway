import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { preset } from '../../packages/contracts/index.ts';
import type { Protocol } from '../../packages/contracts/catalog.ts';
import type { Report, Rate } from '../../packages/contracts/billing.ts';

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
const put = (path: string, data: unknown) => ok('billing/' + path, data, undefined, 'PUT');
const price = (alias: string, rate: Rate | null) => put('price', { alias, rate });
const cap = (amount: string | null) => put('budget', { owner, amount });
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
const { id } = await ok('connections', conn);
const add = async (protocol: Protocol, alias: string) => {
  const m = {
    name: protocol + ' ' + suffix,
    alias: alias + '-' + suffix,
    connection: id,
    upstream: 'fixture',
    enabled: true,
    primary: false,
    protocol,
    template: preset(protocol),
    vision: false,
    system: '',
  };
  await ok('models', m);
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
await cap('0.3');
assert.equal((await gen(privateText)).data.code, 'PRICE_REQUIRED');
assert.equal(
  (
    await call(
      'billing/price',
      { alias: image, rate: { unit: 'minute', price: '2' } },
      undefined,
      undefined,
      'PUT',
    )
  ).status,
  400,
);
await price(image, { unit: 'image', price: '0.30' });
const prev = await stats();
const results = await Promise.all(Array.from({ length: 10 }, (_, i) => gen('slow', 'item' + i)));
const accepted = results.filter((x) => x.status === 202);
assert.equal(accepted.length, 1);
assert.equal(results.filter((x) => x.status === 402).length, 9);
assert.equal((await usage()).held, '0.300000000');
const chosen = accepted[0];
assert.equal((await gen('slow', 'item' + results.indexOf(chosen))).data.jobId, chosen.data.jobId);
await price(image, { unit: 'image', price: '0.5' });
const paid = await untilDone();
assert.equal(paid.cost, '0.300000000');
assert.equal(paid.calls, 1);
assert.equal(paid.blocked, 10);
assert.equal(await stats(), prev + 1);
const first = (await report('&id=' + chosen.data.jobId)).logs[0];
assert.equal(first.request, chosen.request);
assert.deepEqual(first.rate, { unit: 'image', price: '0.30' });
console.log('PASS 10 concurrent admissions, 1 upstream call, idempotency, rate snapshot and spend');
await cap('2');
await price(chat, { unit: 'tokens', input: '2', output: '8', ceiling: 1000 });
assert.equal((await text()).status, 200);
assert.equal((await usage()).cost, '0.300360000');
assert.equal((await text('no-usage')).status, 200);
assert.equal((await usage()).held, '0.008000000');
const unknown = (await report('&status=pending')).logs[0];
assert.equal(unknown.cost, null);
await put('cost', { id: unknown.id, previous: null, amount: '0.0005' });
assert.equal(
  (
    await call(
      'billing/cost',
      { id: unknown.id, previous: null, amount: '0' },
      undefined,
      undefined,
      'PUT',
    )
  ).status,
  409,
);
assert.equal((await ok('billing/adjustments?id=' + unknown.id)).length, 1);
assert.equal(Number((await usage()).held), 0);
await price(voice, { unit: 'characters', price: '1' });
await ok('audio/speech', { model: voice, input: '春🌱' }, secret);
assert.equal((await usage()).cost, '0.301060000');
await ok('assist', { alias: chat, mode: '测试', text: privateText });
const helper = (await report('&alias=' + chat, 'studio')).logs[0];
assert.equal(helper.cost, '0.000360000');
assert.equal(helper.source, 'assistant');
await price(live, { unit: 'minute', price: '0.2' });
async function connect() {
  const { ticket } = await ok('realtime/sessions', { model: live }, secret);
  const socket = new WebSocket('ws://127.0.0.1:18787/v1/realtime', ['gateway.v1', 'ticket.' + ticket]);
  const [msg] = await once(socket, 'message');
  return { socket, msg: JSON.parse(msg.toString()) };
}
const denied = await connect();
assert.equal(denied.msg.code, 'BUDGET_EXCEEDED');
await cap('3');
const liveCall = await connect();
assert.equal(liveCall.msg.type, 'ready');
assert.equal((await usage()).held, '2.000000000');
await wait(130);
liveCall.socket.close();
const after = await untilDone();
assert(Number(after.cost) > 0.30106);
assert.equal(Number(after.held), 0);
console.log('PASS tokens, missing usage, audited reconciliation, speech, assistant and realtime budget');
const group = await report('&group=model');
assert.equal(group.groups.length, 4);
assert.equal(group.totals.tokens, '132');
assert.equal(group.totals.images, '1');
assert.equal(group.totals.characters, '2');
assert(Number(group.totals.ms) > 0);
assert.equal((await report('&group=project')).groups[0].key, owner);
assert.equal((await report('&vendor=OpenAI')).groups[0].cost, group.totals.cost);
assert.equal((await report('&month=2000-01')).totals.calls, 0);
for (const word of [privateText, secret, key, 'hidden']) assert(!JSON.stringify(group).includes(word));
assert.equal((await call('billing', undefined, secret)).status, 404);
assert.equal(
  (await call('billing/budget', { owner, amount: null }, secret, undefined, 'PUT')).status,
  404,
);
await cap('0');
assert.equal((await text()).status, 402);
await cap(null);
await price(chat, null);
await text();
await price(chat, { unit: 'request', price: '0' });
await cap('3');
assert.equal((await text()).data.code, 'COST_UNKNOWN');
const uncovered = (await report('&status=pending')).logs[0];
await put('cost', { id: uncovered.id, previous: null, amount: '0' });
assert.equal((await text()).status, 200);
await gen('disconnect');
assert.equal((await untilDone()).held, '0.500000000');
await gen('reject');
assert.equal((await untilDone()).held, '0.500000000');
await ok('models', { ...model, upstream: 'new' }, undefined, 'PUT');
assert.equal((await gen(privateText)).data.code, 'PRICE_REQUIRED');
await ok('tokens/' + owner, undefined, undefined, 'DELETE');
assert.equal((await report('&group=project')).groups[0].label, name);
console.log(
  'PASS three dimensions, scoped reads, invalidation, private data exclusion, unknown vs free and retained history',
);
