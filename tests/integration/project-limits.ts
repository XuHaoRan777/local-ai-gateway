import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { Project, ProjectLimits } from '../../packages/contracts/projects.ts';
import { GatewayError } from '../../packages/sdk/index.ts';
import { details, expected } from './diagnostics.ts';
import { sql } from './legacy-fixture.ts';
import { baseURL, chat, images, speech, stats, view } from './public-helpers.ts';
import {
  admissionFixture,
  bearer,
  blocked,
  change,
  duplicates,
  issue,
  list,
  page,
  path,
  revoke,
  send,
  snapshot,
  type Headers,
} from './project-fixture.ts';
import { setProject } from './project-defaults.ts';
import { body, file, job, sdk } from './project-resources.ts';
import { open, refuse, ticket } from './project-live.ts';
import { beforeAcceptance, waitUntil } from './vision.ts';

const monthly = 'PROJECT_MONTHLY_LIMIT';
const concurrent = 'PROJECT_CONCURRENCY_LIMIT';
const detail = expected('selection', 'not_sent');
const usage = '/v1/usage';
const long = '/v1/audio/transcription-jobs';
const url = (id: string) => path + '/' + id + '/limits';
export const limits = (user: Headers, id: string): Promise<ProjectLimits> =>
  send(url(id), 200, user);
export async function saveLimits(
  user: Headers,
  id: string,
  monthlyCalls: number | null,
  concurrentCalls: number | null,
): Promise<ProjectLimits> {
  const { revision } = await limits(user, id);
  return send(url(id), 200, user, { revision, monthlyCalls, concurrentCalls }, 'PUT');
}

async function controls(user: Headers, p: Project, other: Project) {
  const read = () => limits(user, p.id);
  const initial = await read();
  assert.deepEqual(initial, {
    revision: p.revision,
    monthlyCalls: null,
    concurrentCalls: null,
    month: initial.month,
    used: 0,
    active: 0,
  });
  const input = { revision: p.revision, monthlyCalls: 0, concurrentCalls: 2147483647 };
  const write = (v: object, status: number | number[]) => send(url(p.id), status, user, v, 'PUT');
  const quiet = await snapshot();
  for (const id of ['bad', randomUUID()]) {
    const status = id === 'bad' ? 400 : 404;
    await send(url(id), status, user);
    await send(url(id), status, user, input, 'PUT');
  }
  for (const field of ['monthlyCalls', 'concurrentCalls'])
    for (const value of [-1, 0.5, 2147483648, true, '1', {}, undefined])
      await write({ ...input, [field]: value }, 400);
  await write({ ...input, revision: undefined }, 400);
  await write({ ...input, enabled: true }, 400);
  await write({ ...input, revision: other.revision }, 409);
  await duplicates(url(p.id), 'X-Studio-Session', user['X-Studio-Session'], page);
  assert.deepEqual(await read(), initial);
  const race = await Promise.all([1, 2].map(() => write(input, [200, 409])));
  assert.equal(race.filter((r) => r.code === 'CONFLICT').length, 1);
  const saved = await read();
  assert.equal(saved.monthlyCalls, 0);
  assert.equal(saved.concurrentCalls, 2147483647);
  await write(input, 409);
  await change(user, p, false, p.name, 409);
  const paused = await change(user, { ...p, revision: saved.revision }, false);
  assert.equal((await read()).monthlyCalls, 0);
  for (const revision of [saved.revision, paused.revision])
    await write({ ...input, revision }, 409);
  const restored = await change(user, paused, true, '限额甲改名');
  assert.equal((await read()).monthlyCalls, 0);
  assert.equal((await read()).revision, restored.revision);
  assert.deepEqual(await snapshot(), quiet);
}

async function rejected(a: Headers, route: string, input: object, code: string) {
  const response = await fetch(baseURL + route, {
    method: 'POST',
    headers: {
      ...a,
      'Content-Type': 'application/json',
      'X-Verify-Capability': '1',
      Connection: 'close',
    },
    body: JSON.stringify(input),
  });
  assert.equal(response.status, 429, route);
  assert.deepEqual(details(response.headers), detail);
  const value = await response.json();
  assert.deepEqual(value, {
    requestId: response.headers.get('x-request-id'),
    code,
    retryable: false,
    message: value.message,
  });
  assert(value.requestId);
  assert.match(value.requestId, /^[a-f0-9-]{36}$/);
  assert(!response.headers.has('x-original-request-id'));
  assert.doesNotMatch(value.message, /限额甲|project-|aig[pcs]_|private/);
  return value.requestId;
}

async function cutoff(user: Headers, a: Headers, id: string) {
  const read = () => limits(user, id);
  try {
    admissionFixture('before');
    await saveLimits(user, id, 1, 2);
    const live = open(await ticket(a), a);
    assert.equal(await live.next(), 'ready');
    assert.equal((await read()).month, '2031-01');
    await rejected(a, chat, body(), monthly);
    await blocked(
      'calls',
      () => send(chat, 200, a, body()),
      async () => { admissionFixture('after'); },
    );
    const current = await read();
    assert.equal(current.month, '2031-02');
    assert.equal(current.used, 1);
    assert.equal(current.active, 1);
    const own = await send(usage, 200, a);
    assert.equal(own.month, current.month);
    assert.deepEqual([own.calls, own.active, own.blocked], [1, 0, 0]);
    await saveLimits(user, id, null, 1);
    await rejected(a, chat, body(), concurrent);
    live.socket.terminate();
    await live.closed;
    await waitUntil(async () => !(await read()).active);
    await send(chat, 200, a, body());
    assert.equal((await read()).used, 2);
    const month = (await send('/v1/usage?view=metrics', 200, a));
    assert.deepEqual([month.month, month.calls, month.blocked, month.active], ['2031-02', 2, 1, 0]);
    const previous = await send('/studio/billing?view=metrics&month=2031-01&projectId=' + id, 200, user);
    assert.deepEqual([previous.totals.calls, previous.totals.blocked, previous.totals.metrics.totalMs.samples],
      [1, 1, 1]);
    assert.equal(
      sql(`select count(*) from calls where owner='project:${id}' and
      month<>to_char(started at time zone 'Asia/Shanghai','YYYY-MM')`),
      '0',
    );
    assert.equal(
      sql(`select count(*) from calls where owner='project:${id}' and
      month='2031-01' and status<>'blocked' and ended is not null`),
      '1',
    );
  } finally {
    admissionFixture('reset');
  }
  console.log(
    'PASS Beijing month boundary during lock wait, previous month live occupancy and release',
  );
}

async function receipts(user: Headers, id: string, a: Headers) {
  const read = () => limits(user, id);
  const before = await stats();
  await saveLimits(user, id, null, 1);
  try {
    admissionFixture('rollback');
    await send(chat, 500, a, body());
    assert.equal((await read()).used, 0);
    assert.deepEqual(await stats(), before);
    admissionFixture('commit');
    await send(chat, 200, a, body());
    admissionFixture('settle');
    await send(chat, 200, a, body());
    assert.equal(admissionFixture('reset'), 'reset', '未触发文本结算回执丢失');
    assert.equal((await read()).used, 2);
    const settled = await send('/v1/usage?view=metrics', 200, a);
    assert.equal(settled.month, (await read()).month);
    assert.deepEqual([settled.calls, settled.success, settled.blocked, settled.active], [2, 2, 0, 0]);
    assert.deepEqual(settled.metrics.upstreamCalls, { value: 2, samples: 2 });
    assert.equal((await read()).active, 0);
    assert.equal((await stats())[chat], before[chat] + 2);
    await saveLimits(user, id, 0, 0);
    const quiet = await snapshot();
    admissionFixture('failed');
    await send(images, 500, a, { prompt: 'no-task' });
    assert.deepEqual(await snapshot(), quiet);
    admissionFixture('commit');
    await rejected(a, chat, body(), monthly);
    assert.equal((await send(usage, 200, a)).blocked, 1);
    await saveLimits(user, id, null, 1);
    admissionFixture('settle');
    const task = await send(images, 202, a, { prompt: 'receipt' });
    assert.equal((await job(a, task.jobId)).status, 'succeeded');
    assert.equal(admissionFixture('reset'), 'reset', '未触发图像结算回执丢失');
    assert.equal((await read()).active, 0);
    assert.equal((await stats())[images], before[images] + 1);
  } finally {
    admissionFixture('reset');
  }
  console.log(
    'PASS admission and settlement acknowledgement loss, rollback and failed rejection write',
  );
}

export async function unsettled(user: Headers) {
  const p = await issue(user, await send(path, 201, user, { name: '结算中断' }));
  const a = bearer(p.token);
  await saveLimits(user, p.id, null, 1);
  const before = await stats();
  admissionFixture('unsettled');
  const { requestId } = await send(chat, 500, a, body());
  assert.match(requestId, /^[a-f0-9-]{36}$/);
  const { used, active } = await limits(user, p.id);
  assert.deepEqual([used, active], [1, 1]);
  await rejected(a, chat, body(), concurrent);
  assert.equal((await stats())[chat], before[chat] + 1);
  return { id: p.id, requestId };
}

async function sharedRecording(user: Headers, id: string, a: Headers) {
  const client = sdk(a.Authorization.slice(7));
  const key = client.createTranscriptionKey();
  const same = { ...a, 'X-Transcription-Key': key };
  const form = async (flag: string) => {
    const f = new FormData();
    f.set('file', await file(flag));
    return f;
  };
  const input = await form('WAIT');
  const different = await form('BASE');
  const quiet = await stats();
  let rest!: Promise<any[]>;
  admissionFixture('follower');
  const first = await blocked(
    'calls',
    () => send(long, 429, same, input),
    async () => {
      rest = Promise.all([1, 2, 3].map(() => send(long, 429, same, input)));
      rest.catch(() => {});
      await send(long, 409, same, different);
      await delay(120);
    },
  );
  const requests = [first, ...(await rest)].map((r) => {
    assert.equal(r.code, monthly);
    assert.match(r.requestId, /^[a-f0-9-]{36}$/);
    return r.requestId;
  });
  assert.equal(new Set(requests).size, 4);
  assert.equal(admissionFixture('reset'), 'reset', '未触发跟随请求提交回执丢失');
  assert.equal(
    sql(`select count(*),count(distinct started) from calls where owner='project:${id}'
      and status='blocked' and code='${monthly}' and request in ('${requests.join("','")}')`),
    '4|1',
  );
  for (const request of requests) {
    const item = await send('/studio/billing?view=metrics&id=' + request, 200, user);
    assert.equal(item.logs[0].purpose, 'transcription_job');
    assert.deepEqual(item.totals.blocks, { PROJECT_MONTHLY_LIMIT: 1 });
    assert.deepEqual(item.totals.metrics.upstreamCalls, { value: 0, samples: 1 });
    assert.deepEqual(item.totals.metrics.totalMs, { value: null, samples: 0 });
    assert.equal(item.totals.successRate, null);
  }
  await send(long, 404, same);
  assert.deepEqual(await stats(), quiet);
  const { used } = await saveLimits(user, id, null, 1);
  const accepted = await Promise.all([1, 2, 3].map(() => send(long, 202, same, input)));
  assert.equal(new Set(accepted.map((r) => r.requestId)).size, 1);
  assert.equal((await send(long, 202, same, input)).requestId, accepted[0].requestId);
  await send(long, 409, same, different);
  await waitUntil(
    async () =>
      (await stats())['/v1/audio/transcriptions'] === (quiet['/v1/audio/transcriptions'] ?? 0) + 1,
  );
  await rejected(a, chat, body(), concurrent);
  const cancel = () => client.cancelTranscription(key);
  assert((await Promise.all([cancel(), cancel()])).every((r) => r.data.status === 'cancelled'));
  const after = await limits(user, id);
  assert.deepEqual([after.used, after.active], [used + 1, 0]);
  const live = open(await ticket(a), a);
  assert.equal(await live.next(), 'ready');
  await cancel();
  await rejected(a, chat, body(), concurrent);
  live.socket.terminate();
  await live.closed;
  await waitUntil(async () => !(await limits(user, id)).active);
  console.log(
    'PASS concurrent recording refusals by request, resubmission, replay and late cancel',
  );
}

export async function projectLimits(user: Headers) {
  const create = async () => issue(user, await send(path, 201, user, { name: '限额项目' }));
  const p = await create(),
    q = await create();
  const { id } = p;
  const a = bearer(p.token),
    b = bearer(q.token);
  const client = sdk(p.token);
  const read = () => limits(user, id);
  const set = (month: number | null, active: number | null) => saveLimits(user, id, month, active);
  await controls(user, p, q);
  await cutoff(user, a, id);
  await receipts(user, id, a);
  await setProject(user, id, 'chat_stream', 'project-chat');
  await setProject(user, id, 'speech_stream', 'project-speech');
  await setProject(user, id, 'transcription_job', 'project-file');
  await setProject(user, id, 'realtime_transcript', 'project-live');
  // 原连接并发为 6，传输并发为 5。第六个受理后排队，不能等它也收到首段。
  await set(null, 6);
  const sent = (await stats())[chat];
  const streams = await Promise.all(
    Array.from({ length: 5 }, () => client.chatStream(body('sse-wait'))),
  );
  const control = new AbortController();
  const queued = client.chatStream(body('sse-before'), { signal: control.signal });
  queued.catch(() => {});
  await waitUntil(async () => (await read()).active === 6);
  const full = await read();
  assert.equal(full.active, 6);
  assert.equal((await stats())[chat], sent + 5);
  const busy = await snapshot();
  assert.equal((await send(chat, 429, a, body())).code, 'BUSY');
  assert.deepEqual(await snapshot(), busy);
  await rejected(a, speech, { input: 'sample' }, concurrent);
  control.abort();
  await assert.rejects(queued, { kind: 'cancelled' });
  await waitUntil(async () => (await read()).active === 5);
  for (const stream of streams) stream.cancel();
  await waitUntil(async () => !(await read()).active);
  assert.equal((await read()).used, full.used);
  assert.equal((await stats())[chat], sent + 5);
  const cancelled = await send('/studio/billing?view=metrics&purpose=chat_stream&projectId=' + id, 200, user);
  assert.deepEqual(cancelled.totals.metrics.upstreamCalls, { value: 5, samples: 6 });
  assert.equal(cancelled.totals.metrics.firstTextMs.samples, 5);
  assert.equal(cancelled.totals.metrics.queueMs.samples, 6);
  assert.equal(cancelled.totals.failed, 6);
  const waiting = cancelled.logs.find((row: import('../../packages/contracts/billing.ts').MetricCall) =>
    row.metrics.upstreamCalls === 0);
  assert.equal(waiting.code, 'CANCELLED');
  assert.equal(waiting.metrics.firstTextMs, null);
  assert(waiting.metrics.queueMs > 0 && waiting.metrics.queueMs <= waiting.metrics.totalMs);
  console.log('PASS six occupied, five sent, BUSY before limit, queued and active cancellation');
  await set(null, null);
  await send(chat, 200, { ...a, 'X-Verify-Capability': '1' }, body());
  const verified = await send(view, 200, a);
  const occupied = (await read()).used;
  for (const max of [null, 0]) {
    await set(max, max);
    const quiet = await snapshot();
    await beforeAcceptance(body(), chat, a);
    await beforeAcceptance({ prompt: 'disconnect' }, images, a);
    assert.deepEqual(await snapshot(), quiet);
  }
  const quiet = await snapshot();
  await send(chat, 400, a, { ...body(), projectId: q.id });
  await send(chat, 403, { ...a, 'X-Studio': '1' }, body());
  await send(chat, 403, { ...a, 'X-Project': q.id }, body());
  await send(images, 400, a, { prompt: '' });
  await send(long, 400, a, {});
  await send(chat, 403, {}, body());
  assert.deepEqual(await snapshot(), quiet);
  const original = await client.usage();
  const other = await send(usage, 200, b);
  const idempotencyKey = randomUUID();
  const rejectedIds = [
    await rejected(a, chat, body(), monthly),
    await rejected(a, chat, { ...body(), stream: true }, monthly),
    await rejected(a, speech, { input: 'sample' }, monthly),
    await rejected(a, speech + '/stream', { input: 'sample' }, monthly),
    await rejected(
      { ...a, 'Idempotency-Key': idempotencyKey },
      images,
      { prompt: 'limit' },
      monthly,
    ),
  ];
  await assert.rejects(client.chat(body()), (e) => {
    assert(e instanceof GatewayError && e.kind === 'http');
    assert.equal(e.details.code, monthly);
    assert.equal(e.details.status, 429);
    assert.equal(e.details.requestId, e.details.xRequestId);
    assert.deepEqual(e.details.diagnostic, detail);
    return true;
  });
  const asr = await client.asrTicket({}, { errorDetails: true });
  await assert.rejects(
    client.connectAsr(asr.data, () => assert.fail()),
    (e) => {
      assert(e instanceof GatewayError && e.kind === 'realtime');
      assert.equal(e.details.code, monthly);
      assert.equal(e.details.requestId, asr.xRequestId);
      assert.equal(e.details.closeCode, 1011);
      assert.deepEqual(e.details.diagnostic, detail);
      return true;
    },
  );
  await refuse(asr.data, a);
  for (const kind of [0, 1]) {
    const s = open(await ticket(a, kind), a);
    const [buffer] = await once(s.socket, 'message');
    const error = JSON.parse(buffer.toString());
    assert.equal(error.type, 'error');
    assert.equal(error.code, monthly);
    assert(!('diagnostic' in error));
    assert.equal((await s.closed)[0], 1011);
    rejectedIds.push(error.requestId);
  }
  assert.deepEqual((await client.usage()).data, {
    ...original.data,
    blocked: original.data.blocked + 9,
  });
  assert.deepEqual(await send(usage, 200, b), other);
  assert.deepEqual(await send(view, 200, a), verified);
  assert.deepEqual(await stats(), quiet[0]);
  assert.equal(sql(`select count(*) from jobs where idem='${idempotencyKey}'`), '0');
  for (const request of [...rejectedIds, asr.xRequestId]) {
    const result = await send('/studio/billing?id=' + request, 200, user);
    assert.equal(result.logs.length, 1);
    const [row] = result.logs;
    assert.deepEqual(
      [row.status, row.code, row.job, row.units, row.diagnostic],
      ['blocked', monthly, null, {}, detail],
    );
    assert.deepEqual([result.totals.calls, result.totals.blocked], [0, 1]);
  }
  assert.equal((await read()).used, occupied);
  await sharedRecording(user, id, a);
  const prev = await read();
  await set(prev.used + 1, 1);
  const submissions = await Promise.all(
    [1, 2, 3].map(() => client.generate({ prompt: 'limit' }, { idempotencyKey })),
  );
  const task = submissions[0].data.jobId;
  assert(submissions.every((r) => r.data.jobId === task));
  assert.equal((await job(a, task)).status, 'succeeded');
  assert.equal((await client.generate({ prompt: 'limit' }, { idempotencyKey })).data.jobId, task);
  await send(images, 409, { ...a, 'Idempotency-Key': idempotencyKey }, { prompt: 'different' });
  await rejected(a, chat, body(), monthly);
  await send(chat, 200, b, body());
  assert.equal((await read()).used, prev.used + 1);
  const last = (await read()).used + 1;
  await set(last, null);
  const race = await Promise.all([
    send(chat, [200, 429], a, body()),
    send(speech, [200, 429], a, { input: 'sample' }),
    send(images, [202, 429], a, { prompt: 'last' }),
    send(chat, [200, 429], a, body('vision-delay')),
  ]);
  assert.equal(race.filter((r) => r.code === monthly).length, 3);
  for (const r of race) if (r.jobId) await job(a, r.jobId);
  assert.equal((await read()).used, last);
  await set(null, 1);
  const [talk, caption] = await Promise.all([ticket(a), ticket(a, 2)]);
  const connections = [open(talk, a), open(caption, a)];
  const result = await Promise.all(connections.map((s) => s.next()));
  assert.deepEqual([...result].sort(), ['error', 'ready']);
  assert.equal((await read()).active, 1);
  const current = connections[result.indexOf('ready')];
  await set(0, 0);
  assert.equal((await read()).active, 1);
  await rejected(a, chat, body(), monthly);
  await set(null, 1);
  await rejected(a, chat, body(), concurrent);
  await send(chat, 200, b, body());
  current.socket.terminate();
  await Promise.all(connections.map((s) => s.closed));
  await waitUntil(async () => !(await read()).active);
  await send(chat, 502, a, body('vision-reject'));
  assert.equal((await read()).active, 0);
  const changed = await blocked(
    'calls',
    () => send(chat, 429, a, body()),
    async () => {
      await set(0, null);
    },
  );
  assert.equal(changed.code, monthly);
  const end = await read();
  const row = (await list(user)).find((r) => r.id === id)!;
  let newToken!: string;
  const beforeRevoke = await snapshot();
  await blocked(
    'calls',
    () => send(chat, 403, a, body()),
    async () => {
      newToken = (await issue(user, await revoke(user, row))).token;
    },
  );
  assert.deepEqual(await snapshot(), beforeRevoke);
  await rejected(bearer(newToken), chat, body(), monthly);
  const final = await read();
  assert.equal(final.used, end.used);
  assert.equal(final.monthlyCalls, 0);
  assert.equal(
    sql(`select count(*) from calls where owner='project:${id}' and status='blocked'
    and (ended<>started or units<>'{}' or job is not null or diagnostic->>'upstreamState'<>'not_sent')`),
    '0',
  );
  console.log(
    'PASS project limits, races, preflight cancellation, protocol errors, usage, isolation and token rotation',
  );
  return { id, used: end.used };
}
