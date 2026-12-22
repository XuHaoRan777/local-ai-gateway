import { expected, logFor, metricFor } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { request as http } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGateway } from '../../packages/sdk/index.ts';
import { preset } from '../../packages/contracts/index.ts';
import { asrProtocol, asrModel } from '../../packages/contracts/catalog.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { api, matches } from '../unit/public-contract.ts';
import { consumer } from '../sdk-consumer.ts';
import {
  baseURL,
  marked,
  request,
  example,
  model,
  standard,
  stats,
  studio,
  usage,
  sessions,
} from './public-helpers.ts';
import { guardCases, rejectChat, waitUntil } from './vision.ts';
import { edit } from './verification.ts';
import { liveFixture } from './live-fixture.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';

const sdk = createGateway(baseURL);
const alias = 'rt-asr';
const view = '/v1/models?view=realtime_asr';
const path = '/v1/realtime/transcription-sessions';
const wsURL = baseURL.replace('http:', 'ws:') + '/v1/realtime';
const route = 'WS /api-ws/v1/realtime';
const issue = () => marked(path, {}, 201);
const { open, refuse, offer, racing } = liveFixture(wsURL + '/transcription', alias, route, issue);
const settings = () => studio('settings', undefined, 'GET');
const saved = async (name = alias) =>
  snapshot((await settings()).models.find((m: SavedModel) => m.alias === name));
const target = async () =>
  (await settings()).realtimeTargets.find((t: SavedModel) => t.alias === alias);
const state = async () => [await stats(), await usage(), sql('select count(*) from calls')];
const quiet = () => waitUntil(async () => !(await usage()).active);
const catalog = async () => {
  const data = (await sdk.asrCatalog()).data;
  assert.deepEqual(data, await request(view));
  assert(matches(api.components.schemas.AsrCatalog, data));
  assert.doesNotMatch(JSON.stringify(data), /targetRef|ticket|识别终稿|mock:9090|test-secret/);
  return data;
};
const sample = async () => (await catalog()).verification[0];
const create = (name = alias, primary = true) => ({
  connection: { ...standard, key: randomUUID(), timeout: 2 },
  model: {
    alias: name,
    name,
    upstream: asrModel,
    enabled: true,
    primary,
    protocol: asrProtocol,
    template: preset(asrProtocol),
    vision: false,
    system: '',
  },
});
const admin = { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' };
async function check(
  url: string,
  status: number,
  headers = {},
  body?: object,
  method = body ? 'POST' : 'GET',
) {
  const req = http(baseURL + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
  });
  const result = once(req, 'response');
  req.end(JSON.stringify(body));
  const [res] = await result;
  let raw = '';
  for await (const chunk of res) raw += chunk;
  assert.equal(res.statusCode, status, url);
  return JSON.parse(raw);
}
const studioIssue = (ref: string, status: number, name = alias) =>
  check(
    path.replace('/v1', '/studio'),
    status,
    { ...admin, 'X-Studio-Target': ref },
    { model: name },
  );

async function preflight() {
  const before = await state();
  const absent = async (status: string) => {
    assert.equal((await catalog()).operations[0].status, status);
    await marked(path, {}, 422);
  };
  await absent('unconfigured');
  const draft = create();
  for (const connection of [{ auth: 'custom' }, { auth: 'none' }, { base: 'http://mock:9090/v1' }])
    await check('/studio/preview', 400, admin, {
      ...draft,
      connection: { ...draft.connection, ...connection },
    });
  for (const change of [
    { upstream: 'other' },
    { template: { ...draft.model.template, headers: { Test: 'x' } } },
    { template: { ...draft.model.template, route: '/bad' } },
    { connection: randomUUID() },
  ])
    await check('/studio/models', 400, admin, { ...draft, model: { ...draft.model, ...change } });
  const preview = await studio('preview', draft);
  assert.equal(preview[0].setup.session.turn_detection, null);
  assert(!JSON.stringify(preview).includes(draft.connection.key));
  await studio('models', draft);
  await studio('models', create('rt-asr-alt', false));
  await edit(alias, { enabled: false }, { enabled: false });
  await absent('disabled');
  assert(!(await target()));
  await edit(alias, { enabled: true }, { enabled: true });
  sql("update models set cfg=jsonb_set(cfg,'{primary}','true') where alias='rt-asr-alt'");
  await absent('unsupported');
  sql("update models set cfg=jsonb_set(cfg,'{primary}','false') where alias='rt-asr-alt'");
  const op = (await catalog()).operations[0];
  assert(op.status === 'callable' && op.alias === alias && op.limits.maxAudioSeconds === 60);
  assert.deepEqual((await target()).directions, ['input']);
  for (const suffix of [
    '',
    '?view=verification',
    '?view=transcription',
    '?view=transcription_jobs',
    '?view=capabilities',
    '?view=realtime_transcripts',
  ])
    assert(!JSON.stringify(await request('/v1/models' + suffix)).includes(alias));
  assert(!JSON.stringify(await request('/v1/voices')).includes(alias));
  assert(!(await settings()).transcriptionChecks.some((t: SavedModel) => t.alias === alias));
  await guardCases({}, path);
  for (const body of [
    { model: alias },
    { voice: 'any' },
    { instructions: 'x' },
    { owner: 'studio' },
    { mode: 'bad' },
    { targetRef: 'x' },
    { transcription: 'input' },
    { verify: true },
  ])
    await marked(path, body, 400);
  for (const h of [{ 'X-Studio': '1' }, { 'X-Studio-Target': 'fake' }] as Record<string, string>[])
    await rejectChat({}, h, 400, path);
  const ticket = await request(path, example(path), 201);
  const ref = (await target()).targetRef;
  const studioPath = path.replace('/v1', '/studio');
  const auth = { ...admin, 'X-Studio-Target': ref };
  for (const h of [
    { Origin: 'http://other.test' },
    { Host: 'other.test' },
    { Authorization: 'old' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ]) {
    await check(view, 403, h);
    await check('/studio/settings', 403, { ...admin, ...h });
    await check(studioPath, 403, { ...auth, ...h }, { model: alias });
    await refuse(ticket, h);
  }
  await check(studioPath, 400, admin, { model: alias });
  await check(studioPath, 403, { 'X-Studio': '1', 'X-Studio-Target': ref }, { model: alias });
  await check(studioPath, 400, { ...auth, 'X-Verify-Capability': '1' }, { model: alias });
  await studioIssue(ref, 409, 'rt-asr-alt');
  const t = await studioIssue(ref, 201);
  await refuse(t);
  await refuse(ticket, {}, '?owner=studio');
  await refuse(ticket, {}, '', []);
  await refuse(ticket, {}, '', offer(ticket).reverse());
  await refuse({ ticket: '0'.repeat(64) });
  for (const h of [{ 'X-Studio': '1' }, { 'X-Verify-Capability': '1' }, { 'X-Studio-Target': ref }])
    await refuse(ticket, h);
  await model('asr-dialog', 'OpenAI Realtime');
  await refuse(await request(sessions, {}, 201));
  await liveFixture(wsURL, alias, route, issue).refuse(ticket);
  await studio('models/asr-dialog', undefined, 'DELETE');
  assert.deepEqual(await state(), before);
  const s = open(t, { Origin: baseURL });
  await s.next('ready');
  await s.end();
  await refuse(t, { Origin: baseURL });
  await quiet();
  const report = await studio('billing?source=transcription&alias=' + alias, undefined, 'GET');
  assert.equal(report.logs[0].vendor, '阿里百炼');
  assert.equal(report.logs[0].connection, '百炼实时识别');
  return ticket;
}

async function rounds(mode: 'manual' | 'auto', deferredId = false) {
  const before = await stats();
  const ticket = await sdk.asrTicket({ mode }, { verify: true });
  const finals: string[] = [],
    partials: string[] = [],
    done: number[] = [];
  assert.equal(
    await sdk.connectAsr(ticket.data, (e, send) => {
      if (e.type === 'ready') {
        assert(!('outputRate' in e));
        for (let i = 0; i < 2; i++) {
          send('start');
          send(Buffer.alloc(6400, 9));
          send('commit');
        }
        send('close');
      } else if (e.type === 'caption') {
        assert.equal(e.direction, 'input');
        assert.equal(e.update, 'replace');
        (e.phase === 'final' ? finals : partials).push(e.text);
      } else if (e.type === 'done') done.push(e.turnId);
    }),
    1000,
  );
  assert.deepEqual(partials, ['临时甲', '修订乙']);
  assert.deepEqual(finals, deferredId ? ['识别终稿1', '识别终稿2'] : ['识别终稿2', '识别终稿1']);
  assert.deepEqual(done, deferredId ? [1, 2] : [2, 1]);
  const after = await stats();
  for (const [field, delta] of [
    [route, 1],
    ['asrConnections', 1],
    ['asrFinish', 1],
    ['asrCommit', 2],
  ] as const)
    assert.equal(after[field], (before[field] ?? 0) + delta, field);
  for (const k of Object.keys(after).filter((k) => !k.startsWith('asr') && k !== route))
    assert.deepEqual(after[k], before[k], k);
  await quiet();
  const { metrics, purpose } = await metricFor(ticket.xRequestId!);
  assert.equal(purpose, 'realtime_asr');
  assert.equal(metrics.upstreamCalls, 1);
  assert.equal(metrics.inputAudioMs, 400);
  assert.notEqual(metrics.firstTextMs, null);
  assert.equal(metrics.outputAudioMs, null);
  assert.equal(metrics.firstAudioMs, null);
  assert.equal(
    sql(
      `select source,owner,units->>'total',status,vendor,connection from calls where request='${ticket.xRequestId}'`,
    ),
    'transcription|local|12|succeeded|阿里百炼|百炼实时识别',
  );
  assert.equal(
    (await catalog()).verification.find((v) => v.conditions.mode === mode)?.status,
    'verified',
  );
  await assert.rejects(
    sdk.connectAsr(ticket.data, () => {}),
    { kind: 'invalid' },
  );
}

async function localFailures() {
  const previous = await sample();
  for (const raw of [
    '{',
    '{"type":"start","type":"commit"}',
    '{"type":"unknown"}',
    '{"type":"start","owner":"studio"}',
    '{"type":"start","mode":"auto"}',
    '{"type":"close","verify":true}',
    '{"type":"start","model":"x"}',
    '{"type":"commit"}',
    '{"type":"start","operation":"realtime"}',
  ]) {
    const s = open(await issue());
    await s.next('ready');
    s.socket.send(raw);
    assert.equal((await s.next('error')).code, 'FRAME');
  }
  for (const size of [0, 1, 2, 3198, 32002]) {
    const s = open(await issue());
    await s.next('ready');
    s.send('start');
    s.socket.send(Buffer.alloc(size));
    s.send('commit');
    await s.next('turn_started');
    assert.equal((await s.next('error')).code, 'FRAME');
  }
  for (const act of ['record', 'disconnect', 'empty', 'interrupt', 'duplicate']) {
    const s = open(await issue());
    await s.next('ready');
    const start = await stats();
    if (act === 'record' || act === 'empty') {
      if (act === 'record') {
        s.send('start');
        s.socket.send(Buffer.alloc(6400));
      }
      await s.end();
      assert.equal((await stats()).asrAppend, start.asrAppend);
    } else {
      s.say();
      await s.next('turn_started');
      if (act === 'duplicate') {
        s.send('commit');
        let event;
        do {
          event = await s.next();
        } while (event.type === 'caption');
        assert.equal(event.code, 'FRAME');
      } else if (act === 'disconnect') {
        await s.next('caption');
        s.socket.terminate();
        await s.close;
      } else {
        s.send('interrupt');
        s.send('close');
        let event;
        do {
          event = await s.next();
        } while (event.type === 'caption' && event.phase === 'partial');
        assert.equal(event.type, 'interrupted');
        assert.equal((await s.close)[0], 1000);
      }
    }
    assert.deepEqual(await sample(), previous);
  }
}

async function failures() {
  for (const [fixture, code] of [
    ['reject', 'UPSTREAM_CLOSED'],
    ['denied', 'UPSTREAM'],
    ['redirect', 'UPSTREAM'],
    ['status', 'UPSTREAM_RESPONSE'],
    ['opus', 'UPSTREAM_RESPONSE'],
    ['vad', 'UPSTREAM_RESPONSE'],
    ['rate', 'UPSTREAM_RESPONSE'],
    ['shape', 'UPSTREAM_RESPONSE'],
    ['error', 'UPSTREAM_RESPONSE'],
    ['failed', 'UPSTREAM_RESPONSE'],
    ['empty', 'UPSTREAM_RESPONSE'],
    ['binary', 'UPSTREAM_RESPONSE'],
    ['bad-json', 'UPSTREAM_RESPONSE'],
    ['no-item', 'UPSTREAM_RESPONSE'],
    ['failed-creation', 'UPSTREAM_RESPONSE'],
    ['conflicting-item', 'UPSTREAM_RESPONSE'],
    ['no-event-id', 'UPSTREAM_RESPONSE'],
    ['secret', 'UPSTREAM_RESPONSE'],
    ['drop', 'UPSTREAM_CLOSED'],
    ['timeout', 'TIMEOUT'],
    ['no-finish', 'TIMEOUT'],
    ['bad-finish', 'UPSTREAM_RESPONSE'],
    ['error-finish', 'UPSTREAM_RESPONSE'],
    ['congestion', 'CONGESTION'],
    ['handshake', 'HANDSHAKE_TIMEOUT'],
  ]) {
    await edit(alias, { key: 'test-' + fixture });
    const before = await stats();
    const t = await sdk.asrTicket({}, { verify: true, errorDetails: true });
    const s = open(t.data);
    const handshake = [
      'reject',
      'denied',
      'redirect',
      'handshake',
      'status',
      'opus',
      'vad',
      'rate',
      'shape',
    ].includes(fixture);
    if (!handshake) {
      await s.next('ready');
      s.say();
      s.send('close');
    }
    let event;
    do {
      event = await s.next();
      assert(!JSON.stringify(event).includes('test-' + fixture));
    } while (event.type !== 'error');
    assert.equal(event.code, code, fixture);
    assert.equal(event.diagnostic.upstreamState, fixture === 'denied' ? 'rejected' : 'possible');
    assert.equal(event.diagnostic.duplicateChargeRisk, true);
    assert.equal(event.diagnostic.retryable, false);
    if (fixture === 'drop') assert.deepEqual(event.diagnostic, expected('upstream', 'possible'));
    if (handshake) assert.equal((await stats()).asrAppend, before.asrAppend);
    if (fixture === 'error') assert.equal(event.message, '百炼拒绝了识别请求');
    if (fixture === 'no-item') assert.equal(event.message, '百炼终稿与已提交的轮次不匹配');
    if (fixture === 'failed-creation') assert.equal(event.message, '百炼识别项创建状态或格式异常');
    if (fixture === 'conflicting-item') assert.equal(event.message, '百炼创建的识别项与本轮不匹配');
    if (fixture === 'no-event-id') assert.equal(event.message, '百炼无标识识别结果缺少事件标识');
    if (fixture === 'vad') assert.equal(event.message, '百炼未关闭上游自动断句');
    if (fixture === 'opus') assert.equal(event.message, '百炼未确认 PCM 音频格式');
    if (fixture === 'status') assert.equal(event.message, '百炼拒绝了识别参数');
    if (fixture === 'redirect') {
      assert.equal((await stats()).asrRedirect, 1);
      assert(!(await stats()).asrRedirectLeak);
    }
    assert.equal(event.requestId, t.xRequestId);
    assert.equal((await s.close)[0], 1011);
    const result = await sample();
    if (code !== 'CONGESTION') assert(result.status === 'failed' && result.code === code, fixture);
    await quiet();
    assert.deepEqual((await logFor(t.xRequestId!)).diagnostic, event.diagnostic);
    if (['failed', 'error', 'empty', 'no-finish'].includes(fixture))
      assert.equal(
        sql(`select units->>'total',status from calls where request='${t.xRequestId}'`),
        '6|failed',
      );
  }
  await edit(alias, { key: randomUUID() });
}

async function isolation() {
  await model('asr-file', 'OpenAI Transcription');
  const file = await saved('asr-file');
  const current = await saved();
  for (const [before, other] of [
    [file, current],
    [current, file],
  ]) {
    await check(
      '/studio/models',
      400,
      admin,
      {
        previous: before,
        connection: before.connection,
        model: { ...other.model, alias: before.model.alias, connection: before.connection.id },
      },
      'PUT',
    );
  }
  await check('/studio/models', 400, admin, { ...create('forged'), connection: file.connection });
  assert.deepEqual(await saved(), current);
  assert.deepEqual(await saved('asr-file'), file);
  assert(current.model.primary && file.model.primary);
  assert.equal(
    (await request('/v1/models?view=capabilities')).operations.find(
      (e: any) => e.operation === 'transcription',
    ).alias,
    'asr-file',
  );
  await studio('models', create('shared-asr', false));
  shareEndpoint('asr-file', 'shared-asr');
  const shared = await saved('shared-asr');
  await check('/studio/models', 400, admin, { ...shared, previous: shared }, 'PUT');
  await check('/studio/models', 400, admin, { ...file, previous: file }, 'PUT');
  await check('/studio/models/asr-file', 400, admin, undefined, 'DELETE');
  assert.deepEqual(await saved('shared-asr'), shared);
  assert.deepEqual(await saved('asr-file'), file);
  assert(!(await settings()).realtimeTargets.some((x: SavedModel) => x.alias === 'shared-asr'));
  await studio('models/shared-asr', undefined, 'DELETE');
  await studio('models/asr-file', undefined, 'DELETE');
}

async function invalidation() {
  for (const change of ['default', 'disabled', 'address', 'key', 'delete']) {
    const s = open(await issue());
    await s.next('ready');
    const old = await issue();
    const ref = (await target()).targetRef;
    const before = await stats();
    if (change === 'default') await edit('rt-asr-alt', {}, { primary: true });
    if (change === 'disabled') await edit(alias, { enabled: false }, { enabled: false });
    if (change === 'key') await edit(alias, { key: randomUUID() });
    if (change === 'address')
      sql(
        "update connections set cfg=jsonb_set(cfg,'{base}',to_jsonb('http://mock:9090/v1'::text)) where id=(select cid from models where alias='rt-asr')",
      );
    if (change === 'delete') await studio('models/' + alias, undefined, 'DELETE');
    if (change !== 'address') await studioIssue(ref, 409);
    assert.equal((await open(old).next('error')).code, 'CONFIG_CHANGED');
    assert.equal((await s.next('error')).code, 'CONFIG_CHANGED');
    assert.deepEqual(await stats(), before);
    if (change === 'address')
      sql(
        "update connections set cfg=jsonb_set(cfg,'{base}',to_jsonb('http://mock:9090'::text)) where id=(select cid from models where alias='rt-asr')",
      );
    if (change === 'default' || change === 'disabled')
      await edit(alias, { enabled: true }, { enabled: true, primary: true });
  }
  await studio('models/rt-asr-alt', undefined, 'DELETE');
}

// 在空库路由断言之后、其他模型写入之前，验证不依赖任何备用配置。
export async function checkAsrAlone() {
  assert.deepEqual((await settings()).models, []);
  await studio('models', create());
  try {
    const { models } = await settings();
    assert.deepEqual(models.map((m: SavedModel) => m.alias), [alias]);
    const legacy = await request('/v1/models?view=capabilities');
    assert(legacy.operations.every((op: { status: string }) => op.status === 'unconfigured'));
    await rounds('manual');
    assert.equal((await usage()).calls, 1);
  } finally {
    await studio('models/' + alias, undefined, 'DELETE');
  }
  assert.deepEqual((await settings()).models, []);
  console.log('PASS two public ASR turns with only one model in an otherwise empty gateway');
}

export async function checkRealtimeAsr() {
  const expired = await preflight();
  await racing();
  const oldTicket = await issue();
  const baseline = await state();
  // 隔离库内交换两条加密记录，模拟受理前凭据无法读取。交换回原值后再继续。
  const swap = () =>
    sql(`update connections c set secret=other.secret
    from models a, models b, connections other where a.cid=c.id and b.cid=other.id
    and a.alias in ('rt-asr','rt-asr-alt') and b.alias in ('rt-asr','rt-asr-alt') and a.alias<>b.alias`);
  swap();
  try {
    assert.equal((await open(oldTicket).next('error')).code, 'START_FAILED');
    assert.deepEqual(await state(), baseline);
  } finally {
    swap();
  }
  await edit(alias, { key: 'test-handshake' });
  const early = open(await issue());
  await once(early.socket, 'open');
  early.send('start');
  assert.equal((await early.next('error')).code, 'FRAME');
  await edit(alias, { key: randomUUID() });
  await rounds('manual');
  await rounds('auto');
  await edit(alias, { key: 'test-unlabelled' });
  await rounds('manual', true);
  await rounds('auto', true);
  await edit(alias, { key: 'test-serial' });
  await rounds('manual', true);
  await rounds('auto', true);
  await localFailures();
  await edit(alias, { key: randomUUID() });
  await isolation();
  const { cwd, dispose } = consumer();
  try {
    writeFileSync(join(cwd, 'sample.pcm'), Buffer.alloc(6400, 9));
    for (const name of ['direct', 'sdk']) {
      const output = execFileSync(
        process.execPath,
        ['examples/' + name + '.ts', baseURL, 'asr', 'sample.pcm'],
        { cwd, encoding: 'utf8', timeout: 15000 },
      );
      assert.match(output, /interrupted 1/);
      assert.match(output, /2 input final replace/);
      assert.doesNotMatch(output, /output final|识别终稿|ticket\./);
    }
  } finally {
    dispose();
  }
  await failures();
  await invalidation();
  await refuse(expired);
  assert.equal(
    sql(
      "select count(*) from calls where alias='rt-asr' and row_to_json(calls)::text ~ '识别终稿|test-secret|mock:9090|临时甲'",
    ),
    '0',
  );
  assert(!(await stats()).badAsrFrame);
  console.log(
    'PASS independent ASR: dedicated credentials, admission, input-only turns, close, verification and billing',
  );
}
