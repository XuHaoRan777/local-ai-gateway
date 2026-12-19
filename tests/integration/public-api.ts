import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { preset } from '../../packages/contracts/index.ts';
import { capabilitiesList, type Protocol } from '../../packages/contracts/catalog.ts';
import { api, checkResponse, guideExample, matches } from '../unit/public-contract.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';

const baseURL = 'http://127.0.0.1:18787';
const mock = 'http://127.0.0.1:19090';
const stats = async () => (await fetch(mock + '/stats')).json();
const key = randomUUID();

async function studio(path: string, body?: object, method = 'POST') {
  const res = await fetch(baseURL + '/studio/' + path, {
    method,
    body: JSON.stringify(body),
    headers: {
      'Sec-Fetch-Site': 'same-origin',
      'X-Studio': '1',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  assert(res.ok, method + ' ' + path + ' ' + res.status);
  return res.json();
}
const conn = {
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  timeout: 10,
  auth: 'bearer',
  parallel: 1,
  key,
};
const standard = { ...conn, parallel: 2, name: 'HTTP' };
const google = { ...conn, auth: 'x-goog-api-key', name: 'HTTP Google' };
async function model(
  alias: string,
  protocol: Protocol,
  primary = true,
  connection = standard,
  enabled = true,
) {
  const template = preset(protocol);
  if (protocol === 'OpenAI') {
    if (alias === 'alternative') template.refs.max = 1;
    template.resolution = [{ label: '2k', value: 'high' }];
    template.fields.resolution = 'quality';
  }
  const config = {
    name: alias,
    alias,
    protocol,
    upstream: alias,
    primary,
    ...(protocol === 'OpenAI' ? { editPrimary: primary } : {}),
    enabled,
    template,
    system: '',
    vision: false,
  };
  await studio('models', { model: config, connection: { ...connection, enabled } });
  return async (primary: boolean, editPrimary?: boolean) => {
    const { models } = await studio('settings', undefined, 'GET');
    const previous = snapshot(models.find((m: SavedModel) => m.alias === alias));
    const model = {
      ...previous.model,
      primary,
      ...(editPrimary === undefined ? {} : { editPrimary }),
    };
    return studio('models', { ...previous, model, previous }, 'PUT');
  };
}
const setImage = await model('illustrator', 'OpenAI');
const setSecond = await model('alternative', 'OpenAI', false);
const setWriter = await model('writer', 'Chat Completions');
await model('narrator', 'OpenAI Speech');
const setRadio = await model('radio', 'OpenAI Realtime');
const setReader = await model('reader', 'Gemini TTS', false, google);
const setInterrupt = await model('interrupt-fixture', 'Gemini Live', false, google);
const setInactive = await model('inactive', 'Chat Completions', false, standard, false);
await model('offline', 'Chat Completions');
sql(
  `update connections set cfg=jsonb_set(cfg,'{enabled}','false') where id=(select cid from models where alias='offline')`,
);

// Exercise the public endpoints without a workbench identity or a vendor credential.
assert.deepEqual(await (await fetch(baseURL + '/openapi.json')).json(), api);
const seen = new Set<string>();
async function request(path: string, body?: object, status = 200, idem?: string) {
  const route = path
    .split('?')[0]
    .replace(/\/jobs\/[^/]+/, '/jobs/{jobId}')
    .replace(/\/assets\/[^/]+\//, '/assets/{assetId}/');
  const method = body ? 'post' : 'get';
  const op = api.paths[route][method];
  const multipart = body instanceof FormData;
  if (body && !multipart && status !== 400)
    assert(matches(op.requestBody.content['application/json'].schema, body), route);
  const res = await fetch(baseURL + path, {
    method,
    headers: {
      ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: multipart ? body : JSON.stringify(body),
  });
  assert.equal(res.status, status, path);
  const mime = res.headers.get('content-type')!.split(';')[0];
  const json = mime === 'application/json';
  const data = json ? await res.json() : Buffer.from(await res.arrayBuffer());
  checkResponse(op, status, mime, data);
  if (res.ok) seen.add(route);
  else {
    assert.equal(data.requestId, res.headers.get('x-request-id'));
    assert.equal(data.retryable, status === 429);
    assert(!JSON.stringify(data).includes(key));
  }
  return json ? data : { mime, bytes: data, disposition: res.headers.get('content-disposition') };
}
const images = '/v1/images/generations',
  edits = '/v1/images/edits',
  chat = '/v1/chat/completions',
  speech = '/v1/audio/speech',
  sessions = '/v1/realtime/sessions';
const example = (path: string) => guideExample('post', path).request;
const usage = () => request('/v1/usage');
const models = () => request('/v1/models');
const job = (id: string) => request('/v1/jobs/' + id);

async function finished(id: string) {
  for (let i = 0; i < 100; i++) {
    const row = await job(id);
    if (['succeeded', 'failed', 'needs_review'].includes(row.status)) return row;
    await wait(100);
  }
  assert.fail('job did not finish');
}
const start = await usage();
const before = await stats();
assert.deepEqual(await request('/health'), { ok: true });
const issued = await request(sessions, example(sessions), 201);
const issuedAt = Date.now();
assert.equal(issued.expiresIn, 30);
for (const disabled of ['offline', 'inactive']) {
  if (disabled === 'inactive') await setInactive(true);
  assert(!(await models()).catalog.some((m: { kind: string }) => m.kind === 'text'));
  assert.equal((await request(chat, example(chat), 422)).code, 'UNAVAILABLE');
}
await setWriter(true);
await setImage(false, false);
assert.equal((await models()).models.length, 0);
assert.equal((await request(images, example(images), 422)).code, 'UNAVAILABLE');
await setImage(true, true);
const catalog = await models();
assert(!JSON.stringify(catalog).includes(key));
assert.equal(catalog.catalog.length, 4);
assert(catalog.catalog.every((m: { primary: boolean }) => m.primary));
assert.deepEqual(
  catalog.models.map((m: { alias: string }) => m.alias),
  ['illustrator'],
);
assert(catalog.models[0].editPrimary);
await setImage(true, false);
assert.equal((await request(edits, example(edits), 422)).code, 'UNAVAILABLE');
await setSecond(false, true);
sql(
  "update connections set cfg=jsonb_set(cfg,'{enabled}','false') where id=(select cid from models where alias='alternative')",
);
assert.deepEqual(
  (await models()).models.map((m: SavedModel) => m.alias),
  ['illustrator'],
);
assert.equal((await request(edits, example(edits), 422)).code, 'UNAVAILABLE');
sql(
  "update connections set cfg=jsonb_set(cfg,'{enabled}','true') where id=(select cid from models where alias='alternative')",
);
const split = await models();
for (const rows of [
  split.models,
  split.catalog.filter((m: { kind: string }) => m.kind === 'image'),
]) {
  assert.deepEqual(
    rows.map((m: SavedModel) => [m.alias, m.primary, m.editPrimary]),
    [
      ['alternative', false, true],
      ['illustrator', true, false],
    ],
  );
}
for (const invalid of [
  example(images),
  { ...example(edits), referenceAssetIds: [] },
  { ...example(edits), operation: 'generate' },
])
  await request(edits, invalid, 400);
await request(images, example(edits), 400);
await request(images, { ...example(images), operation: 'edit' }, 400);
assert.deepEqual(
  new Set(catalog.catalog.map((m: { kind: string }) => m.kind)),
  new Set(capabilitiesList),
);
const workbench = await studio('models', undefined, 'GET');
assert(workbench.models.some((m: SavedModel) => m.alias === 'alternative'));
for (const alias of ['inactive', 'offline'])
  assert(!workbench.catalog.some((m: SavedModel) => m.alias === alias));
for (const [route, model] of [
  [images, 'alternative'],
  [edits, 'illustrator'],
  [chat, 'writer'],
  [speech, 'reader'],
  [sessions, 'interrupt-fixture'],
]) {
  const fault = await request(route, { ...example(route), model }, 400);
  assert.equal(fault.code, 'INVALID');
  assert(!('jobId' in fault || 'ticket' in fault));
}
assert.deepEqual(await stats(), before);
assert.deepEqual(await usage(), start);
console.log(
  'PASS read-only checks, ticket and invalid requests do not call vendors or change usage',
);

const first = await request(images, example(images), 202, randomUUID());
const generated = await finished(first.jobId);
assert.equal(generated.params.model, 'illustrator');
assert.equal(generated.status, 'succeeded');
const asset = generated.results[0];
for (const part of ['content', 'thumb']) {
  const path = '/v1/assets/' + asset + '/' + part;
  const saved = await request(path);
  assert.equal(saved.mime, part === 'thumb' ? 'image/webp' : 'image/png');
  assert.equal(saved.disposition, null);
  const download = await request(path + '?download=1');
  assert.equal(
    download.disposition,
    'attachment; filename="' + asset + '.' + saved.mime.split('/')[1] + '"',
  );
  assert.deepEqual(download.bytes, saved.bytes);
}
const sample = await (await fetch(mock + '/image')).blob();
async function upload() {
  const form = new FormData();
  form.append('file', sample, 'photo.png');
  const ref = await request('/v1/assets', form, 201);
  assert.equal(ref.mime, 'image/png');
  return ref.assetId;
}
const refs = [await upload(), await upload()];
await request(edits, { ...example(edits), referenceAssetIds: refs }, 400);
const editExample = { ...example(edits), referenceAssetIds: [refs[0]] };
const editKey = randomUUID();
const editId = (await request(edits, editExample, 202, editKey)).jobId;
const sampleEdit = await finished(editId);
assert.equal(sampleEdit.status, 'succeeded');
assert.equal(sampleEdit.params.model, 'alternative');
await setImage(true, true);
const callsBeforeRetry = (await usage()).calls;
assert.equal((await request(edits, editExample, 202, editKey)).jobId, editId);
await request(images, example(images), 409, editKey);
assert.equal((await usage()).calls, callsBeforeRetry);
const input = {
  prompt: 'ordered',
  referenceAssetIds: refs.reverse(),
  count: 2,
  resolution: '2k',
  aspectRatio: '3:2',
};
const edited = await finished((await request(edits, input, 202)).jobId);
assert.equal(edited.status, 'succeeded');
assert.deepEqual(edited.params, { ...input, operation: 'edit', model: 'illustrator' });
const partial = await finished((await request(images, { prompt: 'partial', count: 2 }, 202)).jobId);
assert.equal(partial.status, 'succeeded');
assert.equal(partial.results.length, 1);
assert.match(partial.error, /缺少 1 张/);
for (const [prompt, status] of [
  ['reject', 'failed'],
  ['disconnect', 'needs_review'],
])
  assert.equal((await finished((await request(images, { prompt }, 202)).jobId)).status, status);
console.log('PASS upload, ordered edits, partial results, terminal states and binary downloads');

const initial = await usage();
const sent = await stats();
const idem = randomUUID();
const replay = { prompt: 'slow' };
const accepted = await request(images, replay, 202, idem);
await setSecond(true);
const copies = await Promise.all(
  Array.from({ length: 4 }, () => request(images, replay, 202, idem)),
);
for (const again of copies) assert.equal(again.jobId, accepted.jobId);
assert.equal((await request(images, { prompt: 'different' }, 409, idem)).code, 'CONFLICT');
const active = await usage();
assert.equal(active.calls, initial.calls + 1);
assert.equal(active.active, 1);
assert.equal(active.tokens, initial.tokens);
const completed = await finished(accepted.jobId);
assert.equal(completed.params.model, 'illustrator');
assert.equal(completed.status, 'succeeded');
const done = await usage();
assert.equal(done.calls, active.calls);
assert.equal(done.reported, initial.reported + 1);
assert.equal(Number(done.tokens), Number(initial.tokens) + 12);
assert.equal((await stats())[images], sent[images] + 1);
assert.equal(
  (await finished((await request(images, example(images), 202)).jobId)).params.model,
  'alternative',
);
console.log('PASS same-key recovery after a default change, conflict and one usage record');

const prior = await usage();
const reply = await request(chat, example(chat));
assert.equal(reply.model, 'writer');
assert(reply.choices[0].message.content);
assert.equal(reply.usage.total_tokens, 120);
const voice = await request(speech, example(speech));
assert.equal(voice.mime, 'audio/mpeg');
assert.equal(voice.bytes.readUInt16BE(), 0xfffb);
await setReader(true);
const wav = await request(speech, { input: 'test', voice: 'Kore' });
assert.equal(wav.mime, 'audio/wav');
assert.equal(wav.bytes.subarray(0, 4).toString(), 'RIFF');
assert.equal((await request(speech, { input: 'test', speed: 1.2 }, 422)).code, 'SPEED');
assert.equal((await request(sessions, { voice: 'unknown' }, 422)).code, 'VOICE');

function connect(session: { ticket: string; path: string }) {
  return new WebSocket(baseURL.replace(/^http/, 'ws') + session.path, [
    'gateway.v1',
    'ticket.' + session.ticket,
  ]);
}
async function frame(ws: WebSocket) {
  const [data, binary] = await once(ws, 'message', { signal: AbortSignal.timeout(8000) });
  assert(!binary);
  return JSON.parse(data.toString());
}
await setInterrupt(true);
const socket = connect(await request(sessions, {}, 201));
const ready = await frame(socket);
assert.equal(ready.type, 'ready');
assert.equal(ready.inputRate, 16000);
socket.send('{"type":"start"}');
socket.send(Buffer.alloc(ready.inputRate));
socket.send('{"type":"commit"}');
assert.equal((await frame(socket)).type, 'interrupted');
socket.close();
await once(socket, 'close', { signal: AbortSignal.timeout(3000) });
let after = await usage();
for (let i = 0; after.active && i < 30; i++) {
  await wait(100);
  after = await usage();
}
assert.equal(after.active, 0);
assert.equal(Number(after.tokens), Number(prior.tokens) + 120 + 8);
assert.equal(after.reported, prior.reported + 2);
assert.equal(after.calls, prior.calls + 4);
assert(!('cost' in after || 'amount' in after || 'available' in after));
console.log(
  'PASS guide request bodies, text usage, MP3 and WAV, voice/speed errors and interruption',
);

await setRadio(true);
await wait(Math.max(0, issuedAt + 30500 - Date.now()));
const expired = connect(issued);
expired.on('error', () => {});
const [, res] = await once(expired, 'unexpected-response', { signal: AbortSignal.timeout(3000) });
assert.equal(res.statusCode, 403);
res.resume();
expired.terminate();
assert.deepEqual(await usage(), after);

await setInterrupt(true);
shareEndpoint('reader', 'interrupt-fixture');
const live = connect(await request(sessions, {}, 201));
assert.equal((await frame(live)).type, 'ready');
const busy = await request(speech, { input: 'busy' }, 429);
assert.equal(busy.code, 'BUSY');
assert.equal(busy.message, '连接繁忙，请稍后再试');
const warning = frame(live);
const closed = once(live, 'close', { signal: AbortSignal.timeout(8000) });
await studio('models/interrupt-fixture', undefined, 'DELETE');
const error = await warning;
assert.equal(error.type, 'error');
assert.match(error.message, /模型配置/);
assert.equal((await closed)[0], 1011);
assert.equal((await request(sessions, {}, 422)).code, 'UNAVAILABLE');
assert.deepEqual([...seen].sort(), Object.keys(api.paths).sort());
console.log('PASS expired ticket, 429, model removal and all 12 HTTP responses against OpenAPI');
