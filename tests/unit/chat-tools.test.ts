import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareTools } from '../../packages/ai-core/src/index.ts';
import { apiInputs, chatInput } from '../../packages/contracts/index.ts';
import { api, matches } from './public-contract.ts';

const parameters = {
  type: 'object',
  required: ['n'],
  additionalProperties: false,
  properties: { n: { type: 'integer', minimum: 1, maximum: 2 } },
};
const definition = (name = 'lookup', description = '说明') => ({
  type: 'function',
  function: { name, description, strict: true, parameters },
});
const user = { role: 'user', content: 'go' };
const base = { messages: [user], tools: [definition(), definition('other')] };
const call = (id = 'a', args = '{ "n": 1 }', name = 'lookup') => ({
  id,
  type: 'function',
  function: { name, arguments: args },
});
const group = (...tool_calls: object[]) => ({ role: 'assistant', content: null, tool_calls });
const result = (tool_call_id: string) => ({
  role: 'tool',
  tool_call_id,
  content: '{"status":"declined"}',
});
const reply = (message: object, finish_reason = 'tool_calls') => ({
  choices: [{ message, index: 0, finish_reason }],
});
const assistant = { role: 'assistant', content: 'answer' };
const plain = reply(assistant, 'stop');
const choose = { type: 'function', function: { name: 'lookup' } };
const input = api.components.schemas.ChatInput;

test('tools are a separate text-only mode with bounded strict definitions and IDs', () => {
  assert(matches(input, base));
  assert(!apiInputs.text.safeParse(base).success);
  assert(!chatInput.safeParse({ ...base, model: 'abc' }).success);
  for (const bad of [
    { tools: [] },
    { tools: Array.from({ length: 17 }, (_, i) => definition('f' + i)) },
    { tools: [definition('x'.repeat(65))] },
    { tools: [definition('a.b')] },
    { tools: [{ ...definition(), type: 'other' }] },
    { tools: [{ type: 'function', function: { ...definition().function, strict: false } }] },
    { tool_choice: 'function' },
    { stream: true },
    { response_format: { type: 'json_object' } },
    { messages: [{ ...user, content: [{ type: 'image_asset', assetId: crypto.randomUUID() }] }] },
    { messages: [user, group(call('a'.repeat(129))), result('a')] },
    { messages: [user, group(call('a:b')), result('a')] },
    { messages: [user, group(...Array(17).fill(call())), result('a')] },
    { messages: [user, group(call()), { ...result('a'), content: ' ' }] },
  ]) {
    assert(!matches(input, { ...base, ...bad }));
    assert.throws(() => prepareTools({ ...base, ...bad }), { code: 'INVALID' });
  }
  assert.throws(() => prepareTools({ ...base, tools: [definition(), definition()] }), /名称重复/);
  assert.throws(
    () =>
      prepareTools({
        ...base,
        tools: [
          {
            type: 'function',
            function: { ...definition().function, parameters: { ...parameters, $ref: 'url' } },
          },
        ],
      }),
    /Schema/,
  );
  assert.throws(
    () => prepareTools({ ...base, tools: [definition('x', '中'.repeat(22000))] }),
    /64 KiB/,
  );
  assert.throws(
    () => prepareTools({ ...base, tool_choice: { ...choose, function: { name: 'absent' } } }),
    /选择/,
  );
  const sixteen = Array.from({ length: 16 }, (_, i) => definition(String(i)));
  prepareTools({ ...base, tools: sixteen });
  const max = 'a'.repeat(128);
  const full = group(call(max, '{"n":2}'.padEnd(48000)));
  prepareTools({ ...base, messages: [user, full, result(max)] });
  assert.throws(
    () => prepareTools({ ...base, messages: [user, { ...full, content: 'a' }, result(max)] }),
    /过长/,
  );
  const long = { ...user, content: '😀'.repeat(24000) };
  prepareTools({ ...base, messages: [long, long] });
  assert.throws(() => prepareTools({ ...base, messages: [long, long, user] }), /超限/);
});

test('only complete consecutive result sets close a group, history is checked against current tools', () => {
  const a = group(call()),
    ab = group(call(), call('b')),
    c = group(call('c'));
  const system = { role: 'system', content: 'own' };
  const ok = [system, user, ab, result('b'), result('a'), c, result('c')];
  const prepared = prepareTools({ ...base, messages: ok, tool_choice: 'none' });
  assert.deepEqual(prepared.body.messages, ok);
  assert(matches(input, { ...base, messages: ok }));
  assert.throws(() => prepared.read(reply(group(call())), ''), /重复/);
  for (const messages of [
    [system],
    [user, assistant],
    [user, system, user],
    [user, a],
    [a, result('a')],
    [system, a, result('a')],
    [user, assistant, a, result('a')],
    [user, ab, result('a')],
    [user, result('a')],
    [user, ab, result('b'), result('b')],
    [user, a, result('b')],
    [user, a, user, result('a')],
    [user, a, c, result('c'), result('a')],
    [user, a, result('a'), c, result('a')],
    [user, a, result('a'), user, a, result('a')],
    [user, group(call(), call()), result('a')],
    [user, { ...a, role: 'user' }, result('a')],
    [user, group(call('a', '{}', 'missing')), result('a')],
    [user, ab, result('b'), assistant, result('a')],
  ])
    assert.throws(() => prepareTools({ ...base, messages }), { code: 'INVALID' });
});

test('all calls pass original JSON validation atomically, in history and new output', () => {
  const prepared = prepareTools(base);
  for (const [args, pattern] of [
    ['{}{}', /有效 JSON/],
    ['{"n":1,"\\u006e":2}', /重名/],
    ['{"n":"1"}', /类型/],
    ['{"n":2.0000000000000001}', /类型/],
    ['{"n":0}', /边界/],
    ['{}', /类型/],
    ['[]', /类型/],
  ] as const) {
    const bad = { ...group(call(), call('b', args)), content: 'private' };
    assert.throws(() => prepared.read(reply(bad), ''), pattern);
    assert.throws(
      () => prepareTools({ ...base, messages: [user, bad, result('b'), result('a')] }),
      pattern,
    );
  }
  assert.throws(() => prepared.read(reply(group(call('a', '{}', 'absent'))), ''), /未声明/);
  const good = { ...group(call(), call('b', '{"n":2}')), content: 'private' };
  assert.deepEqual(prepared.read(reply(good), ''), reply(good).choices[0]);
  for (const key of ['private', 'lookup', 'b', '"n"'])
    assert.throws(() => prepared.read(reply(good), key), { code: 'FORMAT' });
  const strings = prepareTools({
    ...base,
    tools: [
      {
        type: 'function',
        function: {
          ...definition().function,
          parameters: { ...parameters, properties: { n: { type: 'string' } } },
        },
      },
    ],
  });
  assert.throws(() => strings.read(reply(group(call('a', '{"n":"s\\u0065cret"}'))), 'secret'), {
    code: 'FORMAT',
  });
});

test('the unique, complete assistant candidate must honor the selected mode', () => {
  const message = group(call());
  const good = reply(message);
  const emptyText = { ...message, content: '' };
  const request = { ...base, messages: [user, emptyText, result('a')] };
  assert(matches(input, request));
  assert.deepEqual(prepareTools(request).body.messages, request.messages);
  assert.deepEqual(prepareTools(base).read(reply(emptyText), '').message, emptyText);
  assert.throws(() => prepareTools(base).read(reply({ ...assistant, content: '' }, 'stop'), ''), {
    code: 'FORMAT',
  });
  assert.throws(() => prepareTools(base).read(reply({ ...group(), content: '' }), ''), {
    code: 'FORMAT',
  });
  for (const tool_choice of [undefined, 'auto', 'none', 'required', choose]) {
    const prepared = prepareTools({ ...base, tool_choice });
    if (!tool_choice || tool_choice === 'auto' || tool_choice === 'none')
      assert.deepEqual(prepared.read(plain, ''), plain.choices[0]);
    else assert.throws(() => prepared.read(plain, ''), /选择/);
    if (tool_choice === 'none') assert.throws(() => prepared.read(good, ''), /选择/);
    else assert.deepEqual(prepared.read(good, ''), good.choices[0]);
  }
  const prepared = prepareTools({ ...base, tool_choice: choose });
  const choice = good.choices[0];
  const envelope = { id: 'one', created: 1, object: 'chat.completion', model: 'writer', usage: {} };
  const resultSchema = api.components.schemas.ChatResult;
  assert(matches(resultSchema, { ...envelope, ...good }));
  assert(!matches(resultSchema, { ...envelope, choices: [choice, choice] }));
  assert(!matches(resultSchema, { ...envelope, choices: [...plain.choices, choice] }));
  for (const raw of [
    { ...good, error: {} },
    { ...good, status: 'incomplete' },
    { ...good, incomplete_details: {} },
    { ...good, object: 'chat.completion.chunk' },
    { ...good, object: 'error' },
    { ...good, type: 'error' },
    { ...good, finish_reason: 'length' },
    reply({ ...message, finish_reason: 'content_filter' }),
    reply({ ...message, tool_call_id: 'a' }),
    { choices: [choice, choice] },
    { choices: [] },
    ...[
      { index: 1 },
      { delta: {} },
      { refusal: 'no' },
      { status: 'failed' },
      { error: {} },
      { function_call: {} },
    ].map((extra) => ({ choices: [{ ...choice, ...extra }] })),
    ...['stop', 'length', 'content_filter', 'function_call', ''].map((reason) =>
      reply(message, reason),
    ),
    ...[
      { role: 'tool' },
      { content: ' ' },
      { content: undefined },
      { refusal: 'no' },
      { function_call: {} },
      { error: {} },
      { status: 'cancelled' },
    ].map((extra) => reply({ ...message, ...extra })),
    reply(group()),
    reply(group(call(), call())),
    reply(group({ ...call(), type: 'custom' })),
    reply(group(call('x', '{"n":1}', 'other'))),
    reply(group(call(), call('b', '{"n":1}', 'other'))),
    reply(group(call('a', '{"n":2}'.padEnd(48000)), call('b'))),
    reply(assistant),
    reply({ ...assistant, content: null }, 'stop'),
  ])
    assert.throws(() => prepared.read(raw, ''), { status: 502 });
});
