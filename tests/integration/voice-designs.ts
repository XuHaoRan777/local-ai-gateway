import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createGateway, GatewayError } from '../../packages/sdk/index.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { checkDesignDesktop } from '../e2e/voice-designs.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, checkResponse, guideExample } from '../unit/public-contract.ts';
import { baseURL, example, mock, request, seen, speech, standard, stats, studio, usage, verifiedView } from './public-helpers.ts';
import { page, send, admissionFixture } from './project-fixture.ts';
import { beforeAcceptance, waitUntil } from './vision.ts';
import { metricFor } from './diagnostics.ts';
import { sql } from './legacy-fixture.ts';

const root = '/v1/voice-designs';
const item = root + '/{id}';
const desk = '/studio/voice-designs';
const plus = 'qwen-audio-3.1-tts-plus';
const speak = guideExample('post', item + '/speech').request;
const sdk = createGateway(baseURL);
const body = (prompt: string) => ({ ...example(root), id: randomUUID(), prompt });
const count = async (key: string) => (await stats())[key] ?? 0;
const remove = async (id: string) => (await sdk.deleteVoiceDesign(id)).data.remoteDeletion;
const refresh = async (id: string) => (await sdk.refreshVoiceDesign(id)).data;
const detail = async (id: string) => (await sdk.voiceDesign(id)).data;

function examples() {
  const { cwd, dispose } = consumer();
  try {
    for (const mode of ['direct', 'sdk']) {
      const id = randomUUID();
      for (const action of ['designs','design-create','design-get','design-refresh','design-speech','design-delete']) {
        const run = spawnSync(process.execPath, ['examples/' + mode + '.ts', baseURL, action, id],
          { cwd, encoding: 'utf8', timeout: 15000 });
        assert.equal(run.status, 0, mode + ' ' + action + ' ' + run.stderr);
        assert(!run.stdout.includes('-vd-'));
      }
      const fail = spawnSync(process.execPath, ['examples/' + mode + '.ts', baseURL, 'design-speech', id],
        { cwd, encoding: 'utf8', timeout: 15000 });
      assert.equal(fail.status, 1);
    }
  } finally {
    dispose();
  }
}

async function publicFlow() {
  const local = await usage();
  const view = await verifiedView();
  const catalog = await request(root);
  assert.deepEqual(catalog.targets.map((t: any) => t.alias), [plus]);
  assert.equal(catalog.designs.length, 0);
  const input = example(root);
  const { id } = input;
  const initial = await stats();
  for (const extra of [{ model: plus }, { owner: 'studio' }, { voice_id: id }, { file: 'private' },
    { url: 'https://example.org' }, { prompt: ' ' }, { previewText: 'a'.repeat(14) }, { prompt: '字'.repeat(501) }])
    await request(root, { ...input, ...extra }, 400);
  await send(root, 400, { 'X-Studio-Target': id }, input);
  await send(root + '?owner=studio', 400);
  await beforeAcceptance(input, root);
  assert.deepEqual(await stats(), initial);
  assert.deepEqual(await usage(), local);
  const created = await request(root, input);
  assert.equal(created.design.status, 'pending');
  assert.equal(Buffer.from(created.preview.base64, 'base64').readUInt32LE(24), 24000);
  assert(!JSON.stringify(created).includes('-vd-'));
  await request(root, input, 409);
  const path = root + '/' + id;
  const original = await sdk.voiceDesign(id);
  assert.notEqual(original.xRequestId, original.originalRequestId);
  assert.equal(original.data.originalRequestId, original.originalRequestId);
  checkResponse(api.paths[item].get, 200, original.contentType, original.data);
  seen.add(item);
  const row = await metricFor(original.data.originalRequestId);
  assert.deepEqual([row.source, row.purpose, row.kind, row.metrics.upstreamCalls, row.metrics.outputAudioMs],
    ['voice_design', 'voice_design', 'speech', 1, 1000]);
  assert.deepEqual(row.units, {});
  assert(row.metrics.totalMs !== null && row.metrics.firstAudioMs != null);
  await send(path + '/speech', 409, {}, speak);
  await send(path + '/refresh', 400, {}, {});
  await send(path, 400, {}, { owner: 'studio' }, 'DELETE');
  assert.equal(await count('create_voice'), (initial.create_voice ?? 0) + 1);
  const ready = await refresh(id);
  assert(ready.available && ready.checkedAt);
  checkResponse(api.paths[item + '/refresh'].post, 200, 'application/json', ready);
  seen.add(item + '/refresh');
  const product = await sdk.designSpeech(id, speak);
  checkResponse(api.paths[item + '/speech'].post, 200, product.contentType, product.data);
  seen.add(item + '/speech');
  assert.equal(product.audio?.durationMs, 1000);
  const used = await metricFor(product.xRequestId!);
  assert.deepEqual([used.source, used.metrics.outputAudioMs, used.metrics.downloads], ['speech', 1000, 1]);
  assert.equal((await usage()).calls, local.calls + 2);
  await send(path + '/speech', 400, {}, { ...speak, voice: 'other' });
  await send(path + '/speech', 400, {}, { input: 'x'.repeat(4001) });
  await send(path + '/speech', 502, {}, { input: 'wrong-rate' });
  await beforeAcceptance(speak, path + '/speech');
  await bypass(id);
  const deleted = (await sdk.deleteVoiceDesign(id)).data;
  checkResponse(api.paths[item].delete, 200, 'application/json', deleted);
  assert.deepEqual([deleted.status, deleted.remoteDeletion, deleted.available], ['deleted', 'deleted', false]);
  const end = await stats();
  await assert.rejects(sdk.designSpeech(id, speak), (e: GatewayError) => e.details.status === 409);
  assert.equal(await remove(id), 'deleted');
  assert.deepEqual(await stats(), end);
  assert.deepEqual(await verifiedView(), view);
}

async function bypass(id: string) {
  const saved = snapshot((await studio('settings', undefined, 'GET')).models.find((m: SavedModel) => m.alias === plus));
  const voice = sql("select provider_voice_id from voice_designs where owner='local' and id='" + id + "'");
  assert.match(voice, /^qwen-audio-3\.1-tts-plus-vd-[a-z0-9-]+$/);
  const before = await stats();
  for (const voices of [[voice], ['longanlingxin_v3.1', voice]]) {
    const input = { ...saved, previous: saved, model: { ...saved.model, voices } };
    await send('/studio/preview', 422, page, input);
    await send('/studio/models', 422, page, input, 'PUT');
  }
  await send(speech, 422, { 'X-Verify-Capability': '1' }, { ...speak, voice });
  await send(speech + '/stream', 422, {}, { ...speak, voice });
  await send(speech, 422, {}, { ...speak, voice, format: 'wav', sampleRate: 24000,
    alignment: { granularity: 'character' } });
  assert.equal((await send('/v1/realtime/sessions', 422, {}, { voice })).code, 'VOICE');
  await send('/studio/audio/speech', 422, page, { ...speak, voice, model: plus });
  for (const url of ['/v1/models', '/v1/voices', '/v1/models?view=verification', '/v1/models?view=speech',
    '/v1/models?view=alignment', '/v1/models?view=purposes', '/studio/voices', '/studio/settings',
    '/studio/capability-tests', '/studio/billing?view=metrics&purpose=voice_design', desk, root]) {
    const data = await send(url, 200, url.startsWith('/studio/') ? page : {});
    assert(!JSON.stringify(data).includes(voice));
  }
  assert.deepEqual(await stats(), before);
}

async function anomalies() {
  for (const prompt of ['qa-system', 'qa-prefix', 'qa-existing', 'qa-wrong-model', 'qa-broken', 'denied', 'timeout']) {
    const input = body(prompt);
    const failure = await request(root, input, 502);
    const row = await detail(input.id);
    assert.equal(row.originalRequestId, failure.requestId);
    assert.equal(row.diagnostic?.retryable, false);
    assert.equal(row.status, prompt === 'qa-broken' ? 'pending' : prompt === 'denied' ? 'failed' : 'unknown');
    const before = await stats();
    if (prompt === 'qa-broken') {
      assert.equal(await remove(input.id), 'deleted');
    } else {
      await send(root + '/' + input.id + '/refresh', 409, {}, undefined, 'POST');
      assert.equal(await remove(input.id), 'not_sent');
      assert.deepEqual(await stats(), before);
    }
  }
  for (const [prompt, status] of Object.entries({
    'qa-deploying': 'pending', 'qa-reject': 'rejected', 'qa-expired': 'unavailable', 'qa-missing': 'unavailable',
    'qa-query-id': 'unknown', 'qa-query-model': 'unknown', 'qa-status': 'unknown', 'qa-conflicting': 'unknown',
  })) {
    const input = body(prompt);
    await sdk.createVoiceDesign(input);
    assert.equal((await refresh(input.id)).status, status);
    await send(root + '/' + input.id + '/speech', 409, {}, speak);
    assert.equal(await remove(input.id), 'deleted');
  }
  for (const prompt of ['qa-delete-deny', 'qa-delete-unknown', 'qa-delete-lost', 'qa-delete-conflicting', 'qa-delete-timeout']) {
    const input = body(prompt);
    await sdk.createVoiceDesign(input);
    const first = await remove(input.id);
    if (prompt === 'qa-delete-deny') assert.equal(first, 'failed');
    else {
      assert.equal(first, 'unknown');
      const before = await stats();
      assert.equal(await remove(input.id), 'unknown');
      assert.deepEqual(await stats(), before);
      const checked = await refresh(input.id);
      assert.equal(checked.status, 'deleted');
      if (prompt === 'qa-delete-lost' || prompt === 'qa-delete-conflicting') {
        assert.equal(checked.remoteDeletion, 'unknown');
        continue;
      }
      assert.equal(checked.remoteDeletion, 'failed');
    }
    assert.equal(await remove(input.id), 'deleted');
  }
}

async function collisions() {
  const { targets } = await collection();
  const ref = targets.find((t: any) => t.alias === plus).targetRef;
  const h = { ...page, 'X-Studio-Target': ref };
  const prior = body('qa-held-by-studio');
  await send(desk, 200, h, { ...prior, model: plus });
  const priorKey = "owner='studio' and id='" + prior.id + "'";
  const previous = sql('select provider_voice_id from voice_designs where ' + priorKey);
  assert.match(previous, /^qwen-audio-3.1-tts-plus-vd-[a-f0-9-]+$/);
  // 在模拟厂商回包前制造前缀正确的既有 ID 冲突。两次均只动本次隔离栈。
  for (const source of ['configuration', 'other-owner']) {
    const input = body('qa-collision');
    const pending = send(root, 502, {}, input);
    let voice = '';
    await waitUntil(async () => {
      voice = (await (await fetch(mock + '/held-design')).json()).voice;
      return !!voice;
    });
    assert.match(voice, /^qwen-audio-3.1-tts-plus-vd-[a-f0-9-]+$/);
    const existing = source === 'configuration';
    try {
      if (existing) {
        const saved = snapshot((await studio('settings', undefined, 'GET')).models.find((m: SavedModel) => m.alias === plus));
        await studio('models', { connection: { ...standard, key: randomUUID() },
          model: { ...saved.model, primary: false, alias: 'design-conflict', voices: [voice] } });
      } else sql("update voice_designs set provider_voice_id='" + voice + "' where " + priorKey);
      await fetch(mock + '/release-design');
      assert.equal((await pending).code, 'FORMAT');
      const conflict = await detail(input.id);
      assert.equal(conflict.status, 'unknown');
      assert.equal(conflict.diagnostic?.upstreamState, 'received');
      const before = await stats();
      await send(root + '/' + input.id + '/refresh', 409, {}, undefined, 'POST');
      await send(root + '/' + input.id + '/speech', 409, {}, speak);
      assert.equal(await remove(input.id), 'not_sent');
      assert.deepEqual(await stats(), before);
    } finally {
      if (existing) await studio('models/design-conflict', undefined, 'DELETE');
      else sql("update voice_designs set provider_voice_id='" + previous + "' where " + priorKey);
    }
  }
  await send(desk + '/' + prior.id, 200, h, undefined, 'DELETE');
}

const collection = () => studio('voice-designs', undefined, 'GET');

async function races() {
  const readFailure = body('qa-read-after-success');
  admissionFixture('design-read');
  await assert.rejects(sdk.createVoiceDesign(readFailure), (e: GatewayError) =>
    e.details.status === 500 && e.details.diagnostic?.upstreamState === 'received' &&
    e.details.diagnostic.duplicateChargeRisk === true);
  assert.equal((await detail(readFailure.id)).status, 'pending');
  assert.equal(await remove(readFailure.id), 'deleted');
  for (const mode of ['commit', 'rollback', 'settle', 'unsettled'] as const) {
    const input = body('receipt');
    const before = await count('create_voice');
    admissionFixture(mode);
    await send(root, mode === 'rollback' ? 500 : 200, {}, input);
    if (mode === 'rollback') {
      await send(root + '/' + input.id, 404);
      await sdk.createVoiceDesign(input);
    }
    assert.equal(await count('create_voice'), before + 1);
    assert.equal((await detail(input.id)).status, 'pending');
    assert.equal(await remove(input.id), 'deleted');
  }
  for (const mode of ['delete-commit', 'delete-inflight', 'delete-rollback', 'delete-settle'] as const) {
    const input = body('receipt');
    await sdk.createVoiceDesign(input);
    const before = await count('delete_voice');
    admissionFixture(mode);
    if (mode === 'delete-rollback') {
      await send(root + '/' + input.id, 500, {}, undefined, 'DELETE');
      assert.equal((await detail(input.id)).status, 'pending');
    } else {
      assert.equal(await remove(input.id), mode === 'delete-settle' ? 'deleted' : 'not_sent');
    }
    assert.equal(await count('delete_voice'), before + Number(mode === 'delete-settle'));
    assert.equal(await remove(input.id), 'deleted');
    assert.equal(await count('delete_voice'), before + 1);
  }
  const late = body('qa-late');
  const before = await count('create_voice');
  const creating = sdk.createVoiceDesign(late);
  await waitUntil(async () => await count('create_voice') > before);
  assert.equal(await remove(late.id), 'not_sent');
  assert.equal((await creating).data.design.status, 'deleted');
  assert.equal(await remove(late.id), 'deleted');
  const query = body('qa-slow-query');
  await sdk.createVoiceDesign(query);
  const read = await count('query_voice');
  const updating = refresh(query.id);
  await waitUntil(async () => await count('query_voice') > read);
  assert.equal(await remove(query.id), 'deleted');
  assert.equal((await updating).status, 'deleted');
  const slow = body('qa-slow-delete');
  await sdk.createVoiceDesign(slow);
  assert((await refresh(slow.id)).available);
  const n = await count('delete_voice');
  const deleting = remove(slow.id);
  await waitUntil(async () => await count('delete_voice') > n);
  assert.equal(await remove(slow.id), 'pending');
  await send(root + '/' + slow.id + '/speech', 409, {}, speak);
  assert.equal(await deleting, 'deleted');
  assert.equal(await count('delete_voice'), n + 1);
}

export async function checkVoiceDesigns() {
  await publicFlow();
  console.log('PASS design discovery, preview, detail, one-shot WAV, diagnostics, saved voice exclusion');
  await collisions();
  console.log('PASS design provider ID conflicts');
  await anomalies();
  console.log('PASS design malformed and missing responses');
  await races();
  console.log('PASS design transaction and recovery cases');
  examples();
  console.log('PASS design examples');
  await checkDesignDesktop();
  const report = await studio('billing?view=metrics&purpose=voice_design&group=purpose', undefined, 'GET');
  assert.equal(report.groups[0].key, 'voice_design');
  assert(report.logs.every((row: any) => row.source === 'voice_design' && row.metrics.upstreamCalls === 1));
  assert(!/qa-sensitive|preview_text|-vd-|voice_prompt/.test(JSON.stringify(report)));
  assert.equal(sql(`select count(*) from calls where row_to_json(calls)::text ~ 'qa-sensitive|-vd-|qa-delete-|qa-slow-'`), '0');
  console.log('PASS design bad previews, wrong IDs, deletion receipts, races, commit recovery, both examples');
}
