import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { chromium } from 'playwright-core';
import { preset } from '../../packages/contracts/index.ts';
import { capabilitiesList, type Protocol } from '../../packages/contracts/catalog.ts';
import type { CapabilityCatalog, Operation } from '../../packages/contracts/operations.ts';
import {
  api,
  checkResponse,
  guideExample,
  matches,
  matchesLegacyModels,
} from '../unit/public-contract.ts';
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
    system: alias === 'writer' ? 'private-helper-instructions' : '',
    vision: alias === 'writer',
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
const setTranscriber = await model('transcriber', 'OpenAI Transcription');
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
const extended = '/v1/models?view=capabilities';
const discover = async (): Promise<CapabilityCatalog> => {
  const result = await request(extended);
  assert(matches(api.components.schemas.CapabilityCatalog, result));
  const { operations, ...legacy } = result;
  assert(matchesLegacyModels(legacy));
  assert.deepEqual(legacy, await models());
  for (const op of operations) {
    if (op.alias) assert(result.catalog.some((entry: SavedModel) => entry.alias === op.alias));
  }
  return result;
};
function operation(view: CapabilityCatalog, name: Operation) {
  const op = view.operations.find((entry) => entry.operation === name);
  assert(op);
  return op;
}
const records = () => sql('select (select count(*) from jobs), (select count(*) from calls)');
async function unchanged(run: () => Promise<void>) {
  const before = [await stats(), await usage(), records()];
  await run();
  assert.deepEqual([await stats(), await usage(), records()], before);
}
const job = (id: string) => request('/v1/jobs/' + id);

async function finished(id: string) {
  for (let i = 0; i < 100; i++) {
    const row = await job(id);
    if (['succeeded', 'failed', 'needs_review'].includes(row.status)) return row;
    await wait(100);
  }
  assert.fail('job did not finish');
}
const startRecords = records();
const start = await usage();
const before = await stats();
assert.deepEqual(await request('/health'), { ok: true });
const initialView = await discover();
const real = operation(initialView, 'realtime');
assert(real.status === 'callable' && real.operation === 'realtime');
assert.deepEqual(real.limits, {
  format: 'pcm_s16le',
  channels: 1,
  modes: ['manual', 'auto'],
  interrupt: true,
  transcript: 'output',
});
const radio = initialView.catalog.find((m) => m.alias === real.alias)!;
// 超过票据池容量，刷新后仍要能领票。查询不占名额或留下验证状态。
for (let i = 0; i < 129; i++) assert.deepEqual(await request(extended), initialView);
const issued = await request(
  sessions,
  {
    ...example(sessions),
    voice: radio.voices[0],
    mode: real.limits.modes[0],
  },
  201,
);
for (const field of ['inputRate', 'outputRate'] as const) assert.equal(issued[field], radio[field]);
assert.equal(issued.format, real.limits.format);
assert.equal(issued.channels, real.limits.channels);
const issuedAt = Date.now();
assert.equal(issued.expiresIn, 30);
for (const disabled of ['offline', 'inactive']) {
  if (disabled === 'inactive') await setInactive(true);
  const disabledView = await discover();
  for (const name of ['chat', 'vision'] as const) {
    assert.deepEqual(operation(disabledView, name), {
      operation: name,
      providerSupport: null,
      adapted: name === 'chat',
      status: 'disabled',
    });
  }
  assert(!JSON.stringify(disabledView).includes(disabled));
  assert(!(await models()).catalog.some((m: { kind: string }) => m.kind === 'text'));
  assert.equal((await request(chat, example(chat), 422)).code, 'UNAVAILABLE');
}
await setWriter(true);
await setImage(false, false);
assert.equal((await models()).models.length, 0);
assert.equal(operation(await discover(), 'image_generate').status, 'unconfigured');
assert.equal((await request(images, example(images), 422)).code, 'UNAVAILABLE');
await setImage(true, true);
const catalog = await models();
assert(!JSON.stringify(catalog).includes(key));
assert.equal(catalog.catalog.length, 5);
assert(catalog.catalog.every((m: { primary: boolean }) => m.primary));
assert.deepEqual(
  catalog.models.map((m: { alias: string }) => m.alias),
  ['illustrator'],
);
assert(catalog.models[0].editPrimary);
const shared = await discover();
for (const suffix of [
  '',
  '?view=other',
  '?view=Capabilities',
  '?view=capabilities%20',
  '?view=capabilities&view=capabilities',
  '?view=&view=capabilities',
  '?view=capabilities&view=',
]) {
  const legacy = await request('/v1/models' + suffix);
  assert(matchesLegacyModels(legacy));
  assert.deepEqual(legacy, catalog);
}
assert.equal(matchesLegacyModels(shared), false);
for (const [path, expected] of [
  ['/v1/models?admin=1', catalog],
  [extended + '&admin=1&studio=1&model=reader', shared],
] as const) {
  const spoof = await fetch(baseURL + path, {
    headers: { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
  });
  assert.deepEqual(await spoof.json(), expected);
}
for (const hidden of [
  key,
  'http://mock',
  'private-helper-instructions',
  'alternative',
  'reader',
  'inactive',
  'offline',
  'interrupt-fixture',
  '••••',
  'credentialVersion',
  'Authorization',
  'template',
  'helpers',
])
  assert(!JSON.stringify(shared).includes(hidden));
assert(shared.catalog.find((m) => m.alias === 'writer')?.vision);
assert.deepEqual(operation(shared, 'vision'), {
  operation: 'vision',
  providerSupport: null,
  adapted: false,
  status: 'unsupported',
  alias: 'writer',
});
const text = operation(shared, 'chat');
assert(text.status === 'callable' && text.operation === 'chat');
assert.deepEqual(text.limits, {
  maxMessages: 64,
  maxMessageLength: 48000,
  maxTotalLength: 96000,
  maxOutputTokens: 16384,
  contextTokens: null,
});
for (const content of [[{ type: 'image_url' }], 'x'.repeat(text.limits.maxMessageLength + 1)]) {
  const error = await request(chat, { messages: [{ role: 'user', content }] }, 400);
  assert.match(error.message, /messages/);
}
await request(chat, { ...example(chat), max_tokens: text.limits.maxOutputTokens + 1 }, 400);
await request(
  chat,
  { messages: Array(text.limits.maxMessages + 1).fill({ role: 'user', content: 'x' }) },
  400,
);
await request(chat, { messages: Array(3).fill({ role: 'user', content: 'x'.repeat(32001) }) }, 400);
assert.equal(operation(shared, 'image_generate').alias, 'illustrator');
assert.equal(operation(shared, 'image_edit').alias, 'illustrator');
assert.deepEqual(operation(shared, 'image_edit').limits, {
  formats: ['png', 'jpeg', 'webp'],
  maxBytes: 12582912,
  maxPixels: 32000000,
  maxTotalBytes: 25165824,
});
assert.deepEqual(operation(shared, 'transcription').limits, {
  formats: ['mp3', 'wav'],
  maxBytes: 12582912,
});
assert.equal(operation(shared, 'speech').providerSupport, null);
assert.deepEqual(operation(shared, 'speech_stream').limits, {
  formats: [
    { format: null, sampleRates: [] },
    { format: 'mp3', sampleRates: [] },
  ],
});
assert.equal((await request(speech, { input: 'test', sampleRate: 16000 }, 422)).code, 'OPTIONS');
assert.equal((await request(speech, { input: 'test', voice: 'unknown' }, 422)).code, 'VOICE');
assert.equal((await request(sessions, { voice: 'unknown' }, 422)).code, 'VOICE');
await request(sessions, { mode: 'unsupported' }, 400);
await request(speech, { input: 'test', format: null }, 400);
await setImage(true, false);
assert.equal((await request(edits, example(edits), 422)).code, 'UNAVAILABLE');
await setSecond(false, true);
sql(
  "update connections set cfg=jsonb_set(cfg,'{enabled}','false') where id=(select cid from models where alias='alternative')",
);
assert.equal(operation(await discover(), 'image_edit').status, 'disabled');
assert.deepEqual(
  (await models()).models.map((m: SavedModel) => m.alias),
  ['illustrator'],
);
assert.equal((await request(edits, example(edits), 422)).code, 'UNAVAILABLE');
sql(
  "update connections set cfg=jsonb_set(cfg,'{enabled}','true') where id=(select cid from models where alias='alternative')",
);
const split = await models();
const splitView = await discover();
assert.equal(operation(splitView, 'image_generate').alias, 'illustrator');
assert.equal(operation(splitView, 'image_edit').alias, 'alternative');
const editModel = splitView.models.find(
  (m) => m.alias === operation(splitView, 'image_edit').alias,
)!;
assert.equal(editModel.maxReferences, 1);
await request(images, { prompt: 'test', aspectRatio: 'unknown' }, 400);
await request(edits, { ...example(edits), resolution: 'not-supported' }, 400);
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
assert.deepEqual(await studio('models?view=capabilities', undefined, 'GET'), workbench);
assert(!('operations' in workbench));
assert(workbench.helpers.some((m: SavedModel) => m.alias === 'writer' && m.vision));
assert(workbench.models.some((m: SavedModel) => m.alias === 'alternative'));
for (const alias of ['inactive', 'offline'])
  assert(!workbench.catalog.some((m: SavedModel) => m.alias === alias));
for (const [route, model] of [
  [images, 'alternative'],
  [edits, 'illustrator'],
  [chat, 'writer'],
  [speech, 'reader'],
  ['/v1/audio/speech/stream', 'reader'],
  [sessions, 'interrupt-fixture'],
]) {
  const fault = await request(route, { ...example(route), model }, 400);
  assert.equal(fault.code, 'INVALID');
  assert(!('jobId' in fault || 'ticket' in fault));
}
assert.deepEqual(await stats(), before);
assert.deepEqual(await usage(), start);
assert.equal(records(), startRecords);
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
await unchanged(async () => {
  await request(edits, { ...example(edits), referenceAssetIds: refs }, 400);
});
const editExample = {
  ...example(edits),
  ...editModel.defaults,
  referenceAssetIds: refs.slice(0, editModel.maxReferences),
};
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
const reply = await request(chat, { ...example(chat), max_tokens: text.limits.maxOutputTokens });
assert.equal(reply.model, 'writer');
assert(reply.choices[0].message.content);
assert.equal(reply.usage.total_tokens, 120);
const voice = await request(speech, example(speech));
assert.equal(voice.mime, 'audio/mpeg');
assert.equal(voice.bytes.readUInt16BE(), 0xfffb);
await setReader(true);
const reader = await discover();
assert.equal(operation(reader, 'speech_stream').status, 'unsupported');
const wav = await request(speech, {
  input: 'test',
  voice: reader.catalog.find((m) => m.alias === 'reader')!.voices[0],
});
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
const recognize = '/v1/audio/transcriptions',
  stream = '/v1/audio/speech/stream';
function recording(extra = false) {
  const form = new FormData();
  form.append('file', new Blob([wav.bytes]), 'secret-name.wav');
  if (extra) form.append('model', 'transcriber');
  return form;
}
await setTranscriber(false);
await unchanged(async () => {
  const missing = await discover();
  assert.equal(operation(missing, 'transcription').status, 'unconfigured');
  assert.equal(operation(missing, 'realtime').status, 'unconfigured');
  await request(sessions, {}, 422);
  await request(recognize, recording(), 422);
});
await setTranscriber(true);
await request(recognize, recording(true), 400);
const invalidFile = new FormData();
invalidFile.append('file', new Blob(['bad data']), 'sample.mp3');
const beforeInvalid = await stats();
const usageBeforeInvalid = await usage();
await request(recognize, invalidFile, 400);
const shortFile = recording();
shortFile.set('file', new Blob([wav.bytes.subarray(0, -2)]), 'short.wav');
await request(recognize, shortFile, 400);
assert.deepEqual(await stats(), beforeInvalid);
assert.deepEqual(await usage(), usageBeforeInvalid);
const startASR = await usage();
assert.deepEqual(await request(recognize, recording()), { text: '早上好' });
const transcribed = await usage();
assert.equal(transcribed.calls, startASR.calls + 1);
assert.equal(Number(transcribed.tokens), Number(startASR.tokens) + 7);
await model('invalid-asr', 'OpenAI Transcription');
assert.equal((await request(recognize, recording(), 502)).code, 'FORMAT');
await setTranscriber(true);
assert.deepEqual((await request(speech, { input: 'wrapped' })).bytes, wav.bytes);
for (const input of ['truncated', 'max-tokens']) await request(speech, { input }, 502);
for (const input of ['odd-pcm', 'mp3-as-pcm', 'short-mp3-as-pcm'])
  assert.equal((await request(speech, { input }, 502)).code, 'FORMAT');
await request(stream, example(stream), 422);
await setReader(false);
const beforeMissing = await stats();
const missingUsage = await usage();
for (const name of ['speech', 'speech_stream'] as const)
  assert.equal(operation(await discover(), name).status, 'unconfigured');
await request(stream, example(stream), 422);
assert.equal((await request(speech, { input: 'test' }, 422)).code, 'UNAVAILABLE');
assert.deepEqual(await stats(), beforeMissing);
assert.deepEqual(await usage(), missingUsage);
await model('public-speaker', 'OpenAI Speech');
const binaryWave = await request(speech, { input: 'sample', format: 'wav' });
assert.equal(binaryWave.mime, 'audio/wav');
assert.deepEqual(binaryWave.bytes, wav.bytes);
assert.equal((await request(speech, { input: 'wrong-default' }, 502)).code, 'FORMAT');
await request(speech, { input: 'broken-audio' }, 502);
assert.equal((await request(stream, example(stream))).mime, 'audio/mpeg');
assert.deepEqual([...seen].sort(), Object.keys(api.paths).sort());
console.log(
  'PASS expired ticket, 429, model removal, ASR, complete WAV and all 14 HTTP responses against OpenAPI',
);

async function settled() {
  for (let i = 0; i < 60; i++) {
    const u = await usage();
    if (!u.active) return u;
    await wait(80);
  }
  assert.fail('call still active');
}

const duplicate = recording();
duplicate.append('file', new Blob([wav.bytes]), 'second.wav');
const oversized = new FormData();
oversized.set('file', new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]), 'too-big.wav');
const asrBefore = await settled();
await request(recognize, {}, 400);
const badField = recording();
badField.append('constructor', 'ignored');
await request(recognize, badField, 400);
await request(recognize, duplicate, 400);
await request(recognize, oversized, 413);
assert.deepEqual(await usage(), asrBefore);
const spoken = recording();
spoken.set('file', new Blob([voice.bytes]), 'secret-name.mp3');
assert.equal((await request(recognize, spoken)).text, '早上好');
function streaming(body: object) {
  return fetch(baseURL + stream, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
}
const cancelled = (await stats()).cancelledAudio ?? 0;
for (const input of ['early-audio', 'cancel-audio']) {
  const beforeStream = await settled();
  const res = await streaming({ input });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert(res.headers.get('x-request-id'));
  const reader = res.body!.getReader();
  // The server will not send the rest until we have read the first complete MP3 frame.
  assert.deepEqual(Buffer.from((await reader.read()).value!), voice.bytes.subarray(0, 417));
  assert.equal((await usage()).active, 1);
  if (input === 'early-audio') {
    await fetch(mock + '/finish-audio');
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    assert.deepEqual(Buffer.concat(chunks), voice.bytes.subarray(417));
  } else await reader.cancel();
  const end = await settled();
  assert.equal(end.calls, beforeStream.calls + 1);
  assert.equal(end.failed, beforeStream.failed + Number(input === 'cancel-audio'));
}
for (let i = 0; i < 20 && ((await stats()).cancelledAudio ?? 0) === cancelled; i++) await wait(50);
assert.equal((await stats()).cancelledAudio, cancelled + 1);
async function brokenStream(body: object) {
  const before = await settled();
  const res = await streaming(body);
  assert.equal(res.status, 200);
  await assert.rejects(res.arrayBuffer());
  assert.equal((await settled()).failed, before.failed + 1);
}
await brokenStream({ input: 'late-failure' });
await request(stream, { input: 'broken-audio' }, 502);
await model('mini-speech', 'MiniMax T2A');
const hex = await request(speech, { input: 'test' });
assert.equal(hex.mime, 'audio/mpeg');
assert.equal((await request(speech, { input: 'partial' }, 502)).code, 'INCOMPLETE');
await model('qwen3-tts-flash', 'Qwen TTS');
const currentSpeech = async () =>
  (await models()).catalog.find((m: SavedModel) => m.alias.startsWith('qwen'));
assert.equal((await currentSpeech()).capabilities.maxInputLength, 600);
const classic = await discover();
assert.equal(operation(classic, 'speech').providerSupport, true);
assert.deepEqual(operation(classic, 'speech_stream'), {
  operation: 'speech_stream',
  providerSupport: null,
  adapted: true,
  alias: 'qwen3-tts-flash',
  status: 'unsupported',
});
assert.deepEqual(operation(classic, 'speech').limits, {
  formats: [
    { format: null, sampleRates: [] },
    { format: 'wav', sampleRates: [] },
  ],
});
const rejected = await usage();
const beforeRejected = await stats();
assert.equal((await request(speech, { input: '中'.repeat(601) }, 422)).code, 'INPUT_LENGTH');
await request(speech, { input: 'test', volume: 1 }, 422);
await request(stream, { input: 'test' }, 422);
assert.equal((await request(speech, { input: 'test', format: 'mp3' }, 422)).code, 'FORMAT');
const studioRejected = await fetch(baseURL + '/studio/audio/speech', {
  method: 'POST',
  headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1', 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'qwen3-tts-flash', input: 'test', format: 'mp3' }),
});
assert.equal(studioRejected.status, 422);
assert.equal((await studioRejected.json()).code, 'FORMAT');
assert.deepEqual(await usage(), rejected);
assert.deepEqual(await stats(), beforeRejected);
await request(speech, { input: '中'.repeat(600) });
await model('qwen-audio-3.1-tts-flash', 'Qwen TTS');
assert((await currentSpeech()).capabilities.streaming);
const qwenOptions = { speed: 1.2, pitch: 1.1, volume: 0, sampleRate: 24000, instructions: 'demo' };
const streamingChoice = operation(await discover(), 'speech_stream');
assert(streamingChoice.status === 'callable' && streamingChoice.operation === 'speech_stream');
assert.equal(streamingChoice.providerSupport, true);
assert.deepEqual(
  streamingChoice.limits.formats.map((f) => f.format),
  [null, 'mp3'],
);
for (const row of streamingChoice.limits.formats)
  assert(row.sampleRates.includes(qwenOptions.sampleRate));
await unchanged(async () => {
  const res = await streaming({ input: 'test', format: 'wav' });
  assert.equal(res.status, 422);
  const error = await res.json();
  assert.equal(error.code, 'FORMAT');
  checkResponse(api.paths[stream].post, 422, 'application/json', error);
  await request(stream, { input: 'test', sampleRate: 9000 }, 422);
});
const beforeQwen = await usage();
const mp3 = await request(stream, { input: 'test', ...qwenOptions });
assert.equal(mp3.mime, 'audio/mpeg');
assert.equal(Number((await usage()).tokens), Number(beforeQwen.tokens) + 6);
await brokenStream({ input: 'missing-stop', ...qwenOptions });
assert.equal((await request(stream, { input: 'wrong-rate', ...qwenOptions }, 502)).code, 'FORMAT');
console.log(
  'PASS ASR upload limits, native MP3 first frame, cancellation, truncated streams and cumulative SSE usage',
);

await model('qwen-audio-3.1-tts-plus', 'Qwen TTS');
const synthesisPath = '/api/v1/services/audio/tts/SpeechSynthesizer';
const plus = await discover();
const full = operation(plus, 'speech');
assert(full.status === 'callable' && full.operation === 'speech');
assert.equal(full.providerSupport, true);
assert.deepEqual(full.limits.volume, { min: 0, max: 100 });
assert.deepEqual(full.limits.pitch, { min: 0.5, max: 2 });
assert.equal(full.limits.maxInstructionsLength, 4096);
const beginAudio = await settled();
const initialCounts = await stats();
assert.equal((await request(speech, { input: 'test', sampleRate: 9000 }, 422)).code, 'OPTIONS');
assert.deepEqual(await stats(), initialCounts);
assert.deepEqual(await usage(), beginAudio);
const cases = [
  [{}, 'wav', 24000],
  [{ sampleRate: 16000 }, 'wav', 16000],
  [{ format: 'wav' }, 'wav', 24000],
  [{ format: 'mp3' }, 'mp3', 24000],
  [{ format: 'wav', sampleRate: 16000 }, 'wav', 16000],
  [{ format: 'wav', sampleRate: 24000 }, 'wav', 24000],
  [{ format: 'mp3', sampleRate: 16000 }, 'mp3', 16000],
  [{ format: 'mp3', sampleRate: 24000 }, 'mp3', 24000],
] as const;
// The generated fixtures have fixed sample counts. Measure duration after Chrome
// decodes them, since decodeAudioData resamples to the context's own rate.
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
try {
  const page = await browser.newPage();
  async function decode(file: Buffer, samples: number, rate: number) {
    const duration = await page.evaluate(async (base64) => {
      const context = new OfflineAudioContext(1, 1, 48000);
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      return (await context.decodeAudioData(bytes.buffer)).duration;
    }, file.toString('base64'));
    assert(Math.abs(duration * rate - samples) <= 1, JSON.stringify({ duration, samples, rate }));
  }
  await decode(wav.bytes, 24000, 24000);
  await decode(voice.bytes, 40 * 1152, 44100);
  await decode(hex.bytes, 40 * 1152, 32000);
  await decode(mp3.bytes, 40 * 576, 24000);
  for (const [options, format, rate] of cases) {
    const row = full.limits.formats.find(
      (f) => f.format === ('format' in options ? options.format : null),
    );
    assert(row && (!('sampleRate' in options) || row.sampleRates.includes(options.sampleRate)));
    const result = await request(speech, { ...example(speech), ...options });
    assert.equal(result.mime, format === 'wav' ? 'audio/wav' : 'audio/mpeg');
    if (format === 'wav') {
      assert.equal(result.bytes.readUInt32LE(24), rate);
      assert.deepEqual(result.bytes.subarray(44), wav.bytes.subarray(44));
    } else if (rate === 24000) assert.deepEqual(result.bytes, mp3.bytes);
    await decode(result.bytes, format === 'wav' ? 24000 : 40 * 576, rate);
  }
  const padded = await request(speech, { input: 'metadata', format: 'wav' });
  assert.equal(padded.bytes.subarray(36, 48).toString('hex'), '4a554e4b0300000001020300');
  assert.deepEqual(padded.bytes.subarray(48), wav.bytes.subarray(36));
  await decode(padded.bytes, 24000, 24000);
} finally {
  await browser.close();
}
const good = await stats();
assert.equal(good[synthesisPath] - initialCounts[synthesisPath], cases.length + 1);
assert.equal(good.downloads - initialCounts.downloads, cases.length + 1);
const failures = [
  ['wrong-rate', 'wav', 'FORMAT', 1],
  ['wrong-rate', 'mp3', 'FORMAT', 1],
  ['wrong-format', 'wav', 'FORMAT', 1],
  ['truncated', 'wav', 'FORMAT', 1],
  ['unaligned', 'wav', 'FORMAT', 1],
  ['short-transfer', 'wav', 'TRANSPORT', 2],
  ['bad-envelope', 'wav', 'FORMAT', 0],
  ['partial', 'wav', 'INCOMPLETE', 0],
  ['range', 'mp3', 'INCOMPLETE', 1],
  ['unavailable', 'wav', 'TRANSPORT', 2],
] as const;
for (const [input, format, code, downloads] of failures) {
  const before = await stats();
  const error = await request(speech, { input, format, sampleRate: 24000 }, 502);
  assert.equal(error.code, code);
  const after = await stats();
  assert.equal(after[synthesisPath], before[synthesisPath] + 1);
  assert.equal(after.downloads, before.downloads + downloads);
}
assert.equal((await stats()).unsafeDownloads ?? 0, 0);
const endAudio = await settled();
assert.equal(endAudio.calls - beginAudio.calls, cases.length + 1 + failures.length);
assert.equal(endAudio.failed - beginAudio.failed, failures.length);
assert.equal(endAudio.tokens, beginAudio.tokens);
assert.equal(endAudio.reported, beginAudio.reported);
console.log(
  'PASS Chrome decoded WAV and MP3, sample rates, anonymous downloads, failures and metering',
);

function queue(ws: WebSocket) {
  const messages = on(ws, 'message', { signal: AbortSignal.timeout(10000), close: ['close'] });
  return async (type: string) => {
    const { value } = await messages.next();
    assert(value, 'closed before ' + type);
    const [data, binary] = value;
    if (type === 'audio') return assert(binary);
    assert(!binary);
    const event = JSON.parse(data.toString());
    assert.equal(event.type, type, JSON.stringify(event));
    return event;
  };
}
function utterance(ws: WebSocket, rate: number) {
  ws.send('{"type":"start"}');
  ws.send(Buffer.alloc(rate));
  ws.send('{"type":"commit"}');
}
await model('late-gemini', 'Gemini Live', true, google);
const beforeLive = await settled();
const delayed = connect(await request(sessions, {}, 201));
const nextGemini = queue(delayed);
const geminiRate = (await nextGemini('ready')).inputRate;
utterance(delayed, geminiRate);
await nextGemini('interrupted');
utterance(delayed, geminiRate);
await nextGemini('audio');
assert.equal((await nextGemini('transcript')).data, 'Gemini live OK');
await nextGemini('done');
delayed.close(1000);
await once(delayed, 'close');
assert.equal(Number((await settled()).tokens), Number(beforeLive.tokens) + 20);
const alias = 'turn-check';
await model(alias, 'OpenAI Realtime', true, { ...standard, parallel: 1 });
const options = { mode: 'auto', instructions: 'hold-first' };
const auto = connect(await request(sessions, options, 201));
const nextEvent = queue(auto);
const rate = (await nextEvent('ready')).inputRate;
const second = connect(await request(sessions, {}, 201));
const denied = await frame(second);
assert.equal(denied.code, 'BUSY');
assert.match(denied.requestId, /^[\da-f-]{36}$/);
auto.send('{"type":"start"}');
for (const first of [true, false]) {
  auto.send(Buffer.alloc(rate * 0.4, 13));
  auto.send(Buffer.alloc(rate * 1.2));
  if (!first) await nextEvent('interrupted');
  await nextEvent('speech_started');
  await nextEvent('speech_stopped');
  assert.equal((await nextEvent('transcript')).data, first ? 'waiting' : 'OpenAI live OK');
  await nextEvent('audio');
}
await nextEvent('done');
auto.send('{"type":"commit"}');
assert.equal((await nextEvent('capture_stopped')).waiting, false);
const unused = await request(sessions, {}, 201);
const settings = await studio('settings', undefined, 'GET');
const previous = snapshot(settings.models.find((m: SavedModel) => m.alias === alias));
assert(!JSON.stringify(previous).includes('hold-first'));
const newKey = randomUUID();
const change = once(auto, 'close', { signal: AbortSignal.timeout(6000) });
await studio(
  'models',
  { ...previous, connection: { ...previous.connection, key: newKey }, previous },
  'PUT',
);
const changed = await nextEvent('error');
assert.equal(changed.code, 'CONFIG_CHANGED');
assert(!JSON.stringify(changed).includes(newKey));
assert.equal((await change)[0], 1011);
const old = connect(unused);
assert.equal((await frame(old)).code, 'CONFIG_CHANGED');
const afterChange = await settled();
assert.equal(afterChange.calls, beforeLive.calls + 2);
assert.equal(afterChange.failed, beforeLive.failed + 1);
assert.equal(Number(afterChange.tokens), Number(beforeLive.tokens) + 31);
const disconnected = connect(await request(sessions, {}, 201));
await frame(disconnected);
disconnected.terminate();
await once(disconnected, 'close');
assert.equal((await settled()).failed, afterChange.failed + 1);
await model('short-timeout', 'OpenAI Realtime', true, { ...standard, timeout: 1 });
const limited = connect(await request(sessions, { instructions: 'hold-first' }, 201));
const nextLimited = queue(limited);
const inputRate = (await nextLimited('ready')).inputRate;
utterance(limited, inputRate);
await nextLimited('transcript');
await nextLimited('audio');
assert.equal((await nextLimited('error')).code, 'TIMEOUT');
const invalidFrame = connect(await request(sessions, {}, 201));
await frame(invalidFrame);
invalidFrame.send(Buffer.of(1));
assert.equal((await frame(invalidFrame)).code, 'FRAME');
assert.equal((await settled()).failed, afterChange.failed + 3);
assert.equal(
  sql(
    "select count(*) from calls where row_to_json(calls)::text ~ 'hold-first|secret-name|早上好'",
  ),
  '0',
);
console.log(
  'PASS delayed Gemini terminal, split usage, barge-in, BUSY, key-only rotation and abnormal disconnect',
);
