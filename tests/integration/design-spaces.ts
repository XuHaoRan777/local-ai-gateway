import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { preset } from '../../packages/contracts/index.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { page, restart, send, type Headers } from './local-fixture.ts';
import { beforeAcceptance, waitUntil } from './vision.ts';
import { baseURL, mock, standard, stats } from './public-helpers.ts';
import { disconnectedRequest, sql } from './legacy-fixture.ts';

const root = '/v1/voice-designs';
const desk = '/studio/voice-designs';
const alias = 'design-test';
const key = randomUUID();
const config = {
  model: { alias, name: alias, enabled: true, protocol: 'Qwen TTS', upstream: 'qwen-audio-3.1-tts-plus',
    primary: true, template: preset('Qwen TTS'), vision: false, system: '' },
  connection: { ...standard, key, parallel: 6, timeout: 10 },
};
const input = (id: string = randomUUID(), prompt = 'qa-private-voice') =>
  ({ id, prompt, previewText: 'A quiet morning in the forest.' });
const text = { input: 'qa-private-utterance' };
const studio = (h: Headers) => 'X-Studio' in h;
const route = (h: Headers) => studio(h) ? desk : root;
const headers = (h: Headers, ref?: string) => ref ? { ...h, 'X-Studio-Target': ref } : h;
const read = (h: Headers, id: string, status = 200) => send(route(h) + '/' + id, status, h);
const refresh = (h: Headers, id: string, status = 200) =>
  send(route(h) + '/' + id + '/refresh', status, h, undefined, 'POST');
const speak = (h: Headers, id: string, status = 200) =>
  send(route(h) + '/' + id + '/speech', status, h, text);
const remove = (h: Headers, id: string, status = 200) =>
  send(route(h) + '/' + id, status, h, undefined, 'DELETE');
const collection = (h: Headers) => send(route(h), 200, h);
const target = async (h: Headers) =>
  (await collection(h)).targets.find((t: any) => t.alias === alias)?.targetRef;
const count = async (name: string) => (await stats())[name] ?? 0;
const total = () => sql('select count(*) from calls');
const create = (h: Headers, id: string, prompt?: string, status: number | number[] = 200) =>
  send(route(h), status, h, { ...input(id, prompt), ...(studio(h) ? { model: alias } : {}) });

async function edit(user: Headers, model: object, connection: object) {
  const { models } = await send('/studio/settings', 200, user);
  const previous = snapshot(models.find((m: SavedModel) => m.alias === alias));
  await send('/studio/models', 200, user, {
    previous, model: { ...previous.model, ...model }, connection: { ...previous.connection, ...connection },
  }, 'PUT');
}

async function denied(h: Headers, id: string, status = 404) {
  const before = [await stats(), total()];
  if (status === 404) assert(!(await collection(h)).designs.some((row: any) => row.id === id));
  if (status === 403) {
    await send(route(h), 403, h);
    await create(h, id, undefined, 403);
  }
  for (const result of [await read(h, id, status), await refresh(h, id, status),
    await speak(h, id, status), await remove(h, id, status)]) {
    assert(!result.originalRequestId && !result.diagnostic && !result.alias && !result.preview);
  }
  assert.deepEqual([await stats(), total()], before);
}

async function staleCreation(ref: string) {
  const old = [await stats(), total()];
  const id = randomUUID();
  await create(headers(page, ref), id, undefined, 409);
  await read(page, id, 404);
  assert.deepEqual([await stats(), total()], old);
}

async function checkTargets(id: string, ref: string) {
  const h = headers(page, ref);
  const original = await stats();
  await remove(page, id, 409);
  await refresh(page, id, 409);
  await speak(page, id, 409);
  for (const token of ['fake', ref + ', ' + ref]) {
    const bad = headers(page, token);
    await create(bad, randomUUID(), undefined, 409);
    await refresh(bad, id, 409);
    await remove(bad, id, 409);
    await speak(bad, id, 409);
  }
  await edit(page, { name: '已更名', primary: false }, { key, parallel: 5 });
  assert.deepEqual((await collection({})).targets, []);
  await create({}, randomUUID(), undefined, 422);
  await refresh(h, id, 409);
  await remove(h, id, 409);
  await speak(h, id, 409);
  assert((await read(page, id)).available);
  const oldSite = await target(page);
  await edit(page, {}, { base: standard.base + '/other' });
  await staleCreation(oldSite);
  await edit(page, {}, { base: standard.base });
  const oldKey = await target(page);
  await edit(page, {}, { key: randomUUID() });
  await staleCreation(oldKey);
  assert(!(await read(page, id)).available);
  const changed = headers(page, await target(page));
  await remove(changed, id, 409);
  await speak(changed, id, 409);
  await edit(page, {}, { key });
  assert((await read(page, id)).available);
  await edit(page, { enabled: false }, { enabled: false });
  assert(!(await target(page)));
  assert(!(await read(page, id)).available);
  await edit(page, { enabled: true }, { enabled: true });
  assert.deepEqual(await stats(), original);
  const valid = headers(page, await target(page));
  assert((await refresh(valid, id)).available);
  assert(Buffer.isBuffer(await speak(valid, id)));
}

export async function designSpaces() {
  await send('/studio/models', 200, page, config);
  const id = randomUUID();
  // 只比对本轮隔离栈的合成标识，不把模拟厂商 ID 输出到验证记录。
  async function hit(owner: string, action: 'query_voice' | 'speech' | 'delete_voice') {
    assert(['local', 'studio'].includes(owner));
    const voice = sql("select provider_voice_id from voice_designs where owner='" + owner + "' and id='" + id + "'");
    assert(voice.startsWith('qwen-audio-3.1-tts-plus-vd-'));
    const res = await fetch(mock + '/check-voice-action', {
      method: 'POST', headers: { Connection: 'close' }, body: JSON.stringify({ action, voice }),
    });
    assert.equal((await res.json()).match, true, action + ' must use the current owner’s voice');
  }
  const local = (await create({}, id)).design;
  assert.equal(local.status, 'pending');
  const localRequest = (await read({}, id)).originalRequestId;
  await denied(page, id);
  const ref = await target(page);
  assert(ref);
  const ui = headers(page, ref);
  await create(ui, id);
  const studioRequest = (await read(page, id)).originalRequestId;
  assert.notEqual(localRequest, studioRequest);
  assert((await refresh(ui, id)).available);
  await hit('studio', 'query_voice');
  assert.equal((await read({}, id)).status, 'pending');
  assert((await refresh({}, id)).available);
  await hit('local', 'query_voice');
  assert(Buffer.isBuffer(await speak({}, id)));
  await hit('local', 'speech');
  await checkTargets(id, ref);
  await hit('studio', 'speech');

  await denied({ ...page, 'X-Studio-Session': 'invalid' }, id, 403);
  await denied({ Authorization: 'Bearer invalid' }, id, 403);
  const before = [await stats(), total()];
  for (const h of [{ 'X-Owner': 'studio' }, { 'X-Project-Id': randomUUID() }, { 'X-Studio-Target': ref }] as Headers[]) {
    await send(root, 400, h, input());
    await send(root, 400, h);
  }
  await send(root, 400, {}, { ...input(), owner: 'studio' });
  await send(root, 400, {}, { ...input(), model: alias });
  await edit(page, { primary: true }, { key });
  const cancelledId = randomUUID();
  await beforeAcceptance(input(cancelledId), root);
  await read({}, cancelledId, 404);
  assert.deepEqual([await stats(), total()], before);
  const studioOnly = randomUUID();
  await create(headers(page, await target(page)), studioOnly);
  await denied({}, studioOnly);
  sql(`update voice_designs set owner='project:' || gen_random_uuid() where id='${studioOnly}'`);
  await denied(page, studioOnly);
  await denied({}, studioOnly);
  const n = await count('create_voice');
  const duplicate = await Promise.all([cancelledId, cancelledId.toUpperCase()].map(value =>
    create({}, value, 'qa-late', [200, 409])));
  assert.equal(duplicate.filter(result => result.design).length, 1);
  assert.equal(duplicate.filter(result => result.code === 'CONFLICT').length, 1);
  assert.equal(await count('create_voice'), n + 1);
  await denied(page, cancelledId);
  assert.equal((await remove({}, cancelledId)).remoteDeletion, 'deleted');
  const slow = randomUUID();
  await create({}, slow, 'qa-slow-query');
  const queries = await count('query_voice');
  const pending = refresh({}, slow);
  await waitUntil(async () => await count('query_voice') > queries);
  await edit(page, { primary: false }, {});
  assert.equal((await pending).available, false);
  const locked = await stats();
  await speak({}, slow, 422);
  await refresh({}, slow, 422);
  assert.equal((await remove({}, slow)).remoteDeletion, 'not_sent');
  assert.deepEqual(await stats(), locked);
  await edit(page, { primary: true }, { parallel: 1 });
  assert.equal((await remove({}, slow)).remoteDeletion, 'deleted');
  console.log('PASS same voice ID in two spaces, no cross-read or cross-delete, disconnect and default changes');

  const beforeCancel = await send('/v1/usage', 200);
  const controller = new AbortController();
  const disconnect = randomUUID();
  const closed = await count('pcmClosed');
  const previous = await count('/api/v1/services/audio/tts/SpeechSynthesizer');
  const call = request(baseURL + root + '/' + id + '/speech', {
    method: 'POST', agent: false, signal: controller.signal,
    headers: { 'Content-Type': 'application/json', 'X-QA-Disconnect': disconnect },
  });
  const response = once(call, 'response');
  response.catch(() => {});
  call.end(JSON.stringify({ input: 'pcm-wait' }));
  await waitUntil(async () => await count('/api/v1/services/audio/tts/SpeechSynthesizer') > previous);
  const busy = randomUUID();
  assert.equal((await create({}, busy, undefined, 429)).code, 'BUSY');
  await read({}, busy, 404);
  assert.equal((await refresh({}, id, 429)).code, 'BUSY');
  assert.equal((await remove({}, id)).remoteDeletion, 'not_sent');
  controller.abort();
  await assert.rejects(response, { code: 'ABORT_ERR' });
  // 客户端中止、网关收到断连、模拟厂商停止发送和释放连接槽分别取证。
  await waitUntil(async () => disconnectedRequest() === disconnect);
  await waitUntil(async () => await count('pcmClosed') === closed + 1);
  await waitUntil(async () => (await send('/v1/usage', 200)).active === 0);
  const cancelled = await send('/v1/usage', 200);
  assert.equal(cancelled.failed, beforeCancel.failed + 1);
  assert.equal(cancelled.calls, beforeCancel.calls + 1);
  assert.equal((await remove({}, id)).remoteDeletion, 'deleted');
  await hit('local', 'delete_voice');
  assert.equal((await read(page, id)).originalRequestId, studioRequest);
  await edit(page, {}, { parallel: 4 });
  const orphan = randomUUID();
  await create({}, orphan, 'qa-delete-timeout');
  const prior = await stats();
  const lost = create({}, busy, 'timeout').catch(() => undefined);
  const deleting = remove({}, orphan).catch(() => undefined);
  await waitUntil(async () => (await count('create_voice')) > prior.create_voice &&
    (await count('delete_voice')) > prior.delete_voice);
  await restart();
  await Promise.all([lost, deleting]);
  assert.equal((await send('/v1/usage', 200)).active, 0);
  const unknown = await read({}, busy);
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.diagnostic.upstreamState, 'possible');
  assert.equal((await remove({}, orphan)).remoteDeletion, 'unknown');
  await create({}, busy, 'timeout', 409);
  assert.equal(await count('create_voice'), prior.create_voice + 1);
  assert.equal(await count('delete_voice'), prior.delete_voice + 1);
  assert.equal((await refresh({}, orphan)).remoteDeletion, 'failed');
  assert.equal((await remove({}, orphan)).remoteDeletion, 'deleted');
  assert.equal((await read(page, id)).originalRequestId, studioRequest);
  assert.equal((await read({}, id)).originalRequestId, localRequest);
  assert.equal((await read({}, id)).status, 'deleted');
  const oldRef = await target(page);
  const selected = headers(page, oldRef);
  assert.equal((await remove(selected, id)).remoteDeletion, 'deleted');
  await hit('studio', 'delete_voice');
  const staleId = randomUUID();
  await create(selected, staleId);
  await send('/studio/models/' + alias, 200, page, undefined, 'DELETE');
  await send('/studio/models', 200, page, config);
  await staleCreation(oldRef);
  const stale = await stats();
  await remove(headers(page, await target(page)), staleId, 409);
  assert.equal((await remove(page, staleId)).remoteDeletion, 'not_sent');
  assert.deepEqual(await stats(), stale);
  assert.equal(sql("select count(*) from voice_designs where row_to_json(voice_designs)::text ~ 'qa-private|A quiet'"), '0');
  assert.equal(sql("select count(*) from calls where row_to_json(calls)::text ~ 'qa-private|A quiet'"), '0');
  console.log('PASS design connection capacity, cancellation, reboot recovery, credential and model identity');
}
