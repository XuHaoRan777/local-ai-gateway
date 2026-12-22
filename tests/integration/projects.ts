import { designSpaces } from './design-spaces.ts';
import { billing, denyMetrics, enhanced, metrics, parallelUsage } from './usage-metrics.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { preset } from '../../packages/contracts/index.ts';
import { asrModel, asrProtocol, type Protocol } from '../../packages/contracts/catalog.ts';
import { omni38 } from '../../packages/contracts/qwen-omni.ts';
import type { Project } from '../../packages/contracts/projects.ts';
import { createGateway } from '../../packages/sdk/index.ts';
import {
  snapshot as savedModel,
  type SavedModel,
} from '../../apps/web/src/features/settings/modelConfig.ts';
import { bind } from './purposes.ts';
import {
  competingWrites,
  formIdentity,
  interruptedAsr,
  lateSample,
  legacy,
  localSample,
} from './project-boundaries.ts';
import { projectDesktop } from '../e2e/projects.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  standard,
  studio,
  stats,
  images,
  chat,
  speech,
  view,
  sessions,
} from './public-helpers.ts';
import {
  accessPath,
  admin,
  bearer,
  blocked,
  change,
  code,
  duplicates,
  expire,
  forbiddenPublic,
  forbiddenStudio,
  issue,
  list,
  page,
  pair,
  path,
  restart,
  revoke,
  send,
  snapshot,
  type Headers,
} from './project-fixture.ts';
import { projectLive, studioLive, open, refuse, ticket, examples } from './project-live.ts';
import {
  accepted,
  delayedUpload,
  resources,
  image,
  job,
  body,
  sdk,
} from './project-resources.ts';
import { waitUntil } from './vision.ts';
import { defaultsPath, setProject, projectRoutes, deniedSettings, globalRoles } from './project-defaults.ts';
import { limits, projectLimits, saveLimits, unsettled } from './project-limits.ts';

function config(
  alias: string,
  protocol: Protocol,
  upstream = alias,
  voices?: string[],
  primary = true,
) {
  return {
    connection: {
      ...standard,
      key: randomUUID(),
      parallel: protocol === 'OpenAI' ? 1 : 6,
    },
    model: {
      alias,
      name: alias,
      protocol,
      upstream,
      primary,
      enabled: true,
      vision: protocol === 'Chat Completions',
      system: '',
      template: preset(protocol),
      voices,
      ...(protocol === 'OpenAI' && { editPrimary: primary }),
    },
  };
}

// 沿用本轮 QA 栈。上一组测试会保留任务、用途指定项及进程内样本。
await restart();
await bind('transcription_job');
const usage = '/v1/usage';
const local = createGateway(baseURL);
const initial = await send(accessPath, 200, page);
assert.equal(initial.isolated, false);
sql('delete from project_access');
try {
  await send(usage, 403);
  await send('/studio/settings', 403, page);
} finally {
  sql('insert into project_access default values');
}
const routeImage = config('route-image', 'OpenAI', 'route-image', undefined, false);
routeImage.model.template.refs.max = 1;
routeImage.model.template.output = {
  generate: { outputFormat: 'output_format', combinations: [{ outputFormat: 'png' }] },
};
for (const cfg of [
  config('project-chat', 'Chat Completions', 'gpt-6.3-astra'),
  config('project-image', 'OpenAI'),
  config('project-speech', 'OpenAI Speech', 'speech', ['custom-secret', 'nova', 'alloy']),
  config('project-none', 'OpenAI Speech', 'none', ['private-only'], false),
  config('project-live', 'Qwen Omni Realtime', omni38, ['custom-secret', 'Theo Calm']),
  config('project-asr', asrProtocol, asrModel),
  config('project-file', 'OpenAI Transcription', 'gpt-transcribe'),
  config('route-chat', 'Chat Completions', 'gpt-6.3-astra', undefined, false),
  config('route-json', 'Responses', 'gpt-6.3-astra', undefined, false),
  routeImage,
  config('route-stream', 'OpenAI Speech', 'speech', ['nova'], false),
  config('route-align', 'Qwen TTS', 'qwen-audio-3.1-tts-plus', ['xunanchuan_v3.1'], false),
  config('route-basic', 'OpenAI Transcription', 'basic', undefined, false),
  config('route-file', 'OpenAI Transcription', 'whisper-1', undefined, false),
  config('route-live', 'Qwen Omni Realtime', omni38, ['Theo Calm'], false),
  config('route-asr', asrProtocol, asrModel, undefined, false),
])
  await studio('models', cfg);
const gallery = await send('/studio/images/generations', 202, page, {
  model: 'project-image',
  prompt: '隔离图库验证',
});
await waitUntil(
  async () => (await send('/studio/jobs/' + gallery.jobId, 200, page)).status === 'succeeded',
);
const localId = (await local.upload(await image())).data.assetId;
const localHistory = await localSample();
const localStats = (await local.usage()).data;
const localEnhanced = (await local.usageMetrics()).data;
const checkLegacy = legacy();
const unavailable = await ticket({});
sql('delete from project_access');
try {
  await refuse(unavailable);
} finally {
  sql('insert into project_access default values');
}
await send(path, 403, page);
await deniedSettings(randomUUID(), page);
await send(usage, 403, admin('invalid'));
await send(usage, 403, bearer('legacy'));
const sharedTicket = await ticket({});
await refuse(sharedTicket, bearer('old'));
await refuse(sharedTicket, admin('old'));
const enable = code('enable');
const staleEnable = code('enable');
await pair('enable', 'wrong', page, 403);
await pair('unlock', enable, page, 403);
await pair('enable', enable, { ...page, Origin: 'null' }, 403);
await pair('enable', enable, { ...page, 'Sec-Fetch-Site': 'cross-site' }, 403);
const win = await Promise.all([1, 2].map(() => pair('enable', enable, page, [200, 403])));
assert.equal(win.filter((x) => x.session).length, 1);
const first = admin(win.find((x) => x.session).session);
await pair('enable', enable, page, 403);
await refuse(sharedTicket);
const oldUnlock = code('unlock');
const oldDisable = code('disable');
await pair('disable', oldDisable, page, 403);
await pair('unlock', oldDisable, page, 403);
const draft = await send(path, 201, first, { name: '切换前' });
const old = await issue(first, draft);
const oldBearer = bearer(old.token);
const unused = await ticket(oldBearer);
const running = open(await ticket(oldBearer), oldBearer);
assert.equal(await running.next(), 'ready');
await pair('disable', code('disable'), first);
await running.closed;
await refuse(unused, oldBearer);
await send(usage, 403, oldBearer);
await send(path, 403, first);
await pair('enable', staleEnable, page, 403);
assert.deepEqual((await local.usage()).data, localStats);
console.log(
  'PASS shared, missing mode, one-time exchange, wrong action, origin, independent disable and mode switch',
);
await projectDesktop();
await pair('unlock', oldUnlock, page, 403);
let user = admin((await pair('unlock')).session);
await pair('disable', oldDisable, user, 403);
await send(path, 403, first);
const previous = (await list(user)).find((p) => p.id === old.id)!;
assert(previous.hasToken && !previous.enabled);
await send(usage, 403, oldBearer);
const restored = await change(user, previous, true);
await send(usage, 200, oldBearer);
await refuse(unused, oldBearer);
await revoke(user, restored);
for (const name of ['', '  ', 'x\nq', 'z'.repeat(81), 0]) await send(path, 400, user, { name });
const create = (): Promise<Project> => send(path, 201, user, { name: '同名' });
let p = await create();
const q = await create();
assert.notEqual(p.id, q.id);
await change(user, { ...p, id: randomUUID() }, false, p.name, 404);
await change(user, { ...p, revision: q.revision }, true, '覆盖', 409);
const race = await Promise.all([1, 2].map(() => issue(user, p, [201, 409])));
assert.equal(race.filter((x) => x.token).length, 1);
const token = race.find((x) => x.token).token;
const a = bearer(token);
const b = bearer((await issue(user, q)).token);
const stale = p;
p = (await list(user)).find((x) => x.id === p.id)!;
assert(p.hasToken && !('token' in p) && !('token_digest' in p));
await issue(user, p, 409);
await revoke(user, stale, 409);
await change(user, stale, false, 'stale', 409);
const rename = async () => {
  p = await change(user, p, true, '甲 · 新名');
};
const pause = async () => {
  p = await change(user, p, false);
};
const restore = async () => {
  p = await change(user, p, true);
};
const cycle = async () => {
  await pause();
  await restore();
};
await checkLegacy(user, p, a);
assert.equal((await send(usage, 200, a)).calls, 0);
await competingWrites(user);
await formIdentity(a, token);
const quiet = await snapshot();
await forbiddenPublic({});
await forbiddenPublic(user);
await forbiddenStudio(page);
await forbiddenStudio({ ...page, ...a });
await duplicates(usage, 'Authorization', a.Authorization);
await duplicates(path, 'X-Studio-Session', user['X-Studio-Session'], page);
await pair('unlock', code('unlock'), { ...page, ...a }, 403);
await send(path, 403, { ...user, ...a });
for (const headers of [
  bearer(token + '!'),
  bearer('legacy'),
  bearer('aigp_' + 'A'.repeat(43)),
  { Authorization: token },
  { ...a, ...user },
  { ...a, 'X-Project-Id': q.id },
  { ...a, 'X-Owner': 'studio' },
  { ...a, 'X-Studio-Target': 'fake' },
])
  await send(usage, 403, headers);
await send(usage + '?token=invalid', 403, a);
await send(chat, 403, a, { ...body(), token });
await send(chat, 403, a, JSON.stringify(token));
await send(chat, 403, a, [token]);
await send(chat, 400, a, JSON.stringify('x'.repeat(128 * 1024)));
await send(sessions, 400, a, { model: 'project-live' });
await send(sessions, 403, { ...a, 'X-Studio-Target': 'x' }, {});
await pause();
await issue(user, p, 409);
await forbiddenPublic(a);
await restore();
assert.deepEqual(await snapshot(), quiet);
console.log(
  'PASS project revisions, concurrent issue, forged credentials, all HTTP routes and pause/restore',
);
await catalogs(a, b);
await parallelUsage(user);
const persistedLimits = await projectLimits(user);
async function primary(alias: string) {
  const { models } = await send('/studio/settings', 200, user);
  const prev = savedModel(models.find((m: SavedModel) => m.alias === alias));
  await send(
    '/studio/models',
    200,
    user,
    {
      ...prev,
      previous: prev,
      model: { ...prev.model, primary: true },
    },
    'PUT',
  );
}
await primary('project-none');
const disabled = await send('/v1/models?view=speech', 200, a);
assert(disabled.operations.every((op: { status: string }) => op.status !== 'callable'));
assert(!JSON.stringify(disabled).includes('private-only'));
const noVoice = await snapshot();
await send(speech, 422, a, { input: 'no-voice' });
await send(speech + '/stream', 422, a, { input: 'no-voice' });
assert.deepEqual(await snapshot(), noVoice);
assert(JSON.stringify(await send('/studio/voices', 200, user)).includes('private-only'));
await primary('project-speech');
await projectRoutes(user, p.id, q.id, a, b, primary, pause, restore);
await setProject(user, p.id, 'image_edit', 'route-image');
await setProject(user, p.id, 'chat', 'project-chat');
await setProject(user, p.id, 'vision', 'route-chat');
await setProject(user, p.id, 'image_detect', 'route-chat');
await setProject(user, p.id, 'transcription_job', 'project-file');
const scoped = await resources(a, b, user, token, localId, async (same) => {
  await setProject(user, p.id, 'image_edit', same ? 'project-image' : 'route-image');
  await setProject(user, p.id, 'vision', same ? 'project-chat' : 'route-chat');
  await setProject(user, p.id, 'image_detect', same ? 'project-chat' : 'route-chat');
});
await setProject(user, p.id, 'image_edit', null);
await setProject(user, p.id, 'vision');
await setProject(user, p.id, 'image_detect');
await studioLive(user, a);
await projectLive(a, b, user, rename, pause, restore);
await waitUntil(async () => !(await send(usage, 200, a)).active);
const before = await snapshot();
await delayedUpload(a, cycle);
const preflight = await ticket(a);
await blocked('calls', () => open(preflight, a).closed, cycle);
const second = admin((await pair('unlock')).session);
await blocked(
  'models',
  () => send('/studio/models', 403, second, config('blocked-model', 'OpenAI')),
  () => send(accessPath, 200, second, undefined, 'DELETE'),
);
assert.equal(sql("select count(*) from models where alias='blocked-model'"), '0');
assert.deepEqual(await snapshot(), before);
console.log(
  'PASS studio target, capability confirmation, live tickets, crossed identities, invalidation during upload, SQL and handshake',
);
examples(token, Buffer.alloc(6400, 9));
const r = await send('/studio/billing?id=' + scoped.request, 200, user);
assert.equal(r.logs.length, 1);
assert.equal(
  (await send('/studio/billing?source=chat&id=' + scoped.request, 200, user)).logs.length,
  0,
);
await denyMetrics(user, second, a, b, p.id, scoped.request);
const other = await send(usage, 200, b);
assert.deepEqual(await send(usage + '?owner=' + p.id + '&id=' + scoped.request, 200, b), other);
const revokedTicket = await ticket(a);
const checkClosed = await interruptedAsr(token);
const key3 = await accepted(a, token, async () => {
  p = await revoke(user, p);
});
await checkClosed();
await refuse(revokedTicket, a);
const newToken = (await issue(user, p)).token;
await revoke(user, p, 409);
p = (await list(user)).find((row) => row.id === p.id)!;
const next = sdk(newToken);
const renewed = bearer(newToken);
assert.equal((await next.purposes()).data.purposes[0].projectMode, 'assign');
await waitUntil(async () => (await next.getTranscription(key3)).data.status === 'succeeded');
assert.equal((await next.getTranscription(scoped.key2)).data.status, 'succeeded');
assert.equal((await next.edit(scoped.input, { idempotencyKey: scoped.key })).data.jobId, scoped.id);
assert((await next.content(scoped.own)).data.byteLength);
const after = await snapshot();
await send(enhanced, 403, a);
await waitUntil(async () => !(await next.usageMetrics()).data.active);
const original = await metrics(user, '&projectId=' + p.id);
assert.deepEqual((await next.usageMetrics()).data, { ...original.totals, month: original.month });
assert.equal((await metrics(user, '&id=' + scoped.request)).logs[0].projectId, p.id);
await forbiddenPublic(a);
await refuse(revokedTicket, renewed);
assert.deepEqual(await snapshot(), after);
assert.deepEqual(await send(usage, 200, b), other);
console.log(
  'PASS accepted streams, synthesis, transcription, detection, project accounting, live disconnect and token replacement',
);
user = await lateSample(user, renewed, b, localHistory);
p = (await list(user)).find((row) => row.id === p.id)!;
await restore();
await globalRoles(user, p.id, renewed, primary);
console.log(
  'PASS same-name legacy owner, concurrent revoke, rotation and mode switch during admission, late verification and SDK forced close',
);
const polling = config('project-poll', 'OpenAI');
polling.model.template.route = '/async';
polling.model.template.poll = {
  method: 'GET',
  route: '/poll/{{taskId}}',
  status: 'status',
  id: 'id',
  done: 'done',
  failed: 'failed',
  interval: 400,
  timeout: 60,
};
await send('/studio/models', 200, user, polling);
assert.equal((await next.edit(scoped.input, { idempotencyKey: scoped.key })).data.jobId, scoped.id);
const interrupted = await unsettled(user);
const expired = code('unlock');
const expires = await ticket(renewed);
expire();
await send(billing + '&group=project&id=' + scoped.request, 403, user);
await send(path, 403, user);
await deniedSettings(p.id, user);
await pair('unlock', expired, page, 403);
await refuse(expires, renewed);
await restart(); // 恢复真实时钟，图像轮询会使用数据库的受理时间计算截止点。
user = admin((await pair('unlock')).session);
const recovered = await limits(user, interrupted.id);
assert.deepEqual([recovered.used, recovered.active], [1, 0]);
assert.equal(
  sql(`select status,code from calls where owner='project:${interrupted.id}' and request='${interrupted.requestId}'`),
  'interrupted|RESTART',
);
console.log('PASS unconfirmed settlement keeps its slot until restart interrupts the original call');
const preRestart = code('unlock');
const prior = await stats();
const pollJob = await send(images, 202, renewed, { prompt: 'async', output: {} });
await waitUntil(
  async () => (await send('/v1/jobs/' + pollJob.jobId, 200, renewed)).status === 'running',
);
await primary('project-image');
const slow = await send(images, 202, renewed, { prompt: 'slow' });
await waitUntil(
  async () =>
    (await send('/v1/jobs/' + slow.jobId, 200, renewed)).status === 'submitting' &&
    (await stats())[images] === (prior[images] ?? 0) + 1,
);
const queued = await send(images, 202, renewed, { prompt: 'after-restart' });
const inFlight = await saveLimits(user, p.id, null, 0);
assert(inFlight.active >= 2);
p = { ...p, revision: inFlight.revision };
await setProject(user, p.id, 'image_generate', null);
p = await change(user, p, false);
await restart();
await send(path, 403, user);
await pair('unlock', preRestart, page, 403);
await send(usage, 403, renewed);
await send(enhanced, 403, renewed);
user = admin((await pair('unlock')).session);
assert.equal((await metrics(user, '&id=' + scoped.request)).logs[0].projectId, p.id);
await restore();
await send(enhanced, 403, a);
await send(enhanced, 200, renewed);
await send(usage, 403, a);
const retained = await limits(user, persistedLimits.id);
assert.deepEqual([retained.monthlyCalls, retained.used, retained.active], [0, persistedLimits.used, 0]);
assert.equal((await limits(user, p.id)).concurrentCalls, 0);
assert.equal((await send(chat, 429, renewed, body())).code, 'PROJECT_CONCURRENCY_LIMIT');
await send(images, 422, renewed, { prompt: 'after-restart' });
assert.equal((await send(defaultsPath(p.id), 200, user)).purposes[0].projectMode, 'assign');
await send('/v1/audio/transcription-jobs', 404, {
  ...renewed,
  'X-Transcription-Key': scoped.key2,
});
assert.equal((await job(renewed, slow.jobId)).status, 'needs_review');
assert.equal((await job(renewed, queued.jobId)).status, 'succeeded');
const polled = await job(renewed, pollJob.jobId);
assert.equal(polled.status, 'succeeded');
assert.equal(polled.reports.length, 1);
const done = await stats();
assert.equal(done['/async'], (prior['/async'] ?? 0) + 1);
assert.equal(done[images], (prior[images] ?? 0) + 2);
const replay = await next.edit(scoped.input, { idempotencyKey: scoped.key });
assert.equal(replay.originalRequestId, scoped.request);
assert.equal(replay.data.jobId, scoped.id);
await checkLegacy(user, p, renewed);
const measured = (await next.usage()).data;
assert.equal(measured.active, 0);
const released = await limits(user, p.id);
assert.deepEqual([released.used, released.active], [inFlight.used, 0]);
assert.equal(measured.blocked, 1);
assert.equal(
  measured.calls,
  Number(sql("select count(distinct request) from calls where status<>'blocked' and owner='project:" + p.id + "'")),
);
assert.equal(
  sql("select count(*) from calls where owner='project:" + p.id + "' and project='甲 · 新名'") !==
    '0',
  true,
);
assert.equal(
  sql("select count(*) from calls where row_to_json(calls)::text ~ 'aig[pcs]_[a-zA-Z0-9_-]{43}'"),
  '0',
);
await pair('disable', code('disable'), user);
await deniedSettings(p.id, page);
const hidden = await send('/studio/billing?id=' + scoped.request, 200, page);
assert.equal(hidden.logs.length, 0);
assert.equal(hidden.totals.calls, 0);
// 工作台也用过 project-image，而 project-poll 只产生过隔离项目的调用。
assert(hidden.aliases.includes('project-image'));
assert(!hidden.aliases.includes('project-poll'));
assert.deepEqual((await local.usageMetrics()).data, localEnhanced);
await send(enhanced, 403, renewed);
for (const group of ['project', 'purpose', 'vendor', 'model']) {
  for (const filter of ['', '&page=2', '&projectId=' + p.id, '&id=' + scoped.request]) {
    const hidden = await metrics(page, '&group=' + group + filter);
    assert(!hidden.aliases.includes('project-poll'));
    assert(hidden.projects.every((x) => ['studio','local','legacy'].includes(x.key)));
    assert(hidden.logs.every((l) => l.projectId === null && l.projectName === null && l.space !== 'project'));
    assert(!JSON.stringify(hidden).includes(p.id));
    if (filter && !filter.includes('page')) {
      assert.deepEqual(hidden.groups, []);
      assert.deepEqual(hidden.logs, []);
      assert.equal(hidden.totals.calls + hidden.totals.blocked, 0);
    }
  }
}
assert.equal(hidden.groups.length, 0);
assert.deepEqual((await local.usage()).data, localStats);
// 重启会清除样本，之前在 local 启用的默认模型也可能因 QA 新建模型改变。
assert.equal(localHistory.status, 'verified');
assert.equal(
  (await local.verification()).data.verification.find((v) => v.operation === 'chat')?.status,
  'unverified',
);
await send('/v1/jobs/' + scoped.id, 404);
await send('/v1/assets/' + scoped.own + '/content', 404);
await send('/v1/assets/' + localId + '/content', 200);
assert(!(await stats()).leaked);
console.log(
  'PASS TTL, reboot, queued first dispatch, no retry of unknown, ownership, hidden logs, no credentials forwarded',
);

await designSpaces();

async function catalogs(a: Headers, b: Headers) {
  const mark = { ...a, 'X-Verify-Capability': '1' };
  const sample = async (h: Headers) =>
    (await send(view, 200, h)).verification.find(
      (v: { operation: string }) => v.operation === 'chat',
    );
  const before = await sample(b);
  for (const route of [
    '/v1/models',
    '/v1/voices',
    ...[
      'purposes',
      'speech',
      'alignment',
      'verification',
      'capabilities',
      'multimodal',
      'realtime_transcripts',
    ].map((x) => '/v1/models?view=' + x),
  ]) {
    const data = await send(route, 200, a);
    assert.doesNotMatch(JSON.stringify(data), /custom-secret|private-only/);
  }
  const voices = (await send('/v1/voices', 200, a)).voices;
  assert.deepEqual(
    voices
      .filter((v: { alias: string }) => v.alias === 'project-speech')
      .map((v: { id: string }) => v.id),
    ['nova', 'alloy'],
  );
  const state = await snapshot();
  for (const voice of ['custom-secret', 'private-only']) {
    await send(speech, 422, a, { input: 'hidden', voice });
    await send(speech + '/stream', 422, a, { input: 'hidden', voice });
    await send(speech, 422, a, {
      input: 'hidden',
      voice,
      format: 'pcm',
      sampleRate: 24000,
      alignment: { granularity: 'character' },
    });
    await send(sessions, 422, a, { voice });
  }
  assert.deepEqual(await snapshot(), state);
  await send(speech, 200, a, { input: 'project-default' });
  await send(chat, 200, mark, body());
  assert.equal((await sample(a)).status, 'verified');
  await send(chat, 502, mark, body('vision-reject'));
  assert.equal((await sample(a)).status, 'failed');
  assert.deepEqual(await sample(b), before);
  console.log(
    'PASS project voice order and denials, catalog filtering, successful and failed samples',
  );
}
