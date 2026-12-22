import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiInputs, chatInput } from '../../packages/contracts/index.ts';
import { readTextStream } from '../../packages/ai-core/src/index.ts';
import { matches, api } from './public-contract.ts';

test('only public plain text can stream, old catalog and studio stay closed', () => {
  const blocks = [
    { type: 'text', text: '一' },
    { type: 'text', text: '二' },
  ];
  const base = { stream: true, messages: [{ role: 'user', content: blocks }] };
  for (const input of [
    base,
    { ...base, response_format: { type: 'text' } },
    { stream: true, messages: [{ role: 'user', content: 'test' }] },
  ]) {
    assert(matches(api.components.schemas.ChatInput, input));
    assert(apiInputs.text.safeParse(input).success);
    assert(!chatInput.safeParse({ ...input, model: 'writer' }).success);
  }
  for (const fields of [
    {
      messages: [
        {
          role: 'user',
          content: [...blocks, { type: 'image_asset', assetId: crypto.randomUUID() }],
        },
      ],
    },
    { response_format: { type: 'json_object' } },
    { tools: [] },
    { tool_choice: 'none' },
  ]) {
    assert(!matches(api.components.schemas.ChatInput, { ...base, ...fields }));
    assert(!apiInputs.text.safeParse({ ...base, ...fields }).success);
  }
  const s = api.components.schemas;
  const sample = { operation: 'chat_stream', status: 'unverified', conditions: {} };
  assert(!matches(s.MultimodalVerification, sample));
  assert(matches(s.ConversationVerification, sample));
  assert(!matches(s.ConversationVerification, { ...sample, conditions: { format: 'text' } }));
  assert(s.ConversationCatalog.properties.verification.maxItems === 16);
});

const data = (raw: object) => 'data: ' + JSON.stringify(raw) + '\r\n\r\n';
const choice = (delta: object, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
});
const end = 'data: [DONE]\n\n';
const stop = data(choice({}, 'stop'));
const first = data(choice({ content: '你好' }));
const responseDelta = data({ type: 'response.output_text.delta', delta: '你好' });
const msg = {
  type: 'message',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text: '你好' }],
};
const completed = (fields: object) =>
  data({
    type: 'response.completed',
    response: { status: 'completed', output: [msg], ...fields },
  });
async function run(
  text: string | Buffer,
  responses = false,
  split = false,
  maxBytes = 64 * 1024 * 1024,
) {
  const deltas: string[] = [];
  const bytes = Buffer.from(text);
  async function* source() {
    if (split) for (const byte of bytes) yield Buffer.of(byte);
    else yield bytes;
  }
  const reason = await readTextStream(source(), {
    responses,
    maxBytes,
    key: 'secret',
    report() {},
    async write(s) {
      deltas.push(s);
    },
  });
  return { reason, deltas };
}

test('arbitrary UTF-8 and line boundaries, metadata, leading whitespace and final usage', async () => {
  const text =
    ':hello\r\r' +
    data(choice({ role: 'assistant', content: '' })) +
    data(choice({ reasoning_content: 'private' })) +
    data(choice({ content: ' \n' })) +
    first.replace('":[', '":\r\ndata:[') +
    data(choice({ content: '🙂' }, 'length')) +
    data({ choices: [], usage: { total_tokens: 9 } }) +
    end;
  for (const split of [true, false]) {
    assert.deepEqual(await run(text, false, split), {
      reason: 'length',
      deltas: [' \n你好', '🙂'],
    });
    const r =
      data({ type: 'response.reasoning_text.delta', delta: 'secret' }) +
      responseDelta +
      data({ type: 'response.output_text.done', text: '你好' }) +
      completed({});
    assert.deepEqual(await run(r, true, split), { reason: 'stop', deltas: ['你好'] });
  }
});

test('no fabricated stop on missing finish, mixed candidate, refusal, errors, bad bytes or overflow', async () => {
  const ok = choice({ content: '好' }, 'stop').choices[0];
  for (const wire of [
    '',
    ':comment\n\n',
    first,
    first + end,
    first + stop,
    stop + end,
    first + stop + end + end,
    first + data(choice({ content: ' ' }, 'content_filter')) + end,
    first + data(choice({}, 'tool_calls')) + end,
    first + stop + data({ choices: [ok] }) + end,
    data({ choices: [ok, ok] }) + end,
    data({ choices: [{ ...ok, index: 1 }] }) + end,
    data({ choices: [{ ...ok, message: {} }] }) + end,
    ...[{ error: {} }, { status: 'failed' }, { refusal: 'refused' }, { tool_calls: [{}] }].map(
      (change) => data({ ...choice({ content: 'x' }, 'stop'), ...change }) + end,
    ),
    ...[
      { refusal: 'no' },
      { tool_calls: [{}] },
      { function_call: {} },
      { role: 'tool' },
      { content: 42 },
    ].map((delta) => first + data(choice(delta, 'stop')) + end),
    first + 'event: error\n' + stop + end,
    first +
      'data: {"choices":[],"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
      end,
    first + 'data: {\n\n' + stop + end,
    Buffer.concat([
      Buffer.from('data: '),
      Buffer.of(255),
      Buffer.from('\n\n' + first + stop + end),
    ]),
    first + data(choice({ content: 'sec' })) + data(choice({ content: 'ret' }, 'stop')) + end,
  ])
    await assert.rejects(run(wire), { status: 502 });
  await assert.rejects(run('x'.repeat(4194305)), { code: 'LIMIT' });
  // 逐字节计算，包含 SSE 字段与换行。单事件恰好 4 MiB 可接受。
  const exact = ':' + 'x'.repeat(4194304 - 3) + '\n\n';
  assert.equal((await run(exact + first + stop + end)).reason, 'stop');
  const overByOne = ':' + 'x'.repeat(4194304 - 4) + '\r\n\r\n';
  await assert.rejects(run(overByOne + first + stop + end), { code: 'LIMIT' });
  const limit = 4194304;
  const padded = Buffer.from(
    ':' + 'x'.repeat(limit - Buffer.byteLength(first) - 2) + '\r\n' + first,
  );
  assert.equal(padded.length, limit + 1);
  const writes: string[] = [];
  async function* splitLast() {
    yield padded.subarray(0, limit);
    yield padded.subarray(limit);
  }
  await assert.rejects(
    readTextStream(splitLast(), {
      key: '',
      maxBytes: 64 * limit,
      responses: false,
      report() {},
      async write(s) {
        writes.push(s);
      },
    }),
    { code: 'LIMIT' },
  );
  assert.deepEqual(writes, []);
  const oversized = (':' + 'c'.repeat(4192) + '\r\n').repeat(1000) + first + stop + end;
  await assert.rejects(run(oversized), { code: 'LIMIT' });
  await assert.rejects(
    run(first + stop + end, false, false, Buffer.byteLength(first + stop + end) - 1),
    { code: 'LIMIT' },
  );
});

test('Responses requires matching final text, single message and explicit length limit', async () => {
  const incomplete = (reason: string) =>
    data({
      type: 'response.incomplete',
      response: {
        status: 'incomplete',
        incomplete_details: { reason },
        output: [{ ...msg, status: 'incomplete' }],
      },
    });
  assert.equal((await run(responseDelta + incomplete('max_output_tokens'), true)).reason, 'length');
  const reasoning = { type: 'reasoning', id: 'reasoning-id', status: 'incomplete' };
  const reasoningEnd = data({
    type: 'response.output_item.done',
    output_index: 1,
    item: reasoning,
  });
  const partial = data({
    type: 'response.incomplete',
    response: {
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [msg, reasoning],
    },
  });
  assert.equal((await run(responseDelta + reasoningEnd + partial, true)).reason, 'length');
  await assert.rejects(
    run(
      responseDelta +
        reasoningEnd +
        completed({ output: [msg, { ...reasoning, status: 'completed' }] }),
      true,
    ),
    { code: 'INCOMPLETE' },
  );
  await assert.rejects(run(responseDelta + reasoningEnd + completed({}), true), {
    code: 'INCOMPLETE',
  });
  const stream = [
    {
      type: 'response.output_item.added',
      item: { ...msg, id: 'm', status: 'in_progress', content: [] },
    },
    ...['你', '好'].flatMap((text, content_index) => [
      {
        type: 'response.content_part.added',
        content_index,
        part: { type: 'output_text', text: '' },
      },
      { type: 'response.output_text.delta', content_index, delta: text },
      { type: 'response.output_text.done', content_index, text },
      { type: 'response.content_part.done', content_index, part: { type: 'output_text', text } },
    ]),
  ]
    .map((event) => data({ ...event, output_index: 0, item_id: 'm' }))
    .join('');
  const item = {
    ...msg,
    id: 'm',
    content: ['你', '好'].map((text) => ({ type: 'output_text', text })),
  };
  const done = data({ type: 'response.output_item.done', item });
  assert.deepEqual(await run(stream + done + completed({ output: [item] }), true), {
    reason: 'stop',
    deltas: ['你', '好'],
  });
  await assert.rejects(
    run(stream + done + completed({ output: [{ ...item, id: 'another' }] }), true),
    { code: 'FORMAT' },
  );
  for (const ending of [
    '',
    end,
    incomplete('content_filter'),
    incomplete('unknown'),
    data({ type: 'response.output_text.done', text: 'wrong' }) + completed({}),
    data({ type: 'response.content_part.done', part: { ...msg.content[0], text: 'wrong' } }) +
      completed({}),
    ...['failed', 'incomplete'].map(
      (status) =>
        data({ type: 'response.output_item.done', item: { ...msg, status } }) + completed({}),
    ),
    data({ type: 'response.output_item.done', item: msg }) + responseDelta + completed({}),
    data({ type: 'response.output_text.delta', output_index: 1, delta: '' }) + completed({}),
    completed({ error: {} }),
    completed({ status: 'incomplete' }),
    completed({ output: [msg, msg] }),
    completed({ output: [msg, { type: 'function_call' }] }),
    completed({ output: [{ ...msg, status: 'in_progress' }] }),
    completed({ output: [{ ...msg, content: [{ type: 'output_text', text: 'other' }] }] }),
    completed({ output: [{ ...msg, content: [...msg.content, { type: 'refusal' }] }] }),
    ...[
      'response.refusal.delta',
      'response.function_call_arguments.delta',
      'response.failed',
      'error',
      'response.unknown',
    ].map((type) => data({ type }) + completed({})),
  ])
    await assert.rejects(run(responseDelta + ending, true), { status: 502 });
});
