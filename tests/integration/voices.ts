import assert from 'node:assert/strict';
import { details, expected, logFor } from './diagnostics.ts';
import { request as http } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { StudioVoice, VoiceEntry } from '../../packages/contracts/voices.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  model,
  request,
  speech,
  sessions,
  stats,
  studio,
  standard,
  usage,
  verifiedView,
} from './public-helpers.ts';

const path = '/studio/audio/speech';
const headers = {
  'Sec-Fetch-Site': 'same-origin',
  'X-Studio': '1',
  'Content-Type': 'application/json',
};
const list = async (): Promise<StudioVoice[]> => (await studio('voices', undefined, 'GET')).voices;
async function target(alias: string) {
  const v = (await list()).find((v) => v.alias === alias);
  assert(v?.kind === 'speech' && v.targetRef);
  return v.targetRef;
}
const state = async () => [
  await stats(),
  await usage(),
  await verifiedView(),
  sql('select count(*) from calls'),
];

async function preview(alias: string, ref: string, body: object, status: number) {
  const res = await fetch(baseURL + path, {
    method: 'POST',
    headers: { ...headers, 'X-Studio-Target': ref, 'X-Verify-Capability': '1', 'X-Error-Details': '1' },
    body: JSON.stringify({ model: alias, ...body }),
  });
  assert.equal(res.status, status, alias);
  if (res.ok) {
    assert(res.headers.get('content-type')?.startsWith('audio/'));
    assert((await res.arrayBuffer()).byteLength);
    return;
  }
  const error = await res.json();
  assert(!JSON.stringify(error).includes('should-not-escape'));
  if (status === 502) assert.deepEqual(details(res.headers), (await logFor(error.requestId)).diagnostic);
  if (status === 409) {
    assert.deepEqual(details(res.headers), expected('selection', 'not_sent'));
    assert.equal(error.code, 'UNAVAILABLE');
    assert.match(error.message, /刷新/);
  }
  return error;
}

export async function checkVoiceAccess() {
  const before = await state();
  const result = await request('/v1/voices');
  const voices: VoiceEntry[] = result.voices;
  assert.deepEqual(
    await request('/v1/voices?admin=1&studio=1&model=reader&view=verification'),
    result,
  );
  const visible = await list();
  assert.deepEqual(await list(), visible);
  assert(visible.some((v) => v.alias === 'reader'));
  assert(visible.every((v) => (v.kind === 'speech') === 'targetRef' in v));
  assert(!/reader|targetRef|upstream|http:|credential|mock:/.test(JSON.stringify(result)));
  for (const entry of (await request('/v1/models')).catalog) {
    if (!['realtime', 'speech'].includes(entry.kind)) continue;
    const group = voices.filter((v) => v.kind === entry.kind && v.alias === entry.alias);
    assert.deepEqual(
      group.map((v) => v.id),
      entry.voices,
    );
    assert(
      group.every(
        (v) =>
          v.name === v.id && v.limitsSource === 'model' && !v.languages.length && !v.styles.length,
      ),
    );
  }
  assert.equal(voices.filter((v) => v.id === 'alloy').length, 2);
  const ref = await target('narrator');
  for (const route of [
    '/v1/voices',
    '/studio/voices',
    path,
    speech,
    speech + '/stream',
    sessions,
    path + '/stream',
    '/studio/realtime/sessions',
  ]) {
    const privateRoute = route.startsWith('/studio/');
    const live = route.endsWith('/sessions');
    const method = route.endsWith('/voices') ? 'GET' : 'POST';
    const body =
      method === 'GET'
        ? undefined
        : JSON.stringify({
            ...(privateRoute ? { model: live ? 'radio' : 'narrator' } : {}),
            ...(!live ? { input: 'forbidden' } : {}),
            voice: 'alloy',
          });
    const valid = { ...headers, ...(route === path ? { 'X-Studio-Target': ref } : {}) };
    const invalid: Record<string, string | string[]>[] = [
      { ...valid, Host: 'other.invalid' },
      { ...valid, Authorization: 'obsolete' },
      { ...valid, Origin: 'http://127.0.0.1:9000' },
      { ...valid, Origin: 'https://external.invalid' },
      { ...valid, 'Sec-Fetch-Site': 'cross-site' },
      { ...valid, 'Sec-Fetch-Site': 'same-site' },
    ];
    if (privateRoute)
      invalid.push(
        { 'Sec-Fetch-Site': 'same-origin' },
        { ...valid, 'X-Studio': '0' },
        { 'X-Studio': '1' },
        { ...valid, 'Sec-Fetch-Site': 'none' },
      );
    if (route === path) invalid.push({ ...valid, 'X-Studio-Target': [ref, ref] });
    for (const h of invalid) {
      const duplicate = Array.isArray(h['X-Studio-Target']);
      const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        http(
          baseURL + route,
          { method, headers: { 'Content-Type': 'application/json', ...h } },
          resolve,
        )
          .on('error', reject)
          .end(body);
      });
      assert.equal(res.statusCode, duplicate ? 409 : 403, route);
      let content = '';
      for await (const chunk of res) content += chunk;
      const error = JSON.parse(content);
      assert.deepEqual(Object.keys(error).sort(), ['code', 'message', 'requestId', 'retryable']);
      assert.equal(error.code, duplicate ? 'UNAVAILABLE' : 'FORBIDDEN');
    }
  }
  const input = { input: '例子', voice: 'alloy' };
  for (const bad of ['', randomUUID(), await target('reader')])
    await preview('narrator', bad, input, 409);
  for (const alias of ['missing', 'radio', 'reader']) await preview(alias, ref, input, 409);
  for (const bad of [
    { input: '' },
    { input: '  ' },
    { input: 'x'.repeat(4001) },
    { pitch: 2.1 },
    { speed: 0.4 },
    { volume: 101 },
    { voice: 'Liora Mira' },
  ])
    await preview('narrator', ref, { ...input, ...bad }, 400);
  await preview('narrator', ref, { input: '例子' }, 400);
  for (const bad of [{ voice: 'marin' }, { sampleRate: 24000 }, { instructions: 'test' }])
    await preview('narrator', ref, { ...input, ...bad }, 422);
  await request(sessions, { voice: 'nova' }, 422);
  await request(speech, { ...input, voice: 'marin' }, 422);
  assert.deepEqual(await state(), before);
}

export async function checkVoicePreview() {
  const alias = 'private-reader';
  const input = { voice: 'alloy', input: 'preview-timeout' };
  const setup = async () => model(alias, 'OpenAI Speech', false, { ...standard, timeout: 1 });
  await setup();
  await model('disabled-voice', 'OpenAI Speech', false, standard, false);
  assert(!(await list()).some((v) => v.alias === 'disabled-voice'));
  const old = await target(alias);
  const before = await state();
  const previous = async () =>
    snapshot(
      (await studio('settings', undefined, 'GET')).models.find(
        (m: SavedModel) => m.alias === alias,
      ),
    );
  let ref = old;
  for (const change of ['base', 'model', 'recreate']) {
    const prior = await previous();
    if (change === 'recreate') {
      await studio('models/' + alias, undefined, 'DELETE');
      await setup();
    } else {
      await studio(
        'models',
        {
          ...prior,
          previous: prior,
          ...(change === 'base'
            ? { connection: { ...prior.connection, base: standard.base + '/changed' } }
            : { model: { ...prior.model, upstream: 'changed-model' } }),
        },
        'PUT',
      );
    }
    await preview(alias, ref, input, 409);
    const next = await target(alias);
    assert.notEqual(next, ref);
    ref = next;
  }
  await preview(alias, old, input, 409);
  assert.deepEqual(await state(), before);
  for (const [text, code] of [
    ['preview-denied', 'REJECTED'],
    ['preview-timeout', 'TRANSPORT'],
    ['preview-body-timeout', 'TRANSPORT'],
    ['broken-audio', 'FORMAT'],
  ]) {
    const count = (await stats())[speech] ?? 0;
    const error = await preview(alias, ref, { ...input, input: text }, 502);
    assert.equal(error.code, code);
    if (text.endsWith('timeout')) assert.match(error.message, /上游音频请求超时/);
    assert.equal((await stats())[speech], count + 1);
  }
  await studio('models/' + alias, undefined, 'DELETE');
  await studio('models/disabled-voice', undefined, 'DELETE');
}

export async function checkVoiceDownload() {
  const alias = 'qwen-audio-3.1-tts-plus';
  const ref = await target(alias);
  const [initial, local, view] = await state();
  const history = () => studio('billing?source=speech&alias=' + alias, undefined, 'GET');
  const prior = (await history()).totals;
  await preview(
    alias,
    ref,
    { voice: 'xunanchuan_v3.1', input: 'read-again', instructions: 'preview-direction' },
    200,
  );
  const after = await stats();
  const route = '/api/v1/services/audio/tts/SpeechSynthesizer';
  assert.equal(after[route], (initial[route] ?? 0) + 1);
  assert.equal(after.downloads, initial.downloads + 2);
  assert(!after.leaked && !after.unsafeDownloads);
  const report = await history();
  assert.equal(report.totals.calls, prior.calls + 1);
  assert.equal(Number(report.totals.tokens), Number(prior.tokens) + 9);
  assert(
    ![ref, 'read-again', 'preview-direction', 'RIFF', 'targetRef'].some((v) =>
      JSON.stringify(report).includes(v),
    ),
  );
  assert.deepEqual(await usage(), local);
  assert.deepEqual(await verifiedView(), view);
  console.log(
    'PASS voice access, target replacement, invalid inputs, single studio charge and anonymous retry',
  );
}
