import assert from 'node:assert/strict';
import { expected, logFor } from './diagnostics.ts';
import { checkSpeechControls, unsupportedSpeech } from './speech-controls.ts';
import { checkAlignment, unsupportedAlignment } from './speech-alignment.ts';
import { checkRealtimeAsr } from './realtime-asr.ts';
import { checkRealtimeTranscripts } from './realtime-transcripts.ts';
import { checkChatTools } from './chat-tools.ts';
import { checkTranscriptionJobs } from './transcription-jobs.ts';
import { checkDetailedTranscription } from './transcription-options.ts';
import { checkChatStream } from './chat-stream.ts';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import { chromium } from 'playwright-core';
import { capabilitiesList } from '../../packages/contracts/catalog.ts';
import type { CapabilityCatalog, Operation } from '../../packages/contracts/operations.ts';
import { api, checkResponse, matches, matchesLegacyModels } from '../unit/public-contract.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';

import {
  baseURL,
  mock,
  stats,
  key,
  studio,
  standard,
  google,
  model,
  seen,
  request,
  images,
  example,
  marked,
  verifiedView,
  sampleFor,
  expectResult,
  usage,
  edits,
  chat,
  speech,
  sessions,
} from './public-helpers.ts';
import { checkTranscription, checkQwenFile } from './transcription-check.ts';
import { checkVoiceAccess, checkVoicePreview, checkVoiceDownload } from './voices.ts';
import { checkVoiceDesigns } from './voice-designs.ts';
import { checkSdk } from './sdk.ts';
import { checkDetection } from './detection.ts';
import { checkVision } from './vision.ts';
import { checkCapabilities } from './capability-tests.ts';
import { checkPurposes } from './purposes.ts';
import { checkStructured } from './structured.ts';
import { checkVerification } from './verification.ts';

// 工作台历史测试先核对初始条数，随后再生成能力测试的调用记录。
await checkCapabilities();
// 先验证并清理独立的转录配置，再建立通用目录的默认项。
await checkPurposes();
await checkRealtimeTranscripts();
await checkRealtimeAsr();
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
const executor = () => {
  const result = sql(`select a.pid, extract(epoch from a.state_change)
    from pg_stat_activity a join pg_locks l on l.pid=a.pid
    where l.locktype='advisory' and l.objid=8787001 and l.granted`);
  assert.match(result, /^\d+\|\d+\.\d+$/);
  return result.split('|').map(Number);
};
const [executorPid, lastActive] = executor();
await checkVoiceAccess();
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
const { verification: initialSamples, ...sameCatalog } = await verifiedView();
assert.deepEqual(sameCatalog, initialView);
assert(initialSamples.every((s) => s.status === 'unverified'));
assert(!initialSamples.some((s) => String(s.operation) === 'vision' || s.operation === 'chat'));
for (let i = 0; i < 129; i++) assert.deepEqual((await verifiedView()).verification, initialSamples);
const issued = await marked(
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
  assert.equal((await marked(chat, example(chat), 422)).code, 'UNAVAILABLE');
}
await setWriter(true);
await setImage(false, false);
assert.equal((await models()).models.length, 0);
assert.equal(operation(await discover(), 'image_generate').status, 'unconfigured');
await request(images, { ...example(images), output: {} }, 422, undefined, true);
await request(edits, { ...example(edits), output: {} }, 422, undefined, true);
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
  '?view=Verification',
  '?view=verification%20',
  '?view=verification&view=verification',
  '?view=verification&view=capabilities',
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
await request(edits, { ...example(edits), output: {} }, 422, undefined, true);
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
await request(images, { prompt: 'test', aspectRatio: 'unknown' }, 400, undefined, false, 'selection');
await request(edits, { ...example(edits), resolution: 'not-supported' }, 400, undefined, false, 'selection');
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
assert.deepEqual(await studio('models?view=verification', undefined, 'GET'), workbench);
assert(!('operations' in workbench));
assert.equal((await verifiedView()).verification.length, 11);
await marked(chat, { ...example(chat), verification: { status: 'verified' } }, 400);
await marked(speech, { input: 'test', voice: 'unknown' }, 422);
assert((await verifiedView()).verification.every((s) => s.status === 'unverified'));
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

// 旧数据中两路共用连接。后续让 illustrator 兼任图生图会自动拆分连接、重加密。
shareEndpoint('illustrator', 'alternative');
const originalKey = randomUUID();
const first = await marked(images, example(images), 202, originalKey);
const generated = await finished(first.jobId);
assert.equal(generated.params.model, 'illustrator');
assert.equal(generated.status, 'succeeded');
const firstSample = await expectResult('image_generate', 'verified');
assert.deepEqual(firstSample.conditions, { count: 1, referenceCount: 0 });
assert.equal((await marked(images, example(images), 202, originalKey)).jobId, first.jobId);
assert.deepEqual(await sampleFor('image_generate'), firstSample);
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
  await request(edits, { ...example(edits), referenceAssetIds: refs }, 400, undefined, false, 'selection');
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
assert.equal((await marked(edits, editExample, 202, editKey)).jobId, editId);
await expectResult('image_edit', 'unverified');
await setImage(true, true);
assert.equal(sql("select count(distinct cid) from models where alias in ('illustrator','alternative')"), '2');
assert.deepEqual(await sampleFor('image_generate'), firstSample);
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
const edited = await finished((await marked(edits, input, 202)).jobId);
assert.equal(edited.status, 'succeeded');
assert.deepEqual(edited.params, { ...input, operation: 'edit', model: 'illustrator' });
// 模拟厂商的 multipart 编辑固定返回一张，缺图不影响原任务的成功状态。
assert.equal(edited.results.length, 1);
assert.match(edited.error, /缺少 1 张/);
const editedSample = await expectResult('image_edit', 'failed', undefined, 'INCOMPLETE');
assert.deepEqual(editedSample.conditions, { count: 2, referenceCount: 2 });
const completeEdit = await finished((await marked(edits, { ...input, count: 1 }, 202)).jobId);
assert.equal(completeEdit.status, 'succeeded');
assert.equal(completeEdit.error, null);
assert.deepEqual((await expectResult('image_edit', 'verified')).conditions, {
  count: 1,
  referenceCount: 2,
});
await setSecond(false, true);
await expectResult('image_edit', 'unverified');
assert.deepEqual(await sampleFor('image_generate'), firstSample);
await setImage(true, true);
await expectResult('image_edit', 'stale');
assert.deepEqual(await sampleFor('image_generate'), firstSample);
const partial = await finished((await marked(images, { prompt: 'partial', count: 2 }, 202)).jobId);
assert.equal(partial.status, 'succeeded');
assert.equal(partial.results.length, 1);
assert.match(partial.error, /缺少 1 张/);
await expectResult('image_generate', 'failed', undefined, 'INCOMPLETE');
assert.equal(
  (await finished((await marked(images, { prompt: 'reject' }, 202)).jobId)).status,
  'failed',
);
const rejectedImage = await expectResult('image_generate', 'failed', undefined, 'REJECTED');
assert.equal(
  (await finished((await marked(images, { prompt: 'disconnect' }, 202)).jobId)).status,
  'needs_review',
);
assert.deepEqual(await sampleFor('image_generate'), rejectedImage);
console.log('PASS upload, ordered edits, partial results, terminal states and binary downloads');

const initial = await usage();
const sent = await stats();
const idem = randomUUID();
const replay = { prompt: 'slow' };
const accepted = await marked(images, replay, 202, idem);
await job(accepted.jobId);
assert.deepEqual(await sampleFor('image_generate'), rejectedImage);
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
await expectResult('image_generate', 'unverified');
const completed = await finished(accepted.jobId);
await expectResult('image_generate', 'unverified');
await setImage(true, true);
await expectResult('image_generate', 'stale');
await setSecond(true);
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

for (const content of ['only-receipt', 'no-product']) {
  const err = await request(chat, { messages: [{role: 'user', content}] }, 502);
  assert.deepEqual((await logFor(err.requestId)).diagnostic, expected('upstream', 'possible'));
}
const prior = await usage();
const reply = await request(chat, { ...example(chat), max_tokens: text.limits.maxOutputTokens });
assert.equal(reply.model, 'writer');
assert(reply.choices[0].message.content);
assert.equal(reply.usage.total_tokens, 120);
await expectResult('chat', 'unverified');
const voice = await marked(speech, example(speech));
assert.deepEqual((await expectResult('speech', 'verified', null)).conditions, {
  format: null,
  sampleRate: null,
  voice: 'alloy',
});
assert.equal(voice.mime, 'audio/mpeg');
assert.equal(voice.bytes.readUInt16BE(), 0xfffb);
await setReader(true);
const reader = await discover();
assert.equal(operation(reader, 'speech_stream').status, 'unsupported');
assert(!(await verifiedView()).verification.some((s) => s.operation === 'speech_stream'));
const wav = await marked(speech, {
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
const socket = connect(await marked(sessions, {}, 201));
const ready = await frame(socket);
assert.equal(ready.type, 'ready');
assert.equal(ready.inputRate, 16000);
socket.send('{"type":"start"}');
socket.send(Buffer.alloc(ready.inputRate));
socket.send('{"type":"commit"}');
assert.equal((await frame(socket)).type, 'interrupted');
await wait(180); // 让已打断轮次的迟到结束事件到达
socket.send('{"type":"close"}');
await once(socket, 'close', { signal: AbortSignal.timeout(3000) });
let after = await usage();
for (let i = 0; after.active && i < 30; i++) {
  await wait(100);
  after = await usage();
}
assert.equal(after.active, 0);
await expectResult('realtime', 'unverified');
assert.equal(Number(after.tokens), Number(prior.tokens) + 120 + 8);
assert.equal(after.reported, prior.reported + 2);
assert.equal(after.calls, prior.calls + 4);
assert(!('cost' in after || 'amount' in after || 'available' in after));
console.log(
  'PASS guide request bodies, text usage, MP3 and WAV, voice/speed errors and interruption',
);

await setRadio(true);
await wait(Math.max(0, issuedAt + 30500 - Date.now()));
const [currentPid, activeAt] = executor();
assert.equal(currentPid, executorPid);
assert.ok(activeAt > lastActive, '持锁会话应持续发送心跳');
const expired = connect(issued);
expired.on('error', () => {});
const [, res] = await once(expired, 'unexpected-response', { signal: AbortSignal.timeout(3000) });
assert.equal(res.statusCode, 403);
res.resume();
expired.terminate();
assert.deepEqual(await usage(), after);
await expectResult('realtime', 'unverified');

await setInterrupt(true);
shareEndpoint('reader', 'interrupt-fixture');
const live = connect(await request(sessions, {}, 201));
assert.equal((await frame(live)).type, 'ready');
const beforeBusy = await sampleFor('speech', null);
const busy = await marked(speech, { input: 'busy' }, 429);
assert.deepEqual(await sampleFor('speech', null), beforeBusy);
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
assert.deepEqual(await marked(recognize, recording()), { text: '早上好' });
const transcribed = await usage();
assert.equal(transcribed.calls, startASR.calls + 1);
assert.equal(Number(transcribed.tokens), Number(startASR.tokens) + 7);
await expectResult('transcription', 'verified', 'wav');
await model('invalid-asr', 'OpenAI Transcription');
assert.equal((await marked(recognize, recording(), 502)).code, 'FORMAT');
await expectResult('transcription', 'failed', 'wav', 'FORMAT');
await model('empty-asr', 'OpenAI Transcription');
assert.equal((await marked(recognize, recording())).text, '');
await expectResult('transcription', 'verified', 'wav');
await setTranscriber(true);
await expectResult('transcription', 'stale', 'wav');
assert.deepEqual((await request(speech, { input: 'wrapped' })).bytes, wav.bytes);
for (const input of ['truncated', 'max-tokens']) await request(speech, { input }, 502);
for (const input of ['odd-pcm', 'mp3-as-pcm', 'short-mp3-as-pcm'])
  assert.equal((await request(speech, { input }, 502)).code, 'FORMAT');
await request(stream, example(stream), 422);
await setReader(false);
assert(!(await request('/v1/voices')).voices.some((v: {kind:string}) => v.kind === 'speech'));
const beforeMissing = await stats();
const missingUsage = await usage();
for (const name of ['speech', 'speech_stream'] as const)
  assert.equal(operation(await discover(), name).status, 'unconfigured');
await request(stream, example(stream), 422);
assert.equal((await request(speech, { input: 'test' }, 422)).code, 'UNAVAILABLE');
assert.deepEqual(await stats(), beforeMissing);
assert.deepEqual(await usage(), missingUsage);
await unsupportedSpeech();
await unsupportedAlignment('unconfigured');
await model('public-speaker', 'OpenAI Speech');
await unsupportedSpeech();
await unsupportedAlignment('unsupported');
const binaryWave = await marked(speech, { input: 'sample', format: 'wav' });
assert.equal(binaryWave.mime, 'audio/wav');
assert.deepEqual(binaryWave.bytes, wav.bytes);
assert.equal((await marked(speech, { input: 'wrong-default' }, 502)).code, 'FORMAT');
await expectResult('speech', 'failed', null, 'FORMAT');
await expectResult('speech', 'verified', 'wav');
await request(speech, { input: 'broken-audio' }, 502);
assert.equal((await request(stream, example(stream))).mime, 'audio/mpeg');
console.log(
  'PASS expired ticket, 429, model removal, ASR, complete WAV and OpenAPI responses',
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
assert.equal((await marked(recognize, spoken)).text, '早上好');
await expectResult('transcription', 'verified', 'mp3');
await expectResult('transcription', 'stale', 'wav');
await checkTranscription(wav.bytes, voice.bytes);
await checkDetailedTranscription(wav.bytes, voice.bytes);
await checkTranscriptionJobs(wav.bytes, voice.bytes, first.jobId, issued.ticket);
await checkQwenFile(wav.bytes, voice.bytes);
await setTranscriber(true);
function streaming(body: object) {
  return fetch(baseURL + stream, {
    method: 'POST',
    headers: { 'X-Verify-Capability': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
}
const cancelled = (await stats()).cancelledAudio ?? 0;
for (const input of ['early-audio', 'cancel-audio']) {
  const beforeStream = await settled();
  const previousStream = await sampleFor('speech_stream', null);
  const res = await streaming({ input });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert(res.headers.get('x-request-id'));
  const reader = res.body!.getReader();
  // The server will not send the rest until we have read the first complete MP3 frame.
  assert.deepEqual(Buffer.from((await reader.read()).value!), voice.bytes.subarray(0, 417));
  assert.equal((await usage()).active, 1);
  assert.deepEqual(await sampleFor('speech_stream', null), previousStream);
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
  const streamResult = await expectResult('speech_stream', 'verified', null);
  if (input === 'cancel-audio') assert.deepEqual(streamResult, previousStream);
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
await expectResult('speech_stream', 'failed', null);
await expectResult('speech_stream', 'unverified', 'mp3');
await request(stream, { input: 'broken-audio' }, 502);
await model('mini-speech', 'MiniMax T2A');
const hex = await request(speech, { input: 'test' });
assert.equal(hex.mime, 'audio/mpeg');
assert.equal((await request(speech, { input: 'partial' }, 502)).code, 'INCOMPLETE');
const envelopeError = await request(speech, { input: 'envelope-failure' }, 502);
assert.equal(envelopeError.code, 'FORMAT');
assert.deepEqual((await logFor(envelopeError.requestId)).diagnostic, expected('upstream', 'possible'));
await checkVoicePreview();
await model('qwen3-tts-flash', 'Qwen TTS');
const { voices }: { voices: import('../../packages/contracts/voices.ts').VoiceEntry[] } = await request('/v1/voices');
const choice = voices.find(v => v.kind === 'speech' && v.languages.includes('普通话') &&
  v.styles.includes('沉稳') && v.limits.speech.formats.some(f => f.format === 'wav'));
assert.equal(choice?.id, 'Eldric Sage');
assert.equal((await request(speech, { input: '早上好', voice: choice!.id, format: 'wav' })).mime, 'audio/wav');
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
const mp3 = await marked(stream, { input: 'test', ...qwenOptions });
const streamSample = await expectResult('speech_stream', 'verified', null);
assert.equal('sampleRate' in streamSample.conditions && streamSample.conditions.sampleRate, 24000);
assert.equal(mp3.mime, 'audio/mpeg');
assert.equal(Number((await usage()).tokens), Number(beforeQwen.tokens) + 6);
await brokenStream({ input: 'missing-stop', ...qwenOptions });
await expectResult('speech_stream', 'failed', null, 'INCOMPLETE');
assert.equal((await request(stream, { input: 'wrong-rate', ...qwenOptions }, 502)).code, 'FORMAT');
console.log(
  'PASS ASR upload limits, native MP3 first frame, cancellation, truncated streams and cumulative SSE usage',
);

await model('qwen-audio-3.1-tts-plus', 'Qwen TTS', true, { ...standard, timeout: 3, parallel: 6 });
const synthesisPath = '/api/v1/services/audio/tts/SpeechSynthesizer';
const plus = await discover();
const full = operation(plus, 'speech');
assert(full.status === 'callable' && full.operation === 'speech');
assert.equal(full.providerSupport, true);
assert.deepEqual(full.limits.volume, { min: 0, max: 100 });
assert.deepEqual(full.limits.pitch, { min: 0.5, max: 2 });
assert.equal(full.limits.maxInstructionsLength, 4096);
await checkVoiceDownload();
await setRadio(true);
await checkVoiceDesigns();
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
    const result = await marked(speech, { ...example(speech), ...options });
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
const goodMp3 = await expectResult('speech', 'verified', 'mp3');
await expectResult('speech', 'verified', null);
await expectResult('speech', 'verified', 'wav');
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
  const error = await marked(speech, { input, format, sampleRate: 24000 }, 502);
  await expectResult('speech', 'failed', format, code);
  if (input === 'wrong-rate' && format === 'wav')
    assert.deepEqual(await sampleFor('speech', 'mp3'), goodMp3);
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

await checkSpeechControls(wav.bytes.subarray(44));
await checkAlignment();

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
const auto = connect(await marked(sessions, options, 201));
const nextEvent = queue(auto);
const rate = (await nextEvent('ready')).inputRate;
const second = connect(await marked(sessions, {}, 201));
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
await expectResult('realtime', 'unverified');
const unused = await marked(sessions, {}, 201);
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
await expectResult('realtime', 'unverified');
const afterChange = await settled();
assert.equal(afterChange.calls, beforeLive.calls + 2);
assert.equal(afterChange.failed, beforeLive.failed + 1);
assert.equal(Number(afterChange.tokens), Number(beforeLive.tokens) + 31);
const disconnected = connect(await marked(sessions, {}, 201));
await frame(disconnected);
disconnected.terminate();
await once(disconnected, 'close');
assert.equal((await settled()).failed, afterChange.failed + 1);
await expectResult('realtime', 'unverified');
await model('short-timeout', 'OpenAI Realtime', true, { ...standard, timeout: 1 });
const limited = connect(await marked(sessions, { instructions: 'hold-first' }, 201));
const nextLimited = queue(limited);
const inputRate = (await nextLimited('ready')).inputRate;
utterance(limited, inputRate);
await nextLimited('transcript');
await nextLimited('audio');
assert.equal((await nextLimited('error')).code, 'TIMEOUT');
const timedOut = await expectResult('realtime', 'failed', undefined, 'TIMEOUT');
const invalidFrame = connect(await marked(sessions, {}, 201));
await frame(invalidFrame);
invalidFrame.send(Buffer.of(1));
assert.equal((await frame(invalidFrame)).code, 'FRAME');
assert.equal((await settled()).failed, afterChange.failed + 3);
assert.deepEqual(await sampleFor('realtime'), timedOut);
assert.equal(
  sql(
    "select count(*) from calls where row_to_json(calls)::text ~ 'hold-first|secret-name|早上好'",
  ),
  '0',
);
console.log(
  'PASS delayed Gemini terminal, split usage, barge-in, BUSY, key-only rotation and abnormal disconnect',
);

await checkSdk();
await checkVerification();
await checkVision(asset);
await checkDetection();
assert.deepEqual([...seen].sort(), Object.keys(api.paths).sort());
await checkStructured();
await checkChatStream();
await checkChatTools();
