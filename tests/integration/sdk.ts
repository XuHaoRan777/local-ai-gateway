import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createGateway, GatewayError } from '../../apps/web/public/gateway.ts';
import { preset } from '../../packages/contracts/index.ts';
import { capabilitiesList, type Capability, type Protocol } from '../../packages/contracts/catalog.ts';
import { api, checkResponse, matches } from '../unit/public-contract.ts';
import { shareEndpoint, sql } from './legacy-fixture.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { withGuide } from './sdk-guide.ts';
import { checkTickets, observe } from './sdk-realtime.ts';

const baseURL = 'http://127.0.0.1:18787';
const mock = 'http://127.0.0.1:19090';
const http = globalThis.fetch;
const stats = async () => (await http(mock + '/stats')).json();
const key = randomUUID();

async function studio(path: string, body?: object, method = 'POST') {
  const res = await http(baseURL + '/studio/' + path, {
    method,
    body: JSON.stringify(body),
    headers: {
      'Sec-Fetch-Site': 'same-origin',
      'X-Studio': '1',
      'Content-Type': 'application/json',
    },
  });
  assert(res.ok, method + ' ' + path + ' ' + res.status);
  return res.json();
}
async function project(scopes: readonly Capability[] = capabilitiesList) {
  const { secret } = await studio('tokens', { name: 'SDK ' + randomUUID(), scopes });
  const ai = createGateway({ token: secret, baseURL });
  const { owner } = await ai.usage();
  return {
    ai,
    token: secret as string,
    owner,
    scopes: (scopes: Capability[]) => studio('tokens', { id: owner, scopes }),
  };
}
const conn = {
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  timeout: 10,
  auth: 'bearer',
  parallel: 1,
  key,
};
const standard = { ...conn, parallel: 2, name: 'SDK' };
const google = { ...conn, auth: 'x-goog-api-key', name: 'SDK Google' };
async function model(
  alias: string,
  protocol: Protocol,
  primary = true,
  connection = standard,
  enabled = true,
) {
  const template = preset(protocol);
  if (protocol === 'OpenAI') {
    template.resolution = [{ label: '2k', value: 'high' }];
    template.fields.resolution = 'quality';
  }
  const config = {
    name: alias,
    alias,
    protocol,
    upstream: alias,
    primary,
    enabled,
    template,
    system: '',
    vision: false,
  };
  await studio('models', { model: config, connection: { ...connection, enabled } });
  return async (primary: boolean) => {
    const { models } = await studio('settings', undefined, 'GET');
    const previous = snapshot(models.find((m: SavedModel) => m.alias === alias));
    return studio('models', { ...previous, model: { ...previous.model, primary }, previous }, 'PUT');
  };
}
const setImage = await model('illustrator', 'OpenAI');
const setSecond = await model('alternative', 'OpenAI', false);
await model('writer', 'Chat Completions');
await model('narrator', 'OpenAI Speech');
await model('radio', 'OpenAI Realtime');
await model('reader', 'Gemini TTS', false, google);
await model('interrupt-fixture', 'Gemini Live', false, google);
shareEndpoint('reader', 'interrupt-fixture');
await model('inactive', 'Chat Completions', false, standard, false);
await model('offline', 'Chat Completions', false);
sql(
  `update connections set cfg=jsonb_set(cfg,'{enabled}','false') where id=(select cid from models where alias='offline')`,
);

// Only the SDK uses the wrapped transport. Compare its actual QA traffic to OpenAPI.
const seen = new Set<string>();
let posts = 0;
const documentedFetch: typeof fetch = async (url, init) => {
  const path = new URL(String(url)).pathname
    .replace(/\/jobs\/[^/]+/, '/jobs/{jobId}')
    .replace(/\/assets\/[^/]+\//, '/assets/{assetId}/');
  const headers = new Headers(init?.headers);
  assert(!headers.has('x-studio') && !headers.has('sec-fetch-site'));
  const op = api.paths[path]?.[init!.method!.toLowerCase()];
  assert(path.startsWith('/v1/') && op);
  if (init?.method === 'POST') {
    posts++;
    if (path === '/v1/assets')
      assert(init.body instanceof FormData && init.body.get('file') instanceof Blob);
    else
      assert(matches(op.requestBody.content['application/json'].schema, JSON.parse(String(init.body))));
  }
  const res = await http(url, init);
  const mime = res.headers.get('content-type')!.split(';')[0];
  const copy = res.clone();
  const value =
    mime === 'application/json' ? await copy.json() : new Uint8Array(await copy.arrayBuffer());
  checkResponse(op, res.status, mime, value);
  if (res.ok) seen.add(path);
  return res;
};
globalThis.fetch = documentedFetch;
const main = await project(),
  { ai, token } = main;
const auth = { Authorization: 'Bearer ' + token };
const beforeTicket = await ai.usage();
const session = await http(baseURL + '/v1/realtime/sessions', {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'radio' }),
});
assert.equal(session.status, 201);
const issued = await session.json(),
  issuedAt = Date.now();
assert.deepEqual(await ai.usage(), beforeTicket);

async function failure(action: Promise<unknown>, code: string, status?: number) {
  try {
    await action;
  } catch (err) {
    assert(err instanceof GatewayError);
    assert.equal(err.code, code);
    assert.equal(err.status, status);
    if (status) {
      assert.match(err.requestId ?? '', /^[a-f0-9-]{36}$/);
      assert.equal(err.retryable, status === 429);
      assert(err.message);
    }
    const details = err.stack + JSON.stringify(err);
    for (const value of [key, token, issued.ticket]) assert(!details.includes(value));
    return err;
  }
  assert.fail('expected ' + code);
}

const limited = await project(['image']);
const catalog = await ai.models();
assert(!JSON.stringify(catalog).includes(key));
for (const alias of ['inactive', 'offline']) assert(!catalog.catalog.some((m) => m.alias === alias));
const restricted = await limited.ai.models();
assert(restricted.catalog.length && restricted.catalog.every((m) => m.kind === 'image'));
const messages = [{ role: 'user' as const, content: 'test' }];
const callbacks = { onEvent: () => assert.fail(), onAudio: () => assert.fail() };
const invoke = {
  image: (model?: string) => limited.ai.images.submit({ model, prompt: 'test' }),
  speech: (model?: string) => limited.ai.speech.create({ model, input: 'test' }),
  text: (model?: string) => limited.ai.chat.send({ model, messages }),
  realtime: (model?: string) => limited.ai.realtime.connect({ model, ...callbacks }),
};
for (const [kind, alias] of [
  ['text', 'writer'],
  ['speech', 'narrator'],
  ['realtime', 'radio'],
  ['image', 'illustrator'],
] as const) {
  if (kind === 'image') await limited.scopes(['text']);
  const count = posts;
  await failure(invoke[kind](), 'NO_MODEL');
  assert.equal(posts, count);
  await failure(invoke[kind](alias), 'SCOPE', 403);
  assert.equal(posts, count + 1);
}
for (const alias of ['inactive', 'offline', 'narrator', 'missing-model'])
  await failure(ai.chat.send({ model: alias, messages }), 'UNAVAILABLE', 422);
await failure(ai.realtime.connect({ model: 'writer', ...callbacks }), 'UNAVAILABLE', 422);
await failure(createGateway({ token: 'invalid', baseURL }).models(), 'UNAUTHORIZED', 401);
console.log('PASS authorized catalog, disabled models/connections, no scope and no alias substitution');

async function settled(client = ai) {
  for (let i = 0; i < 100; i++) {
    const u = await client.usage();
    if (!u.active) return u;
    await wait(100);
  }
  assert.fail('SDK settlement timeout');
}

await withGuide(baseURL, async (execute) => {
  const before = await stats();
  const start = await ai.usage();
  assert.match(execute('check', ''), /获取项目令牌/);
  assert.match(execute('check', 'invalid', { status: 1 }), /认证失败/);
  assert.match(execute('check', token, { status: 1, address: 'http://127.0.0.1:0' }), /服务不可达/);
  assert.match(execute('check', limited.token), /image 无可用模型/);
  await setImage(false);
  assert.match(execute('check', token), /image 请指定别名/);
  await failure(ai.images.submit({ prompt: 'test' }), 'MODEL_REQUIRED');
  await setImage(true);
  const ok = execute('check', token);
  assert.match(ok, /总 Token 未上报/);
  for (const alias of ['illustrator', 'writer', 'narrator', 'radio']) assert(ok.includes(alias));
  assert.deepEqual(await ai.usage(), start);
  assert.deepEqual(await stats(), before);
  console.log('PASS guide self-check, same project ledger and vendor counters before and after');

  const run = execute('run', token);
  const edit = /编辑任务 ([\da-f-]+)/.exec(run)?.[1];
  const record = /恢复记录 ([\da-f-]+\.json)/.exec(run)?.[1];
  assert(edit && record);
  const done = await settled();
  assert.equal(done.calls, 6);
  assert.equal(done.reported, 5);
  // Two images, two chats, binary speech without usage and two turns in one live session.
  assert.equal(Number(done.tokens), 2 * 12 + 2 * 120 + 2 * 11);
  assert.equal((await ai.images.getJob(edit)).params.operation, 'edit');
  await setSecond(true);
  const recovered = execute('recover', token, { record });
  assert(recovered.includes(edit));
  assert.deepEqual(await ai.usage(), done);
  assert.equal((await ai.images.generate({ prompt: 'new default' })).params.model, 'alternative');
  await setImage(true);
  console.log(
    'PASS external Node 24 caller, downloaded SDK + guide, two PCM turns, edit replay after default change',
  );
});

const sample = await (await http(mock + '/image')).blob();
const ref1 = await ai.images.upload(sample),
  ref2 = await ai.images.upload(sample);
assert.equal(ref1.mime, 'image/png');
const referenceAssetIds = [ref2.assetId, ref1.assetId];
const input = {
  prompt: 'ordered',
  referenceAssetIds,
  count: 2,
  resolution: '2k',
  aspectRatio: '3:2',
};
const edited = await ai.images.generate(input);
assert.equal(edited.params.model, 'illustrator');
assert.equal(edited.status, 'succeeded');
assert.deepEqual(edited.params, { ...input, operation: 'edit', model: 'illustrator' });
const asset = edited.results[0];
for (const thumbnail of [false, true]) {
  const saved = await ai.images.download(asset, { thumbnail });
  assert.equal(saved.mime, thumbnail ? 'image/webp' : 'image/png');
  const path = '/v1/assets/' + asset + (thumbnail ? '/thumb' : '/content');
  for (const query of ['', '?download=1']) {
    const res = await http(baseURL + path + query, { headers: auth });
    assert.equal(
      res.headers.get('content-disposition'),
      query ? 'attachment; filename="' + asset + '.' + saved.mime.split('/')[1] + '"' : null,
    );
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), saved.bytes);
  }
}
await limited.scopes(['image']);
await failure(limited.ai.images.getJob(edited.jobId), 'NOT_FOUND', 404);
for (const thumbnail of [false, true])
  await failure(limited.ai.images.download(asset, { thumbnail }), 'NOT_FOUND', 404);
await failure(limited.ai.images.submit(input), 'NOT_FOUND', 404);
const other = await limited.ai.usage();
assert(other.owner === limited.owner && other.owner !== main.owner && other.calls === 0);
const partial = await ai.images.generate({ prompt: 'partial', count: 2 });
assert.equal(partial.status, 'succeeded');
assert.equal(partial.results.length, 1);
assert.match(partial.error!, /缺少 1 张/);
const previous = posts;
assert.equal((await ai.images.generate({ prompt: 'reject' })).status, 'failed');
assert.equal((await ai.images.generate({ prompt: 'disconnect' })).status, 'needs_review');
assert.equal(posts, previous + 2);

// Lose a real 202 after the task is accepted. Only the caller replays it.
const start = await ai.usage();
const before = await stats();
let lostId = '';
globalThis.fetch = async (url, init) => {
  const res = await documentedFetch(url, init);
  if (!String(url).endsWith('/generations')) return res;
  lostId = (await res.json()).jobId;
  throw new Error('lost response');
};
const lost = await failure(ai.images.submit({ prompt: 'slow' }), 'NETWORK');
globalThis.fetch = documentedFetch;
assert(lostId && lost.model === 'illustrator' && lost.idempotencyKey);
await setSecond(true);
const replay = { model: lost.model, prompt: 'slow' };
const options = { idempotencyKey: lost.idempotencyKey };
const copies = await Promise.all(Array.from({ length: 4 }, () => ai.images.submit(replay, options)));
assert(copies.every((row) => row.jobId === lostId));
await failure(ai.images.submit({ ...replay, prompt: 'different' }, options), 'CONFLICT', 409);
const submitted = await ai.usage();
assert.equal(submitted.calls, start.calls + 1);
assert.equal(submitted.active, 1);
assert.equal(submitted.tokens, start.tokens);
const short = createGateway({ token, baseURL, timeoutMs: 400 });
const timeout = await failure(short.images.generate(replay, options), 'TIMEOUT');
assert.equal(timeout.jobId, lostId);
assert.equal(timeout.idempotencyKey, lost.idempotencyKey);
assert.equal(timeout.model, lost.model);
const completed = await settled();
assert.equal(completed.calls, submitted.calls);
assert.equal(completed.reported, start.reported + 1);
assert.equal(Number(completed.tokens), Number(start.tokens) + 12);
assert.equal((await ai.images.getJob(lostId)).status, 'succeeded');
assert.equal((await stats())['/v1/images/generations'], before['/v1/images/generations'] + 1);
await setImage(true);
console.log(
  'PASS image bytes, headers, cross-project 404s, three terminal states, lost 202, 409 and timeout recovery with one usage record',
);

const reply = await ai.chat.send({ messages, temperature: 0, max_tokens: 250, stream: false });
assert(reply.text && reply.text === reply.choices[0].message.content);
assert.equal(reply.usage.total_tokens, 120);
const voice = await ai.speech.create({ input: 'test', voice: 'alloy', speed: 1.5 });
assert.equal(voice.mime, 'audio/mpeg');
assert.equal(Buffer.from(voice.bytes).readUInt16BE(), 0xfffb);
const wav = await ai.speech.create({ model: 'reader', input: 'test', voice: 'Kore' });
assert.equal(wav.mime, 'audio/wav');
assert.equal(Buffer.from(wav.bytes).subarray(0, 4).toString(), 'RIFF');
await failure(ai.speech.create({ model: 'reader', input: 'test', speed: 1.2 }), 'SPEED', 422);
await failure(ai.realtime.connect({ ...callbacks, voice: 'unknown' }), 'VOICE', 422);
const interrupted = await observe(ai, {
  model: 'interrupt-fixture',
  onEvent(event, ws) {
    if (event.type === 'ready') {
      assert.equal(event.inputRate, 16000);
      ws.send('{"type":"start"}');
      ws.send(new Uint8Array(event.inputRate));
      ws.send('{"type":"commit"}');
    }
    if (event.type === 'interrupted') ws.close();
  },
});
assert.deepEqual(
  interrupted.map((e) => e.type),
  ['ready', 'interrupted', 'close'],
);
console.log('PASS speech MIME, voice/speed errors, text usage and PCM interruption');

const usage = await settled();
assert.equal(Number(usage.tokens), Number(completed.tokens) + 120 + 8);
assert.equal(usage.reported, completed.reported + 2);
assert.equal(usage.calls, completed.calls + 4);
assert(!('cost' in usage || 'amount' in usage || 'available' in usage));

await checkTickets(baseURL, ai, issued, issuedAt);
const lifecycle = new EventEmitter();
const watching = observe(ai, {
  model: 'interrupt-fixture',
  onEvent(event) {
    if (event.type === 'ready') lifecycle.emit('ready');
  },
});
await Promise.race([once(lifecycle, 'ready'), watching.then(() => assert.fail('closed before ready'))]);
const busyStart = posts;
const busy = await failure(ai.speech.create({ model: 'reader', input: 'busy' }), 'BUSY', 429);
assert.equal(busy.message, '连接繁忙，请稍后再试');
assert.equal(posts, busyStart + 1);
await main.scopes(['text']);
const closed = await watching;
assert.deepEqual(
  closed.map((e) => e.type),
  ['ready', 'error', 'close'],
);
assert(closed[1].type === 'error' && closed[1].message.includes('权限'));
await failure(ai.realtime.connect({ model: 'radio', ...callbacks }), 'SCOPE', 403);
assert.deepEqual(
  [...seen].sort(),
  Object.keys(api.paths)
    .filter((p) => p.startsWith('/v1/'))
    .sort(),
);
globalThis.fetch = http;
console.log(
  'PASS 429 no retry, permission removal, all 10 successful HTTP response shapes compared with OpenAPI',
);
