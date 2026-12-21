import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { request as http } from 'node:http';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import type {
  Check,
  TestBatch,
  TestCatalog,
  TestCase,
  TestExecution,
} from '../../packages/contracts/capability-tests.ts';
import { baseURL, stats, studio } from './public-helpers.ts';
import { logFor } from './diagnostics.ts';
import { sql } from './legacy-fixture.ts';

export const path = '/studio/capability-tests';
const origin = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
export const preview = (): Promise<TestCatalog> => studio('capability-tests', undefined, 'GET');
export function pick(data: TestCatalog, id: Check, alias?: string) {
  const entry = data.cases.find(
    (c) =>
      c.caseId === id &&
      (alias ? c.selection === 'model' && c.alias === alias : c.selection === 'purpose'),
  );
  assert(entry?.targetRef, [id, alias, entry?.reason].join(' '));
  return entry;
}
export function manifest(
  data: TestCatalog,
  selected: TestCase[],
  maxCalls = selected.length,
  bytes?: Buffer,
) {
  return {
    confirmationRef: data.confirmationRef,
    maxCalls,
    items: selected.map(({ caseId, targetRef }) => ({
      caseId,
      targetRef,
      recording: bytes
        ? { format: 'wav', digest: createHash('sha256').update(bytes).digest('hex') }
        : undefined,
    })),
  };
}
export async function send(
  url: string,
  method: string,
  data?: object,
  headers: Record<string, string> = origin,
) {
  // 已停止的批次可在读文件前返回 409。把短样本完整编码后一次写入，
  // 避免 Connection: close 的拒绝响应和 undici 异步写下一段争用连接。
  const form = data instanceof FormData ? new Response(data) : undefined;
  const type = form?.headers.get('content-type') ?? 'application/json';
  const res = await fetch(baseURL + url, {
    method,
    headers: {
      ...headers,
      Connection: 'close',
      ...(data && { 'Content-Type': type }),
    },
    body: form ? await form.arrayBuffer() : JSON.stringify(data),
  }).catch((cause) => {
    const stage = url.includes('/items/') ? 'execute ' + url.split('/').at(-1) : 'batch';
    throw new Error(`QA 18787 ${method} ${stage} ${form ? 'multipart' : 'json'}`, { cause });
  });
  assert(!res.headers.has('x-original-request-id'));
  return {
    status: res.status,
    result: await res.json(),
    request: res.headers.get('x-request-id')!,
  };
}
export async function make(data: TestCatalog, selected: TestCase[], max?: number, bytes?: Buffer) {
  const { status, result } = await send(path, 'POST', manifest(data, selected, max, bytes));
  assert.equal(status, 201, result.code);
  const url = path + '/' + result.batchId;
  const read = async (): Promise<TestBatch> => (await send(url, 'GET')).result;
  const stop = async (): Promise<TestBatch> => (await send(url, 'DELETE')).result;
  const run = (index = 0, body: object = {}, ref = selected[index]?.targetRef ?? 'invalid') =>
    send(url + '/items/' + index, 'POST', body, { ...origin, 'X-Studio-Target': ref });
  const start = async (index = 0, body?: object) => {
    const { status, result, request } = await run(index, body);
    assert.equal(status, 200, result.code);
    const state: TestExecution = result;
    assert.equal(state.items[index].requestId, request);
    return state;
  };
  const end = async (index = 0, expected = 'passed') => {
    for (let i = 0; i < 160; i++) {
      const item = (await read()).items[index];
      if (!['ticket', 'queued', 'running'].includes(item.status)) {
        assert.equal(
          item.status,
          expected,
          [item.caseId, item.status, item.code, item.result].join(' '),
        );
        assert.equal(item.source, 'mock');
        assert(item.checkedAt && typeof item.durationMs === 'number');
        assert.equal(item.calls, 1);
        const log = await logFor(item.requestId!);
        assert.equal(log.alias, item.alias);
        assert.notEqual(log.status, 'active');
        return item;
      }
      await wait(50);
    }
    assert.fail('测试项没有终结');
  };
  return { url, start, run, stop, end, read, initial: result as TestBatch };
}
export const quiet = async () => [
  await stats(),
  sql('select count(*) from calls'),
  sql('select count(*) from jobs'),
];
export async function access(alias: string) {
  const before = await quiet();
  const data = await preview();
  await preview();
  const selected = [pick(data, 'chat', alias), pick(data, 'vision', alias)];
  const input = manifest(data, selected, 1);
  assert.equal((await send(path, 'POST', manifest(await preview(), selected, 1))).status, 409);
  for (const maxCalls of [0, -1, 1.5, 3, 33, '2', null]) {
    assert.equal((await send(path, 'POST', { ...input, maxCalls })).status, 400);
  }
  for (const bad of [
    { owner: 'local' },
    { status: 'passed' },
    { source: 'mock' },
    { project: randomUUID() },
    { items: [input.items[0], input.items[0]] },
    { items: [{ ...input.items[0], targetRef: undefined }] },
    { items: [{ ...input.items[0], sample: 'other' }] },
    { items: [{ ...input.items[0], conditions: 'other' }] },
  ])
    assert.equal((await send(path, 'POST', { ...input, ...bad })).status, 400);
  assert.equal(
    (await send(path, 'POST', { ...input, items: [{ ...input.items[0], caseId: 'vision' }] }))
      .status,
    409,
  );
  const results = await Promise.all([send(path, 'POST', input), send(path, 'POST', input)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const id = results.find((r) => r.status === 201)!.result.batchId;
  const url = path + '/' + id,
    exec = url + '/items/0';
  assert.equal(
    (await send(path, 'POST', { ...input, maxCalls: 2, items: input.items.toReversed() })).status,
    409,
  );
  const initial = (await send(url, 'GET')).result;
  for (const [method, endpoint] of [
    ['GET', path],
    ['POST', path],
    ['GET', url],
    ['DELETE', url],
    ['POST', exec],
  ]) {
    const body = method === 'POST' ? (endpoint === path ? input : {}) : undefined;
    const request = http(baseURL + endpoint, {
      method,
      headers: { ...origin, Host: 'not-local.invalid' },
    });
    const response = once(request, 'response');
    request.end();
    const [res] = await response;
    assert.equal(res.statusCode, 403);
    res.resume();
    for (const headers of [
      { 'X-Studio': '1' },
      { 'Sec-Fetch-Site': 'same-origin' },
      { ...origin, Origin: 'http://localhost:18787' },
      { ...origin, Authorization: 'obsolete' },
      { ...origin, 'Sec-Fetch-Site': 'cross-site' },
    ] as Record<string, string>[]) {
      const denied = await send(endpoint, method, body, headers);
      assert.equal(denied.status, 403);
      assert(!JSON.stringify(denied.result).includes(alias));
    }
    for (const name of [
      'X-Verify-Capability',
      'X-Transcription-Key',
      'X-Owner',
      'X-Source',
      'X-Result',
    ]) {
      const denied = await send(endpoint, method, body, { ...origin, [name]: '1' });
      assert.equal(denied.status, 400);
    }
    assert.equal((await send(endpoint.replace('/studio/', '/v1/'), method, body)).status, 404);
    assert.equal((await send(endpoint + '?owner=local', method, body)).status, 400);
  }
  for (const ref of [
    '',
    randomUUID(),
    selected[1].targetRef!,
    [selected[0].targetRef, selected[0].targetRef].join(', '),
  ])
    assert.equal((await send(exec, 'POST', {}, { ...origin, 'X-Studio-Target': ref })).status, 409);
  assert.equal((await send(exec, 'POST', {})).status, 409);
  assert.equal(
    (
      await send(
        url + '/items/1',
        'POST',
        {},
        { ...origin, 'X-Studio-Target': selected[1].targetRef! },
      )
    ).status,
    409,
  );
  assert.equal((await send(path + '/' + randomUUID(), 'GET')).status, 404);
  assert.deepEqual((await send(url, 'GET')).result, initial);
  for (const field of [
    'assetId',
    'referenceAssetIds',
    'jobId',
    'model',
    'owner',
    'path',
    'url',
    'key',
    'template',
    'result',
    'source',
    'verification',
  ]) {
    const data = await preview();
    const b = await make(data, [pick(data, 'vision', alias)]);
    const rejected = await b.run(0, { [field]: randomUUID() });
    assert.equal(rejected.status, 400);
    assert.equal((await b.read()).items[0].status, 'blocked');
    assert.equal((await b.read()).items[0].requestId, undefined);
  }
  assert.deepEqual(await quiet(), before);
  const run = () =>
    send(exec, 'POST', {}, { ...origin, 'X-Studio-Target': selected[0].targetRef! });
  assert.deepEqual(
    (await Promise.all([run(), run(), run()])).map((r) => r.status).sort(),
    [200, 409, 409],
  );
  const completed: TestBatch = (await send(url, 'GET')).result;
  assert.equal(completed.reservedCalls, 1);
  assert.deepEqual(
    completed.items.map((i) => i.status),
    ['passed', 'skipped'],
  );
  assert.equal((await run()).status, 409);
  assert.equal(
    (
      await send(
        url + '/items/1',
        'POST',
        {},
        { ...origin, 'X-Studio-Target': selected[1].targetRef! },
      )
    ).status,
    409,
  );
  assert.equal(Number(sql('select count(*) from calls')), Number(before[1]) + 1);
  console.log('PASS studio test guards, strict inputs, zero-call preview and atomic confirmations');
}

export async function verifyBeforeRestart(alias: string) {
  const data = await preview();
  const done = await make(data, [pick(data, 'image_generate', alias)]);
  await done.start();
  await done.end();
  assert.equal(pick(await preview(), 'image_generate', alias).latest[0].status, 'passed');
}

export async function queueTest(alias: string) {
  const data = await preview();
  const batch = await make(data, [
    pick(data, 'image_generate', alias),
    pick(data, 'image_edit', alias),
  ]);
  const state = await batch.start();
  const id = state.items[0].requestId!;
  assert.equal(state.items[0].status, 'queued');
  assert.equal(state.reservedCalls, 1);
  assert.equal((await batch.run(1)).status, 409);
  assert.equal((await batch.stop()).items[1].status, 'skipped');
  const job = (await logFor(id)).job;
  assert.equal(sql(`select status from jobs where id='${job}'`), 'queued');
  return async () => {
    assert.equal((await send(batch.url, 'GET')).status, 404);
    const reset = await preview();
    assert.equal(pick(reset, 'image_generate', alias).latest[0].status, 'unverified');
    for (let i = 0; i < 100 && (await logFor(id)).status === 'active'; i++) await wait(100);
    assert.equal((await logFor(id)).status, 'succeeded');
    assert.equal((await send('/v1/jobs/' + job, 'GET')).status, 404);
    assert.equal((await send(path + '/' + job, 'GET')).status, 404);
  };
}
