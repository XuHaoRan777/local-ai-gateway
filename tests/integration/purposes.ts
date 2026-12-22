import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { createGateway, type Purpose, type PurposeCatalog } from '../../packages/sdk/index.ts';
import {
  type PurposeDefault,
  type SpecialPurpose,
  purposes,
} from '../../packages/contracts/purposes.ts';
import { api, matches } from '../unit/public-contract.ts';
import { consumer } from '../sdk-consumer.ts';
import { holdCalls, sql } from './legacy-fixture.ts';
import {
  baseURL,
  chat,
  marked,
  model,
  request,
  speech,
  stats,
  studio,
  usage,
} from './public-helpers.ts';
import { logFor } from './diagnostics.ts';
import { edit } from './verification.ts';
import { upload, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const path = '/v1/models?view=purposes';
const write = 'purpose-defaults';
const settings = () => studio('settings', undefined, 'GET');
const find = async (p: Purpose): Promise<PurposeDefault> =>
  (await settings()).purposeDefaults.find((item: PurposeDefault) => item.purpose === p);
export async function bind(purpose: SpecialPurpose, alias?: string | null) {
  const mode = alias === undefined ? 'inherit' : alias === null ? 'off' : 'assign';
  return studio(
    write,
    { purpose, mode, alias: alias ?? undefined, revision: (await find(purpose)).revision },
    'PUT',
  );
}
async function catalog() {
  const data: PurposeCatalog = await request(path);
  assert(matches(api.components.schemas.PurposeCatalog, data));
  assert.deepEqual(data, (await sdk.purposes()).data);
  assert.deepEqual(data.purposes.map((p) => p.purpose).sort(), [...purposes].sort());
  assert.doesNotMatch(
    JSON.stringify(data),
    /mock:9090|gpt-6\.3|targetRef|credential|revision|candidates|configuredAlias/,
  );
  for (const item of data.purposes) {
    if (item.status !== 'callable')
      assert.deepEqual(Object.keys(item).sort(), ['base', 'purpose', 'reason', 'source', 'status']);
  }
  return data;
}
const first = 'purpose-first',
  second = 'purpose-second',
  speaker = 'purpose-voice';
const base = { messages: [{ role: 'user' as const, content: 'sample' }] };
const structured = { ...base, response_format: { type: 'json_object' as const } };
const lookup = async (purpose: Purpose) =>
  (await catalog()).purposes.find((p) => p.purpose === purpose)!;
const state = async () => [await stats(), await usage(), sql('select count(*) from jobs')];
const sample = async () => {
  const p = await lookup('structured');
  assert(p.status === 'callable');
  return p.verification.find(
    (v) => 'format' in v.conditions && v.conditions.format === 'json_object',
  )!;
};
async function update(body: object) {
  const r = await fetch(baseURL + '/studio/' + write, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Sec-Fetch-Site': 'same-origin',
      'X-Studio': '1',
    },
    body: JSON.stringify(body),
  });
  await r.json();
  return r.status;
}

async function writes() {
  const { revision } = await find('structured');
  const saved = await settings();
  const before = await state();
  const valid = { purpose: 'structured', mode: 'assign', alias: second, revision };
  for (const patch of [
    { purpose: 'chat' },
    { purpose: 'bad' },
    ...['speech_stream', 'speech_alignment', 'realtime_transcript', 'transcription_detailed',
      'transcription_job', 'realtime_asr'].map((purpose) => ({ purpose })),
    { mode: 'bad' },
    { mode: 'off' },
    { alias: undefined },
    { owner: 'studio' },
    { revision: undefined },
  ])
    assert.equal(await update({ ...valid, ...patch }), 400);
  for (const alias of ['nonexistent-purpose', speaker, 'purpose-unsupported'])
    assert.equal(await update({ ...valid, alias }), 422);
  assert.deepEqual(await settings(), saved);
  assert.deepEqual((await Promise.all([update(valid), update(valid)])).sort(), [200, 409]);
  assert.equal((await find('structured')).configuredAlias, second);
  assert.equal((await find('vision')).source, 'inherited');
  assert.equal(await update(valid), 409);
  assert.deepEqual((await settings()).models, saved.models);
  const legacy = await request('/v1/models');
  assert(matches(api.components.schemas.DefaultCatalog, legacy));
  assert(!JSON.stringify(legacy).includes(second));
  for (const suffix of ['&view=purposes', '%20'])
    assert.deepEqual(await request(path + suffix), legacy);
  const { cwd, dispose } = consumer();
  try {
    const results = ['direct', 'sdk'].map((name) =>
      execFileSync(process.execPath, ['examples/' + name + '.ts', baseURL, 'purposes'], {
        cwd,
        encoding: 'utf8',
        timeout: 10000,
        stdio: 'pipe',
      }),
    );
    assert.equal(results[0], results[1]);
    assert.match(results[0], /structured chat assigned callable selected purpose-second/);
  } finally {
    dispose();
  }
  for (const field of [
    { purpose: 'vision' },
    { alias: second },
    { owner: 'studio' },
    { project: 'legacy' },
    { model: second },
    { studio: true },
  ])
    await marked(chat, { ...base, ...field }, 400);
  await bind('vision', null);
  await marked(
    chat,
    {
      messages: [
        { role: 'user', content: [{ type: 'image_asset', assetId: crypto.randomUUID() }] },
      ],
    },
    422,
  );
  assert.equal((await lookup('vision')).reason, 'off');
  await bind('vision');
  assert.deepEqual(await state(), before);
}

async function textCases() {
  const assetId = await upload(
    await sharp({ create: { width: 320, height: 200, channels: 3, background: 'red' } })
      .png()
      .toBuffer(),
  );
  const images = {
    messages: [
      { role: 'user' as const, content: [{ type: 'image_asset' as const, assetId }] },
      { role: 'assistant' as const, content: 'ok' },
      ...base.messages,
    ],
    response_format: structured.response_format,
  };
  const view = await request('/v1/models?view=conversation');
  assert.deepEqual(
    view.operations.find((p: PurposeDefault & { operation: string }) => p.operation === 'chat')
      .limits.responseFormats,
    ['text'],
  );
  const start = await stats();
  assert.equal((await marked(chat, structured)).model, second);
  const result = await sdk.chat(images, { verify: true });
  assert.equal(result.data.model, first);
  assert.equal((await logFor(result.xRequestId!)).alias, first);
  assert.equal((await stats())['/v1/responses'], (start['/v1/responses'] ?? 0) + 1);
  assert.equal((await stats())[chat], (start[chat] ?? 0) + 1);
  assert.equal((await sample()).status, 'verified');
  await bind('structured', second);
  assert.equal((await sample()).status, 'verified');
  const prior = await lookup('vision');
  const before = await state();
  const lock = holdCalls();
  try {
    await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const pending = marked(chat, structured, 409);
    await waitUntil(
      async () =>
        sql(
          "select count(*) from pg_stat_activity where query like 'insert into calls%' and wait_event_type='Lock'",
        ) === '1',
    );
    await bind('structured', null);
    lock.stdin.end('commit;\n');
    assert.equal((await pending).code, 'UNAVAILABLE');
  } finally {
    if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
  }
  await marked(chat, structured, 422);
  assert.deepEqual(await lookup('vision'), prior);
  assert.deepEqual(await state(), before);
  await bind('structured', second);
  assert.equal((await sample()).status, 'stale');
  const count = (await stats())['/v1/responses'];
  const late = sdk.chat(
    { ...structured, messages: [{ role: 'user', content: 'vision-delay' }] },
    { verify: true },
  );
  await waitUntil(async () => (await stats())['/v1/responses'] === count + 1);
  await bind('structured', first);
  await bind('structured', second);
  assert.equal((await late).data.model, second);
  assert.equal((await sample()).status, 'stale');
  await bind('image_detect', second);
  await bind('vision', second);
  assert.equal((await sdk.chat(images)).data.model, second);
  await edit(second, {}, { vision: false });
  assert.equal((await lookup('vision')).reason, 'unsupported');
  for (const view of ['multimodal', 'conversation', 'detection']) {
    const legacy = await request('/v1/models?view=' + view);
    assert.deepEqual(
      legacy.operations.find((op: { operation: string }) => op.operation === 'vision'),
      { operation: 'vision', adapted: true, providerSupport: null, status: 'unsupported' },
    );
  }
  const disabled = await state();
  await marked(chat, images, 422);
  assert.deepEqual(await state(), disabled);
  await edit(second, {}, { vision: true });
  const detection = await sdk.detect({
    assetId,
    source: 'vision_estimate',
    mode: 'target',
    target: 'red',
    keypoints: ['中心'],
  });
  assert.equal((await logFor(detection.xRequestId!)).alias, second);
  await bind('chat_stream', second);
  const stream = await sdk.chatStream(base);
  for await (const event of stream.data) assert.notEqual(event.type, 'error');
  assert.equal((await logFor(stream.xRequestId!)).alias, second);
  await bind('chat_tools', first);
  await edit(second, {}, { primary: true });
  const tool = await sdk.chatTools({
    ...base,
    tools: [
      {
        type: 'function',
        function: {
          name: 'sample',
          strict: true,
          parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['slot'],
            properties: { slot: { type: 'string' } },
          },
        },
      },
    ],
  });
  assert.equal(tool.data.model, first);
  assert.equal((await logFor(tool.xRequestId!)).alias, first);
  await edit(first, {}, { primary: true });
  await marked(chat, structured);
  await edit(second, {}, { primary: true });
  assert.equal((await sample()).status, 'verified');
  await edit(first, {}, { primary: true });
  assert.equal((await sample()).status, 'verified');
  const saved = await find('structured');
  await edit(second, { enabled: false }, { enabled: false });
  assert.equal((await lookup('structured')).reason, 'model_disabled');
  assert.equal((await find('structured')).configuredAlias, second);
  assert.equal(
    await update({ purpose: 'structured', mode: 'inherit', revision: saved.revision }),
    409,
  );
  const unchanged = await state();
  await marked(chat, images, 422);
  await marked(chat, structured, 422);
  assert.deepEqual(await state(), unchanged);
  await edit(second, { enabled: true }, { enabled: true });
  assert.equal((await sample()).status, 'stale');
  await studio('models/' + second, undefined, 'DELETE');
  await model(second, 'Responses', false);
  await edit(second, {}, { vision: true, upstream: 'gpt-6.3-astra' });
  assert.equal((await lookup('structured')).source, 'off');
  await bind('structured', second);
  assert.equal((await sample()).status, 'unverified');
  for (const p of ['structured', 'vision', 'chat_stream', 'chat_tools', 'image_detect'] as const)
    await bind(p);
}

async function currentCatalogOnly() {
  const directories = () => Promise.all([
    request('/v1/models'),
    catalog(),
    request('/v1/voices'),
    request('/v1/models?view=speech'),
    studio('models', undefined, 'GET'),
    settings(),
  ]);
  const expected = await directories();
  const before = await state();
  // 只在一次性 QA 库模拟不属于现行协议、用途或配置契约的行。
  sql(`insert into models(alias,cid,cfg)
       select x.id,m.cid,m.cfg || x.patch || jsonb_build_object('alias',x.id)
       from models m cross join (values
         ('retired-protocol','{"protocol":"Qwen ASR Realtime"}'::jsonb),
         ('unknown-protocol','{"protocol":"unregistered"}'::jsonb),
         ('invalid-voices','{"voices":"broken"}'::jsonb),
         ('invalid-model','{"template":null}'::jsonb)
       ) x(id,patch) where m.alias='${speaker}';
       insert into purpose_defaults values('speech_stream','retired-protocol')`);
  try {
    assert.deepEqual(await directories(), expected);
    for (const name of ['retired-protocol', 'unknown-protocol', 'invalid-voices', 'invalid-model']) {
      const res = await fetch(baseURL + '/studio/audio/speech', {
        method: 'POST',
        headers: { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name, input: 'sample' }),
      });
      assert.equal(res.status, 422);
      assert.equal((await res.json()).code, 'UNAVAILABLE');
    }
    // 有效用途指向不可用的配置时不能回落到另一模型。
    sql("insert into purpose_defaults values('structured','retired-protocol')");
    assert.equal((await lookup('structured')).status, 'unsupported');
    assert.equal((await request(chat, structured, 422)).code, 'UNAVAILABLE');
    assert.deepEqual(await state(), before);
    assert.equal((await request(speech, { input: 'sample' })).mime, 'audio/mpeg');
    assert.equal(sql("select count(*) from models where alias in ('retired-protocol','unknown-protocol','invalid-voices','invalid-model')"), '4');
  } finally {
    sql(`delete from purpose_defaults where alias='retired-protocol';
         delete from models where alias in ('retired-protocol','unknown-protocol','invalid-voices','invalid-model')`);
  }
  console.log('PASS current catalogs ignore invalid model rows and removed purposes without fallback or mutation');
}

export async function checkPurposes() {
  assert.equal(sql('select count(*) from purpose_defaults'), '0');
  const misc = 'purpose-unsupported',
    otherVoice = 'purpose-other-voice';
  await model(first, 'Chat Completions');
  await model(second, 'Responses', false);
  await model(misc, 'Chat Completions', false);
  for (const id of [first, second]) await edit(id, {}, { vision: true, upstream: 'gpt-6.3-astra' });
  await model(speaker, 'OpenAI Speech');
  await model(otherVoice, 'OpenAI Speech', false);
  await edit(otherVoice, {}, { voices: ['dedicated'] });
  await currentCatalogOnly();
  await writes();
  await textCases();
  const { voices } = await request('/v1/voices');
  assert(!voices.some((v: { limits: object }) => 'speech_stream' in v.limits));
  const synthesis = await request('/v1/models?view=speech');
  assert.deepEqual(
    synthesis.operations.map((o: { alias: string }) => o.alias),
    [speaker],
  );
  assert.equal(
    (await marked(speech, { input: 'sample', voice: 'dedicated' }, 422)).code,
    'VOICE',
  );
  const response = await sdk.speech({ input: 'sample' });
  assert(response.data.length);
  assert.equal((await logFor(response.xRequestId!)).alias, speaker);
  for (const id of [first, second, misc, speaker, otherVoice])
    await studio('models/' + id, undefined, 'DELETE');
  assert.equal(sql('select count(*) from purpose_defaults'), '0');
  console.log(
    'PASS purpose defaults: catalog, routing, revisions, stale admission, delayed validation, voice isolation and logs',
  );
}
