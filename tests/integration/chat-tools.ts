import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { preset } from '../../packages/contracts/index.ts';
import {
  createGateway,
  type ChatToolsInput,
  type ToolDefinition,
} from '../../packages/sdk/index.ts';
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
import { beforeAcceptance, configure, guardCases, rejectChat, waitUntil } from './vision.ts';
import { staleTarget } from './chat-stream.ts';

const sdk = createGateway(baseURL);
const view = '/v1/models?view=conversation';
const sample = async () =>
  (await sdk.conversation()).data.verification.find((s) => s.operation === 'chat_tools');
const wire = async () => (await fetch(mock + '/vision-body')).json();
const sentinel = 'http://mock:9090/tool-sentinel';
const tool = (name: string): ToolDefinition => ({
  type: 'function',
  function: {
    name,
    strict: true,
    description: 'private-definition ' + sentinel,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slot'],
      properties: { slot: { type: 'string', enum: ['A', 'B', sentinel] } },
    },
  },
});
const tools = [tool('fetch'), tool('readFile')];
const user = { role: 'user' as const, content: 'private-user' };
const input = (label = ''): ChatToolsInput => ({
  messages: [{ ...user, content: user.content + label }],
  tools,
});
const units = { input: 13, output: 0, total: 13 };
function safe(value: unknown) {
  const text = JSON.stringify(value);
  for (const token of [key, 'private-', sentinel, 'round_', 'slot', 'declined'])
    assert(!text.includes(token));
}
function checkRow(id: string, code: string | null, expected: object) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  const rows = JSON.parse(sql("select json_agg(calls) from calls where request='" + id + "'"));
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.status, code ? 'failed' : 'succeeded');
  assert.equal(row.owner, 'local');
  assert.equal(row.code, code);
  assert.deepEqual(row.units, expected);
  safe(row);
}
async function unchanged(run: () => Promise<void>) {
  const state = async () => [
    await stats(),
    await usage(),
    await request(view),
    await verifiedView(),
    sql('select count(*) from calls'),
  ];
  const before = await state();
  await run();
  assert.deepEqual(await state(), before);
}

async function preflight() {
  const headers = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
  const body = input();
  await unchanged(async () => {
    await guardCases(body);
    for (const extra of [
      { model: 'vision-qa' },
      { owner: 'studio' },
      { project: 'legacy' },
      { stream: true },
      { response_format: { type: 'json_object' } },
      {
        messages: [
          { role: 'user', content: [{ type: 'image_asset', assetId: crypto.randomUUID() }] },
        ],
      },
      { messages: [{ role: 'tool', content: 'private-result', tool_call_id: 'orphan' }] },
    ])
      await rejectChat({ ...body, ...extra }, headers, 400);
    await rejectChat({ ...body, model: 'vision-qa' }, headers, 400, '/studio/chat/completions');
    await rejectChat({ messages: [user], tool_choice: 'auto' }, headers, 400);
    const errors = new Set<string>();
    for (const extra of [
      { tools: [] },
      { tools: [tools[0], tools[0]] },
      { tool_choice: { type: 'function', function: { name: 'other' } } },
      {
        tools: [
          { type: 'function', function: { ...tools[0].function, parameters: { $ref: sentinel } } },
        ],
      },
    ]) {
      const err = await marked(chat, { ...body, ...extra }, 400);
      safe(err);
      errors.add(err.message);
    }
    assert.equal(errors.size, 4);
  });
  for (const [change, status] of [
    [{ protocol: 'Responses', template: preset('Responses') }, 'unsupported'],
    [
      {
        protocol: 'Chat Completions',
        template: preset('Chat Completions'),
        upstream: 'gpt-6.3-astra-other',
      },
      'unsupported',
    ],
    [{ upstream: 'gpt-6.3-astra', primary: false }, 'unconfigured'],
    [{ primary: true, enabled: false }, 'disabled'],
  ] as const) {
    await configure(change, 'enabled' in change ? { enabled: change.enabled } : {});
    await unchanged(async () => {
      assert.equal(
        (await sdk.conversation()).data.operations.find((o) => o.operation === 'chat_tools')
          ?.status,
        status,
      );
      assert.equal((await marked(chat, body, 422)).code, 'UNAVAILABLE');
    });
  }
  await configure({ enabled: true }, { enabled: true, timeout: 2 });
  await unchanged(() => beforeAcceptance(body));
  await unchanged(() =>
    staleTarget(
      "update models set cfg=jsonb_set(cfg,'{system}','\"tools changed\"') where alias='vision-qa'",
      body,
    ),
  );
  await unchanged(() =>
    staleTarget(
      "update connections set secret=null where id=(select cid from models where alias='vision-qa')",
      body,
    ),
  );
  await configure({ system: 'tool setup' }, { key });
}

async function rounds() {
  const catalog = (await sdk.conversation()).data;
  assert.deepEqual(catalog, await request(view));
  assert.equal(catalog.operations.length, 10);
  const op = catalog.operations.find((o) => o.operation === 'chat_tools');
  assert(op?.status === 'callable' && op.operation === 'chat_tools' && op.providerSupport);
  assert.equal(op.limits.maxTools, 16);
  assert(!op.limits.images && !op.limits.stream && op.limits.textWithCalls);
  const old = await verifiedView(),
    multi = (await sdk.multimodal()).data;
  assert.equal(multi.operations.length, 8);
  const before = await usage(),
    count = (await stats())[chat];
  const body = { ...input(), max_tokens: 512, tool_choice: 'required' as const };
  const first = await marked(chat, body);
  const initial = first.choices[0];
  assert.equal(initial.message.content, 'private-explanation');
  assert.equal(initial.finish_reason, 'tool_calls');
  assert.equal(JSON.parse(initial.message.tool_calls[0].function.arguments).slot, sentinel);
  assert.deepEqual(
    initial.message.tool_calls.map((c: { id: string }) => c.id),
    ['round_0_A', 'round_0_B'],
  );
  assert.deepEqual(await wire(), {
    model: 'gpt-6.3-astra',
    messages: body.messages,
    tools,
    tool_choice: 'required',
    max_completion_tokens: 512,
  });
  const s = await sample();
  assert(s?.status === 'verified' && s.source === 'mock');
  assert.deepEqual(s.conditions, {});
  safe(s);
  const history = [user, initial.message];
  const a = { role: 'tool', tool_call_id: 'round_0_A', content: '{"status":"declined"}' };
  const b = { role: 'tool', tool_call_id: 'round_0_B', content: 'private-result ' + sentinel };
  await unchanged(async () => {
    for (const tail of [
      [],
      [a],
      [b, b],
      [a, user, b],
      [a, { ...b, tool_call_id: 'wrong' }],
      [a, b, initial.message, a, b],
    ])
      await rejectChat({ tools, messages: [...history, ...tail] }, {}, 400);
    await rejectChat({ tools: [tools[1]], messages: [...history, a, b] }, {}, 400);
    await rejectChat({ messages: [...history, a, b, user] }, {}, 400);
    const errors = new Set<string>();
    for (const args of ['invalid', '{"slot":"A","slot":"B"}', '{"slot":1}', '{"slot":"Z"}']) {
      const m = structuredClone(initial.message);
      m.tool_calls[1].function.arguments = args;
      const err = await marked(chat, { tools, messages: [user, m, a, b] }, 400);
      safe(err);
      errors.add(err.message);
    }
    assert.equal(errors.size, 4);
  });
  const secondBody = {
    tools,
    tool_choice: { type: 'function', function: { name: 'readFile' } },
    messages: [...history, b, a],
  };
  const second = (await marked(chat, secondBody)).choices[0];
  assert.equal(second.message.content, null);
  assert.deepEqual(await wire(), { model: 'gpt-6.3-astra', ...secondBody });
  const verified = await sample();
  const results = second.message.tool_calls.map((c: { id: string }) => ({
    role: 'tool',
    tool_call_id: c.id,
    content: '42',
  }));
  const messages = [...secondBody.messages, second.message, ...results];
  const end = await sdk.chatTools({ tools, messages, tool_choice: 'none' }, { verify: true });
  assert.equal(end.data.choices[0].finish_reason, 'stop');
  assert.equal(end.data.choices[0].message.content, 'mock final');
  assert.deepEqual(await wire(), { model: 'gpt-6.3-astra', tools, messages, tool_choice: 'none' });
  checkRow(end.xRequestId!, null, units);
  await marked(chat, input('tool-plain'));
  assert.equal((await wire()).tool_choice, 'auto');
  const only = await request(chat, input('tool-empty-text'));
  assert.equal(only.choices[0].message.content, '');
  assert.equal(only.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(await sample(), verified);
  assert.deepEqual(await verifiedView(), old);
  assert.deepEqual((await sdk.multimodal()).data, multi);
  assert.deepEqual(
    (await sdk.conversation()).data.verification.filter((s) => s.operation !== 'chat_tools'),
    catalog.verification.filter((s) => s.operation !== 'chat_tools'),
  );
  assert.equal((await stats())[chat], count + 5);
  const after = await usage();
  assert.equal(after.success, before.success + 5);
  assert.equal(Number(after.tokens) - Number(before.tokens), 65);
}

async function failures() {
  const seen = new Set<string>();
  for (const [label, code, known] of [
    ['vision-reject', 'REJECTED', true],
    ['vision-disconnect', 'TRANSPORT', false],
    ['vision-timeout', 'TRANSPORT', false],
    ['tool-length', 'INCOMPLETE', true],
    ['tool-pending', 'INCOMPLETE', true],
    ['tool-partial', 'INCOMPLETE', true],
    ['tool-range', 'INCOMPLETE', true],
    ['tool-secret', 'FORMAT', true],
    ['tool-unknown', 'FORMAT', true],
    ['tool-duplicate', 'FORMAT', false],
    ['tool-bad', 'FORMAT', true],
    ['tool-bad', 'FORMAT', true],
  ] as const) {
    const before = await usage(),
      count = (await stats())[chat];
    const err = await marked(chat, input(label), 502);
    assert.equal(err.code, code, label);
    assert(!seen.has(err.requestId));
    seen.add(err.requestId);
    checkRow(err.requestId, code, known ? units : {});
    const s = await sample();
    assert(s?.status === 'failed' && s.code === code);
    safe([err, s]);
    assert.equal((await stats())[chat], count + 1);
    const after = await usage();
    assert.equal(after.failed, before.failed + 1);
    assert.equal(after.calls, before.calls + 1);
    assert.equal(Number(after.tokens) - Number(before.tokens), known ? 13 : 0);
  }
}

async function concurrency() {
  const start = async (label: string, signal?: AbortSignal) => {
    const count = (await stats())[chat];
    const pending = sdk.chatTools(input('vision-delay ' + label), { signal, verify: true });
    await waitUntil(async () => (await stats())[chat] === count + 1);
    return { pending };
  };
  const earlier = await start('ok');
  await marked(chat, input('tool-bad'), 502);
  const prior = await sample();
  await earlier.pending;
  assert.deepEqual(await sample(), prior);
  for (const failed of [false, true]) {
    const before = await usage();
    const control = new AbortController();
    const { pending } = await start(failed ? 'tool-bad' : 'ok', control.signal);
    control.abort();
    await assert.rejects(pending, { kind: 'cancelled' });
    await waitUntil(async () => !(await usage()).active);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + Number(failed));
    assert.equal(after.success, before.success + Number(!failed));
    assert.equal(Number(after.tokens) - Number(before.tokens), 13);
    assert.deepEqual(await sample(), prior);
  }
  const late = await start('old');
  await configure({ system: 'changed after request' });
  await late.pending;
  assert.equal((await sample())?.status, 'stale');
}

async function examples() {
  const { cwd, dispose } = consumer();
  try {
    let first;
    for (const name of ['direct', 'sdk']) {
      const count = (await stats())[chat];
      const output = execFileSync(
        process.execPath,
        ['examples/' + name + '.ts', baseURL, 'tools'],
        { cwd, encoding: 'utf8', timeout: 35000 },
      );
      assert.equal((await stats())[chat], count + 3);
      const ids = Array.from(output.matchAll(/X-Request-Id ([a-f0-9-]+)/g), (m) => m[1]);
      assert.equal(new Set(ids).size, 3);
      for (const id of ids) checkRow(id, null, units);
      assert.match(output, /mock final/);
      const sent = await wire();
      if (first) assert.deepEqual(sent, first);
      first = sent;
      const outcomes = sent.messages.filter((m: { role: string }) => m.role === 'tool');
      assert.equal(outcomes.length, 4);
      assert.deepEqual(
        outcomes.map((m: { tool_call_id: string; content: string }) => [
          m.tool_call_id,
          JSON.parse(m.content),
        ]),
        [
          ['round_0_B', { slot: 'B', value: 42 }],
          ['round_0_A', { slot: 'A', status: 'declined' }],
          ['round_1_B', { slot: 'B', value: 42 }],
          ['round_1_A', { slot: 'A', value: 42 }],
        ],
      );
    }
  } finally {
    dispose();
  }
}

export async function checkChatTools() {
  await preflight();
  await rounds();
  await failures();
  await examples();
  await concurrency();
  const counts = await stats();
  assert(!counts.leaked && !counts.sentinel);
  console.log(
    'PASS tools: no execution, ordered histories, failures, usage, verification and standalone examples',
  );
}
