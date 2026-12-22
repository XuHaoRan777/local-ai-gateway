import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  purposes,
  type Purpose,
  type ProjectPurpose,
  type PurposeCatalog,
} from '../../packages/contracts/purposes.ts';
import {
  snapshot as modelSnapshot,
  type SavedModel,
} from '../../apps/web/src/features/settings/modelConfig.ts';
import { api, matches, matchesLegacyModels } from '../unit/public-contract.ts';
import { path as tests, manifest, pick } from './test-batches.ts';
import { chat, images, edits, speech, stats, sessions } from './public-helpers.ts';
import {
  page,
  path,
  pair,
  admin,
  bearer,
  blocked,
  send,
  snapshot,
  duplicates,
  accessPath,
  code,
  type Headers,
} from './project-fixture.ts';
import { body, sdk } from './project-resources.ts';
import { ticket } from './project-live.ts';
import { waitUntil } from './vision.ts';
import { routedCalls, liveRoutes } from './project-calls.ts';

export const defaultsPath = (id: string) => path + '/' + id + '/purpose-defaults';
const catalog = '/v1/models?view=purposes';
const globalPath = '/studio/purpose-defaults';
const settings = (user: Headers) => send('/studio/settings', 200, user);
const read = async (user: Headers, id: string): Promise<ProjectPurpose[]> =>
  (await send(defaultsPath(id), 200, user)).purposes;
const find = async (user: Headers, id: string, purpose: Purpose) =>
  (await read(user, id)).find((p) => p.purpose === purpose)!;
const write = (user: Headers, id: string, input: object, status: number | number[] = 200) =>
  send(defaultsPath(id), status, user, input, 'PUT');
export async function setProject(
  user: Headers,
  id: string,
  purpose: Purpose,
  alias?: string | null,
) {
  const { revision } = await find(user, id, purpose);
  return write(user, id, {
    purpose,
    revision,
    mode: alias === undefined ? 'inherit' : alias === null ? 'off' : 'assign',
    alias: alias ?? undefined,
  });
}
export async function deniedSettings(id: string, h: Headers) {
  await send(path + '/' + id + '/limits', 403, h);
  await send(path + '/' + id + '/limits', 403, h, {}, 'PUT');
  await send(defaultsPath(id), 403, h);
  await write(h, id, { purpose: 'chat', mode: 'off', revision: 'old' }, 403);
}
const directory = async (h: Headers): Promise<PurposeCatalog> => send(catalog, 200, h);
const entry = async (h: Headers, purpose: Purpose) =>
  (await directory(h)).purposes.find((p) => p.purpose === purpose)!;

export async function projectRoutes(
  user: Headers,
  id: string,
  other: string,
  a: Headers,
  b: Headers,
  primary: (alias: string) => Promise<void>,
  pause: () => Promise<void>,
  restore: () => Promise<void>,
) {
  const set = (purpose: Purpose, alias?: string | null) => setProject(user, id, purpose, alias);
  const client = sdk(a.Authorization.slice(7));
  const before = await snapshot();
  const initial = await read(user, id);
  assert.deepEqual(
    initial.map((p) => p.purpose),
    purposes,
  );
  assert(initial.every((p) => p.projectMode === 'inherit' && p.configuredAlias === null));
  assert(
    initial.every((row) => !('verification' in row) && !row.candidates.includes('project-none')),
  );
  assert.doesNotMatch(JSON.stringify(initial), /private-only|custom-secret|mock:9090/);
  const active = await directory(a);
  const peer = await directory(b);
  const choices = (data: PurposeCatalog) =>
    data.purposes.map((p) => (p.status === 'callable' ? { ...p, verification: undefined } : p));
  assert.deepEqual(choices(active), choices(peer));
  const firstSample = (data: PurposeCatalog) => {
    const item = data.purposes.find((p) => p.purpose === 'chat')!;
    assert(item.status === 'callable');
    return item.verification[0].status;
  };
  assert.equal(firstSample(active), 'failed');
  assert.equal(firstSample(peer), 'unverified');
  assert.deepEqual(active, (await client.purposes()).data);
  assert(matches(api.components.schemas.PurposeCatalog, active));
  const stale = admin((await pair('unlock')).session);
  await send(accessPath, 200, stale, undefined, 'DELETE');
  for (const h of [
    {},
    page,
    stale,
    a,
    b,
    { ...user, ...a },
    { ...user, Origin: 'null' },
    { ...user, 'Sec-Fetch-Site': 'cross-site' },
    { ...page, ...b },
  ]) {
    await deniedSettings(id, h);
    await deniedSettings(other, h);
    await send(globalPath, 403, h, {}, 'PUT');
  }
  const global = async () =>
    (await settings(user)).purposeDefaults.find((r: ProjectPurpose) => r.purpose === 'structured');
  const bind = async (mode: 'inherit' | 'off') =>
    send(
      globalPath,
      200,
      user,
      { purpose: 'structured', mode, revision: (await global()).revision },
      'PUT',
    );
  const revision = (await find(user, id, 'structured')).revision;
  const edit = { purpose: 'structured', revision, mode: 'assign', alias: 'route-json' };
  for (const patch of [
    { mode: 'off' },
    { purpose: 'xxx' },
    { mode: 'default' },
    { alias: undefined },
    { revision: '' },
    { owner: other },
    { project: id },
  ])
    await write(user, id, { ...edit, ...patch }, 400);
  await send(defaultsPath('bad'), 400, user);
  await send(defaultsPath(randomUUID()), 404, user);
  await write(user, randomUUID(), edit, 404);
  await write(user, other, edit, 409);
  await write(user, id, { ...edit, purpose: 'vision' }, 409);
  await write(user, id, { ...edit, revision: (await global()).revision }, 409);
  await send(globalPath, 409, user, edit, 'PUT');
  for (const alias of ['project-image', 'missing']) await write(user, id, { ...edit, alias }, 422);
  await write(
    user,
    id,
    {
      ...edit,
      purpose: 'speech',
      revision: (await find(user, id, 'speech')).revision,
      alias: 'project-none',
    },
    422,
  );
  await duplicates(catalog, 'Authorization', a.Authorization);
  const t = await ticket(a);
  for (const h of [
    {},
    { ...a, 'X-Project-Id': other },
    { ...a, 'X-Source': 'studio' },
    { ...a, ...user },
    ...[
      code('unlock'),
      user['X-Studio-Session'],
      revision,
      client.createTranscriptionKey(),
      t.ticket,
    ].map(bearer),
  ]) {
    await send(catalog, 403, h);
    await send(chat, 403, h, body());
  }
  for (const fields of [
    { model: 'route-chat' },
    { purpose: 'vision' },
    { project: other },
    { owner: 'studio' },
  ])
    await send(chat, 400, a, { ...body(), ...fields });
  assert.deepEqual(await read(user, id), initial);
  assert.deepEqual(await directory(a), active);
  const race = await Promise.all([1, 2].map(() => write(user, id, edit, [200, 409])));
  assert.equal(race.filter((x) => x.code === 'CONFLICT').length, 1);
  await set('structured');
  await write(user, id, edit, 409);
  await set('chat', 'route-chat');
  const saved = await find(user, id, 'chat');
  await pause();
  const paused = await find(user, id, 'chat');
  assert.equal(paused.configuredAlias, 'route-chat');
  for (const row of [saved, paused])
    await write(user, id, { purpose: 'chat', mode: 'off', revision: row.revision }, 409);
  await send(catalog, 403, a);
  await send(chat, 403, a, body());
  await restore();
  await write(user, id, { purpose: 'chat', mode: 'off', revision: saved.revision }, 409);
  assert.equal((await find(user, id, 'chat')).alias, 'route-chat');
  assert.equal((await entry(a, 'vision')).source, 'inherited');
  assert.equal((await find(user, id, 'vision')).alias, 'project-chat');
  await set('chat', null);
  assert(
    !(await send('/v1/models', 200, a)).catalog.some((m: { kind: string }) => m.kind === 'text'),
  );
  await send(chat, 422, a, body());
  const hidden = await entry(a, 'chat');
  assert.deepEqual(Object.keys(hidden).sort(), [
    'base',
    'projectMode',
    'purpose',
    'reason',
    'source',
    'status',
  ]);
  const ops = (await client.conversation()).data.operations;
  assert.equal(ops.find((o) => o.operation === 'chat')!.status, 'disabled');
  assert.equal(ops.find((o) => o.operation === 'vision')!.alias, 'project-chat');
  await set('chat');
  await bind('off');
  assert.equal((await entry(a, 'structured')).reason, 'off');
  await set('structured', 'route-json');
  assert.equal((await entry(a, 'structured')).status, 'callable');
  assert.equal((await entry(b, 'structured')).reason, 'off');
  await bind('inherit');
  assert.equal((await find(user, id, 'structured')).alias, 'route-json');
  await set('structured');
  await blocked(
    'calls',
    () => send(chat, 409, a, body()),
    async () => {
      await set('chat', 'project-chat');
      await set('chat');
    },
  );
  await blocked(
    'calls',
    () => send(chat, 409, a, { ...body(), response_format: { type: 'json_object' } }),
    async () => {
      await bind('off');
      await bind('inherit');
    },
  );
  await blocked(
    'calls',
    () => send(images, 409, a, { prompt: 'stale' }),
    async () => {
      await set('image_generate', null);
      await set('image_generate');
    },
  );
  assert.deepEqual(await snapshot(), before);
  console.log(
    'PASS project defaults, edit scope, denied identities, first override, ABA and rolled back admission',
  );

  const mark = { ...a, 'X-Verify-Capability': '1' };
  const sample = async (h: Headers) => {
    const item = await entry(h, 'chat');
    assert(item.status === 'callable');
    return item.verification[0];
  };
  await send(chat, 200, { ...b, 'X-Verify-Capability': '1' }, body());
  await set('chat', 'project-chat');
  await send(chat, 200, mark, body());
  const verified = await sample(a);
  assert.equal(verified.status, 'verified');
  await set('chat', 'project-chat');
  await set('vision', null);
  await set('vision');
  await setProject(user, other, 'chat', null);
  await setProject(user, other, 'chat');
  assert.deepEqual(await sample(a), verified);
  assert.equal((await sample(b)).status, 'stale');
  const prior = (await stats())[chat];
  const late = send(chat, 200, mark, body('vision-delay'));
  await waitUntil(async () => (await stats())[chat] === prior + 1);
  await set('chat', null);
  await set('chat', 'project-chat');
  await late;
  assert.equal((await sample(a)).status, 'stale');
  const preview = await send(tests, 200, user);
  const check = pick(preview, 'chat');
  const models = await send('/studio/models', 200, user);
  await set('chat', 'route-chat');
  assert.deepEqual(await send('/studio/models', 200, user), models);
  const batch = await send(tests, 201, user, manifest(preview, [check]));
  const result = await send(
    tests + '/' + batch.batchId + '/items/0',
    200,
    { ...user, 'X-Studio-Target': check.targetRef! },
    {},
  );
  assert.equal(result.items[0].status, 'passed');
  await set('chat');
  assert.equal(pick(await send(tests, 200, user), 'chat').latest[0].status, 'passed');
  console.log('PASS isolated verified samples, late completion, unchanged studio targets');

  const targets = {
    chat: 'route-chat',
    structured: 'route-json',
    vision: 'route-chat',
    image_detect: 'route-chat',
    chat_stream: 'route-json',
    chat_tools: 'route-chat',
    image_generate: 'route-image',
    image_edit: 'project-image',
    speech: 'project-speech',
    speech_stream: 'route-stream',
    speech_alignment: 'route-align',
    transcription: 'route-basic',
    transcription_detailed: 'route-file',
    transcription_job: 'project-file',
    realtime: 'route-live',
    realtime_transcript: 'project-live',
    realtime_asr: 'route-asr',
  };
  for (const p of purposes) {
    const row = await set(p, targets[p]);
    assert.equal(row.alias, targets[p], p);
  }
  const chosen = await directory(a);
  assert(matches(api.components.schemas.PurposeCatalog, chosen));
  assert.deepEqual(chosen, (await client.purposes()).data);
  for (const item of chosen.purposes) {
    assert(item.projectMode === 'assign' && item.status === 'callable');
    assert.equal(item.alias, targets[item.purpose]);
  }
  assert(
    !JSON.stringify(chosen).match(
      /custom-secret|private-only|targetRef|revision|candidates|mock:9090/,
    ),
  );
  const basic = await send('/v1/models', 200, a);
  assert(!JSON.stringify(basic).includes('route-json'));
  assert.equal(basic.models.length, 2);
  assert(matchesLegacyModels(basic));
  await set('image_edit', 'route-image');
  const dual = await send('/v1/models', 200, a);
  assert.equal(dual.models.length, 1);
  assert(dual.models[0].primary && dual.models[0].editPrimary);
  assert.equal(dual.models[0].maxReferences, 1);
  const generate = (await client.images()).data.operations.find(
    (op) => op.operation === 'image_generate',
  );
  assert(generate?.operation === 'image_generate' && generate.status === 'callable');
  assert.deepEqual(generate.limits.output.native, [{ outputFormat: 'png' }]);
  await set('image_edit', 'project-image');
  for (const view of [
    'verification',
    'capabilities',
    'multimodal',
    'conversation',
    'images',
    'detection',
    'speech',
    'alignment',
    'transcription',
    'transcription_jobs',
    'realtime_asr',
    'realtime_transcripts',
  ]) {
    const data = await send('/v1/models?view=' + view, 200, a);
    for (const op of data.operations) {
      if (op.adapted === false) {
        assert(op.status !== 'callable' && !op.alias);
      } else {
        assert.equal(op.alias, targets[op.operation as Purpose], view + '/' + op.operation);
      }
    }
  }
  const voices = (await send('/v1/voices', 200, a)).voices;
  assert(voices.every((v: { limits: object }) => !('speech_stream' in v.limits)));
  const quiet = await snapshot();
  await send(speech + '/stream', 422, a, { input: 'hidden', voice: 'alloy' });
  await send(speech, 422, a, { input: 'hidden', voice: 'custom-secret' });
  await send(sessions, 422, a, { voice: 'custom-secret' });
  await send(edits, 404, a, { prompt: 'bad', referenceAssetIds: [randomUUID()] });
  assert.deepEqual(await snapshot(), quiet);
  await routedCalls(a, b, id, other, set);
  await liveRoutes(user, a, b, id, set, primary);
  for (const p of purposes) await set(p);
  const prev = modelSnapshot(
    (await settings(user)).models.find((m: SavedModel) => m.alias === 'route-json'),
  );
  await set('structured', prev.model.alias);
  await send(
    '/studio/models',
    200,
    user,
    {
      previous: prev,
      connection: { ...prev.connection, enabled: false },
      model: { ...prev.model, enabled: false },
    },
    'PUT',
  );
  assert.equal((await entry(a, 'structured')).reason, 'model_disabled');
  await send(chat, 422, a, { ...body(), response_format: { type: 'json_object' } });
  await send('/studio/models/route-json', 200, user, undefined, 'DELETE');
  await send('/studio/models', 200, user, {
    model: { ...prev.model, connection: undefined },
    connection: { ...prev.connection, id: undefined, key: randomUUID() },
  });
  assert.equal((await entry(a, 'structured')).reason, 'off');
  await set('structured');
  console.log('PASS all project views, actual models, explicit off after delete and recreate');
}

// 先由 lateSample 在共享模式核实 local 的结论，再变更全局默认。
export async function globalRoles(
  user: Headers,
  id: string,
  h: Headers,
  primary: (alias: string) => Promise<void>,
) {
  const verified = await entry(h, 'chat');
  assert(verified.projectMode === 'assign' && verified.status === 'callable');
  assert.equal(verified.verification[0].status, 'verified');
  await primary('route-chat');
  assert.equal((await find(user, id, 'chat')).alias, 'project-chat');
  assert.equal((await find(user, id, 'vision')).alias, 'route-chat');
  await primary('project-chat');
  assert.deepEqual(await entry(h, 'chat'), verified);
  await setProject(user, id, 'chat');
  await send(chat, 200, { ...h, 'X-Verify-Capability': '1' }, body());
  const saved = await find(user, id, 'chat');
  await primary('route-chat');
  await primary('project-chat');
  await write(user, id, { purpose: 'chat', mode: 'off', revision: saved.revision }, 409);
  const stale = await entry(h, 'chat');
  assert(stale.status === 'callable' && stale.verification[0].status === 'stale');
  await setProject(user, id, 'chat', 'project-chat');
}
