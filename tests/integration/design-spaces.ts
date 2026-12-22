import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { preset } from '../../packages/contracts/index.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import {
  admin, bearer, blocked, change, code, issue, list, page, pair, path, restart, revoke,
  send, type Headers,
} from './project-fixture.ts';
import { limits, saveLimits } from './project-limits.ts';
import { setProject } from './project-defaults.ts';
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
    assert.match(owner, /^(local|studio|project:[a-f0-9-]{36})$/);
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

  let user = admin((await pair('enable')).session);
  const project = async () => issue(user, await send(path, 201, user, { name: '音色空间' }));
  const p = await project(), other = await project();
  let a = bearer(p.token);
  const b = bearer(other.token);
  const current = async () => (await list(user)).find(row => row.id === p.id)!;
  await denied(a, id);
  await denied(b, id);
  await denied(page, id, 403);
  await denied(admin('invalid'), id, 403);
  await denied({}, id, 403);
  await denied(bearer('invalid'), id, 403);
  await denied({ ...page, ...a }, id, 403);
  for (const h of [{ 'X-Owner': 'studio' }, { 'X-Project-Id': other.id }, { 'X-Studio-Target': ref }] as Headers[]) {
    await send(root, 403, { ...a, ...h }, input());
    await send(root, 403, { ...a, ...h });
  }
  await send(root, 400, a, { ...input(), owner: other.id });
  await send(root, 400, a, { ...input(), model: alias });
  assert.deepEqual((await collection(a)).targets, []);
  await setProject(user, p.id, 'speech', alias);
  await setProject(user, other.id, 'speech', alias);
  const before = [await stats(), total()];
  await beforeAcceptance(input(id), root, a);
  await blocked('calls', () => create(a, id, undefined, 409), async () => {
    await setProject(user, p.id, 'speech', null);
  });
  await create(a, id, undefined, 422);
  await setProject(user, p.id, 'speech', alias);
  await blocked('calls', () => create(a, id, undefined, 403), async () => {
    await revoke(user, await current());
  });
  await denied(a, id, 403);
  a = bearer((await issue(user, await current())).token);
  assert.deepEqual([await stats(), total()], before);
  await saveLimits(user, p.id, 1, 1);
  const n = await count('create_voice');
  const duplicate = await Promise.all([id, id.toUpperCase()].map(value => create(a, value, 'qa-late', [200, 409])));
  assert.equal(duplicate.filter(result => result.design).length, 1);
  assert.equal(duplicate.filter(result => result.code === 'CONFLICT').length, 1);
  assert.equal(await count('create_voice'), n + 1);
  assert.equal((await send('/v1/usage', 200, a)).blocked, 0);
  const original = (await read(a, id)).originalRequestId;
  assert(![localRequest, studioRequest].includes(original));
  await denied(b, id);
  await create(b, id);
  assert.equal((await read(b, id)).status, 'pending');
  assert((await refresh(a, id)).available);
  await hit('project:' + p.id, 'query_voice');
  assert.equal((await read(b, id)).status, 'pending');
  const limited = randomUUID();
  const frozen = await stats();
  assert.equal((await create(a, limited, undefined, 429)).code, 'PROJECT_MONTHLY_LIMIT');
  assert.equal((await speak(a, id, 429)).code, 'PROJECT_MONTHLY_LIMIT');
  await read(a, limited, 404);
  assert.deepEqual(await stats(), frozen);
  assert.equal((await send('/v1/usage', 200, a)).blocked, 2);
  await saveLimits(user, p.id, null, 1);
  const active = await count('create_voice');
  const first = create(a, limited, 'qa-late');
  await waitUntil(async () => await count('create_voice') > active);
  assert.equal((await speak(a, id, 429)).code, 'PROJECT_CONCURRENCY_LIMIT');
  await first;
  await denied(b, limited);
  await denied(user, limited);
  assert.equal((await remove(a, limited)).remoteDeletion, 'deleted');
  assert.equal(sql("select count(distinct provider_voice_id) from voice_designs where id='" + id + "'"), '4');
  assert((await refresh(b, id)).available);
  await hit('project:' + other.id, 'query_voice');
  assert(Buffer.isBuffer(await speak(b, id)));
  await hit('project:' + other.id, 'speech');
  assert(Buffer.isBuffer(await speak(a, id)));
  await hit('project:' + p.id, 'speech');
  await change(user, await current(), true, '甲改名');
  for (const action of [refresh, speak, remove]) {
    const prev = [await stats(), total()];
    await blocked(action === speak ? 'calls' : 'voice_designs', () => action(a, id, 403), async () => {
      await change(user, await current(), false);
    });
    await denied(a, id, 403);
    await change(user, await current(), true);
    assert.deepEqual([await stats(), total()], prev);
    assert.equal((await read(a, id)).originalRequestId, original);
  }
  await revoke(user, await current());
  a = bearer((await issue(user, await current())).token);
  assert.equal((await read(a, id)).originalRequestId, original);
  const slow = randomUUID();
  await create(b, slow, 'qa-slow-query');
  const queries = await count('query_voice');
  const pending = refresh(b, slow);
  await waitUntil(async () => await count('query_voice') > queries);
  await setProject(user, other.id, 'speech', null);
  assert.equal((await pending).available, false);
  await create(b, id, undefined, 409);
  assert(!(await read(b, id)).available);
  const locked = await stats();
  await speak(b, id, 422);
  await refresh(b, id, 422);
  assert.equal((await remove(b, id)).remoteDeletion, 'not_sent');
  assert.deepEqual(await stats(), locked);
  await setProject(user, other.id, 'speech', alias);
  assert.equal((await remove(b, id)).remoteDeletion, 'deleted');
  await hit('project:' + other.id, 'delete_voice');
  assert.equal((await remove(b, slow)).remoteDeletion, 'deleted');
  assert((await read(a, id)).available);
  console.log('PASS same voice ID in four spaces, revocation, route changes, monthly and concurrent admission');

  await saveLimits(user, p.id, null, 3);
  await edit(user, {}, { parallel: 1 });
  const beforeCancel = await send('/v1/usage', 200, a);
  const controller = new AbortController();
  const disconnect = randomUUID();
  const closed = await count('pcmClosed');
  const previous = await count('/api/v1/services/audio/tts/SpeechSynthesizer');
  const call = request(baseURL + root + '/' + id + '/speech', {
    method: 'POST', agent: false, signal: controller.signal,
    headers: { ...a, 'Content-Type': 'application/json', 'X-QA-Disconnect': disconnect },
  });
  const response = once(call, 'response');
  response.catch(() => {});
  call.end(JSON.stringify({ input: 'pcm-wait' }));
  await waitUntil(async () => await count('/api/v1/services/audio/tts/SpeechSynthesizer') > previous);
  const busy = randomUUID();
  assert.equal((await create(a, busy, undefined, 429)).code, 'BUSY');
  await read(a, busy, 404);
  assert.equal((await refresh(a, id, 429)).code, 'BUSY');
  assert.equal((await remove(a, id)).remoteDeletion, 'not_sent');
  controller.abort();
  await assert.rejects(response, { code: 'ABORT_ERR' });
  // 客户端中止、网关收到断连、模拟厂商停止发送和项目释放并发槽分别取证。
  await waitUntil(async () => disconnectedRequest() === disconnect);
  await waitUntil(async () => await count('pcmClosed') === closed + 1);
  await waitUntil(async () => (await limits(user, p.id)).active === 0);
  const cancelled = await send('/v1/usage', 200, a);
  assert.equal(cancelled.failed, beforeCancel.failed + 1);
  assert.equal(cancelled.calls, beforeCancel.calls + 1);
  assert.equal((await limits(user, p.id)).used, cancelled.calls);
  await saveLimits(user, p.id, 0, 0);
  assert.equal((await remove(a, id)).remoteDeletion, 'deleted');
  await hit('project:' + p.id, 'delete_voice');
  assert.equal((await read(user, id)).originalRequestId, studioRequest);
  await saveLimits(user, p.id, null, null);
  await edit(user, {}, { parallel: 4 });
  const orphan = randomUUID();
  await create(a, orphan, 'qa-delete-timeout');
  const prior = await stats();
  const lost = create(a, busy, 'timeout').catch(() => undefined);
  const deleting = remove(a, orphan).catch(() => undefined);
  await waitUntil(async () => (await count('create_voice')) > prior.create_voice &&
    (await count('delete_voice')) > prior.delete_voice);
  await restart();
  await Promise.all([lost, deleting]);
  user = admin((await pair('unlock')).session);
  assert.equal((await limits(user, p.id)).active, 0);
  const unknown = await read(a, busy);
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.diagnostic.upstreamState, 'possible');
  assert.equal((await remove(a, orphan)).remoteDeletion, 'unknown');
  await create(a, busy, 'timeout', 409);
  assert.equal(await count('create_voice'), prior.create_voice + 1);
  assert.equal(await count('delete_voice'), prior.delete_voice + 1);
  assert.equal((await refresh(a, orphan)).remoteDeletion, 'failed');
  assert.equal((await remove(a, orphan)).remoteDeletion, 'deleted');
  assert.equal((await read(user, id)).originalRequestId, studioRequest);
  await pair('disable', code('disable'), user);
  assert.equal((await read({}, id)).originalRequestId, localRequest);
  await denied({}, limited);
  await edit(page, { primary: true }, { key });
  assert((await read({}, id)).available);
  assert.equal((await remove({}, id)).remoteDeletion, 'deleted');
  await hit('local', 'delete_voice');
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
