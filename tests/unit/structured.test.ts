import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiInputs, chatInput, type Model } from '../../packages/contracts/index.ts';
import { responseFormat } from '../../packages/contracts/structured.ts';
import { readText } from '../../packages/ai-core/src/index.ts';
import { api, matches } from './public-contract.ts';

const object = (properties: object) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const format = (schema: unknown, name = 'Result_1-') => ({
  type: 'json_schema',
  json_schema: { strict: true, name, schema },
});
const body = (response_format: unknown) => ({
  messages: [{ role: 'user', content: 'test' }],
  response_format,
});
const valid = (schema: unknown) => apiInputs.text.safeParse(body(format(schema))).success;
const integer = { type: 'integer' };
const list = { type: 'array', items: integer };
const root = object({ count: integer });

test('multimodal verification accommodates every operation and format together', () => {
  const all = Object.entries({
    chat: ['text', 'json_object', 'json_schema'],
    vision: ['text', 'json_object', 'json_schema'],
    image_generate: [undefined],
    image_edit: [undefined],
    realtime: [undefined],
    speech: [null, 'mp3', 'wav'],
    speech_stream: [null, 'mp3'],
    transcription: ['mp3', 'wav'],
  }).flatMap(([operation, formats]) =>
    formats.map((format) => ({
      operation,
      conditions: format === undefined ? {} : { format },
      status: 'unverified',
    })),
  );
  const schema = api.components.schemas.MultimodalCatalog.properties.verification;
  assert(matches(schema, all));
  assert(!matches(schema, [...all, all[0]]));
  assert.equal(api.components.schemas.VerificationCatalog.properties.verification.maxItems, 11);
});

test('only public strict format shapes, no ignored keys, references or non-object roots', () => {
  const check = (input: unknown, ok: boolean) => {
    assert.equal(matches(api.components.schemas.ChatInput, body(input)), ok);
    assert.equal(apiInputs.text.safeParse(body(input)).success, ok);
    assert(!chatInput.safeParse({ ...body(input), model: 'writer' }).success);
  };
  for (const input of [
    { type: 'text' },
    { type: 'json_object' },
    format(root, 'a'.repeat(64)),
    format(object({})),
  ])
    check(input, true);
  for (const input of [
    null,
    'text',
    {},
    { type: 'json' },
    { type: 'text', schema: root },
    { type: 'json_object', strict: true },
    { type: 'json_schema' },
    ...['', '中文', 'x y', 'a'.repeat(65)].map((name) => format(root, name)),
    ...[{ strict: false }, { strict: undefined }, { schema: undefined }, { description: 'x' }].map(
      (change) => ({
        type: 'json_schema',
        json_schema: { ...format(root).json_schema, ...change },
      }),
    ),
    ...[
      null,
      list,
      {},
      { ...root, additionalProperties: true },
      { ...root, required: ['count', 'count'] },
      { ...root, properties: undefined },
      { ...root, required: undefined },
      { ...root, additionalProperties: undefined },
      ...[
        null,
        { type: ['string', 'null'] },
        { type: 'null' },
        { $ref: 'https://example.org' },
        { ...integer, oneOf: [] },
        { ...integer, minimum: 0.5 },
        { ...integer, enum: [] },
        { ...integer, enum: [1, 1] },
        { ...integer, enum: ['1'] },
        { type: 'boolean', enum: [true, 0] },
        { type: 'string', pattern: 'x' },
        { ...list, minItems: -1 },
        { ...list, maxItems: 0.5 },
        { type: 'array' },
        { ...list, items: [integer] },
      ].map((bad) => object({ nested: bad })),
    ].map((schema) => format(schema)),
  ])
    check(input, false);
});

test('schema cross-field constraints and cumulative resource ceilings', () => {
  for (const schema of [
    { ...root, required: [] },
    { ...root, required: ['toString'] },
    { ...root, required: ['wrong'] },
    ...[
      { ...list, minItems: 2, maxItems: 1 },
      { ...integer, minimum: 2, maximum: 1 },
      { ...integer, enum: [-1, 3], minimum: 0, maximum: 1 },
      { type: 'number', minimum: Infinity },
    ].map((bad) => object({ bad })),
  ])
    assert(!valid(schema));
  let node: object = integer;
  for (let i = 0; i < 6; i++) node = { ...list, items: node };
  assert(valid(object({ node })));
  assert(!valid(object({ node: { ...list, items: node } })));
  const many = (n: number) =>
    object(Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i), integer])));
  assert(valid(object({ child: many(99) })));
  assert(!valid(object({ child: many(100) })));
  const sized = (s: string) => object({ s: { type: 'string', enum: [s] } });
  const fill = '红'.repeat(10000) + 'a'.repeat(2768 - Buffer.byteLength(JSON.stringify(sized(''))));
  assert(valid(sized(fill)));
  assert(!valid(sized(fill + 'a')));
});

const chat = { protocol: 'Chat Completions' } as Model;
const responses = { protocol: 'Responses' } as Model;
const json = { type: 'json_object' } as const;
const choice = (content: unknown, finish_reason: unknown = 'stop') => ({
  finish_reason,
  message: { content },
});
const envelope = (s: unknown) => ({ choices: [choice(s)] });
test('exact JSON number boundaries, scientific notation and duplicate keys', () => {
  const check = (schema: object, source: string) =>
    readText(
      chat,
      envelope('{"n":' + source + '}'),
      responseFormat.parse(format(object({ n: schema }))),
    );
  for (const source of ['2.0000000000000001', '1.99999999999999999', '1e-500', '2.1e-1'])
    assert.throws(() => check(integer, source), { code: 'FORMAT' });
  for (const source of ['20e-1', '2.000', '0.2e1']) check({ ...integer, enum: [2] }, source);
  check({ ...integer, enum: [0] }, '-0.000e3');
  for (const [constraint, source] of [
    [{ maximum: 2 }, '2.0000000000000001'],
    [{ minimum: -2 }, '-2.0000000000000001'],
    [{ enum: [0.1] }, '0.10000000000000001'],
    [{ minimum: 0 }, '-1e-9999'],
    [{ maximum: 0.01 }, '0.010000000000000001'],
  ] as const)
    assert.throws(() => check({ type: 'number', ...constraint }, source), { code: 'FORMAT' });
  const escaped = JSON.stringify({ text: 'a":b', nested: [{ ':': '\\":' }] });
  assert.equal(readText(chat, envelope(escaped), json).text, escaped);
  assert.throws(() => readText(chat, envelope('{"n":1,"\\u006e":2}'), json), { code: 'FORMAT' });
  assert.throws(() => check(integer, '"bad","n":2'), { code: 'FORMAT' });
});
test('local final validation preserves the original string and enforces all nested predicates', () => {
  const item = object({
    name: { type: 'string', enum: ['red', 'blue'] },
    count: { ...integer, minimum: 0, maximum: 1 },
    score: { type: 'number', minimum: -0.2, maximum: 1.5 },
    visible: { type: 'boolean', enum: [false] },
  });
  const strict = responseFormat.parse(
    format(object({ items: { type: 'array', items: item, minItems: 1, maxItems: 1 } })),
  );
  const good = { name: 'blue', count: 0, score: 1.5, visible: false };
  const text = ' ' + JSON.stringify({ items: [good] }) + '\n';
  assert.equal(readText(chat, envelope(text), strict).text, text);
  for (const bad of [
    { name: 'green' },
    { count: -1 },
    { count: 2 },
    { count: 0.5 },
    { count: '1' },
    { score: -0.3 },
    { score: 1.51 },
    { visible: true },
    { visible: 0 },
    { name: null },
    { score: undefined },
    { extra: true },
  ])
    assert.throws(
      () => readText(chat, envelope(JSON.stringify({ items: [{ ...good, ...bad }] })), strict),
      { code: 'FORMAT' },
    );
  for (const items of [null, {}, [], [null], [good, good]])
    assert.throws(() => readText(chat, envelope(JSON.stringify({ items })), strict), {
      code: 'FORMAT',
    });
  for (const s of [
    'null',
    'false',
    '123',
    '"x"',
    '[]',
    '{}{}',
    '{} trailing',
    '```json\n{}\n```',
    '{',
    '',
    null,
    {},
  ])
    assert.throws(() => readText(chat, envelope(s), json), { code: 'FORMAT' });
});

test('strict completion requires one successful assistant message and no mixed refusal or tools', () => {
  const ok = choice('{}');
  const noTool = { ...ok, message: { ...ok.message, tool_calls: [] } };
  assert.equal(readText(chat, { choices: [noTool] }, json).text, '{}');
  for (const reason of ['length', 'content_filter', 'tool_calls', null]) {
    const raw = { choices: [choice('{}', reason)] };
    assert.throws(() => readText(chat, raw, json), { status: 502 });
    if (reason === 'length')
      for (const mode of [undefined, { type: 'text' }] as const)
        assert.equal(readText(chat, raw, mode).reason, 'length');
  }
  for (const raw of [
    { choices: [ok, ok] },
    { choices: [] },
    { choices: [{ message: ok.message }] },
    { ...envelope('{}'), error: {} },
    { ...envelope('{}'), status: 'incomplete' },
    ...[{ refusal: 'no' }, { tool_calls: [{}] }, { function_call: {} }, { role: 'user' }].map(
      (change) => ({ choices: [{ ...ok, message: { ...ok.message, ...change } }] }),
    ),
  ])
    assert.throws(() => readText(chat, raw, json), { status: 502 });
  const part = { type: 'output_text', text: '{}' };
  const msg = { type: 'message', status: 'completed', content: [part] };
  const raw = { status: 'completed', output: [{ type: 'reasoning' }, msg] };
  assert.equal(readText(responses, raw, json).text, '{}');
  for (const invalid of [
    ...[undefined, 'cancelled', 'incomplete', 'failed'].map((status) => ({ ...raw, status })),
    { ...raw, error: {} },
    { ...raw, incomplete_details: { reason: 'max_output_tokens' } },
    ...[
      [],
      [msg, msg],
      [msg, { type: 'function_call' }],
      [{ ...msg, status: undefined }],
      [{ ...msg, status: 'incomplete' }],
      [{ ...msg, content: [part, { type: 'refusal' }] }],
      [{ ...msg, content: [part, {}] }],
    ].map((output) => ({ ...raw, output })),
  ])
    assert.throws(() => readText(responses, invalid, json), { status: 502 });
});
