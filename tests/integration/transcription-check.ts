import { details, expected, logFor, noDetails } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { request as http } from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { preset } from '../../packages/contracts/index.ts';
import { qwenFileModel, qwenFileProtocol, qwenFileRoute } from '../../packages/contracts/qwen-file.ts';
import type { TranscriptionCheck } from '../../packages/contracts/operations.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { bind } from './purposes.ts';
import { jobsBeforeRestart, rejectUnsupportedJob } from './transcription-jobs.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  mock,
  model,
  stats,
  studio,
  standard,
  verifiedView,
  usage,
  marked,
  expectResult,
  request,
} from './public-helpers.ts';

const workspace = { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' };
const testPath = '/studio/audio/transcriptions/test';
const publicPath = '/v1/audio/transcriptions';
const alias = 'private-asr';
const settings = () => studio('settings', undefined, 'GET');
async function checks(name = alias): Promise<TranscriptionCheck[]> {
  return (await settings()).transcriptionChecks.filter((c: TranscriptionCheck) => c.alias === name);
}

function form(bytes: Buffer, name = alias) {
  const body = new FormData();
  if (name) body.set('model', name);
  // 扩展名和 MIME 不可信，两个格式都故意用错误标记。
  body.set(
    'file',
    new Blob([Uint8Array.from(bytes)], { type: 'application/octet-stream' }),
    'secret-name.txt',
  );
  return body;
}

async function post(body: FormData, ref: string, status = 200, signal?: AbortSignal) {
  const headers = {
    ...workspace,
    'X-Verify-Capability': '1',
    ...(ref && { 'X-Studio-Target': ref }),
  };
  const res = await fetch(baseURL + testPath, { method: 'POST', headers, body, signal });
  const result = await res.json();
  assert.equal(res.status, status, result.message);
  if (res.ok) noDetails(res.headers);
  else if (status === 409) assert.deepEqual(details(res.headers), expected('selection', 'not_sent'));
  else if (status === 502) assert.deepEqual(details(res.headers), (await logFor(result.requestId)).diagnostic);
  if (status === 409) {
    assert.equal(result.code, 'UNAVAILABLE');
    assert.match(result.message, /刷新/);
  }
  assert(!JSON.stringify(result).includes('should-not-escape'));
  return result;
}

export async function beforeRestart() {
  const name = 'restart-asr';
  assert.deepEqual((await settings()).transcriptionChecks, []);
  await model(name, 'OpenAI Transcription', false);
  const bytes = Buffer.from(await (await fetch(mock + '/voice.wav')).arrayBuffer());
  const ref = (await checks(name))[0].targetRef;
  await post(form(bytes, name), ref);
  assert.equal((await checks(name))[1].status, 'verified');
  const enhanced = 'gpt-transcribe';
  const view = '/v1/models?view=transcription';
  await model(enhanced, 'OpenAI Transcription', false);
  await bind('transcription_detailed', enhanced);
  await bind('transcription_job', enhanced);
  await bind('speech_alignment', null);
  const upload = form(bytes, '');
  upload.set('options', '{"language":"auto"}');
  await marked(publicPath, upload);
  const verification = async () => (await (await fetch(baseURL + view)).json()).verification[1].status;
  assert.equal(await verification(), 'verified');
  const checkReset = await jobsBeforeRestart(bytes);
  return async () => {
    await checkReset();
    assert.equal(await verification(), 'unverified');
    const { purposeDefaults } = await settings();
    for (const p of ['transcription_job', 'transcription_detailed', 'speech_alignment'] as const) {
      const row = purposeDefaults.find((item: { purpose: string }) => item.purpose === p);
      assert.equal(row.source, p === 'speech_alignment' ? 'off' : 'assigned');
      await bind(p);
    }
    await studio('models/' + enhanced, undefined, 'DELETE');
    const reset = await checks(name);
    assert.equal(reset[1].status, 'unverified');
    assert.notEqual(reset[1].targetRef, ref);
    await post(form(bytes, name), ref, 409);
    await studio('models/' + name, undefined, 'DELETE');
  };
}

async function rejectedRequests(wav: Buffer, ref: string) {
  const valid = { ...workspace, 'X-Studio-Target': ref };
  for (const path of [testPath, '/studio/audio/transcriptions']) {
    const body = form(wav);
    body.set('options', '{"language":"auto"}');
    for (const [headers, status] of [[valid, 400], [{}, 403]] as const)
      assert.equal((await fetch(baseURL + path, { method: 'POST', headers, body })).status, status);
  }
  const otherOrigin = { Origin: 'http://127.0.0.1:5173' };
  for (const path of ['/studio/settings', testPath, publicPath, '/v1/models?view=verification']) {
    const method = path.includes('/audio/') ? 'POST' : 'GET';
    // fetch 不允许定制 Host。用原生 HTTP 同时检查重复的实际目标头。
    for (const invalid of [
      { Host: 'example.invalid' },
      ...(path === testPath ? [{ 'X-Studio-Target': [ref, ref] }] : []),
    ]) {
      const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        http(baseURL + path, { method, headers: { ...valid, ...invalid } }, resolve)
          .on('error', reject)
          .end();
      });
      assert.equal(response.statusCode, 'Host' in invalid ? 403 : 409);
      response.resume();
    }
    const denied: Record<string, string>[] = [
      { ...valid, Authorization: 'obsolete' },
      { ...valid, ...otherOrigin },
      { ...valid, Origin: 'https://untrusted.invalid' },
      { ...valid, 'Sec-Fetch-Site': 'cross-site' },
      { ...valid, 'Sec-Fetch-Site': 'same-site' },
    ];
    if (path.startsWith('/studio/'))
      denied.push(
        { 'Sec-Fetch-Site': 'same-origin' },
        { ...valid, 'X-Studio': '0' },
        { 'X-Studio': '1' },
        { ...valid, 'Sec-Fetch-Site': 'none' },
      );
    for (const headers of denied) {
      const res = await fetch(baseURL + path, {
        method,
        headers,
        body: method === 'GET' ? undefined : form(wav, path === testPath ? alias : ''),
      });
      assert.equal(res.status, 403, path);
      const error = await res.json();
      assert.equal(error.code, 'FORBIDDEN');
      assert.deepEqual(Object.keys(error).sort(), ['code', 'message', 'requestId', 'retryable']);
    }
  }
  for (const path of [publicPath + '/test', '/v1/settings']) {
    const res = await fetch(baseURL + path, {
      headers: valid,
      ...(path.endsWith('/test') ? { method: 'POST', body: form(wav) } : {}),
    });
    assert.equal(res.status, 404);
  }
  const publicRequest = await fetch(baseURL + publicPath, {
    method: 'POST',
    headers: valid,
    body: form(wav),
  });
  assert.equal(publicRequest.status, 400);
  for (const name of ['absent', 'inactive-asr', 'writer', 'transcriber'])
    await post(form(wav, name), ref, 409);
  for (const bad of ['', randomUUID(), ref + ', ' + ref]) await post(form(wav), bad, 409);
  const malformed = Buffer.from(wav);
  malformed.writeUInt16LE(0xfffe, 20);
  for (const bytes of [Buffer.alloc(0), Buffer.from('RIFF.....'), wav.subarray(0, -1), malformed])
    await post(form(bytes), ref, 400);
  await post(form(wav, ''), ref, 400);
  const huge = Buffer.alloc(12 * 1024 * 1024 + 1);
  await post(form(huge), ref, 413);
  for (const field of ['file', 'model', 'extra']) {
    const f = form(wav);
    if (field === 'file') f.append('file', new Blob(['x']), 'other.wav');
    else f.append(field, alias);
    await post(f, ref, 400);
  }
}

export async function checkTranscription(wav: Buffer, mp3: Buffer) {
  await model(alias, 'OpenAI Transcription', false, { ...standard, timeout: 1 });
  await model('inactive-asr', 'OpenAI Transcription', false, standard, false);
  assert.deepEqual(await checks('inactive-asr'), []);
  const initial = await checks();
  assert.deepEqual(
    initial.map((c) => [c.conditions.format, c.status]),
    [
      ['mp3', 'unverified'],
      ['wav', 'unverified'],
    ],
  );
  const ref = initial[0].targetRef;
  assert(ref && ref === initial[1].targetRef);
  const view = await verifiedView();
  assert(!JSON.stringify(view).includes(alias) && !JSON.stringify(view).includes('targetRef'));
  const local = await usage();
  const count = () => sql('select count(*) from calls');
  const snapshotBefore = async () => [
    await stats(),
    count(),
    (await settings()).transcriptionChecks,
    await verifiedView(),
  ];
  const before = await snapshotBefore();
  await rejectedRequests(wav, ref);
  assert.deepEqual(await snapshotBefore(), before);

  const sample = (flag: string) => {
    const data = Buffer.from(wav);
    data.write(flag, data.length - 4);
    return form(data);
  };
  const requests = async () => (await stats())[publicPath] ?? 0;
  const first = await requests();
  assert.deepEqual(await post(form(mp3), ref), { text: '私有样本' });
  assert.equal((await checks())[1].status, 'unverified');
  assert.deepEqual(await post(form(wav), ref), { text: '私有样本' });
  const good = await checks();
  for (const c of good) {
    assert(c.status === 'verified' && c.source === 'mock');
    assert.equal(c.checkedAt, new Date(c.checkedAt).toISOString());
  }
  const history = await studio('billing?source=transcription&alias=' + alias, undefined, 'GET');
  assert.equal(history.totals.calls, 2);
  assert.equal(Number(history.totals.tokens), 14);
  assert(
    ![ref, '私有样本', 'secret-name', 'credentialVersion', 'targetRef', 'RIFF'].some((v) =>
      JSON.stringify(history).includes(v),
    ),
  );
  assert.deepEqual(await usage(), local);
  assert.deepEqual(await verifiedView(), view);
  assert.equal(await requests(), first + 2);
  const regular = await fetch(baseURL + '/studio/audio/transcriptions', {
    method: 'POST',
    headers: { ...workspace, 'X-Verify-Capability': '1' },
    body: sample('FAIL'),
  });
  assert.equal(regular.status, 502);
  const previous = snapshot((await settings()).models.find((m: SavedModel) => m.alias === alias));
  await studio('preview', previous);
  await studio('connect', { alias: 'illustrator' });
  assert.deepEqual(await checks(), good);

  const conflict = await fetch(baseURL + '/studio/models', {
    method: 'POST',
    headers: { ...workspace, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: { ...previous.model, primary: true }, connection: standard }),
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await checks(), good);
  const codes = { MISS: 'FORMAT', FAIL: 'FORMAT', DENY: 'REJECTED', SLOW: 'TRANSPORT' };
  for (const [flag, expected] of Object.entries(codes)) {
    const n = await requests();
    const error = await post(sample(flag), ref, 502);
    assert.equal(error.code, expected);
    assert.equal(await requests(), n + 1);
    const [same, failed] = await checks();
    assert.deepEqual(same, good[0]);
    assert(failed.status === 'failed' && failed.code === expected && failed.source === 'mock');
  }
  assert.deepEqual(await post(sample('NONE'), ref), { text: '' });
  assert.equal((await checks())[1].status, 'verified');
  const waitForStart = async (n: number) => {
    for (let i = 0; i < 60; i++) {
      if ((await requests()) > n) return;
      await wait(20);
    }
    assert.fail('试转写没有到达模拟厂商');
  };
  const cancel = new AbortController();
  const unchanged = await checks();
  let n = await requests();
  const cancelled = assert.rejects(post(sample('LATE'), ref, 200, cancel.signal), {
    name: 'AbortError',
  });
  await waitForStart(n);
  cancel.abort();
  await cancelled;
  await wait(1100);
  assert.deepEqual(await checks(), unchanged);
  n = await requests();
  const older = post(sample('LATE'), ref, 502);
  await waitForStart(n);
  await post(form(wav), ref);
  const newest = await checks();
  await older;
  assert.deepEqual(await checks(), newest);
  assert.deepEqual(await verifiedView(), view);

  const main = await checks('transcriber');
  await post(form(wav, 'transcriber'), main[0].targetRef);
  const studioGood = await checks('transcriber');
  assert.deepEqual(await verifiedView(), view);
  assert.equal((await marked(publicPath, form(wav, ''))).text, '早上好');
  assert.deepEqual(await checks('transcriber'), studioGood);

  n = await requests();
  const late = post(sample('LATE'), ref, 502);
  await waitForStart(n);
  await studio(
    'models',
    { previous, model: previous.model, connection: { ...previous.connection, key: randomUUID() } },
    'PUT',
  );
  await late;
  const stale = await checks();
  assert.deepEqual(
    stale.map((c) => c.status),
    ['stale', 'stale'],
  );
  const replacement = stale[0].targetRef;
  const noCalls = await snapshotBefore();
  await post(form(wav), ref, 409);
  assert.deepEqual(await snapshotBefore(), noCalls);
  await studio('models/' + alias, undefined, 'DELETE');
  assert.deepEqual(await checks(), []);
  await model(alias, 'OpenAI Transcription', false);
  assert.deepEqual(
    (await checks()).map((c) => c.status),
    ['unverified', 'unverified'],
  );
  const rebuilt = await snapshotBefore();
  await post(form(wav), replacement, 409);
  assert.deepEqual(await snapshotBefore(), rebuilt);
  const reissued = (await checks())[0].targetRef;
  const saved = snapshot((await settings()).models.find((m: SavedModel) => m.alias === alias));
  await studio(
    'models',
    {
      ...saved,
      previous: saved,
      model: { ...saved.model, upstream: 'other-asr' },
    },
    'PUT',
  );
  const changed = await snapshotBefore();
  await post(form(wav), reissued, 409);
  assert.deepEqual(await snapshotBefore(), changed);
  assert(!(await stats()).leaked);
  console.log(
    'PASS studio ASR access matrix, target, multipart, timing, history, rollback and scope isolation',
  );
}

export async function checkQwenFile(wav: Buffer, mp3: Buffer) {
  const name = 'stored-bailian-file';
  const expected = { text: '第一句。后一句。' };
  const legacy = {
    name, alias: name, upstream: qwenFileModel, enabled: true, primary: false,
    protocol: 'OpenAI Transcription', system: '', vision: false,
    template: { ...preset('OpenAI Transcription'), route: qwenFileRoute },
  };
  const sent = async () => (await stats())[qwenFileRoute] ?? 0;
  const start = await sent();
  const before = await usage();
  await studio('models', { model: legacy, connection: standard });
  const ref = (await checks(name))[0].targetRef;
  const preview = await studio('preview', { model: legacy, connection: standard });
  assert.equal(preview[0].format, 'json');
  assert.match(JSON.stringify(preview), /input_audio/);
  assert(!JSON.stringify(preview).includes(standard.key));
  for (const [auth, field] of [
    ['custom', {}], ['none', {}], ['x-api-key', {}],
    ['bearer', { upstream: 'other' }],
    ['bearer', { template: { ...legacy.template, route: '/other' } }],
    ['bearer', { template: { ...legacy.template, headers: { 'x-extra': 'another' } } }],
  ] as const) {
    const res = await fetch(baseURL + '/studio/preview', {
      method: 'POST', headers: { ...workspace, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: { ...legacy, protocol: qwenFileProtocol, ...field },
        connection: { ...standard, key: undefined, auth } }),
    });
    assert.equal(res.status, 400);
  }
  const workbench = (headers = workspace) => fetch(baseURL + '/studio/audio/transcriptions', {
    method: 'POST', headers, body: form(wav, name),
  });
  assert.equal((await workbench({ ...workspace, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  await post(form(wav, name), randomUUID(), 409);
  await request(publicPath, form(wav, ''), 422);
  assert.equal(await sent(), start);
  assert.deepEqual(await usage(), before);
  const stored = (await settings()).models.find((m: SavedModel) => m.alias === name);
  const res = await workbench();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), expected);
  assert((await checks(name)).every(c => c.status === 'unverified'));
  for (const data of [mp3, wav]) assert.deepEqual(await post(form(data, name), ref), expected);
  assert((await checks(name)).every(c => c.status === 'verified'));
  assert.deepEqual((await settings()).models.find((m: SavedModel) => m.alias === name), stored);
  assert.equal(await sent(), start + 3);
  assert.deepEqual(await usage(), before);
  const history = await studio('billing?source=transcription&alias=' + name, undefined, 'GET');
  assert.equal(history.totals.calls, 3);
  assert.equal(Number(history.totals.tokens), 21);
  assert.doesNotMatch(JSON.stringify(history), /第一句|后一句|secret-name|RIFF|base64/);

  await model(qwenFileModel, qwenFileProtocol);
  const op = (await verifiedView()).operations.find(o => o.operation === 'transcription')!;
  assert.equal(op.alias, qwenFileModel);
  assert.equal(op.status, 'callable');
  for (const view of ['transcription', 'transcription_jobs'])
    assert.equal((await request('/v1/models?view=' + view)).operations[0].status, 'unsupported');
  await rejectUnsupportedJob(wav);
  const options = form(mp3, '');
  options.set('options', '{"language":"auto"}');
  await request(publicPath, options, 422);
  const timed = (seconds: number) => {
    const bytes = Buffer.alloc(44 + 16000 * seconds);
    wav.copy(bytes, 0, 0, 44);
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.writeUInt32LE(8000, 24);
    bytes.writeUInt32LE(16000, 28);
    bytes.writeUInt32LE(bytes.length - 44, 40);
    return form(bytes, '');
  };
  await request(publicPath, timed(301), 422);
  await request(publicPath, form(wav.subarray(0, -1), ''), 400);
  await request(publicPath, form(Buffer.alloc(12 * 1024 * 1024 + 1), ''), 413);
  assert.equal(await sent(), start + 3);
  assert.deepEqual(await usage(), before);
  assert.deepEqual(await marked(publicPath, form(mp3, '')), expected);
  assert.deepEqual(await request(publicPath, timed(300)), expected);
  assert.equal((await usage()).calls, before.calls + 2);
  assert.equal(Number((await usage()).tokens), Number(before.tokens) + 14);
  assert((await checks(qwenFileModel)).every(c => c.status === 'unverified'));
  const codes = {
    PART: 'INCOMPLETE', RANG: 'INCOMPLETE', BUSY: 'INCOMPLETE', TYPE: 'INCOMPLETE',
    FAIL: 'REJECTED', MISS: 'FORMAT',
  };
  for (const [flag, code] of Object.entries(codes)) {
    const bytes = Buffer.from(wav);
    bytes.write(flag, bytes.length - 4);
    const prior = await usage();
    const error = await marked(publicPath, form(bytes, ''), 502);
    assert.equal(error.code, code);
    await expectResult('transcription', 'failed', 'wav', code);
    await expectResult('transcription', 'verified', 'mp3');
    const after = await usage();
    const known = code === 'INCOMPLETE';
    assert.equal(after.failed, prior.failed + 1);
    assert.equal(after.calls, prior.calls + 1);
    assert.equal(after.reported, prior.reported + Number(known));
    assert.equal(Number(after.tokens), Number(prior.tokens) + (known ? 7 : 0));
    assert.doesNotMatch(JSON.stringify(error), /should-not-escape|第一句|secret-name|base64/);
  }
  assert((await checks(qwenFileModel)).every(c => c.status === 'unverified'));
  assert((await checks(name)).every(c => c.status === 'verified'));
  const accounted = await usage();
  // 旧版已保存的额外头不能取得试转写目标。配置仍可编辑，两个调用入口均在外发前拒绝。
  sql(`update models set cfg=jsonb_set(cfg,'{template,headers}','{"x-extra":"other"}')
         where alias='stored-bailian-file'`);
  try {
    assert((await settings()).models.some((row: SavedModel) => row.alias === name));
    assert.deepEqual(await checks(name), []);
    const catalog = await studio('models', undefined, 'GET');
    assert(!catalog.catalog.some((row: SavedModel) => row.alias === name));
    assert.equal((await workbench()).status, 422);
    sql(`update models set cfg=jsonb_set(cfg,'{template,headers}','{"x-extra":"other"}')
           where alias='qwen-audio-3.1-asr-flash'`);
    const unavailable = await verifiedView();
    assert.equal(unavailable.operations.find(o => o.operation === 'transcription')!.status, 'unsupported');
    assert(!unavailable.catalog.some(row => row.alias === qwenFileModel));
    await request(publicPath, form(mp3, ''), 422);
  } finally {
    sql(`update models set cfg=jsonb_set(cfg,'{template,headers}','{}')
           where alias in ('qwen-audio-3.1-asr-flash','stored-bailian-file')`);
  }
  assert.deepEqual(await usage(), accounted);
  assert.equal(await sent(), start + 5 + Object.keys(codes).length);
  assert(!(await stats()).leaked);
  for (const target of [name, qwenFileModel]) await studio('models/' + target, undefined, 'DELETE');
  console.log('PASS Bailian file: native JSON, stored model, studio trial, base API, limits and billing');
}
