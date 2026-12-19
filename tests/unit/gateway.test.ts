import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createGateway, gateway, GatewayError } from '../../apps/web/public/gateway.ts';
import { capabilitiesList } from '../../packages/contracts/catalog.ts';

const sensitive = randomUUID();
const ai = createGateway();
const calls = {
  image: () => ai.images.submit({ prompt: 'test' }),
  text: () => ai.chat.send({ messages: [{ role: 'user', content: 'test' }] }),
  speech: () => ai.speech.create({ input: 'test' }),
  realtime: () => ai.realtime.connect({ onAudio: () => assert.fail(), onEvent: () => assert.fail() }),
};

test('the local client rejects non-local services', () => {
  assert.throws(() => createGateway({ baseURL: 'http://localhost@example.invalid' }), {
    code: 'INVALID',
  });
});

test('legacy text and speech keep native fetch timeouts, only createGateway adds a deadline', async (t) => {
  const signals: (AbortSignal | null | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    signals.push(init.signal);
    if (url.endsWith('/speech'))
      return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    return Response.json({ choices: [{ message: { content: 'hello' } }] });
  });
  const legacy = gateway();
  assert.equal(await legacy.text('hi'), 'hello');
  assert.equal((await legacy.speech('hi')).mime, 'audio/mpeg');
  assert.deepEqual(signals.slice(), [undefined, undefined]);
  await ai.speech.create({ input: 'hi' });
  assert(signals[2] instanceof AbortSignal);
});

test('malformed catalog or job responses keep request and recovery context', async (t) => {
  const requestId = randomUUID(),
    jobId = randomUUID(),
    idempotencyKey = randomUUID();
  let posts = 0;
  let response: unknown = null;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      posts++;
      return Response.json({ jobId }, { status: 202 });
    }
    return Response.json(response, { headers: { 'X-Request-Id': requestId } });
  });
  await assert.rejects(ai.models(), { code: 'NETWORK', requestId });
  assert.equal(posts, 0);
  for (response of [null, { jobId, status: 'unknown', results: [] }, { jobId, status: 'succeeded' }]) {
    await assert.rejects(ai.images.generate({ prompt: 'test' }, { idempotencyKey }), {
      code: 'NETWORK',
      requestId,
      jobId,
      idempotencyKey,
    });
  }
  assert.equal(posts, 3);
});

test('a missing job ID and a timed-out POST retain the idempotency key without retries', async (t) => {
  const idempotencyKey = randomUUID();
  const client = createGateway({ timeoutMs: 50 });
  let posts = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (++posts === 1) return Response.json(null, { status: 202 });
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json({ jobId: 'late' })), 1000);
      init.signal!.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      });
    });
  });
  for (const code of ['NETWORK', 'TIMEOUT'])
    await assert.rejects(client.images.submit({ prompt: 'test' }, { idempotencyKey }), {
      code,
      idempotencyKey,
    });
  assert.equal(posts, 2);
});

for (const kind of capabilitiesList) {
  test(kind + ' directly posts without model lookup or fallback', async (t) => {
    const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(init.redirect, 'error');
      const headers = new Headers(init.headers);
      assert(!headers.has('X-Studio') && !headers.has('Sec-Fetch-Site'));
      assert(!headers.has('Authorization'));
      assert(url.startsWith('http://127.0.0.1:8787/v1/'));
      assert.equal(init.method, 'POST');
      assert(!('model' in JSON.parse(String(init.body))));
      return Response.json(
        { code: 'UNAVAILABLE', message: '不可用', requestId: 'request', retryable: false },
        { status: 422 },
      );
    });
    await assert.rejects(calls[kind](), {
      code: 'UNAVAILABLE',
      status: 422,
      requestId: 'request',
      retryable: false,
    });
    assert.equal(mock.mock.callCount(), 1);
  });
}

test('network failures discard transport details, preserving the original submission and poll context', async (t) => {
  const jobId = randomUUID();
  let posts = 0;
  const keys: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      keys.push(new Headers(init.headers).get('idempotency-key')!);
      posts++;
      if (posts > 1) return Response.json({ jobId });
    } else assert(!new Headers(init.headers).has('idempotency-key'));
    throw new Error('connection lost ' + sensitive);
  });
  for (const id of [undefined, jobId]) {
    await assert.rejects(ai.images.generate({ prompt: 'test' }), (e: GatewayError) => {
      assert(e instanceof GatewayError && e.code === 'NETWORK' && !('model' in e));
      assert(![e.message, e.stack, JSON.stringify(e)].join().includes(sensitive));
      assert.equal(e.jobId, id);
      assert(e.idempotencyKey && e.idempotencyKey === keys.at(-1));
      return true;
    });
  }
  assert.equal(posts, 2);
  assert.notEqual(keys[0], keys[1]);
});
