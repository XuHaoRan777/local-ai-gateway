import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from './legacy-fixture.ts';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { preset } from '../../packages/contracts/index.ts';
import type { Protocol } from '../../packages/contracts/catalog.ts';
import type { Report, MetricReport } from '../../packages/contracts/billing.ts';

const base = 'http://127.0.0.1:18787/',
  suffix = randomUUID().slice(0, 8),
  key = randomUUID();
const privateText = 'private-' + randomUUID();
async function call(
  path: string,
  body?: unknown,
  space: 'studio' | 'v1' = 'studio',
  idem?: string,
  method?: string,
) {
  const r = await fetch(base + space + '/' + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      // 并发检查后不复用 Docker 映射端口上的空闲连接，业务请求只发送一次。
      Connection: 'close',
      ...(space === 'studio' ? { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = r.headers.get('content-type')?.startsWith('audio/')
    ? await r.arrayBuffer()
    : ((await r.json()) as any);
  if (r.status >= 500) throw Error(path + ' ' + JSON.stringify(data));
  return {
    status: r.status, data, request: r.headers.get('x-request-id')!,
    original: r.headers.get('x-original-request-id'),
  };
}
async function ok(
  path: string,
  body?: unknown,
  space: 'studio' | 'v1' = 'studio',
  method?: string,
) {
  const r = await call(path, body, space, undefined, method);
  assert(r.status < 300, path + ' ' + JSON.stringify(r.data));
  return r.data;
}
// 将前一组隔离 QA 的调用模拟成升级前的旧归属，验证不并入本机 API。
const owner = 'local';
const legacyOwner = randomUUID();
sql(`update calls set owner='${legacyOwner}' where owner='local'`);
const retained = () => Number(sql(`select count(*) from calls where owner='${legacyOwner}'`));
const previousCount = retained();
assert(previousCount > 0);
const report = (query = ''): Promise<Report> => ok('billing?' + query.replace(/^&/, ''));
const enhanced = (query = ''): Promise<MetricReport> => ok('billing?view=metrics' + query);
const usage = () => ok('usage', undefined, 'v1');
const conn = {
  name: '模拟厂商 ' + suffix,
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 18,
  parallel: 6,
  key,
  vendor: '自定义',
};
const add = async (protocol: Protocol, alias: string) => {
  const m = {
    name: protocol + ' ' + suffix,
    alias: alias + '-' + suffix,
    upstream: 'fixture',
    enabled: true,
    primary: true,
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
  call('images/generations', { prompt }, 'v1', idem);
const text = (content = privateText) =>
  call('chat/completions', { messages: [{ role: 'user', content }] }, 'v1');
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
assert.equal((await call('billing', undefined, 'v1')).status, 404);
assert.equal(
  (await call('billing/budget', { owner, amount: null }, 'v1', undefined, 'PUT')).status,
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
assert(results.every((x) => x.original === imageLog.request));
assert.equal(new Set(results.map((x) => x.request)).size, results.length);
assert.equal(imageLog.diagnostic, null);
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
await ok('audio/speech', { input: '春🌱' }, 'v1');
await ok('assist', { alias: chat, text: privateText, mode: '优化提示词' });
const helper = (await report('&alias=' + chat)).logs[0];
assert.equal(helper.source, 'assistant');
assert.equal((await enhanced('&id=' + helper.id)).logs[0].purpose, 'assistant');
assert.equal(helper.units.total, 120);
const beforeTicket = await usage();
const { ticket } = await ok('realtime/sessions', {}, 'v1');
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
assert(!('blocked' in after));
console.log('PASS all four modalities, helper isolation, zero, missing and per-call fallback');

const measured = await ok('usage?view=metrics', undefined, 'v1');
assert(!('blocks' in measured || 'blocked' in measured));
assert.equal(measured.inputReported, 4);
assert.equal(measured.outputReported, 3);
assert.equal(measured.reported, 4);
assert.equal(measured.successRate, 1);
assert.equal(measured.metrics.upstreamCalls.value, 9);
assert.equal(measured.calls, after.calls);
assert.equal(measured.tokens, after.tokens);
const vendor = '&vendor=' + encodeURIComponent(conn.name);
const group = await report('&group=model' + vendor);
assert.equal(group.groups.length, 4);
assert.equal(group.totals.tokens, '259'); // 本机 139，加工作台助手 120
assert.equal(group.totals.calls, after.calls + 1);
assert.equal(group.groups[0].key, chat);
assert.equal(group.groups[0].tokens, '247');
assert.equal(group.groups[1].tokens, '12');
for (const alias of [voice, live]) {
  assert.equal(group.groups.find((x) => x.key === alias)?.tokens, null);
  assert.deepEqual(group.logs.find((x) => x.alias === alias)?.units, {});
}
for (const query of ['group=project', 'owner=studio', 'owner=' + legacyOwner])
  assert.equal((await call('billing?' + query)).status, 400);
assert.equal((await report('&group=vendor' + vendor)).groups[0].tokens, '259');
assert.equal((await report('&month=2000-01')).totals.tokens, null);
for (const source of ['chat', 'speech', 'realtime']) {
  const filtered = await report('&source=' + source + vendor);
  assert.equal(filtered.totals.calls, 0);
  assert.deepEqual(filtered.logs, []);
  assert.deepEqual(filtered.groups, []);
  assert(!filtered.vendors.includes(conn.name));
  assert(!filtered.aliases.some((id) => [image, chat, voice, live].includes(id)));
}
assert.deepEqual(await report('&group=model' + vendor), group);

// A full page of newer assistant calls must not hide the older personal chat turns.
sql(`insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
      started,month,ended,status,units)
     select gen_random_uuid(),'studio','studio','test','test','${chat}','fixture','text',
       case when n<=26 then 'chat' else 'assistant' end, t,'2002-03',t,'succeeded','{"total":1}'
     from generate_series(1,51) n, lateral
       (select timestamptz '2002-03-05 00:00:00+08' + n * interval '1 minute' t) times`);
const history = '&month=2002-03&source=chat';
const recent = await report(history);
const older = await report(history + '&page=2');
assert.deepEqual(recent.aliases, [chat]);
assert.deepEqual(recent.vendors, ['test']);
assert.equal(recent.totals.calls, 26);
assert.equal(recent.groups[0].tokens, '26');
assert.equal(recent.logs.length, 25);
assert.equal(older.logs.length, 1);
assert.equal(new Set([...recent.logs, ...older.logs].map((r) => r.id)).size, 26);
assert([...recent.logs, ...older.logs].every((r) => r.source === 'chat'));
assert.equal((await report('&month=2002-03')).totals.calls, 51);
console.log(
  'PASS source filters before pagination, unchanged unfiltered reports and owner isolation',
);
for (const word of [
  privateText,
  '"owner"',
  '"project"',
  '"projects"',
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
const pastUsage = await enhanced('&month=2001-01&purpose=unknown&group=purpose');
assert.equal(pastUsage.logs[0].purpose, 'unknown');
assert.equal(pastUsage.groups[0].key, 'unknown');
assert.equal(pastUsage.logs[0].metrics.totalMs, 0);
assert.equal(pastUsage.logs[0].metrics.upstreamCalls, null);
assert.deepEqual(pastUsage.totals.metrics.totalMs, { value: 0, samples: 1 });
assert.deepEqual(pastUsage.totals.metrics.outputImages, { value: null, samples: 0 });
assert.equal(past.totals.tokens, '31');
assert.deepEqual(past.logs[0].units, { total: 31 });
assert.equal(past.logs[0].diagnostic, null);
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
assert.equal(retained(), previousCount);
console.log(
  'PASS usage filters and groups, metadata privacy, disabled price APIs and retained history',
);

// QA 专有历史样本。错误码、用途和坏列均应独立降为未知，不能破坏原计数或泄露原值。
sql(`insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
       started,month,ended,status,code,units,purpose,metrics)
    select gen_random_uuid(),'studio','old','test','test','test','fixture','text','chat',
      t,'2003-05',case when n<>4 then t+n*interval '1 millisecond' end,
      case n when 1 then 'failed' when 2 then 'interrupted' when 3 then 'blocked'
        when 4 then 'active' else 'succeeded' end,
      case n when 2 then 'RESTART' else 'unsafe-private' end,
      case when n=3 then '{}'::jsonb else '{"input":0,"output":1}'::jsonb end, 'unsafe-purpose',
      case n when 1 then '{"queueMs":0,"polls":"3","firstAudioMs":-5,"downloads":1.5,"private":"bad"}'::jsonb
      when 2 then '{"queueMs":10}'::jsonb when 3 then '{"queueMs":999}'::jsonb else '[]'::jsonb end
    from generate_series(1,27) n, lateral (select timestamptz '2003-05-31 23:59:59.999+08' t) a`);
const query = '&month=2003-05&group=purpose&purpose=unknown&source=chat';
const { totals, logs, groups } = await enhanced(query);
const rest = await enhanced(query + '&page=2');
assert.deepEqual(rest.totals, totals);
assert.deepEqual(rest.groups, groups);
assert.equal(groups.length, 1);
assert.equal(logs.length, 25);
assert.equal(rest.logs.length, 1);
assert.equal(totals.successRate, 23 / 25);
assert.equal(totals.calls, totals.success + totals.failed + totals.active);
assert(!('blocked' in totals || 'blocks' in totals));
assert.deepEqual(totals.failures, { unknown: 1, RESTART: 1 });
assert.equal((await report('&month=2003-05&page=2')).logs.length, 1);
assert.deepEqual(totals.metrics.totalMs, { value: (378 - 3 - 4) / 25, samples: 25 });
assert.deepEqual(totals.metrics.queueMs, { value: 5, samples: 2 });
for (const key of ['polls','downloads','firstAudioMs'] as const)
  assert.deepEqual(totals.metrics[key], { value: null, samples: 0 });
assert.equal(totals.tokens, '26');
assert(!JSON.stringify([logs,rest]).includes('unsafe-'));
assert.equal((await report('&month=2003-05')).totals.tokens, totals.tokens);
console.log('PASS partial samples, bad numeric data, unknown reasons, legacy snapshots and cross-month pagination');
