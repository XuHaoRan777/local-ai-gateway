import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { baseURL, chat, images, key, model, stats } from './public-helpers.ts';
import { createGateway } from '../../packages/sdk/index.ts';
import { sql } from './legacy-fixture.ts';
import { liveFixture } from './live-fixture.ts';
import { designSpaces } from './design-spaces.ts';
import { usageMetrics } from './usage-metrics.ts';
import { edit } from './verification.ts';
import { bind } from './purposes.ts';
import { waitUntil } from './vision.ts';
import {
  disableLocal, duplicates, forbiddenPublic, forbiddenStudio, page, restart, send, snapshot,
  type Headers,
} from './local-fixture.ts';

const sample = (content: string) => ({ messages: [{ role: 'user' as const, content }] });
const publicTicket = '/v1/realtime/sessions';
const studioTicket = '/studio/realtime/sessions';
const origin = { Origin: baseURL };
const forged = {
  'X-Project-Id': randomUUID(), 'X-Owner': 'studio', 'X-Role': 'admin', 'X-Source': 'studio', 'X-Studio': '1',
};
const live = liveFixture(baseURL.replace('http:', 'ws:') + '/v1/realtime');
const wrong = liveFixture(baseURL.replace('http:', 'ws:') + '/studio/realtime');
const client = createGateway(baseURL);
const creds: Headers[] = [{ Authorization: 'Bearer obsolete' }, { 'X-Studio-Session': 'obsolete' }];

async function privateHistory(owner: string) {
  const job = randomUUID(), asset = randomUUID();
  sql(`insert into assets(id,owner,path,mime,bytes) values('${asset}','${owner}','qa-retired','image/png',42);
      insert into jobs(id,owner,hash,idem,params,model,conn,refs,status,ended)
      values('${job}','${owner}','old','retired-key','{}','{}','{}',array['${asset}'::uuid],'failed',now())`);
  const before = await snapshot();
  for (const [prefix, headers] of [['/v1', forged], ['/studio', page]] as const) {
    await send(prefix + '/jobs/' + job, 404, headers);
    await send(prefix + '/assets/' + asset + '/thumb', 404, headers);
    await send(prefix + '/assets/' + asset + '/content', 404, headers);
  }
  await send('/studio/assets/' + asset, 404, page, undefined, 'DELETE');
  await send('/v1/images/edits', 404, forged, { prompt: 'private', referenceAssetIds: [asset] });
  assert.deepEqual(await snapshot(), before);
}

async function retired() {
  const id = randomUUID();
  const project = '/studio/projects/' + id;
  const before = await snapshot();
  const settings = await send('/studio/settings', 200, page);
  assert(!JSON.stringify(settings).includes(key));
  for (const [path, methods] of [
    ['/studio/access', ['GET', 'POST', 'DELETE']],
    ['/studio/projects', ['GET', 'POST']],
    [project, ['PUT']],
    [project + '/token', ['POST', 'DELETE']],
    [project + '/purpose-defaults', ['GET', 'PUT']],
    [project + '/limits', ['GET', 'PUT']],
  ] as const) {
    for (const method of methods)
      await send(path, 404, page, method === 'GET' ? undefined : { name: 'retired', action: 'enable' }, method);
  }
  assert.deepEqual(await send('/studio/settings', 200, page), settings);
  for (const h of creds) {
    await forbiddenPublic(h);
    await forbiddenStudio({ ...page, ...h });
    const [name, value] = Object.entries(h)[0];
    await duplicates(publicTicket, name, value, {}, 'POST');
    await duplicates(studioTicket, name, value, page, 'POST');
  }
  for (const missing of [{}, { 'X-Studio': '1' }, { 'Sec-Fetch-Site': 'same-origin' }] as Headers[]) {
    await send('/studio/models', 403, missing, {});
    await send('/studio/chat/completions', 403, missing, { model: 'shared-chat', ...sample('private') });
    await send(studioTicket, 403, missing, { model: 'shared-live' });
  }
  for (const prefix of ['aigp_', 'aigs_', 'aigc_']) {
    const pasted = prefix + randomBytes(32).toString('base64url');
    await send('/v1/models?note=' + encodeURIComponent(pasted), 403);
    await send('/studio/settings?note=' + pasted, 403, page);
    await send(chat, 403, {}, sample('text ' + pasted));
    await send('/studio/chat/completions', 403, page, { model: 'shared-chat', ...sample(pasted) });
    await send(images, 403, { 'Idempotency-Key': pasted }, { prompt: 'qa' });
    await send(publicTicket, 403, {}, { instructions: pasted });
    for (const route of ['/v1/assets', '/v1/audio/transcriptions']) {
      const file = new FormData();
      file.append('file', new Blob(['test']), pasted + '.wav');
      await send(route, 403, {}, file);
    }
    for (const first of [false, true]) {
      const form = new FormData();
      if (first) form.append('file', new Blob(['test']), 'file.png');
      form.append('projectToken', pasted);
      if (!first) form.append('file', new Blob(['test']), 'file.png');
      await send('/v1/assets', 403, {}, form);
    }
  }
  await send(chat, 400, {}, { ...sample('no'), owner: 'studio', role: 'admin', projectId: id });
  await send('/studio/settings', 403, forged);
  assert.deepEqual(await snapshot(), before);
  assert(!(await stats()).leaked);
  console.log('PASS removed administration, no credential forwarding, no unauthorized writes, uploads or calls');
}

async function resources() {
  const idem = randomUUID();
  const post = (desk: boolean) => desk
    ? send('/studio/images/generations', 202, { ...page, 'Idempotency-Key': idem },
        { model: 'shared-image', prompt: 'workbench' })
    : send(images, 202, { ...forged, 'Idempotency-Key': idem }, { prompt: 'local' });
  const external = (await stats())[images] ?? 0;
  const [local, studio] = await Promise.all([post(false), post(true)]);
  assert.notEqual(local.jobId, studio.jobId);
  // 两个已受理任务都可能延后外发。先等它们分别成功，再对越界请求检查零增量。
  const entries = [[local, studio, false], [studio, local, true]] as const;
  await Promise.all(entries.map(([mine, , desk]) =>
    waitUntil(async () => (await send((desk ? '/studio' : '/v1') + '/jobs/' + mine.jobId,
      200, desk ? page : {})).status === 'succeeded')));
  assert.equal((await stats())[images], external + 2);
  for (const [mine, other, desk] of entries) {
    const route = desk ? '/studio' : '/v1';
    const h = desk ? page : {};
    const job = () => send(route + '/jobs/' + mine.jobId, 200, h);
    assert.equal((await post(desk)).jobId, mine.jobId);
    assert.equal(sql(`select count(*) from calls where job='${mine.jobId}'`), '1');
    await send((desk ? '/v1' : '/studio') + '/jobs/' + mine.jobId + '?view=output', 404, desk ? forged : page);
    const asset = (await job()).results[0];
    assert.match(asset, /^[a-f0-9-]{36}$/);
    for (const format of ['content', 'thumb']) {
      const path = '/assets/' + asset + '/' + format;
      await send((desk ? '/v1' : '/studio') + path, 404, desk ? forged : page);
      if (desk) {
        await send('/studio' + path, 403, { 'X-Studio': '1' });
        assert(Buffer.isBuffer(await send('/studio' + path, 200, { 'Sec-Fetch-Site': 'same-origin' })));
      }
    }
    const before = await snapshot();
    const edit = { prompt: 'private', referenceAssetIds: [asset] };
    if (desk) {
      await send('/v1/images/edits', 404, forged, edit);
      await send('/v1/assets/' + asset, 404, forged, undefined, 'DELETE');
    } else {
      await send('/studio/images/generations', 404, page, { ...edit, model: 'shared-image' });
      await send('/studio/assets/' + asset, 404, page, undefined, 'DELETE');
    }
    await send(route + '/jobs/' + other.jobId, 404, h);
    assert.deepEqual(await snapshot(), before);
  }
  assert.equal((await stats())[images], external + 2);
  const unchanged = await send('/v1/models?view=verification', 200);
  await send('/studio/chat/completions', 200, { ...page, 'X-Verify-Capability': '1' },
    { ...sample('check studio'), model: 'shared-chat' });
  assert.deepEqual(await send('/v1/models?view=verification', 200), unchanged);
  const own = await send('/v1/usage', 200);
  const reply = await send(chat, 200, forged, sample('check shared'));
  assert.equal(reply.model, 'shared-chat');
  assert.equal((await client.usage()).data.calls, own.calls + 1);
  assert.deepEqual(await send('/v1/models?view=purposes', 200, forged), (await client.purposes()).data);
  assert.equal(sql("select count(*) from calls where alias='shared-chat' and owner='local'"), '1');
  assert.equal(sql("select count(*) from calls where alias='shared-chat' and owner='studio'"), '1');
  console.log('PASS same image key in both entries, private tasks, media, samples and server-selected ownership');
}

async function queueCapacity() {
  // 同一连接可受理六个请求，传输队列最多同时发送五个。取消第六个不能触发补发。
  await edit('shared-chat', { parallel: 6, timeout: 15 }, { upstream: 'gpt-6.3-astra' });
  await bind('chat_stream', 'shared-chat');
  const sent = (await stats())[chat] ?? 0;
  const streams = await Promise.all(Array.from({ length: 5 }, () => client.chatStream(sample('sse-wait'))));
  const control = new AbortController();
  const queued = client.chatStream(sample('sse-before'), { signal: control.signal });
  queued.catch(() => {});
  const active = async () => (await client.usage()).data.active;
  try {
    await waitUntil(async () => (await active()) === 6);
    assert.equal((await stats())[chat], sent + 5);
    const full = await snapshot();
    assert.equal((await send(chat, 429, {}, sample('busy'))).code, 'BUSY');
    assert.deepEqual(await snapshot(), full);
    control.abort();
    await assert.rejects(queued, { kind: 'cancelled' });
    await waitUntil(async () => (await active()) === 5);
  } finally {
    control.abort();
    for (const stream of streams) stream.cancel();
  }
  await waitUntil(async () => !(await active()));
  assert.equal((await stats())[chat], sent + 5);
  const cancelled = await send('/studio/billing?view=metrics&purpose=chat_stream&alias=shared-chat', 200, page);
  assert.deepEqual(cancelled.totals.metrics.upstreamCalls, { value: 5, samples: 6 });
  assert.equal(cancelled.totals.metrics.firstTextMs.samples, 5);
  assert.equal(cancelled.totals.metrics.queueMs.samples, 6);
  assert.equal(cancelled.totals.failed, 6);
  assert.equal(cancelled.logs.find((row: { metrics: { upstreamCalls: number } }) =>
    row.metrics.upstreamCalls === 0).code, 'CANCELLED');
  console.log('PASS technical capacity BUSY, five sent, one queued cancellation, six settlements');
}

async function handshake() {
  const api = await send(publicTicket, 201, {}, {});
  const desk = await send(studioTicket, 201, page, { model: 'shared-live' });
  const before = await snapshot();
  // 将票据误贴到其他入口不能触发请求、留下任务或消费票据。普通摘要仍可使用。
  for (const pasted of [
    api.ticket, desk.ticket, 'ticket.' + api.ticket, 'ticket.' + 'e'.repeat(64),
    'image' + api.ticket + '0', 'a'.repeat(120) + desk.ticket,
  ]) {
    const form = new FormData();
    form.append('note', pasted);
    form.append('file', new Blob(['test']), 'sample.png');
    for (const response of [
      await send('/v1/models?note=' + pasted, 403),
      await send(chat, 403, {}, sample('text ' + pasted)),
      await send('/studio/chat/completions', 403, page, { model: 'shared-chat', ...sample(pasted) }),
      await send(images, 403, { 'Idempotency-Key': pasted }, { prompt: 'qa' }),
      await send('/v1/assets', 403, {}, form),
    ]) assert(!JSON.stringify(response).includes(pasted));
  }
  await send('/v1/models?note=' + 'a'.repeat(64), 200);
  const last = api.ticket.endsWith('0') ? '1' : '0';
  await send('/v1/models?note=' + api.ticket.slice(0, -1) + last, 200);
  await live.refuse(desk);
  for (const ticket of [api, desk]) {
    assert.equal(ticket.path, '/v1/realtime');
    for (const h of [...creds, { Host: 'wrong.invalid' }, { Origin: 'null' },
      { Origin: baseURL + '0' }, { 'Sec-Fetch-Site': 'cross-site' }])
      await live.refuse(ticket, { ...origin, ...h });
    await wrong.refuse(ticket, origin);
    await live.refuse(ticket, origin, '?other=1');
    for (const protocols of [[], ['gateway.v1'], ['wrong', 'ticket.' + ticket.ticket],
      ['gateway.v1', 'ticket.' + 'f'.repeat(64)]])
      await live.refuse(ticket, origin, '', protocols);
  }
  assert.deepEqual(await snapshot(), before);
  for (const [ticket, h] of [[api, forged], [desk, origin]] as const) {
    const socket = live.open(ticket, h);
    await socket.next('ready');
    await socket.end();
    await live.refuse(ticket, origin);
  }
  await waitUntil(async () => sql("select count(*) from calls where alias='shared-live' and status='succeeded'") === '2');
  for (const owner of ['studio','local'])
    assert.equal(sql(`select count(*) from calls where alias='shared-live' and owner='${owner}'`), '1');
  console.log('PASS shared one-time tickets, origin, path, protocol, replay and one settlement per owner');
}

async function deployment() {
  const api = await send(publicTicket, 201, {}, {});
  const desk = await send(studioTicket, 201, page, { model: 'shared-live' });
  const before = await snapshot();
  disableLocal();
  await waitUntil(async () => (await fetch(baseURL + '/v1/models')).status === 403);
  assert.deepEqual(await send('/health', 200), { ok: true });
  await forbiddenPublic({});
  await forbiddenStudio(page);
  await live.refuse(api);
  await live.refuse(desk, origin);
  assert.deepEqual(await snapshot(), before);
  await restart();
  await send('/v1/models', 200);
  await send('/studio/settings', 200, page);
  await live.refuse(api);
  console.log('PASS LOCAL_STUDIO off rejects business, tickets and upgrades, health and reboot verified');
}

// 仅在本轮 QA 栈留下与共享行为相反的旧设置，确认启动、选模与用量不再读取它。
const old = randomUUID();
sql(`update project_access set isolated=true;
  insert into projects(id,name,monthly_call_limit,concurrent_call_limit) values('${old}','retired',0,0);
  insert into project_purpose_defaults(project_id,purpose,alias) values('${old}','chat',null)`);
await restart();
await model('shared-image', 'OpenAI');
await model('shared-chat', 'Chat Completions');
await model('shared-live', 'OpenAI Realtime');
await retired();
await privateHistory('project:' + old);
await resources();
await queueCapacity();
await handshake();
await deployment();
await usageMetrics();
await designSpaces();
assert.equal(sql("select count(*) from projects where name='retired'"), '1');
assert.equal(sql("select count(*) from calls where row_to_json(calls)::text ~ 'aig[pcs]_[a-zA-Z0-9_-]{43}'"), '0');
assert(!(await stats()).leaked);
