import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { preset } from '../../packages/contracts/index.ts';
import { previousImageConfig } from '../fixtures/image-config.ts';
import {
  buildImageConfig,
  importImageConfig,
} from '../../apps/web/src/features/settings/imageConfig.ts';
// The recovery test must only ever restart the QA project for this run.
const project = process.env.COMPOSE_PROJECT_NAME || 'codexu-ai-gateway-qa';
assert.match(project, /^codexu-ai-gateway-qa(?:-[0-9a-f]{12})?$/);
const base = 'http://127.0.0.1:18787/',
  mock = 'http://127.0.0.1:19090/',
  suffix = randomUUID().slice(0, 8);
async function call(
  path: string,
  body?: any,
  token?: string,
  idem?: string,
  status?: number,
  method = body ? 'POST' : 'GET',
) {
  const multi = body instanceof FormData;
  const response = await fetch(base + (token === undefined ? 'studio/' : 'v1/') + path, {
    method,
    headers: {
      ...(token === undefined
        ? { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' }
        : token
          ? { Authorization: 'Bearer ' + token }
          : {}),
      ...(body && !multi ? { 'Content-Type': 'application/json' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: multi ? body : JSON.stringify(body),
  });
  if (response.ok && path.endsWith('/content')) {
    assert.equal(response.headers.get('content-type'), 'image/png');
    return response.arrayBuffer();
  }
  const obj = (await response.json()) as any;
  assert(
    status ? response.status === status : response.ok,
    path + ' ' + response.status + ' ' + (obj.message || ''),
  );
  return obj;
}
const cfg = {
  name: 'QA ' + suffix,
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 15,
  parallel: 2,
};
const key = randomUUID();
const { id } = await call('connections', { ...cfg, key });
assert.equal((await call('connect', { id })).status, 401);
const def = {
  name: '测试 ' + suffix,
  alias: 'model-' + suffix,
  connection: id,
  upstream: 'fixture',
  enabled: true,
  primary: false,
  protocol: 'OpenAI',
  template: preset('OpenAI'),
  vision: false,
  system: '',
};
await call('models', def);
await call('connections/' + id, undefined, undefined, undefined, 409, 'DELETE');
await call('connections', { ...cfg, id, base: 'http://mock:9090/replaced' }, undefined, undefined, 400);
await call(
  'preview',
  { ...def, template: { ...def.template, headers: { 'X-Secret': 'plain' } } },
  undefined,
  undefined,
  400,
);
assert(!JSON.stringify(await call('preview', def)).includes(key));
const asyncModel = {
  ...def,
  alias: 'async-' + suffix,
  template: {
    ...def.template,
    route: '/async',
    poll: {
      method: 'GET',
      route: '/poll/{{taskId}}',
      status: 'status',
      id: 'id',
      done: 'done',
      failed: 'failed',
      interval: 400,
      timeout: 60,
    },
  },
};
await call('models', asyncModel);
const a = await call('tokens', { name: 'A' }),
  b = await call('tokens', { name: 'B' });
const settings = await call('settings');
assert(!JSON.stringify(settings).includes(key) && !JSON.stringify(settings).includes(a.secret));
assert(!JSON.stringify(await call('models', undefined, a.secret)).includes('headers'));
await call('models', undefined, '', undefined, 401);
assert.equal(
  (
    await fetch(base + 'studio/settings', {
      headers: { Authorization: 'Bearer ' + a.secret, 'X-Studio': '1' },
    })
  ).status,
  403,
);
assert.equal(
  (await fetch(base + 'studio/settings', { headers: { Origin: 'http://other', 'X-Studio': '1' } }))
    .status,
  403,
);
const form = new FormData();
form.append('file', await (await fetch(mock + 'image')).blob(), 'a.png');
const { assetId } = await call('assets', form, a.secret, undefined, 201);
const stats = async () => (await (await fetch(mock + 'stats')).json()) as any;
const before = (await stats())['/v1/images/edits'] || 0;
const request = {
  model: def.alias,
  prompt: 'edit',
  referenceAssetIds: [assetId, assetId],
  operation: 'edit',
};
const create = (data: any, token?: string, idem?: string) =>
  call('images/generations', data, token, idem, 202);
const jobs = await Promise.all(Array.from({ length: 10 }, () => create(request, a.secret, 'one')));
assert.equal(new Set(jobs.map((x) => x.jobId)).size, 1);
await call('images/generations', { ...request, prompt: 'other' }, a.secret, 'one', 409);
await call('images/generations', request, b.secret, 'two', 404);
await call('images/generations', { ...request, url: 'http://mock' }, a.secret, undefined, 400);
await call('jobs/' + jobs[0].jobId, undefined, b.secret, undefined, 404);
await call('assets/' + assetId + '/content', undefined, b.secret, undefined, 404);
async function poll(id: string, token?: string, status = 'succeeded') {
  for (let i = 0; i < 120; i++) {
    const job = await call('jobs/' + id, undefined, token);
    if (job.status === status) return job;
    if (job.status === 'failed' || job.status === 'needs_review') throw new Error(job.error);
    await wait(250);
  }
  throw new Error('timeout ' + status);
}
const edit = await poll(jobs[0].jobId, a.secret);
assert.equal((await stats())['/v1/images/edits'], before + 1);
assert((await call('assets/' + edit.results[0] + '/content', undefined, a.secret)).byteLength > 16);
console.log('PASS external multipart, isolation, idempotency, download');
const gen = (prompt: string, extra = {}) => create({ model: def.alias, prompt, ...extra });
{
  const draft = importImageConfig(JSON.stringify(previousImageConfig));
  draft.alias = 'combined-' + suffix;
  draft.url = cfg.base + '/v1/images/generations';
  const payload = buildImageConfig(draft);
  const url = 'image-models';
  const newKey = randomUUID();
  const combined = { ...payload, connection: { ...payload.connection, key: newKey } };
  const prev = await stats();
  const [plan] = await call(url + '/preview', payload);
  assert.equal(plan.url, draft.url);
  assert.equal(plan.headers.Authorization, '••••••••');
  assert.equal(plan.body.model, draft.upstream);
  assert.deepEqual(await stats(), prev);
  await call(url, payload, undefined, undefined, 400);
  await call(
    url,
    {
      ...combined,
      model: { ...combined.model, template: { ...combined.model.template, fixed: { test: newKey } } },
    },
    undefined,
    undefined,
    400,
  );
  await call(
    url,
    { ...combined, connection: { ...combined.connection, base: 'https://outside.invalid' } },
    undefined,
    undefined,
    400,
  );
  await call(
    url,
    { ...combined, model: { ...combined.model, alias: def.alias } },
    undefined,
    undefined,
    409,
  );
  assert.deepEqual((await call('settings')).connections, settings.connections);
  const created = await call(url, combined);
  const head = await call('connect', { id: created.id, alias: draft.alias });
  assert.equal(head.status, 405);
  await call('connect', { id, alias: draft.alias }, undefined, undefined, 404);
  assert.deepEqual(await stats(), prev);
  const original = { ...payload.connection, id: created.id };
  const originalModel = { ...payload.model, connection: created.id };
  const changed = {
    ...payload,
    connection: original,
    previous: { connection: original, model: originalModel },
  };
  await call(url, { ...payload, connection: original }, undefined, undefined, 409, 'PUT');
  await call(url, changed, undefined, undefined, 200, 'PUT');
  const renamed = { ...changed.connection, name: '独立厂商 ' + suffix };
  await call('connections', renamed);
  await call(url, changed, undefined, undefined, 409, 'PUT');
  changed.connection = renamed;
  changed.previous.connection = renamed;
  await call(url + '/preview', changed);
  await call(url, changed, undefined, undefined, 200, 'PUT');
  const stale = { ...changed, model: { ...changed.model, name: '未保存的模型名称' } };
  for (const patch of [{ enabled: false }, { parallel: 5 }, { auth: 'x-api-key' }]) {
    await call('connections', { ...renamed, ...patch });
    await call(url, stale, undefined, undefined, 409, 'PUT');
    const settings = await call('settings');
    const saved = settings.connections.find((c: { id: string }) => c.id === created.id);
    assert.deepEqual(saved, { ...renamed, ...patch, mask: '••••••••' });
    assert.equal(
      settings.models.find((m: { alias: string }) => m.alias === draft.alias).name,
      originalModel.name,
    );
  }
  await call('connections', renamed);
  await call('models', { ...originalModel, enabled: false }, undefined, undefined, 200, 'PUT');
  await call(url, stale, undefined, undefined, 409, 'PUT');
  assert.equal(
    (await call('settings')).models.find((m: { alias: string }) => m.alias === draft.alias).enabled,
    false,
  );
  await call('models', originalModel, undefined, undefined, 200, 'PUT');
  await call(
    url,
    { ...changed, connection: { ...changed.connection, base: cfg.base + '/different' } },
    undefined,
    undefined,
    400,
    'PUT',
  );
  const after = await call('settings');
  assert.equal(after.connections.find((c: { id: string }) => c.id === created.id).name, renamed.name);
  assert.equal(after.connections.length, settings.connections.length + 1);
  assert.equal(after.models.length, settings.models.length + 1);
  assert(!JSON.stringify(after).includes(newKey));
  const createdJob = async (prompt: string, status: string) =>
    poll((await gen(prompt, { model: draft.alias })).jobId, undefined, status);
  const rendered = await createdJob('legacy-image', 'succeeded');
  assert.equal(rendered.results.length, 1);
  assert.equal(rendered.usage.total, 12);
  const auth = await createdJob('bad-auth', 'failed');
  const channel = await createdJob('no-channel', 'needs_review');
  assert.match(auth.error, /401.*认证失败/);
  assert.match(channel.error, /503.*无可用渠道/);
  assert(!JSON.stringify([auth, channel]).includes('should-not-escape'));
  await call('connections', { ...renamed, timeout: 1 });
  const delayed = await createdJob('delayed-auth', 'failed');
  assert.match(delayed.error, /401.*认证失败/);
  assert(!delayed.error.includes('should-not-escape'));
  await call('connections', renamed);
  assert.equal((await stats())['/v1/images/generations'], (prev['/v1/images/generations'] || 0) + 4);
  await call('models', { ...def, alias: 'other-' + suffix, connection: created.id });
  await call(url, changed, undefined, undefined, 409, 'PUT');
  console.log(
    'PASS legacy image wire request, atomic rollback, shared and stale edit protection, filtered 401/503 and delayed 401',
  );
}
const j = await poll((await gen('multi', { count: 2 })).jobId);
assert.equal(j.results.length, 2);
assert.equal(j.usage.input, 0);
const ref = await gen('reuse', { referenceAssetIds: [j.results[0]] });
assert.equal(
  (await call('assets/' + j.results[0], undefined, undefined, undefined, 200, 'DELETE')).retained,
  true,
);
await poll(ref.jobId);
assert((await call('assets/' + j.results[0] + '/content')).byteLength);
assert.match((await poll((await gen('partial', { count: 2 })).jobId)).error, /缺少/);
await poll((await gen('reject')).jobId, undefined, 'failed');
await poll((await gen('disconnect')).jobId, undefined, 'needs_review');
const gem = { ...def, alias: 'gem-' + suffix, protocol: 'Gemini', template: preset('Gemini') };
await call('models', gem);
assert.equal(
  (await poll((await gen('inline', { model: gem.alias, referenceAssetIds: j.results })).jobId)).usage
    .total,
  10,
);
for (const protocol of ['Chat Completions', 'Anthropic Messages'] as const) {
  const alias = (protocol === 'Chat Completions' ? 'chat-' : 'anth-') + suffix;
  await call('models', { ...def, alias, protocol, template: preset(protocol), vision: true });
  const img = Buffer.from(await (await fetch(mock + 'image')).arrayBuffer()).toString('base64');
  assert(
    (
      await call('assist', {
        alias,
        text: 'scene',
        mode: '自由识图',
        images: ['data:image/png;base64,' + img],
      })
    ).text,
  );
  assert((await call('assist', { alias, text: 'example', mode: '配置草稿' })).template);
  await call('assist', { alias, text: key, mode: '配置草稿' }, undefined, undefined, 400);
}
console.log('PASS multi, partial, reuse, failure, disconnect, Gemini, text, vision and config');
const token = settings.tokens.find((x: any) => x.name === 'A');
await call('tokens', { id: token.id, enabled: false });
await call('models', undefined, a.secret, undefined, 401);
await call('tokens/' + token.id, undefined, undefined, undefined, 200, 'DELETE');
await call('models', undefined, a.secret, undefined, 401);
await call('connections', { ...cfg, id, timeout: 1 });
await poll((await gen('slow')).jobId, undefined, 'needs_review');
await call('connections', { ...cfg, id });
const num = (await stats())['/async'] || 0;
const asyncJob = await gen('async', { model: asyncModel.alias });
await poll(asyncJob.jobId, undefined, 'running');
const slow = await gen('slow');
await poll(slow.jobId, undefined, 'submitting');
const queued = await gen('after');
execFileSync('docker', [
  'compose',
  '-p',
  project,
  '-f',
  'tests/compose.yaml',
  'restart',
  '-t',
  '0',
  'app',
]);
for (let i = 0; i < 40; i++) {
  try {
    if ((await fetch(base + 'health')).ok) break;
  } catch {}
  await wait(500);
}
await poll(slow.jobId, undefined, 'needs_review');
await poll(queued.jobId);
await poll(asyncJob.jobId);
assert.equal((await stats())['/async'], num + 1);
for (const [job, status] of [
  [slow, 'interrupted'],
  [queued, 'succeeded'],
  [asyncJob, 'succeeded'],
] as const) {
  const report = await call('billing?id=' + job.jobId);
  assert.equal(report.logs.length, 1);
  assert.equal(report.logs[0].status, status);
}
assert((await call('assets/' + j.results[0] + '/content')).byteLength);
console.log('PASS revocation, timeout, interrupted submission, queued and polling recovery, decryption');
