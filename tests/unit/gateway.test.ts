import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createGateway, gateway, GatewayError } from '../../apps/web/public/gateway.ts';
import { capabilitiesList } from '../../packages/contracts/catalog.ts';

const token = randomUUID();
const ai = createGateway({ token });
const calls = {
  image: (model?: string) => ai.images.submit({ model, prompt: 'test' }),
  text: (model?: string) => ai.chat.send({ model, messages: [{ role: 'user', content: 'test' }] }),
  speech: (model?: string) => ai.speech.create({ model, input: 'test' }),
  realtime: (model?: string) =>
    ai.realtime.connect({ model, onAudio: () => assert.fail(), onEvent: () => assert.fail() }),
};

test('a token is required locally and never forwarded to a non-local service', () => {
  assert.throws(() => createGateway({ token: ' ' }), { code: 'UNAUTHORIZED' });
  assert.throws(() => createGateway({ token, baseURL: 'http://localhost@example.invalid' }), {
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
  const legacy = gateway(token);
  assert.equal(await legacy.text('writer', 'hi'), 'hello');
  assert.equal((await legacy.speech('voice', 'hi')).mime, 'audio/mpeg');
  assert.deepEqual(signals.slice(), [undefined, undefined]);
  await ai.speech.create({ model: 'voice', input: 'hi' });
  assert(signals[2] instanceof AbortSignal);
});

test('malformed catalog or job responses keep request and recovery context', async (t) => {
  const requestId = randomUUID(),
    model = 'illustrator',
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
  await assert.rejects(ai.images.generate({ prompt: 'test' }), { code: 'NETWORK', requestId });
  assert.equal(posts, 0);
  for (response of [
    null,
    { jobId, status: 'unknown', results: [] },
    { jobId, status: 'succeeded' },
  ]) {
    await assert.rejects(ai.images.generate({ model, prompt: 'test' }, { idempotencyKey }), {
      code: 'NETWORK',
      requestId,
      model,
      jobId,
      idempotencyKey,
    });
  }
  assert.equal(posts, 3);
});

test('a missing job ID and a timed-out POST retain the chosen alias and key without retries', async (t) => {
  const model = 'illustrator',
    idempotencyKey = randomUUID();
  const client = createGateway({ token, timeoutMs: 50 });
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
    await assert.rejects(client.images.submit({ model, prompt: 'test' }, { idempotencyKey }), {
      code,
      model,
      idempotencyKey,
    });
  assert.equal(posts, 2);
});

for (const kind of capabilitiesList) {
  test(
    kind + ' selects per request, denies empty/ambiguous catalogs and never falls back',
    async (t) => {
      const request = calls[kind];
      const seen: string[] = [];
      let defaults: boolean[] = [];
      const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        assert.equal(init.redirect, 'error');
        const headers = new Headers(init.headers);
        assert(!headers.has('X-Studio') && !headers.has('Sec-Fetch-Site'));
        assert(headers.get('Authorization') === 'Bearer ' + token);
        assert(url.startsWith('http://127.0.0.1:8787/v1/'));
        if (url.endsWith('/models')) {
          seen.push('models');
          return Response.json({
            models: [],
            catalog: [
              { kind: kind === 'image' ? 'text' : 'image', primary: true, alias: 'unrelated' },
              ...defaults.map((primary, i) => ({ kind, alias: 'item-' + i, primary })),
            ],
          });
        }
        assert.equal(init.method, 'POST');
        seen.push(JSON.parse(String(init.body)).model);
        return Response.json(
          { code: 'UNAVAILABLE', message: '不可用', requestId: 'request', retryable: false },
          { status: 422 },
        );
      });
      await assert.rejects(request(), { code: 'NO_MODEL' });
      for (defaults of [
        [false, false],
        [true, true],
      ]) {
        await assert.rejects(request(), (e: GatewayError) => {
          assert(e instanceof GatewayError && e.code === 'MODEL_REQUIRED' && !e.status);
          assert.match(e.message, /item-0.*item-1/);
          assert(!e.message.includes('unrelated'));
          return true;
        });
      }
      assert.deepEqual(seen, ['models', 'models', 'models']);
      const refused = { code: 'UNAVAILABLE', status: 422, requestId: 'request', retryable: false };
      for (defaults of [[false], [false, true], [true, false]])
        await assert.rejects(request(), refused);
      for (const alias of ['explicit', '']) await assert.rejects(request(alias), refused);
      assert.deepEqual(seen.slice(3), [
        'models',
        'item-0',
        'models',
        'item-1',
        'models',
        'item-0',
        'explicit',
        '',
      ]);
      assert.equal(mock.mock.callCount(), seen.length);
    },
  );
}

test('network failures discard transport details, preserving the original submission and poll context', async (t) => {
  const model = 'image',
    jobId = randomUUID();
  let posts = 0;
  const keys: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/models'))
      return Response.json({
        models: [],
        catalog: [{ alias: model, kind: 'image', primary: false }],
      });
    if (init.method === 'POST') {
      keys.push(new Headers(init.headers).get('idempotency-key')!);
      posts++;
      if (posts > 1) return Response.json({ jobId });
    } else assert(!new Headers(init.headers).has('idempotency-key'));
    throw new Error('connection lost ' + token);
  });
  for (const id of [undefined, jobId]) {
    await assert.rejects(ai.images.generate({ prompt: 'test' }), (e: GatewayError) => {
      assert(e instanceof GatewayError && e.code === 'NETWORK' && e.model === model);
      assert(![e.message, e.stack, JSON.stringify(e)].join().includes(token));
      assert.equal(e.jobId, id);
      assert(e.idempotencyKey && e.idempotencyKey === keys.at(-1));
      return true;
    });
  }
  assert.equal(posts, 2);
  assert.notEqual(keys[0], keys[1]);
});
