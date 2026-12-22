import { expected, logFor, metricFor } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { preset } from '../../packages/contracts/index.ts';
import { createGateway, GatewayError, type ChatStreamEvent } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, matches } from '../unit/public-contract.ts';
import { holdCalls, sql } from './legacy-fixture.ts';
import {
  baseURL,
  chat,
  key,
  marked,
  mock,
  request,
  stats,
  studio,
  usage,
  verifiedView,
} from './public-helpers.ts';
import { beforeAcceptance, configure, guardCases, rejectChat, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const view = '/v1/models?view=conversation';
const sample = async () =>
  (await sdk.conversation()).data.verification.find((s) => s.operation === 'chat_stream');
const input = (label: string) => ({
  messages: [{ role: 'user' as const, content: 'private-stream ' + label }],
});
const body = (label: string) => ({ ...input(label), stream: true });
const settled = () => waitUntil(async () => !(await usage()).active);
const plain = { input: 13, output: 0, total: 13 };
const text = ' \n你好，世界🙂\n\ndata: {"type":"done"}';

function rowFor(id: string, code: string | null, units: object) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  const rows = JSON.parse(sql("select json_agg(calls) from calls where request='" + id + "'"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].owner, 'local');
  assert.equal(rows[0].status, code ? 'failed' : 'succeeded');
  assert.equal(rows[0].code, code);
  assert.deepEqual(rows[0].units, units);
  assert(!JSON.stringify(rows).includes(key));
  assert(!/private-stream|你好|untrusted/.test(JSON.stringify(rows)));
}
async function unchanged(fn: () => Promise<void>) {
  const snapshot = async () => [
    await stats(),
    await usage(),
    await request(view),
    await verifiedView(),
    sql('select count(*) from calls'),
  ];
  const before = await snapshot();
  await fn();
  assert.deepEqual(await snapshot(), before);
}
// 仅在隔离 QA 内，普通选模读到旧值，受理的 FOR SHARE 必须等待并复核新值。
export async function staleTarget(change: string, input: object = body('old-target'), path = chat) {
  const lock = holdCalls();
  const closed = once(lock, 'close');
  try {
    const ready = () => once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    await ready();
    const changed = ready();
    lock.stdin.write(change + "; select 'changed';\n");
    await changed;
    const pending = marked(path, input, 409);
    await waitUntil(
      async () =>
        sql(
          "select count(*) from pg_stat_activity where query like 'select c.secret from models%' and wait_event_type='Lock'",
        ) === '1',
    );
    lock.stdin.end('commit;\n');
    await closed;
    assert.equal((await pending).code, 'UNAVAILABLE');
  } finally {
    if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    await closed;
  }
}

async function preflight() {
  const headers = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
  const good = body('ok');
  await unchanged(async () => {
    await guardCases(good);
    for (const extra of [
      { model: 'other-writer' },
      { owner: 'studio' },
      { project: 'legacy' },
      { tools: [] },
      { tool_choice: 'auto' },
      { response_format: { type: 'json_object' } },
      {
        messages: [
          { role: 'user', content: [{ type: 'image_asset', assetId: crypto.randomUUID() }] },
        ],
      },
    ])
      await rejectChat({ ...good, ...extra }, headers, 400);
    await rejectChat({ ...good, model: 'vision-qa' }, headers, 400, '/studio/chat/completions');
    assert.deepEqual(await request(view + '&view=conversation'), await request('/v1/models'));
    assert.deepEqual(
      await studio('models?view=conversation', undefined, 'GET'),
      await studio('models', undefined, 'GET'),
    );
    await beforeAcceptance(good);
  });
  for (const [config, status] of [
    [{ upstream: 'gpt-6.3-astra-other' }, 'unsupported'],
    [
      { upstream: 'gpt-6.3-astra', protocol: 'Gemini Text', template: preset('Gemini Text') },
      'unsupported',
    ],
    [
      { protocol: 'Chat Completions', template: preset('Chat Completions'), primary: false },
      'unconfigured',
    ],
    [{ primary: true, enabled: false }, 'disabled'],
  ] as const) {
    await configure(config, 'enabled' in config ? { enabled: false } : {});
    await unchanged(async () => {
      assert.equal(
        (await sdk.conversation()).data.operations.find((o) => o.operation === 'chat_stream')
          ?.status,
        status,
      );
      assert.equal((await marked(chat, good, 422)).code, 'UNAVAILABLE');
    });
  }
  await configure({ enabled: true }, { enabled: true, timeout: 2 });
  await unchanged(() =>
    staleTarget(
      "update models set cfg=jsonb_set(cfg,'{system}','\"changed\"') where alias='vision-qa'",
    ),
  );
  await unchanged(() =>
    staleTarget(
      "update connections set secret=null where id=(select cid from models where alias='vision-qa')",
    ),
  );
  await configure({ system: 'stream setup' }, { key });
}

async function protocol(responses: boolean) {
  const route = responses ? '/v1/responses' : chat;
  const catalog = (await sdk.conversation()).data;
  assert.deepEqual(catalog, await request(view));
  const op = catalog.operations.find((o) => o.operation === 'chat_stream');
  assert(op?.status === 'callable' && op.operation === 'chat_stream');
  assert.deepEqual(op.limits.responseFormats, ['text']);
  assert(!op.limits.images && !op.limits.tools && op.providerSupport);
  const old = await verifiedView(),
    multi = (await sdk.multimodal()).data;
  assert.equal(multi.operations.length, 8);
  const start = (await stats())[route];
  const messages = [
    { role: 'system' as const, content: 'own' },
    { role: 'user' as const, content: 'previous' },
    { role: 'assistant' as const, content: 'reply' },
    {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text: 'sse-' },
        { type: 'text' as const, text: 'barrier' },
      ],
    },
  ];
  const result = await sdk.chatStream(
    { messages, response_format: { type: 'text' } },
    { verify: true },
  );
  const initial = await result.data.next();
  assert.deepEqual(initial.value, { type: 'delta', text: ' \n你好' });
  assert.equal((await usage()).active, 1);
  const sent = await (await fetch(mock + '/vision-body')).json();
  assert.equal(sent.stream, true);
  assert.equal(sent.model, 'gpt-6.3-astra');
  assert.deepEqual(sent.stream_options, responses ? undefined : { include_usage: true });
  assert.deepEqual(responses ? sent.input : sent.messages, [
    ...messages.slice(responses ? 1 : 0, 3),
    { role: 'user', content: 'sse-barrier' },
  ]);
  assert.equal(sent.instructions, responses ? 'own' : undefined);
  await fetch(mock + '/finish-text');
  assert(!initial.done);
  const events: ChatStreamEvent[] = [initial.value as ChatStreamEvent];
  for await (const event of result.data) events.push(event);
  for (const event of events) assert(matches(api.components.schemas.ChatStreamEvent, event));
  assert.deepEqual(events.at(-1), {
    type: 'done',
    finish_reason: 'stop',
    usage: { prompt_tokens: 13, completion_tokens: 0, total_tokens: 13 },
  });
  assert.equal(events.length, 3);
  assert.equal(events.map((e) => (e?.type === 'delta' ? e.text : '')).join(''), text);
  await settled();
  rowFor(result.xRequestId!, null, plain);
  assert.equal((await stats())[route], start + 1);
  assert.equal((await sample())?.status, 'verified');
  const truncated = await sdk.chatStream({ ...input('limit'), max_tokens: 64 }, { verify: true });
  const parts = [];
  for await (const event of truncated.data) parts.push(event);
  const done = parts.at(-1);
  assert(done?.type === 'done' && done.finish_reason === 'length');
  await settled();
  rowFor(truncated.xRequestId!, null, plain);
  const limited = await (await fetch(mock + '/vision-body')).json();
  assert.equal(limited.max_tokens, undefined);
  assert.equal(limited.max_completion_tokens, responses ? undefined : 64);
  assert.equal(limited.max_output_tokens, responses ? 64 : undefined);
  const length = await sample();
  assert(length?.status === 'failed' && length.code === 'INCOMPLETE');
  for (const [label, code, units] of [
    ['sse-before', 'TRANSPORT', {}],
    ['sse-reject', 'REJECTED', plain],
    ['sse-empty', 'INCOMPLETE', {}],
    ['sse-invalid', 'FORMAT', {}],
    ['sse-large', 'LIMIT', {}],
    ['sse-json', 'FORMAT', {}],
    ['sse-partial', 'INCOMPLETE', {}],
  ] as const) {
    const count = (await stats())[route];
    const err = await marked(chat, body(label), 502);
    assert.equal(err.code, code, label);
    assert(!err.message.includes('private-stream'));
    rowFor(err.requestId, code, units);
    const s = await sample();
    assert(s?.status === 'failed' && s.code === code);
    assert.equal((await stats())[route], count + 1);
  }
  for (const [label, code, known] of [
    ['sse-error', 'FORMAT', { prompt_tokens: 13, total_tokens: 13 }],
    ['sse-missing', 'INCOMPLETE', { total_tokens: 3 }],
    ['sse-key', 'FORMAT', { total_tokens: 3 }],
    ['sse-wait', 'TRANSPORT', {}],
  ] as const) {
    const count = (await stats())[route];
    const result = await sdk.chatStream(input(label), { verify: true, errorDetails: responses });
    let joined = '';
    await assert.rejects(
      async () => {
        for await (const event of result.data) {
          assert.equal(event.type, 'delta');
          joined += event.text;
        }
      },
      (err) => {
        assert(err instanceof GatewayError && err.kind === 'stream');
        assert.equal(err.details.requestId, result.xRequestId);
        assert.equal(err.details.xRequestId, result.xRequestId);
        assert.equal(err.details.code, code);
        const stage = code === 'FORMAT' ? 'result' : 'upstream';
        assert.deepEqual(err.details.diagnostic, responses ? expected(stage, 'possible') : undefined);
        assert.deepEqual(err.details.usage, known);
        assert(!JSON.stringify(err.details).includes(key));
        assert(!/private-stream|untrusted/.test(JSON.stringify(err.details)));
        return true;
      },
    );
    assert(joined.startsWith(' \n你好') && !joined.includes(key));
    const { metrics, purpose } = await metricFor(result.xRequestId!);
    assert.equal(purpose, 'chat_stream');
    assert.equal(metrics.upstreamCalls, 1);
    assert.notEqual(metrics.firstTextMs, null);
    assert.deepEqual((await logFor(result.xRequestId!)).diagnostic,
      expected(code === 'FORMAT' ? 'result' : 'upstream', 'possible'));
    const s = await sample();
    assert(s?.status === 'failed' && s.code === code);
    assert.equal((await stats())[route], count + 1);
    rowFor(
      result.xRequestId!,
      code,
      label === 'sse-error' ? { input: 13, total: 13 } : label === 'sse-wait' ? {} : { total: 3 },
    );
  }
  assert.deepEqual(await verifiedView(), old);
  assert.deepEqual((await sdk.multimodal()).data, multi);
}

async function cancel() {
  const prior = await sample();
  for (const action of [
    'headers',
    'break',
    'return',
    'pending',
    'cancel',
    'snapshot',
    'blocked',
    'timeout',
  ]) {
    const before = await stats();
    const start = await usage();
    const ctrl = new AbortController();
    let id;
    if (action === 'headers') {
      const pending = sdk.chatStream(input('sse-before'), { signal: ctrl.signal, verify: true });
      await waitUntil(async () => (await stats())[chat] === before[chat] + 1);
      ctrl.abort();
      await assert.rejects(pending, { kind: 'cancelled' });
    } else {
      const blocked = action === 'blocked' || action === 'timeout';
      const result = await sdk.chatStream(
        input(blocked ? 'sse-blocked' : action === 'snapshot' ? 'sse-snapshot' : 'sse-wait'),
        {
          verify: true,
        },
      );
      id = result.xRequestId;
      if (blocked) {
        await wait(action === 'timeout' ? 2250 : 300);
        if (action === 'timeout') await settled();
        result.cancel();
      } else if (action === 'break') {
        for await (const event of result.data) {
          assert.equal(event.type, 'delta');
          break;
        }
      } else if (action === 'return') await result.data.return();
      else {
        await result.data.next();
        if (action === 'snapshot')
          assert.deepEqual((await result.data.next()).value, {
            type: 'delta',
            text: '先前已上报用量',
          });
        const pending = assert.rejects(result.data.next(), { kind: 'cancelled' });
        if (action === 'pending') await result.data.return();
        else result.cancel();
        await pending;
      }
    }
    await waitUntil(async () => (await stats()).streamClosed === before.streamClosed + 1);
    await settled();
    const end = await usage();
    assert.equal(end.failed, start.failed + 1, action);
    assert.equal(end.calls, start.calls + 1);
    assert.equal((await stats())[chat], before[chat] + 1);
    if (id)
      rowFor(
        id,
        action === 'timeout' ? 'TRANSPORT' : 'CANCELLED',
        action === 'snapshot' ? { total: 3 } : {},
      );
    const requestId = id ?? sql("select request from calls where owner='local' and purpose='chat_stream' order by started desc limit 1");
    const { metrics } = await metricFor(requestId);
    assert.equal(metrics.upstreamCalls, 1, action);
    if (action === 'headers') assert.equal(metrics.firstTextMs, null);
    if (['snapshot', 'blocked', 'timeout'].includes(action)) assert.notEqual(metrics.firstTextMs, null, action);
    if (action !== 'timeout') assert.deepEqual(await sample(), prior);
  }
}

async function concurrency() {
  const delayed = async () => sdk.chatStream(input('sse-delay'), { verify: true });
  const older = await delayed();
  await marked(chat, body('sse-invalid'), 502);
  const latest = await sample();
  for await (const e of older.data) assert(e.type);
  await settled();
  const unmarked = await sdk.chatStream(input('ordinary'));
  for await (const e of unmarked.data) assert(e.type);
  await settled();
  assert.deepEqual(await sample(), latest);
  const changing = await delayed();
  await configure({ system: 'new stream setting' });
  for await (const e of changing.data) assert(e.type);
  await settled();
  assert.equal((await sample())?.status, 'stale');
}
async function examples() {
  const { cwd, dispose } = consumer();
  try {
    for (const [action, expected] of [
      ['text-stream', 'stop'],
      ['text-length', 'length'],
      ['text-cancel', 'cancel'],
    ]) {
      let previous;
      for (const name of ['direct', 'sdk']) {
        const count = (await stats())[chat];
        const output = execFileSync(
          process.execPath,
          ['examples/' + name + '.ts', baseURL, action],
          { cwd, encoding: 'utf8', timeout: 35000 },
        );
        const id = /X-Request-Id ([a-f0-9-]{36})/.exec(output)?.[1];
        assert(id && output.includes('你好') && output.includes('\n' + expected));
        await settled();
        rowFor(id, expected === 'cancel' ? 'CANCELLED' : null, expected === 'cancel' ? {} : plain);
        assert.equal((await stats())[chat], count + 1);
        const sent = await (await fetch(mock + '/vision-body')).json();
        if (previous) assert.deepEqual(sent, previous);
        previous = sent;
      }
    }
  } finally {
    dispose();
  }
}

export async function checkChatStream() {
  await preflight();
  await protocol(false);
  await cancel();
  await concurrency();
  await examples();
  await configure({ protocol: 'Responses', template: preset('Responses') });
  await protocol(true);
  assert(!(await stats()).leaked);
  assert(!JSON.stringify(await sample()).includes(key));
  console.log(
    'PASS chat stream: first delta barrier, both protocols, settlement, blocked writes, cancellation, verification and examples',
  );
}
