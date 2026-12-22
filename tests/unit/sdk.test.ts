import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { WebSocketServer } from 'ws';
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
test('project auth is canonical and limited to this gateway business API', async (t) => {
  const token = 'aigp_' + randomBytes(32).toString('base64url');
  let hits = 0, leaked = 0;
  const other = await listen(t, (_req, res) => { leaked++; res.end(); });
  const host = await listen(t, (req,res) => {
    hits++;
    if (req.url === '/health') {
      assert(!req.headers.authorization);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    assert(req.url === '/v1/usage' && req.headers.authorization === 'Bearer ' + token);
    res.writeHead(307, { Location: other });
    res.end();
  });
  for (const projectToken of ['', 'old', token + ' ', token.slice(0,-1) + 'B', 'aigs_' + token.slice(5)]) {
    assert.throws(() => createGateway(host, {projectToken}), {kind:'invalid'});
  }
  let reads = 0;
  const client = createGateway(host, {
    get projectToken() {
      reads++;
      return reads === 1 ? token : '';
    },
  });
  assert.equal(reads, 1);
  await client.health();
  await assert.rejects(client.usage(), (e) => e instanceof GatewayError && e.details.status === 307 &&
    !inspect(e).includes(token));
  assert.equal(hits,2);
  assert.equal(leaked,0);
});

test('voice design methods bind each request to the project and keep refresh and delete bodyless', async (t) => {
  const token = 'aigp_' + randomBytes(32).toString('base64url');
  const id = crypto.randomUUID();
  const root = '/v1/voice-designs';
  const item = root + '/' + id;
  const originalRequestId = crypto.randomUUID();
  const diagnostic = { stage: 'upstream', upstreamState: 'possible', retryable: false, duplicateChargeRisk: true };
  const detail = { id, originalRequestId, diagnostic };
  const calls: string[] = [];
  const client = createGateway(await listen(t, async (req, res) => {
    calls.push(req.method + ' ' + req.url);
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    const bytes = [];
    for await (const chunk of req) bytes.push(chunk);
    const body = Buffer.concat(bytes).toString();
    if (req.method === 'POST' && req.url === root)
      assert.deepEqual(JSON.parse(body), { id, prompt: 'test', previewText: 'hello from the studio' });
    else if (req.url === item + '/speech') {
      assert.deepEqual(JSON.parse(body), { input: 'test' });
      res.writeHead(409, { 'Content-Type': 'application/json', 'X-Request-Id': 'speech' });
      res.end('{"code":"CONFLICT","retryable":false}');
      return;
    } else {
      assert.equal(body, '');
      assert.equal(req.headers['content-type'], undefined);
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Request-Id': 'current' });
    res.end(JSON.stringify(req.method === 'GET' && req.url === item ? detail : {}));
  }), { projectToken: token });
  await assert.rejects(client.voiceDesign('../usage'), { kind: 'invalid' });
  await assert.rejects(client.deleteVoiceDesign(id + '/refresh'), { kind: 'invalid' });
  // @ts-expect-error only local IDs, description and preview text are accepted
  await assert.rejects(client.createVoiceDesign({ id, prompt: 'test', previewText: 'text', file: 'x' }), { kind: 'invalid' });
  await assert.rejects(client.designSpeech(id, { input: 'test' }, { signal: AbortSignal.abort() }), { kind: 'cancelled' });
  await client.voiceDesigns();
  await client.createVoiceDesign({ id, prompt: 'test', previewText: 'hello from the studio' });
  const result = await client.voiceDesign(id);
  assert.equal(result.xRequestId, 'current');
  assert.equal(result.originalRequestId, originalRequestId);
  assert.deepEqual(result.diagnostic, diagnostic);
  assert.deepEqual(result.data, detail);
  await client.refreshVoiceDesign(id);
  await assert.rejects(client.designSpeech(id, { input: 'test' }), e =>
    e instanceof GatewayError && e.details.code === 'CONFLICT' && e.details.xRequestId === 'speech');
  await client.deleteVoiceDesign(id);
  assert.deepEqual(calls, [
    'GET ' + root, 'POST ' + root, 'GET ' + item,
    'POST ' + item + '/refresh', 'POST ' + item + '/speech', 'DELETE ' + item,
  ]);
});

test('enhanced transcription cannot silently fall back to a file-only upload', async (t) => {
  let hits = 0;
  const api = createGateway(await listen(t, (_req, res) => { hits++; res.end(); }));
  const file = new File(['sample'], 'sample.wav');
  // @ts-expect-error enhanced mode requires an options object
  await assert.rejects(api.transcribeDetailed(file), {kind:'invalid'});
  const invalid = { language: 'en', toJSON: () => undefined } as const;
  await assert.rejects(api.transcribeDetailed(file,invalid), {kind:'invalid'});
  // @ts-expect-error basic mode only accepts File, never a form with options
  await assert.rejects(api.transcribe(new FormData()), {kind:'invalid'});
  assert.equal(hits,0);
});
test('speech methods reject a different serialized mode without sending', async (t) => {
  let hits = 0;
  const api = createGateway(await listen(t, (_req, res) => { hits++; res.end(); }));
  const pcm = { input:'一', voice:'voice', format:'pcm', sampleRate:16000 } as const;
  const aligned = { ...pcm, alignment:{granularity:'character'} } as const;
  // @ts-expect-error no alignment even through a variable
  await assert.rejects(api.speech(aligned), {kind:'invalid'});
  // @ts-expect-error no alignment in streams
  await assert.rejects(api.speechStream(aligned), {kind:'invalid'});
  // @ts-expect-error this method requires explicit alignment
  await assert.rejects(api.speechAligned(pcm), {kind:'invalid'});
  await assert.rejects(api.speech({...pcm, toJSON:()=>aligned} as typeof pcm), {kind:'invalid'});
  await assert.rejects(api.speechAligned({...aligned, toJSON:()=>pcm} as typeof aligned), {kind:'invalid'});
  assert.equal(hits,0);
});
test('text stream validates the actual mode before send, event sequence and both error IDs', async (t) => {
  let hits = 0,
    body = '';
  const api = createGateway(
    await listen(t, (_req, res) => {
      hits++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Request-Id': 'header' });
      res.end(body);
    }),
  );
  const input = { messages: [{ role: 'user' as const, content: 'test' }] };
  const wrong = { ...input, stream: true as const };
  // @ts-expect-error stream flag is reserved to the SDK
  await assert.rejects(api.chatStream(wrong), { kind: 'invalid' });
  // @ts-expect-error whole-response method cannot select SSE through a variable
  await assert.rejects(api.chat(wrong), { kind: 'invalid' });
  const tool = { ...input, tools: [] };
  // @ts-expect-error tool requests cannot use chat
  await assert.rejects(api.chat(tool), { kind: 'invalid' });
  // @ts-expect-error tool requests cannot stream
  await assert.rejects(api.chatStream(tool), { kind: 'invalid' });
  // @ts-expect-error tools must be provided
  await assert.rejects(api.chatTools(input), { kind: 'invalid' });
  await assert.rejects(api.chatTools(tool), { kind: 'invalid' });
  const cross = {
    messages: [{ role: 'assistant' as const, content: 'text', tool_calls: [] }, ...input.messages],
  };
  // @ts-expect-error tool history cannot use chat even through a variable
  await assert.rejects(api.chat(cross), { kind: 'invalid' });
  // @ts-expect-error tool history cannot stream
  await assert.rejects(api.chatStream(cross), { kind: 'invalid' });
  const image = {
    messages: [
      {
        role: 'user' as const,
        content: [{ type: 'image_asset' as const, assetId: crypto.randomUUID() }],
      },
    ],
  };
  // @ts-expect-error image input is incompatible with SSE
  await assert.rejects(api.chatStream(image), { kind: 'invalid' });
  const structured = { ...input, response_format: { type: 'json_object' as const } };
  const tools = [
    {
      type: 'function' as const,
      function: {
        name: 'read',
        strict: true as const,
        parameters: {
          type: 'object' as const,
          properties: {},
          required: [],
          additionalProperties: false as const,
        },
      },
    },
  ];
  for (const fields of [
    { tool_calls: [] },
    { tool_call_id: 'a' },
    { function_call: {} },
    { functions: [] },
  ]) {
    const misplaced = { ...input, ...fields };
    // @ts-expect-error misplaced fields are invalid even through a variable
    await assert.rejects(api.chat(misplaced), { kind: 'invalid' });
    // @ts-expect-error misplaced fields cannot stream
    await assert.rejects(api.chatStream(misplaced), { kind: 'invalid' });
    // @ts-expect-error tool history belongs in messages
    await assert.rejects(api.chatTools({ ...misplaced, tools }), { kind: 'invalid' });
  }
  const badUser = { ...input.messages[0], tool_calls: [] };
  const badAssistant = { role: 'assistant' as const, content: 'ok', tool_call_id: 'x' };
  // @ts-expect-error only assistant messages can declare tool_calls
  await assert.rejects(api.chatTools({ messages: [badUser], tools }), { kind: 'invalid' });
  // @ts-expect-error only tool results can contain a tool_call_id
  await assert.rejects(api.chatTools({ messages: [badAssistant], tools }), { kind: 'invalid' });
  // @ts-expect-error tool mode does not accept images
  await assert.rejects(api.chatTools({ ...image, tools }), { kind: 'invalid' });
  // @ts-expect-error tool mode cannot stream
  await assert.rejects(api.chatTools({ ...wrong, tools }), { kind: 'invalid' });
  // @ts-expect-error tool mode does not accept structured responses
  await assert.rejects(api.chatTools({ ...structured, tools }), { kind: 'invalid' });
  await assert.rejects(
    api.chatTools({ ...input, tools, toJSON: () => input } as typeof input & {
      tools: typeof tools;
    }),
    { kind: 'invalid' },
  );
  // @ts-expect-error structured responses cannot stream
  await assert.rejects(api.chatStream(structured), { kind: 'invalid' });
  await assert.rejects(api.chat(Object.assign({}, input, { toJSON: () => wrong })), {
    kind: 'invalid',
  });
  assert.equal(hits, 0);
  const delta = 'data: {"type":"delta","text":"好"}\n\n';
  const done = 'data: {"type":"done","finish_reason":"stop","usage":{}}\n\n';
  async function read() {
    const { data } = await api.chatStream(input);
    const events = [];
    for await (const event of data) events.push(event);
    return events;
  }
  for (const invalid of [
    done,
    delta + done + done,
    delta + done + delta,
    delta + 'data: {}\n\n',
    delta + 'data: !\n\n',
    delta + done.replace('"type"', '"type":"error","t\\u0079pe"'),
    delta + done.replace('{}', '{"total_tokens":1,"total_tokens":2}'),
    delta + done.replace('stop', 'unknown'),
    delta + done.replace('{}', '{"total_tokens":-1}'),
    delta + 'data: {',
  ]) {
    body = invalid;
    await assert.rejects(read(), { kind: 'protocol' });
  }
  body = delta;
  await assert.rejects(read(), { kind: 'stream', details: { status: 200, xRequestId: 'header' } });
  body =
    delta +
    'data: ' +
    JSON.stringify({
      type: 'error',
      code: 'FORMAT',
      message: 'private',
      retryable: false,
      requestId: 'payload',
      usage: { total_tokens: 0 },
    }) +
    '\n\n';
  await assert.rejects(read(), (error) => {
    assert(error instanceof GatewayError && error.kind === 'stream');
    assert.equal(error.details.requestId, 'payload');
    assert.equal(error.details.xRequestId, 'header');
    assert.deepEqual(error.details.usage, { total_tokens: 0 });
    assert(!inspect(error).includes('private'));
    return true;
  });
  body = delta + done;
  assert.equal((await read()).length, 2);
  assert.equal(hits, 13);
});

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

const diagnostic = {
  stage: 'upstream', upstreamState: 'possible', retryable: false, duplicateChargeRisk: true,
};
const errorFrame = {
  type: 'error', requestId: 'original', code: 'TRANSPORT', message: 'private', diagnostic,
};

test('diagnostics require four single headers, without losing actual request IDs', async (t) => {
  const input = { messages: [{ role: 'user' as const, content: 'test' }] };
  const valid = {
    'X-Failure-Stage': 'upstream', 'X-Upstream-State': 'possible',
    'X-Retryable': 'false', 'X-Duplicate-Charge-Risk': 'true',
  };
  let headers: Record<string, string | string[]> = valid, hits = 0;
  const api = createGateway(await listen(t, (req, res) => {
    hits++;
    assert(!req.headers['x-error-details']);
    res.writeHead(502, { 'Content-Type': 'application/json', 'X-Request-Id': 'current', ...headers });
    res.end(JSON.stringify({ code: 'TRANSPORT', requestId: 'current', retryable: false }));
  }));
  for (const invalid of [
    null, {}, { 'X-Upstream-State': 'not_sent' },
    { ...valid, 'X-Retryable': 'FALSE' }, { ...valid, 'X-Upstream-State': 'unknown' },
    { ...valid, 'X-Duplicate-Charge-Risk': 'false' }, { ...valid, 'X-Failure-Stage': 'private' },
    { ...valid, 'X-Upstream-State': ['possible','possible'] },
    { ...valid, 'X-Failure-Stage': 'result', 'X-Upstream-State': 'not_sent', 'X-Duplicate-Charge-Risk': 'false' },
    { ...valid, 'X-Duplicate-Charge-Risk': ['false','true'] },
  ]) {
    headers = (invalid ?? valid) as typeof headers;
    await assert.rejects(api.chat(input), (e) => {
      assert(e instanceof GatewayError && e.kind === 'http');
      assert.equal(e.details.xRequestId, 'current');
      assert.equal(e.details.requestId, 'current');
      assert.deepEqual(e.details.diagnostic, invalid ? undefined : diagnostic);
      return true;
    });
  }
  assert.equal(hits, 10);
});

test('invalid or duplicate SSE and realtime fields cannot turn a failure into success', async (t) => {
  let frame = '';
  let sendReady = false;
  const server = createServer((req, res) => {
    if (req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ operations: [{ operation: 'chat_stream', status: 'callable' }] }));
    }
    assert.equal(req.headers['x-error-details'], '1');
    if (req.url?.includes('chat')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Request-Id': 'current' });
      res.end('data: {"type":"delta","text":"ok"}\n\ndata: ' + frame + '\n\n');
    } else {
      res.writeHead(201, { 'Content-Type': 'application/json', 'X-Request-Id': 'original' });
      res.end(JSON.stringify(session));
    }
  });
  const ws = new WebSocketServer({ server });
  ws.on('connection', (socket) => {
    if (sendReady)
      socket.send(JSON.stringify({ type: 'ready', inputRate: session.inputRate, outputRate: session.outputRate }));
    if (frame) socket.send(frame);
    socket.close(1011);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { ws.close(); server.close(); });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const origin = 'http://127.0.0.1:' + addr.port;
  const api = createGateway(origin);
  for (const live of [false, true]) {
    const raw = JSON.stringify(live ? errorFrame : { ...errorFrame, retryable: false, usage: {} });
    for (frame of [
      raw, raw.replace('"possible"', '"not_sent"'),
      raw.replace('"upstream"', '"private"'),
      raw.replace('"stage"', '"stage":"gateway","st\\u0061ge"'),
      raw.replace('"diagnostic"', '"diagnostic":{},"diagnostic"'),
      raw.replace('"stage"', '"unsafe":"private","stage"'),
      raw.replace('"type"', '"type":"done","type"'), '',
    ]) {
      const options = { errorDetails: true };
      const run = async () => {
        if (live) return api.connect((await api.ticket({}, options)).data, () => assert.fail());
        const result = await api.chatStream({ messages: [{ role: 'user', content: 'go' }] }, options);
        await result.data.next();
        return result.data.next();
      };
      await assert.rejects(run(), (e) => {
        assert(e instanceof GatewayError);
        assert.equal(live ? e.details.originalRequestId : e.details.xRequestId, live ? 'original' : 'current');
        assert.deepEqual(e.details.diagnostic, frame === raw ? diagnostic : undefined);
        assert(!inspect(e).includes('private'));
        return true;
      });
    }
    sendReady = true;
    const contradictory = raw.replace('"upstream"', '"selection"').replace('"possible"', '"not_sent"')
      .replace('"duplicateChargeRisk":true', '"duplicateChargeRisk":false');
    frame = contradictory;
    const options = { errorDetails: true };
    const run = async () => {
      if (live) return api.connect((await api.ticket({}, options)).data, () => {});
      const result = await api.chatStream({ messages: [{ role: 'user', content: 'go' }] }, options);
      await result.data.next();
      return result.data.next();
    };
    await assert.rejects(run(), (e) => {
      assert(e instanceof GatewayError && e.kind === 'protocol');
      assert.equal(live ? e.details.originalRequestId : e.details.xRequestId, live ? 'original' : 'current');
      assert.equal(e.details.diagnostic, undefined);
      return true;
    });
    for (frame of [raw, contradictory, raw.replace('"diagnostic"', '"diagnostic":{},"diagnostic"'),
      raw.replace('"stage"', '"stage":"gateway","stage"')]) {
      const stderr = await new Promise<string>((resolve, reject) => {
        execFile(process.execPath, ['examples/direct.ts', origin, live ? 'live' : 'text-stream'],
          { timeout: 5000 }, (error, _, output) => {
            if (error?.code !== 1) return reject(error ?? new Error('示例误报成功'));
            resolve(output);
          });
      });
      assert.equal(stderr.includes('duplicateChargeRisk'), frame === raw);
      assert(!/private|not_sent/.test(stderr));
    }
    sendReady = false;
  }
});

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

test('transcription credentials stay on the explicit loopback path without automatic replay', async t => {
  let redirected = 0;
  const other = await listen(t, (_req, res) => { redirected++; res.end(); });
  const methods: string[] = [];
  const sdk = createGateway(await listen(t, (req, res) => {
    methods.push(req.method + ' ' + req.url);
    assert(req.headers['x-transcription-key'] === credential);
    res.writeHead(307, { Location: other });
    res.end();
  }));
  const credential = sdk.createTranscriptionKey();
  assert.equal(Buffer.from(credential, 'base64url').length, 32);
  assert(credential !== sdk.createTranscriptionKey());
  const file = new File(['data'], 'test.wav');
  const actions = (key: string) => [
    () => sdk.submitTranscription(file, key),
    () => sdk.getTranscription(key),
    () => sdk.cancelTranscription(key),
  ];
  for (const key of ['', 'x', credential + '=', credential.slice(0, -1) + 'B'])
    for (const call of actions(key)) await assert.rejects(call(), { kind: 'invalid' });
  assert.equal(methods.length, 0);
  for (const call of actions(credential))
    await assert.rejects(call(), (e) => e instanceof GatewayError && e.details.status === 307 &&
      !inspect(e).includes(credential));
  assert.equal(redirected, 0);
  assert.deepEqual(methods, [
    'POST /v1/audio/transcription-jobs', 'GET /v1/audio/transcription-jobs',
    'POST /v1/audio/transcription-jobs/cancel',
  ]);
});
