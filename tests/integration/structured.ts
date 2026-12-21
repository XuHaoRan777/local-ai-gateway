import { expected } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { preset } from '../../packages/contracts/index.ts';
import { createGateway, type ResponseFormat } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  chat,
  key,
  marked,
  mock,
  request,
  stats,
  usage,
  verifiedView,
} from './public-helpers.ts';
import {
  beforeAcceptance,
  configure,
  guardCases,
  rejectChat,
  upload,
  waitUntil,
} from './vision.ts';

const sdk = createGateway(baseURL);
const exact = 'gpt-6.3-astra';
const view = () => request('/v1/models?view=multimodal');
const wire = () => fetch(mock + '/vision-body').then((r) => r.json());
const strict = {
  type: 'json_schema',
  json_schema: {
    name: 'private_name',
    strict: true,
    schema: {
      type: 'object',
      required: ['city', 'count'],
      additionalProperties: false,
      properties: {
        city: { type: 'string', enum: ['上海'] },
        count: { type: 'integer', minimum: 2, maximum: 2 },
      },
    },
  },
} satisfies ResponseFormat;
const json = { type: 'json_object' } as const;
const answer = '{"city":"上海","count":2}';
const body = (content = 'struct-private', response_format: ResponseFormat = strict) => ({
  messages: [{ role: 'user' as const, content }],
  response_format,
});
const asset = (assetId: string) => ({ type: 'image_asset' as const, assetId });
const mixed = (...ids: string[]) => ({
  messages: [
    { role: 'system', content: 'own' },
    {
      role: 'user',
      content: [asset(ids[0]), { type: 'text', text: 'between' }, ...ids.slice(1).map(asset)],
    },
    { role: 'assistant', content: 'prior' },
    { role: 'user', content: 'struct-private' },
  ],
  response_format: strict,
});
async function sample(operation = 'chat', format = 'json_schema') {
  const entries = (await sdk.multimodal()).data.verification.filter(
    (s) => s.operation === operation && 'format' in s.conditions && s.conditions.format === format,
  );
  assert.equal(entries.length, 1);
  return entries[0];
}
async function unchanged(fn: () => Promise<void>) {
  const state = async () => [
    await stats(),
    await usage(),
    await view(),
    await verifiedView(),
    sql('select count(*) from calls'),
  ];
  const before = await state();
  await fn();
  assert.deepEqual(await state(), before);
}

async function preflight(first: string, second: string) {
  const headers = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
  await unchanged(async () => {
    await guardCases(mixed(first, second));
    for (const field of [{ owner: 'studio' }, { project: 'legacy' }, { model: 'other-writer' }])
      await rejectChat({ ...body(), ...field }, headers, 400);
    await rejectChat({ ...body(), model: 'vision-qa' }, headers, 400, '/studio/chat/completions');
    for (const owner of ['studio', 'legacy']) {
      sql(`update assets set owner='${owner}' where id='${second}'`);
      await rejectChat(mixed(second), headers, 404);
      await rejectChat(mixed(first, second), headers, 404);
    }
    sql(`update assets set owner='local' where id='${second}'`);
    const schema = strict.json_schema.schema;
    for (const bad of [
      { ...schema, required: ['city'] },
      { ...schema, $ref: 'https://example.org/private_name' },
      {
        ...schema,
        properties: { ...schema.properties, count: { type: 'integer', minimum: 4, maximum: 2 } },
      },
      {
        ...schema,
        properties: { ...schema.properties, city: { type: 'string', enum: ['红'.repeat(12000)] } },
      },
    ]) {
      const err = await marked(
        chat,
        {
          ...body(),
          response_format: { ...strict, json_schema: { ...strict.json_schema, schema: bad } },
        },
        400,
      );
      assert.equal(err.code, 'INVALID');
      assert(!JSON.stringify(err).includes('private_name'));
    }
    await rejectChat({ ...body(), response_format: { ...json, strict: true } }, headers, 400);
    await beforeAcceptance(body());
  });
  for (const change of [
    { vision: false },
    { vision: true, upstream: exact + '-other' },
    { upstream: exact, protocol: 'Gemini Text', template: preset('Gemini Text') },
    { protocol: 'Chat Completions', template: preset('Chat Completions'), primary: false },
    { primary: true, enabled: false },
  ]) {
    await configure(change, change.enabled === false ? { enabled: false } : {});
    await unchanged(async () => {
      assert.equal((await marked(chat, mixed(first, second), 422)).code, 'UNAVAILABLE');
      if (change.vision !== false)
        assert.equal((await marked(chat, body(), 422)).code, 'UNAVAILABLE');
      if (change.protocol === 'Gemini Text' || change.upstream === exact + '-other')
        assert.deepEqual(
          (await view()).operations.find((o: { operation: string }) => o.operation === 'chat')
            .limits.responseFormats,
          ['text'],
        );
    });
  }
  await configure({ enabled: true, primary: true }, { enabled: true });
}

function rowFor(id: string) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  return JSON.parse(sql(`select row_to_json(calls) from calls where request='${id}'`));
}
async function protocol(responses: boolean, ids: string[], bytes: Buffer[]) {
  const route = responses ? '/v1/responses' : chat;
  const catalog = (await sdk.multimodal()).data;
  for (const op of ['chat', 'vision']) {
    const item = catalog.operations.find((o) => o.operation === op);
    assert(
      item?.status === 'callable' && (item.operation === 'chat' || item.operation === 'vision'),
    );
    assert.deepEqual(item.limits.responseFormats, ['text', 'json_object', 'json_schema']);
  }
  const plain = await marked(chat, body('plain', { type: 'text' }));
  assert.equal(plain.choices[0].message.content, 'image reply');
  const previous = await verifiedView();
  const input = mixed(...ids);
  for (const response_format of [json, strict]) {
    const start = (await stats())[route] ?? 0;
    const result = await marked(chat, { ...input, response_format });
    assert.equal(result.choices[0].message.content, answer);
    assert.equal((await stats())[route], start + 1);
    const sent = await wire();
    assert.equal(sent.model, exact);
    const instruction = response_format === json ? 'own\n请只输出一个完整的 JSON 对象。' : 'own';
    assert.equal(responses ? sent.instructions : sent.messages[0].content, instruction);
    assert.deepEqual(
      responses ? sent.text.format : sent.response_format,
      responses && response_format === strict
        ? { type: 'json_schema', ...strict.json_schema }
        : response_format,
    );
    const turns = responses ? sent.input : sent.messages.slice(1);
    assert.deepEqual(turns.slice(1), input.messages.slice(2));
    assert.equal(turns[0].content[1].text, 'between');
    for (const [i, b] of bytes.entries()) {
      const img = turns[0].content[2 * i].image_url;
      assert.equal(responses ? img : img.url, 'data:image/png;base64,' + b.toString('base64'));
    }
    const s = await sample('vision', response_format.type);
    assert.equal(s.status, 'verified');
    assert.deepEqual(s.conditions, { format: response_format.type, imageCount: 2 });
    const ok = await sdk.chat(body('struct-private', response_format), { verify: true });
    assert.equal(ok.data.choices[0].message.content, answer);
    const row = rowFor(ok.xRequestId!);
    assert.equal(row.status, 'succeeded');
    assert.deepEqual(row.units, { input: 13, output: 0, total: 13 });
    assert.equal((await sample('chat', response_format.type)).status, 'verified');
    assert.deepEqual(await sample('vision', response_format.type), s);
  }
  const vision = await sample('vision');
  const simple = await sample('chat', 'json_object');
  for (const [label, code, known] of [
    ['struct-length', 'INCOMPLETE', true],
    ['struct-partial', 'INCOMPLETE', true],
    ['struct-range', 'INCOMPLETE', true],
    ['struct-refusal', 'FORMAT', true],
    ['struct-invalid', 'FORMAT', true],
    ['struct-empty', 'FORMAT', true],
    ['vision-reject', 'REJECTED', true],
    ['vision-disconnect', 'TRANSPORT', false],
    ['vision-timeout', 'TRANSPORT', false],
  ] as const) {
    const before = await usage(),
      count = (await stats())[route];
    const error = await marked(chat, body(label), 502);
    assert.equal(error.code, code, label);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + 1);
    assert.equal(Number(after.tokens) - Number(before.tokens), known ? 13 : 0);
    assert.equal((await stats())[route], count + 1);
    const row = rowFor(error.requestId);
    assert.equal(row.code, code);
    if (label === 'struct-invalid') assert.deepEqual(row.diagnostic, expected('result', 'received'));
    if (code === 'INCOMPLETE') assert.deepEqual(row.diagnostic, expected('upstream', 'possible'));
    if (label === 'vision-reject') assert.deepEqual(row.diagnostic, expected('upstream', 'rejected'));
    if (code === 'TRANSPORT') assert.deepEqual(row.diagnostic, expected('upstream', 'possible'));
    assert.deepEqual(row.units, known ? { input: 13, output: 0, total: 13 } : {});
    const s = await sample();
    assert(s.status === 'failed' && s.code === code);
    for (const value of [
      label,
      key,
      ...ids,
      'private_name',
      'private-refusal',
      '上海',
      'struct-private',
    ])
      assert(!JSON.stringify([row, error, s, vision]).includes(value));
  }
  assert.deepEqual(await sample('vision'), vision);
  assert.deepEqual(await sample('chat', 'json_object'), simple);
  assert.deepEqual(await verifiedView(), previous);
}

async function concurrency() {
  const start = async (label: string, signal?: AbortSignal) => {
    const count = (await stats())[chat];
    const pending = sdk.chat(body('vision-delay ' + label), { signal, verify: true });
    await waitUntil(async () => (await stats())[chat] === count + 1);
    return { pending, count };
  };
  const older = await start('earlier');
  await marked(chat, body('struct-empty'), 502);
  const prior = await sample();
  await older.pending;
  await request(chat, body());
  assert.deepEqual(await sample(), prior);
  for (const failed of [false, true]) {
    const before = await usage();
    const control = new AbortController();
    const { pending, count } = await start(failed ? 'struct-invalid' : 'valid', control.signal);
    control.abort();
    await assert.rejects(pending, { kind: 'cancelled' });
    await waitUntil(async () => !(await usage()).active);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + Number(failed));
    assert.equal(after.success, before.success + Number(!failed));
    assert.equal(Number(after.tokens) - Number(before.tokens), 13);
    assert.equal((await stats())[chat], count + 1);
    assert.deepEqual(await sample(), prior);
  }
  const delayed = await start('change');
  await configure({ system: 'different' });
  await delayed.pending;
  assert.equal((await sample()).status, 'stale');
}

async function examples(bytes: Buffer[]) {
  const { cwd, dispose } = consumer();
  try {
    const files = ['red.png', 'blue.png'];
    files.forEach((file, i) => writeFileSync(join(cwd, file), bytes[i]));
    for (const action of ['json', 'compare']) {
      let first;
      for (const name of ['direct', 'sdk']) {
        const start = (await stats())[chat];
        const output = execFileSync(
          process.execPath,
          ['examples/' + name + '.ts', baseURL, action, ...files],
          { cwd, encoding: 'utf8', timeout: 35000 },
        );
        assert.equal((await stats())[chat], start + 1);
        const sent = await wire();
        if (first) assert.deepEqual(sent, first);
        first = sent;
        if (action === 'json') assert.equal(output.trim(), answer);
        else {
          assert.deepEqual(JSON.parse(output), {
            images: [{ color: 'red' }, { color: 'blue' }],
            difference: 'mock',
          });
          assert.equal(
            sent.response_format.json_schema.schema.properties.images.items.type,
            'object',
          );
          bytes.forEach((b, i) =>
            assert.equal(
              sent.messages[0].content[i].image_url.url,
              'data:image/png;base64,' + b.toString('base64'),
            ),
          );
        }
      }
    }
  } finally {
    dispose();
  }
}

export async function checkStructured() {
  const bytes = await Promise.all(
    ['red', 'blue'].map((background) =>
      sharp({ create: { width: 20, height: 20, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
  const ids = await Promise.all(bytes.map(upload));
  await preflight(ids[0], ids[1]);
  await protocol(false, ids, bytes);
  await examples(bytes);
  await concurrency();
  await configure({ protocol: 'Responses', template: preset('Responses') });
  await protocol(true, ids, bytes);
  assert(!(await stats()).leaked);
  console.log(
    'PASS structured: preflight, both protocols, HTTP and SDK, verification, cancellation and usage',
  );
}
