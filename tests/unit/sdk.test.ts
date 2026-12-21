import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { createGateway, GatewayError } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';

test('Node 24 consumer checks SDK and standalone examples without repository aliases', (t) => {
  const { cwd, dispose } = consumer();
  t.after(dispose);
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
      '--strict',
      '--noEmit',
      '--target',
      'es2023',
      '--module',
      'nodenext',
      '--allowImportingTsExtensions',
      'examples/sdk.ts',
      'examples/direct.ts',
    ],
    { cwd, stdio: 'inherit' },
  );
});

async function listen(t: TestContext, handle: RequestListener) {
  const server = createServer(handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  return 'http://127.0.0.1:' + addr.port;
}
const ticket = 'a'.repeat(64);
const session = {
  ticket,
  path: '/v1/realtime',
  inputRate: 16000,
  outputRate: 24000,
  channels: 1,
  format: 'pcm_s16le',
  expiresIn: 30,
};

test('only fixed loopback destinations, no redirect, path traversal or ticket relay', async (t) => {
  let leaked = 0;
  const other = await listen(t, (_req, res) => {
    leaked++;
    res.end();
  });
  let path = session.path;
  const hits: string[] = [];
  const target = await listen(t, (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers['x-studio'], undefined);
    assert.equal(req.headers['x-studio-target'], undefined);
    hits.push(req.url!);
    if (req.url === '/v1/realtime/sessions') {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...session, path }));
    } else {
      if (req.url === '/v1/realtime') {
        assert.equal(
          req.headers['sec-websocket-protocol']?.replaceAll(' ', ''),
          'gateway.v1,ticket.' + ticket,
        );
      } else assert.equal(req.headers['x-verify-capability'], '1');
      res.writeHead(307, { Location: other + '/studio/settings' });
      res.end();
    }
  });
  for (const invalid of [
    'https://127.0.0.1',
    'http://localhost.example',
    'http://localhost:65536',
    'http://192.168.0.1',
    'http://user:secret@localhost',
    target + '/studio',
    target + '?x',
    target + '#',
    other + '@localhost',
  ]) {
    assert.throws(() => createGateway(invalid), { kind: 'invalid' });
  }
  const api = createGateway(target);
  for (const value of ['../studio/settings', '%2e%2e/studio', '//localhost', other, '..\\studio']) {
    await assert.rejects(api.job(value), { kind: 'invalid' });
    await assert.rejects(api.content(value), { kind: 'invalid' });
    await assert.rejects(api.thumb(value), { kind: 'invalid' });
    path = value;
    await assert.rejects(api.ticket({}), { kind: 'protocol' });
  }
  const input = { messages: [{ role: 'user' as const, content: 'private' }] };
  const options = { verify: true, headers: { Authorization: 'rejected', 'X-Studio': '1' } };
  await assert.rejects(api.chat(input, options), { kind: 'http', details: { status: 307 } });
  path = session.path;
  const { data } = await api.ticket({});
  await assert.rejects(
    createGateway(other).connect(data, () => {}),
    { kind: 'invalid' },
  );
  const signal = AbortSignal.timeout(3000);
  await assert.rejects(
    api.connect(data, () => {}, { signal }),
    { kind: 'http', details: { status: 307 } },
  );
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.deepEqual(hits, [
    ...Array(5).fill('/v1/realtime/sessions'),
    '/v1/chat/completions',
    '/v1/realtime/sessions',
    '/v1/realtime',
  ]);
  assert.equal(leaked, 0);
});

test('HTTP diagnostics are opt-in, no fabricated fields, JSON never becomes media', async (t) => {
  const api = createGateway(
    await listen(t, (req, res) => {
      if (req.url === '/health') return req.socket.destroy();
      res.writeHead(req.url === '/v1/usage' ? 429 : 200, {
        'Content-Type': 'application/json',
        'X-Request-Id': 'header',
      });
      res.end(JSON.stringify({ message: 'private-body', extra: ticket }));
    }),
  );
  await assert.rejects(api.health(), { kind: 'transport' });
  await assert.rejects(api.usage(), (err) => {
    assert(err instanceof GatewayError);
    assert.deepEqual(err.details, { status: 429, xRequestId: 'header', message: 'private-body' });
    assert(![err.stack, JSON.stringify(err), inspect(err)].join('').match(/private-body|aaaaa/));
    return true;
  });
  await assert.rejects(api.speech({ input: 'x' }), { kind: 'protocol' });
  await assert.rejects(api.speechStream({ input: 'x' }), { kind: 'protocol' });
  await assert.rejects(api.content(crypto.randomUUID()), { kind: 'protocol' });
});

test('cancellation before send, awaiting headers, while streaming and on early iterator exit closes sockets', async (t) => {
  let hits = 0;
  let notify!: () => void;
  const opened = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const closed: Promise<unknown>[] = [];
  const api = createGateway(
    await listen(t, (req, res) => {
      hits++;
      closed.push(once(res, 'close'));
      if (req.url === '/health') return notify();
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.write('first');
    }),
  );
  await assert.rejects(api.health({ signal: AbortSignal.abort(ticket) }), { kind: 'cancelled' });
  const ctrl = new AbortController();
  const pending = api.health({ signal: ctrl.signal });
  await opened;
  ctrl.abort(ticket);
  await assert.rejects(pending, { kind: 'cancelled' });
  for (const action of ['timeout', 'cancel', 'break']) {
    const signal = AbortSignal.timeout(action === 'timeout' ? 300 : 3000);
    const audio = await api.speechStream({ input: 'x' }, { signal });
    assert.equal((await audio.data.next()).value.toString(), 'first');
    if (action === 'break') await audio.data.return(undefined);
    else {
      if (action === 'cancel') audio.cancel();
      await assert.rejects(audio.data.next(), { kind: 'cancelled' });
    }
  }
  // No signal here. A timeout on the caller would otherwise mask a leaked response.
  const unread = await api.speechStream({ input: 'x' });
  await unread.data.return(undefined);
  const waiting = await api.speechStream({ input: 'x' });
  await waiting.data.next();
  const pendingRead = assert.rejects(waiting.data.next(), { kind: 'cancelled' });
  await Promise.race([
    Promise.all([...closed, pendingRead, waiting.data.return()]),
    once(AbortSignal.timeout(1500), 'abort').then(() => assert.fail('stream was not closed')),
  ]);
  assert.equal(hits, 6);
});
