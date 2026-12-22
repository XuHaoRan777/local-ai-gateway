import { details, expected, logFor, metricFor, noDetails } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { input, preset } from '../../packages/contracts/index.ts';
import { checkImageOutput } from './image-output.ts';
import { beforeRestart } from './transcription-check.ts';
import { queueTest, verifyBeforeRestart } from './test-batches.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { asyncImageDocument, previousImageConfig } from '../fixtures/image-config.ts';
import {
  buildImageConfig,
  editImage,
  importImageConfig,
  makeDraft,
} from '../../apps/web/src/features/settings/imageConfig.ts';
// The recovery test must only ever restart the QA project for this run.
const project = process.env.COMPOSE_PROJECT_NAME || 'codexu-ai-gateway-qa';
assert.match(project, /^codexu-ai-gateway-qa(?:-[0-9a-f]{12})?$/);
const base = 'http://127.0.0.1:18787/',
  mock = 'http://127.0.0.1:19090/',
  suffix = randomUUID().slice(0, 8);
const original = new Map<string, string>();
const first = new Set<string>();
async function call(
  path: string,
  body?: any,
  space: 'studio' | 'v1' = 'studio',
  idem?: string,
  status?: number,
  method = body ? 'POST' : 'GET',
  verify = false,
) {
  const multi = body instanceof FormData;
  const response = await fetch(base + space + '/' + path, {
    method,
    headers: {
      // 隔离栈的映射端口可能在两次检查间丢弃空闲连接。不要重试已发出的业务请求。
      Connection: 'close',
      ...(space === 'studio' ? { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' } : {}),
      ...(body && !multi ? { 'Content-Type': 'application/json' } : {}),
      ...(verify ? { 'X-Verify-Capability': '1' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: multi ? body : JSON.stringify(body),
  }).catch((cause) => {
    throw new Error(method + ' ' + space + '/' + path, { cause });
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
  const current = response.headers.get('x-request-id')!;
  const request = response.headers.get('x-original-request-id');
  if (response.ok && obj.jobId) {
    assert(request);
    assert.equal(original.get(obj.jobId) ?? request, request);
    original.set(obj.jobId, request);
    if (method === 'POST') {
      noDetails(response.headers);
      if (current === request) {
        assert(!first.has(obj.jobId));
        first.add(obj.jobId);
      }
    } else {
      assert.notEqual(current, request);
      if (obj.error) {
        const log = await logFor(request);
        assert.equal(log.job, obj.jobId);
        assert.deepEqual(details(response.headers), log.diagnostic);
      } else noDetails(response.headers);
    }
  } else {
    assert.equal(request, null);
    if (path.startsWith('jobs/') || path.startsWith('assets/')) noDetails(response.headers);
    if (!response.ok && path === 'assist' && body.text === 'vision-mismatch') {
      assert.equal(obj.code, 'INVALID');
      assert.deepEqual(details(response.headers), expected('selection', 'not_sent'));
    }
    if (!response.ok && path === 'assist' && body.text === 'INVALID_IMAGE_CONFIG') {
      assert.deepEqual(details(response.headers), expected('result', 'received'));
      assert.deepEqual((await logFor(current)).diagnostic, details(response.headers));
    }
  }
  return obj;
}
const cfg = {
  name: 'QA ' + suffix,
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 15,
  parallel: 1,
};
const key = randomUUID();
const setup = (model: object) => ({ model, connection: { ...cfg, key } });
async function saved(alias: string) {
  const row = (await call('settings')).models.find((m: SavedModel) => m.alias === alias);
  assert(row);
  return snapshot(row);
}
async function update(alias: string, patch: object, status = 200) {
  const previous = await saved(alias);
  const connection = { ...previous.connection, ...patch };
  return call(
    'models',
    { model: { ...previous.model, enabled: connection.enabled }, connection, previous },
    undefined,
    undefined,
    status,
    'PUT',
  );
}
const def = {
  name: '测试 ' + suffix,
  alias: 'model-' + suffix,
  upstream: 'fixture',
  enabled: true,
  primary: false,
  protocol: 'OpenAI',
  template: preset('OpenAI'),
  vision: false,
  system: '',
};
const { id } = await call('models', setup(def));
// Even a single enabled image model must be explicitly marked as default.
assert.deepEqual((await call('models', undefined, 'v1')).models, []);
await call('images/generations', { prompt: 'no primary' }, 'v1', undefined, 422);
const previousDefault = await saved(def.alias);
for (const protocol of ['Chat Completions', 'OpenAI'] as const) {
  const template = preset(protocol);
  template.refs = { mode: 'none', path: 'image', max: 0 };
  await call(
    'models',
    setup({ ...def, protocol, template, editPrimary: true }),
    'studio',
    undefined,
    400,
  );
}
await call(
  'models',
  {
    ...previousDefault,
    model: { ...previousDefault.model, primary: true, editPrimary: true },
    previous: previousDefault,
  },
  'studio',
  undefined,
  200,
  'PUT',
);
assert.equal((await call('connect', { alias: def.alias })).status, 405);
const removed = await call('connections/' + id, undefined, undefined, undefined, 400, 'DELETE');
assert.equal(removed.message, '未知类型');
await call('connections', cfg, undefined, undefined, 404);
await update(def.alias, { base: cfg.base + '/replaced' });
assert.equal((await saved(def.alias)).connection.base, cfg.base + '/replaced');
await update(def.alias, { base: cfg.base });
await update(def.alias, { clear: true }, 400);
await update(def.alias, { clear: true, key: randomUUID() }, 400);
await call(
  'preview',
  {
    connection: cfg,
    model: { ...def, template: { ...def.template, headers: { 'X-Secret': 'plain' } } },
  },
  undefined,
  undefined,
  400,
);
assert(!JSON.stringify(await call('preview', { model: def, connection: cfg })).includes(key));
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
await call('models', setup(asyncModel));
const settings = await call('settings');
assert(!('connections' in settings));
assert(!JSON.stringify(settings).includes(key) && !('tokens' in settings));
assert(!JSON.stringify(await call('models', undefined, 'v1')).includes('headers'));
const form = new FormData();
form.append('file', await (await fetch(mock + 'image')).blob(), 'a.png');
const { assetId } = await call('assets', form, 'v1', undefined, 201);
const stats = async () => (await (await fetch(mock + 'stats')).json()) as any;
const before = (await stats())['/v1/images/edits'] || 0;
const request = {
  prompt: 'edit',
  referenceAssetIds: [assetId, assetId.toUpperCase()],
  operation: 'edit',
};
const create = (data: any, space: 'studio' | 'v1' = 'studio', idem?: string) =>
  call(space === 'v1' ? 'images/edits' : 'images/generations', data, space, idem, 202);
const jobs = await Promise.all(Array.from({ length: 10 }, () => create(request, 'v1', 'one')));
assert.equal(new Set(jobs.map((x) => x.jobId)).size, 1);
await call('images/edits', { ...request, prompt: 'other' }, 'v1', 'one', 409);
await call('images/generations', { prompt: 'edit' }, 'v1', 'one', 409);
await call('images/generations', request, 'v1', undefined, 400);
await call('images/generations', { ...request, model: def.alias }, 'studio', 'two', 404);
for (const model of [def.alias, asyncModel.alias])
  await call('images/edits', { ...request, model }, 'v1', undefined, 400);
await call('images/edits', { ...request, url: 'http://mock' }, 'v1', undefined, 400);
await call('jobs/' + jobs[0].jobId, undefined, 'studio', undefined, 404);
await call('assets/' + assetId + '/content', undefined, 'studio', undefined, 404);
async function poll(id: string, space: 'studio' | 'v1' = 'studio', status = 'succeeded') {
  for (let i = 0; i < 120; i++) {
    const job = await call('jobs/' + id, undefined, space);
    if (job.status === status) return job;
    if (job.status === 'failed' || job.status === 'needs_review') throw new Error(job.error);
    await wait(250);
  }
  throw new Error('timeout ' + status);
}
const edit = await poll(jobs[0].jobId, 'v1');
assert(first.has(edit.jobId));
await call('jobs/' + edit.jobId + '?view=output', undefined, 'studio', undefined, 404);
assert.equal(edit.params.model, def.alias);
assert.deepEqual(edit.params.referenceAssetIds, request.referenceAssetIds);
// The previous public generation route hashed this schema, including its field order.
const legacy = input.omit({ model: true }).parse(request);
assert.equal(
  sql("select hash from jobs where idem='one' and owner<>'studio'"),
  createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),
);
await update(def.alias, { enabled: false });
await call('images/edits', request, 'v1', undefined, 422);
await call('images/generations', {prompt:'disabled',output:{}}, 'v1', undefined, 422, 'POST', true);
assert.equal((await create(request, 'v1', 'one')).jobId, edit.jobId);
await update(def.alias, { enabled: true });
assert.equal((await stats())['/v1/images/edits'], before + 1);
assert((await call('assets/' + edit.results[0] + '/content', undefined, 'v1')).byteLength > 16);
console.log('PASS external multipart, isolation, idempotency, download');
const gen = (prompt: string, extra = {}) => create({ model: def.alias, prompt, ...extra });
for (const prompt of ['partial', 'partial-with-warning']) {
  for (const options of [{}, { output: {} }]) {
    const { jobId } = await call('images/generations', { prompt, count: 2, ...options }, 'v1', undefined, 202);
    const job = await poll(jobId, 'v1');
    const view = await call('jobs/' + jobId + '?view=output', undefined, 'v1');
    const log = await logFor(jobId);
    assert.equal(job.results.length, 1);
    assert.deepEqual(view.results, job.results);
    assert(job.error && view.error && log.status === 'succeeded');
    assert.deepEqual(log.diagnostic, expected('result', 'received'));
    assert(!JSON.stringify([job, view, log]).includes('private-upstream'));
  }
}
for (const [prompt, state] of [['envelope-denied', 'rejected'], ['envelope-queued', 'possible']] as const) {
  for (const options of [{}, { output: {} }]) {
    const { jobId } = await call('images/generations', { prompt, ...options }, 'v1', undefined, 202);
    await poll(jobId, 'v1', 'needs_review');
    await call('jobs/' + jobId + '?view=output', undefined, 'v1');
    assert.deepEqual((await logFor(jobId)).diagnostic, expected('upstream', state));
  }
}
const denied = await gen('envelope-denied', { model: asyncModel.alias });
await poll(denied.jobId, 'studio', 'needs_review');
assert.deepEqual((await logFor(denied.jobId)).diagnostic, expected('upstream', 'rejected'));
const oldPath = sql(`select path from assets where id='${assetId}'`);
assert.match(oldPath, /^[a-zA-Z0-9./_-]+$/);
try {
  sql(`update assets set path='original/qa-missing' where id='${assetId}'`);
  const missing = await create(request, 'v1');
  await poll(missing.jobId, 'v1', 'failed');
  const unsent = await metricFor(missing.jobId);
  assert.equal(unsent.purpose, 'image_edit');
  assert.equal(unsent.metrics.upstreamCalls, 0);
  assert.equal(unsent.metrics.inputImages, 0);
  assert.equal(unsent.metrics.imageGenerationMs, null);
  assert.deepEqual((await logFor(missing.jobId)).diagnostic, expected('gateway', 'not_sent'));
  assert.equal((await stats())['/v1/images/edits'], before + 1);
} finally {
  sql(`update assets set path='${oldPath}' where id='${assetId}'`);
}
for (const [prompt, stage] of [['submit-408','upstream'], ['submit-503','upstream'],
    ['poll-503','polling'], ['poll-403','polling']] as const) {
  const count = await stats();
  const { jobId } = await gen(prompt, { model: asyncModel.alias });
  const job = await poll(jobId, 'studio', prompt === 'poll-403' ? 'failed' : 'needs_review');
  const log = await logFor(jobId);
  assert.deepEqual(log.diagnostic, expected(stage, 'possible'));
  const { metrics, purpose } = await metricFor(jobId);
  assert.equal(purpose, 'image_generate');
  assert.equal(metrics.upstreamCalls, 1);
  assert.equal(metrics.polls, stage === 'polling' ? prompt === 'poll-503' ? 2 : 1 : 0);
  assert.equal(metrics.imageGenerationMs, null);
  assert.deepEqual(await logFor(log.id), log);
  assert.equal(log.request, original.get(jobId));
  assert(!/private-upstream|signature=hidden/.test(JSON.stringify([job,log])));
  const after = await stats();
  assert.equal(after['/async'], (count['/async'] ?? 0) + 1);
  // 已知任务号的查询沿用一次传输重读，明确拒绝不重读。两者均不重提推理。
  if (stage === 'polling') assert.equal(after['/poll/' + prompt], prompt === 'poll-503' ? 2 : 1);
}
console.log('PASS image diagnostics: pre-send, 408, submit vs poll 503, rejected poll, scoped IDs');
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
      model: {
        ...combined.model,
        template: { ...combined.model.template, fixed: { test: newKey } },
      },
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
  const credentialCounts = () => sql('select count(*),count(secret) from connections');
  const beforeConflict = credentialCounts();
  await call(
    url,
    { ...combined, model: { ...combined.model, alias: def.alias } },
    undefined,
    undefined,
    409,
  );
  assert.equal(credentialCounts(), beforeConflict);
  assert.deepEqual((await call('settings')).models, settings.models);
  const created = await call(url, combined);
  const head = await call('connect', { id: created.id, alias: draft.alias });
  assert.equal(head.status, 405);
  await call('connect', { id, alias: draft.alias }, undefined, undefined, 404);
  assert.deepEqual(await stats(), prev);
  const original = await saved(draft.alias);
  const changed = { ...original, previous: original };
  await call(url, original, undefined, undefined, 409, 'PUT');
  await call(url, changed, undefined, undefined, 200, 'PUT');
  const stale = { ...changed, model: { ...changed.model, name: '未保存的模型名称' } };
  for (const patch of [{ enabled: false }, { parallel: 5 }, { auth: 'x-api-key' }]) {
    await update(draft.alias, patch);
    await call(url, stale, undefined, undefined, 409, 'PUT');
    const current = await saved(draft.alias);
    assert.deepEqual(current.connection, { ...original.connection, ...patch });
    assert.equal(current.model.name, original.model.name);
    await update(draft.alias, original.connection);
  }
  await call(url, stale, undefined, undefined, 200, 'PUT');
  await call(url, changed, undefined, undefined, 409, 'PUT');
  await call(
    url,
    { ...original, previous: await saved(draft.alias) },
    undefined,
    undefined,
    200,
    'PUT',
  );
  await update(draft.alias, { base: cfg.base + '/different' });
  assert.equal((await saved(draft.alias)).connection.base, cfg.base + '/different');
  await update(draft.alias, { base: original.connection.base });
  const after = await call('settings');
  assert.equal(after.models.length, settings.models.length + 1);
  assert(!JSON.stringify(after).includes(newKey));
  // Simulate the exact old broken state without opening or saving the model again.
  assert.match(created.id, /^[0-9a-f-]{36}$/);
  sql(`update connections set cfg=jsonb_set(cfg,'{auth}','"custom"') where id='${created.id}'`);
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
  await update(draft.alias, { timeout: 1 });
  const delayed = await createdJob('delayed-auth', 'failed');
  assert.match(delayed.error, /401.*认证失败/);
  assert(!delayed.error.includes('should-not-escape'));
  await update(draft.alias, { timeout: original.connection.timeout });
  assert.equal(
    (await stats())['/v1/images/generations'],
    (prev['/v1/images/generations'] || 0) + 4,
  );
  const sibling = 'other-' + suffix;
  await call('models', setup({ ...def, alias: sibling }));
  shareEndpoint(draft.alias, sibling);
  const untouched = await saved(sibling);
  const old = await saved(draft.alias);
  const detached = await update(draft.alias, { timeout: 17 });
  assert.notEqual(detached.id, created.id);
  assert.deepEqual(await saved(sibling), untouched);
  await call(url, { ...old, previous: old }, undefined, undefined, 409, 'PUT');
  await createdJob('legacy-image', 'succeeded');
  await poll((await gen('shared-key', { model: sibling })).jobId);
  await update(sibling, { enabled: false, clear: true });
  await update(sibling, { enabled: true }, 400);
  await update(sibling, { enabled: true, key: randomUUID() });
  await call('models/' + sibling, undefined, undefined, undefined, 200, 'DELETE');
  assert.equal(sql(`select count(*) from connections where id='${created.id}'`), '0');
  await createdJob('legacy-image', 'succeeded');
  console.log(
    'PASS legacy image wire request, atomic rollback, shared and stale edit protection, filtered 401/503 and delayed 401',
  );
}
{
  const alias = 'anonymous-' + suffix;
  const { id } = await call('models', {
    connection: { ...cfg, auth: 'custom', key: randomUUID() },
    model: {
      ...def,
      alias,
      template: {
        ...def.template,
        route: '/anonymous-image',
        headers: { 'X-Access': '{{apiKey}}' },
      },
    },
  });
  assert.match(id, /^[0-9a-f-]{36}$/);
  await update(alias, { auth: 'none' });
  const previous = await saved(alias);
  const draft = editImage(previous.connection, previous.model);
  draft.name = '只改名称';
  const renamed = buildImageConfig(draft, previous.connection);
  await call('image-models', { ...renamed, previous }, undefined, undefined, 200, 'PUT');
  const anonymous = await saved(alias);
  assert.equal(anonymous.connection.auth, 'none');
  assert.equal(sql(`select count(secret) from connections where id='${id}'`), '1');
  const refused = await update(alias, { auth: 'custom', key: '  ' }, 400);
  assert.match(refused.message, /重新填写密钥/);
  assert.deepEqual(await saved(alias), anonymous);
  await poll((await gen('anonymous', { model: alias })).jobId);

  // Only the previous snapshot uses a synthetic host. No request is made to it.
  sql(
    `update connections set cfg=jsonb_set(cfg,'{base}','"https://old.invalid"') where id='${id}'`,
  );
  await update(alias, { base: cfg.base });
  const outside = await saved(alias);
  assert.equal(outside.connection.auth, 'none');
  assert.equal(outside.connection.base, cfg.base);
  const replacement = randomUUID();
  const next = editImage(outside.connection, outside.model);
  next.headers = [{ label: 'Authorization', value: 'Bearer {{apiKey}}' }];
  next.url = cfg.base + '/v1/images/generations';
  const renewed = buildImageConfig(next, outside.connection, [], true);
  await call(
    'models',
    { ...renewed, connection: { ...renewed.connection, key: replacement }, previous: outside },
    undefined,
    undefined,
    200,
    'PUT',
  );
  const active = await saved(alias);
  assert.equal(active.connection.auth, 'bearer');
  assert(!JSON.stringify(active).includes(replacement));
  sql(
    `update connections set cfg=jsonb_set(cfg,'{base}','"https://old.invalid/prefix"') where id='${id}'`,
  );
  await update(alias, { base: cfg.base, key: '' });
  assert.equal((await saved(alias)).connection.base, cfg.base);
  await poll((await gen('renewed', { model: alias })).jobId);
  await call('models/' + alias, undefined, undefined, undefined, 200, 'DELETE');
  console.log(
    'PASS no orphan credentials on conflict, anonymous edit sends no stored key, active credentials survive site and path changes',
  );
}
// The API already used this key. The workspace must get its own independent task.
const j = await poll(
  (await create({ model: def.alias, prompt: 'multi', count: 2 }, 'studio', 'one')).jobId,
);
assert.notEqual(j.jobId, edit.jobId);
assert.notEqual(original.get(j.jobId), original.get(edit.jobId));
await call('jobs/' + j.jobId + '?view=output', undefined, 'v1', undefined, 404);
assert.equal(j.results.length, 2);
assert.equal(j.usage.input, 0);
await call('jobs/' + j.jobId, undefined, 'v1', undefined, 404);
await call('assets/' + j.results[0] + '/content', undefined, 'v1', undefined, 404);
const samples = async () => (await call('models?view=verification', undefined, 'v1')).verification;
const beforeForeign = [await samples(), await stats(), await call('usage', undefined, 'v1')];
await call('images/edits', { ...request, referenceAssetIds: [j.results[0]] }, 'v1', undefined, 404, 'POST', true);
assert.deepEqual([await samples(), await stats(), await call('usage', undefined, 'v1')], beforeForeign);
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
await call('models', setup(gem));
assert.equal(
  (await poll((await gen('inline', { model: gem.alias, referenceAssetIds: j.results })).jobId))
    .usage.total,
  10,
);
{
  const alias = 'text-only-' + suffix;
  const protocol = 'Chat Completions';
  await call('models', setup({ ...def, alias, protocol, template: preset(protocol) }));
  const image = Buffer.from(await (await fetch(mock + 'image')).arrayBuffer()).toString('base64');
  const snapshot = async () => [await stats(), sql('select count(*) from calls')];
  const prior = await snapshot();
  await call('assist', { alias, mode: '自由识图', text: 'vision-mismatch',
    images: ['data:image/png;base64,' + image] }, 'studio', undefined, 400);
  assert.deepEqual(await snapshot(), prior);
  await call('models/' + alias, undefined, undefined, undefined, 200, 'DELETE');
}
for (const protocol of ['Chat Completions', 'Anthropic Messages'] as const) {
  const alias = (protocol === 'Chat Completions' ? 'chat-' : 'anth-') + suffix;
  await call(
    'models',
    setup({ ...def, alias, protocol, template: preset(protocol), vision: true }),
  );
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
  const draft = { alias, text: 'example', mode: '配置草稿' };
  const example =
    'Authorization: Bearer  <token>\nAuthorization: Bearer\tsk-xxx\n' +
    'API_KEY = "sk-your-api-key"\ndata:image/png;base64,iVBORw0KGgo...';
  assert((await call('assist', { ...draft, text: example })).template);
  const jsonDraft = await call('assist', { ...draft, text: 'JSON_HEADER_EXAMPLE' });
  assert.deepEqual(jsonDraft.template.headers, {});
  const noError = await call('assist', { ...draft, text: 'NO_ERROR_SAMPLE data[].b64_json' });
  assert(!('error' in noError.template));
  assert.deepEqual(noError.template.images, ['data[].b64_json']);
  const partial = await call('assist', {...draft, text: 'PARTIAL_DRAFT'});
  assert.equal(partial.template.fields.prompt,'prompt');
  assert.equal(partial.template.poll.id,'task.id');
  assert.equal(partial.template.poll.route,'');
  assert.deepEqual(partial.template.images,[]);
  assert.match(partial.notice,/错误路径/);
  const incomplete = { ...def, alias: 'incomplete-' + suffix, template:partial.template };
  for (const endpoint of ['image-models/preview', 'image-models'])
    await call(endpoint,setup(incomplete),'studio',undefined,400);
  assert(!(await call('settings')).models.some((m: SavedModel) => m.alias === incomplete.alias));
  const copiedPage = [
    'COPIED_DOC_SAMPLE',
    'POST http://mock:9090/v1/images/edits multipart/form-data',
    'Authorization: Bearer sk-your-api-key-actual',
    'Cookie: session="private-session"; other=private-cookie',
    '{"Cookie":"private-value","prompt":"保留提示词"}',
    'password: "two private-words"',
    'API Key: private-label',
    'API_KEY = "private-example"',
    'https://example.invalid/img?signature=private-signature',
    '{"b64_json":"data:image/png;base64,' + img + '"}',
    '{"b64_json":"' + img + '"}',
    '个人中心 ' + key,
    '响应路径 data[].b64_json',
  ].join('\n');
  assert((await call('assist', { ...draft, text: copiedPage })).template);
  const result = await call('assist', { ...draft, text: asyncImageDocument });
  assert.equal(result.base, cfg.base);
  assert.equal(result.upstream, 'gpt-image-2');
  const t = result.template;
  assert.equal(t.max, 8);
  assert.equal(t.refs.max, 0);
  assert.match(result.notice, /公网/);
  assert.equal(t.poll.route, '/v1/tasks/{{taskId}}');
  assert.deepEqual(t.images, ['result_data[].url']);
  const required = await call(
    'assist',
    { ...draft, text: asyncImageDocument + '\nREQUIRED_LINK_SAMPLE' },
    'studio',
    undefined,
    400,
  );
  assert.match(required.message, /公网参考图链接/);
  const inline = await call('assist', {
    ...draft,
    text: asyncImageDocument + '\nLOCAL_INLINE_SAMPLE',
  });
  assert.equal(inline.template.refs.max, 8);
  assert.equal(inline.template.refs.path, 'image_urls[]');
  assert.equal(inline.template.refs.mode, 'inline');
  if (protocol === 'Chat Completions') {
    const d = makeDraft(
      'configurable-http',
      inline.base + inline.template.route,
      inline.upstream,
      inline.template,
    );
    d.alias = 'async-draft-' + suffix;
    const payload = buildImageConfig(d);
    const preview = await call('image-models/preview', payload);
    assert.equal(preview.length, 3);
    assert.equal(preview[0].body.resolution, '1K');
    assert(!('image_urls' in preview[0].body));
    assert.equal(preview[1].url, preview[0].url);
    assert.deepEqual(preview[1].body.image_urls, ['data:image/png;base64,[图片]']);
    assert.equal(preview[2].url, cfg.base + '/v1/tasks/TASK_ID');
    await call('image-models', { ...payload, connection: { ...payload.connection, key } });
    const task = await gen('async-draft', {
      model: d.alias,
      count: 2,
      aspectRatio: '16:9',
      resolution: '4K',
    });
    const job = await poll(task.jobId);
    assert.equal(job.results.length, 2);
    const editTask = await gen('async-inline', {
      model: d.alias,
      count: 2,
      aspectRatio: '16:9',
      resolution: '4K',
      referenceAssetIds: job.results,
    });
    assert.equal((await poll(editTask.jobId)).results.length, 2);
    await call('models/' + d.alias, undefined, undefined, undefined, 200, 'DELETE');
    console.log(
      'PASS copied async document, text POST, two local Data URLs, authenticated GET and two result_data URLs',
    );
  }
  const beforeDraft = await stats();
  await call('assist', { alias, text: key, mode: '优化提示词' }, 'studio', undefined, 400);
  await call('assist', { alias, text: copiedPage, mode: '测试' }, 'studio', undefined, 400);
  for (const invalid of [
    { alias: def.alias },
    { alias: 'missing' },
    { images: [img] },
    { text: '  ' },
  ])
    await call('assist', { ...draft, ...invalid }, 'studio', undefined, 400);
  await update(alias, { enabled: false });
  await call('assist', draft, 'studio', undefined, 400);
  await update(alias, { enabled: true });
  assert.deepEqual(await stats(), beforeDraft);
  for (const text of [
    'INVALID_IMAGE_CONFIG',
    'SECRET_IMAGE_CONFIG',
    'PARTIAL_DRAFT SECRET_IMAGE_CONFIG',
    'PARTIAL_DRAFT FORBIDDEN_HEADER',
    'GET_WITH_FILE',
    'FORBIDDEN_HEADER',
    'DOCS_IMAGE_EXAMPLE', // Returned site is absent from this document.
  ]) {
    const error = await call('assist', { ...draft, text }, 'studio', undefined, 400);
    assert(!JSON.stringify(error).includes(key));
  }
}
console.log('PASS multi, partial, reuse, failure, disconnect, Gemini, text, vision and config');
const resumed = await checkImageOutput(edit.jobId, assetId, def.alias, asyncModel.template.poll);
await update(def.alias, { timeout: 1 });
await poll((await gen('slow')).jobId, undefined, 'needs_review');
await update(def.alias, { timeout: cfg.timeout });
const marked = (prompt: string) => call('images/generations', {prompt}, 'v1', prompt, 202, 'POST', true);
const generation = async () => (await samples()).find((s: any) => s.operation === 'image_generate');
await poll((await marked('before-restart')).jobId, 'v1');
const verified = await generation();
assert.equal(verified.status, 'verified');
await verifyBeforeRestart(def.alias);
const verifyReset = await beforeRestart();
const num = (await stats())['/async'] || 0;
const asyncJob = await gen('async', { model: asyncModel.alias });
await poll(asyncJob.jobId, undefined, 'running');
const slow = await gen('slow');
await poll(slow.jobId, undefined, 'submitting');
await update(def.alias, { timeout: 23 }, 409);
await call('models/' + def.alias, undefined, undefined, undefined, 409, 'DELETE');
const queued = await marked('after');
const afterTestRestart = await queueTest(def.alias);
const queuedOutput = await call('images/generations', { prompt: 'queue-output', output: {} }, 'v1', 'q-output', 202, 'POST', true);
assert.deepEqual(await generation(), verified);
assert.equal((await call('jobs/'+queued.jobId,undefined,'v1')).status,'queued');
async function restartQa() {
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
      if ((await fetch(base + 'health')).ok) return;
    } catch {}
    await wait(500);
  }
  assert.fail('QA 网关重启超时');
}
await restartQa();
await verifyReset();
await afterTestRestart();
await resumed(queuedOutput.jobId);
await poll(slow.jobId, undefined, 'needs_review');
await poll(queued.jobId,'v1');
assert.equal((await marked('after')).jobId, queued.jobId);
assert.deepEqual(await generation(),{operation:'image_generate',status:'unverified',conditions:{}});
await poll(asyncJob.jobId);
const polling = (await metricFor(asyncJob.jobId)).metrics;
assert.deepEqual([polling.upstreamCalls, polling.polls, polling.imageGenerationMs, polling.outputImages], [1, null, null, 1]);
assert.equal((await stats())['/async'], num + 1);
for (const [job, status] of [
  [slow, 'interrupted'],
  [queued, 'succeeded'],
  [asyncJob, 'succeeded'],
] as const) {
  const report = await call('billing?id=' + job.jobId);
  assert.equal(report.logs.length, 1);
  assert.equal(report.logs[0].status, status);
  assert.equal(report.logs[0].request, original.get(job.jobId));
  assert.deepEqual(report.logs[0].diagnostic, status === 'interrupted' ? expected('gateway', 'possible') : null);
}
assert((await call('assets/' + j.results[0] + '/content')).byteLength);
console.log('PASS timeout, interrupted submission, queued and polling recovery, decryption');

// 第一次在已确认结果后下载中断，第二次在续查响应到达前中断。
{
  const before = (await stats())['/async'];
  const { jobId } = await gen('resume-twice', { model: asyncModel.alias, count: 2 });
  const observed = async (key: string, count: number) => {
    for (let i = 0; i < 80; i++) {
      if ((await stats())[key] === count) return;
      await wait(100);
    }
    assert.fail(key);
  };
  await observed('twiceDownloads', 1);
  // 模拟厂商开始下载与网关确认快照提交是两个独立事件。
  let initial = (await metricFor(jobId)).metrics;
  for (let i = 0; i < 50 && (initial.polls === null || initial.imageGenerationMs === null); i++) {
    await wait(50);
    initial = (await metricFor(jobId)).metrics;
  }
  assert.equal(initial.polls, 1);
  assert.notEqual(initial.imageGenerationMs, null);
  await restartQa();
  await observed('/poll/twice', 2);
  assert.equal((await metricFor(jobId)).metrics.polls, null);
  await restartQa();
  const completed = await poll(jobId);
  assert.equal(completed.results.length, 2);
  const { metrics, request } = await metricFor(jobId);
  assert.equal(request, original.get(jobId));
  assert.equal(metrics.imageGenerationMs, initial.imageGenerationMs);
  assert.deepEqual([metrics.upstreamCalls, metrics.polls, metrics.downloads, metrics.outputImages], [1, null, null, 2]);
  const actual = await stats();
  assert.deepEqual([actual['/async'] - before, actual['/poll/twice'], actual.twiceDownloads], [1, 3, 2]);
  console.log('PASS double restart: one submission, uncertain reads and preserved generation time');
}

async function checkDocumentImport() {
  const path = 'image-models/document';
  const url = cfg.base + '/docs/image';
  const before = await stats();
  await call(path, { url }, 'v1', undefined, 404);
  const studio = { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' };
  for (const headers of [
    { 'Sec-Fetch-Site': 'same-origin' },
    { 'X-Studio': '1' },
    { ...studio, Origin: 'https://example.invalid' },
    { ...studio, Authorization: 'obsolete' },
  ] as Record<string, string>[]) {
    const response = await fetch(base + 'studio/' + path, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    assert.equal(response.status, 403);
  }
  const read = (url: string, status = 200) => call(path, { url }, 'studio', undefined, status);
  for (const link of [
    'http://127.0.0.1/docs/image',
    'https://192.168.1.1/docs/image',
    'file:///docs/image',
    'http://user@mock:9090/docs/image',
    url + '?token=test',
    url + '?leaf=example&t%6Fken=test#section',
    url + '?api_key=abc',
    url + '?Signature=example',
    url + '?refresh_token=example',
    url + '?id%5Ftoken=example',
    url + '#id_token=example',
    url + '#/generations?refresh%5Ftoken=example',
    url + '?X-Goog-Signature=example',
    url + '?leaf=' + key.replaceAll('-', '%2D'),
    url + '/' + key.replaceAll('-', '%2D'),
  ]) {
    const error = await read(link, 400);
    assert(!JSON.stringify(error).includes(key));
  }
  await call(path, { url, headers: {} }, 'studio', undefined, 400);
  assert.deepEqual(await stats(), before);
  const content = await read(url);
  const query = '?leaf=c%3A1793871933171&title=Image API';
  assert.deepEqual(await read('  ' + url + query + '#response  '), content);
  assert.deepEqual(await read(url + '#fragment'), content);
  const requests = await stats();
  assert.equal(requests['/docs/image?leaf=c%3A1793871933171&title=Image%20API'], 1);
  assert.equal(requests['/docs/image'], (before['/docs/image'] ?? 0) + 2);
  for (const fragment of ['', '#/generations']) {
    const rendered = await read(cfg.base + '/docs/dynamic?item=example' + fragment);
    assert(rendered.text.includes(('POST /images/new model example ' + fragment).trim()));
    assert.match(rendered.text, /Authorization: Bearer \{\{apiKey\}\}/);
    assert.doesNotMatch(rendered.text, /Loading|<API Key>/);
  }
  const loaded = await stats();
  assert.equal(loaded['/docs/analytics'], undefined);
  assert.equal(loaded['/docs/followed'], undefined);
  assert.equal(loaded['/docs/unsafe'], undefined);
  assert.equal(loaded['/docs/dynamic?item=example'], 2);
  assert.equal(loaded['/docs/spec?item=example'], 2);
  assert.deepEqual(content, {
    text:
      'DOCS_IMAGE_EXAMPLE\nPOST http://mock:9090/v1/images/generations\n{"prompt":"清晨"}\nimages: data[].b64_json\n' +
      'Authorization: Bearer {{apiKey}}\nAPI_KEY = "{{apiKey}}"\nBearer {{apiKey}}）\n{"b64_json":"[Base64 图片示例]"}',
  });
  for (const ext of ['md', 'txt'])
    assert.equal((await read(cfg.base + '/docs/' + ext)).text, '## POST');
  assert.equal(JSON.parse((await read(cfg.base + '/docs/json')).text).method, 'POST');
  for (const name of ['empty', 'long', 'secret', 'invalid'])
    await read(cfg.base + '/docs/' + name, 400);
  await read(cfg.base + '/image', 400);
  await read(cfg.base + '/docs/large', 502);
  await read(cfg.base + '/docs/redirect', 502);
  const after = await stats();
  assert.equal(after['/docs/followed'], undefined);
  for (const k of Object.keys(after))
    if (!k.startsWith('/docs/')) assert.equal(after[k], before[k]);
  console.log(
    'PASS studio-only credential-free document import, text extraction, limits and no automatic calls',
  );
}
await checkDocumentImport();
