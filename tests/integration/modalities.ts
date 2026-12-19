import { gateway } from '../../apps/web/public/gateway.ts';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket from 'ws';
import { preset } from '../../packages/contracts/index.ts';
import {
  protocols,
  providers,
  kindOf,
  specs,
  type Protocol,
  type Vendor,
} from '../../packages/contracts/catalog.ts';
const root = 'http://127.0.0.1:18787';
const uid = randomUUID().slice(0, 7);
async function call(url: string, data?: unknown, token?: string, status = 200) {
  const r = await fetch(root + (token ? '/v1/' : '/studio/') + url, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(token
        ? { Authorization: 'Bearer ' + token }
        : { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' }),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(r.status, status, url + ' ' + r.status);
  if (r.headers.get('content-type')?.startsWith('audio/')) return Buffer.from(await r.arrayBuffer());
  return (await r.json()) as any;
}
const { secret } = await call('tokens', {
  name: '多模态 ' + uid,
  scopes: ['image', 'speech', 'text', 'realtime'],
});
const { secret: legacy } = await call('tokens', { name: '旧版 ' + uid });
const aliases = new Map<string, string>();
const enabled = { enabled: true, primary: false };
let index = 0;
const google = {
  name: 'Gemini ' + uid,
  ...enabled,
  base: 'http://mock:9090',
  auth: 'x-goog-api-key',
  timeout: 25,
  parallel: 2,
  key: randomUUID(),
};
const other = {
  name: 'API ' + uid,
  ...enabled,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 25,
  parallel: 3,
  key: randomUUID(),
};
async function add(protocol: Protocol, vendor: Vendor = '自定义') {
  const alias = 'mm-' + uid + '-' + index++;
  const cfg = {
    ...enabled,
    name: protocol + ' ' + uid,
    alias,
    upstream: 'sample',
    protocol,
    system: '',
    template: preset(protocol, vendor),
    vision: false,
  };
  const connection = protocol.startsWith('Gemini') ? google : other;
  const preview = await call('preview', { model: cfg, connection: { ...connection, key: undefined } });
  assert(!JSON.stringify(preview).includes(connection.key));
  assert(!JSON.stringify(preview).includes('?key='));
  await call('models', { model: cfg, connection });
  aliases.set(vendor === '自定义' ? protocol : vendor, alias);
  return alias;
}
for (const p of protocols)
  if (kindOf({ protocol: p }) !== 'image' || p === 'Seedream' || p === 'Qwen Image') await add(p);
const form = new FormData();
form.append('file', await (await fetch('http://127.0.0.1:19090/image')).blob(), 'a.png');
const { assetId } = (await (
  await fetch(root + '/v1/assets', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret },
    body: form,
  })
).json()) as any;
for (const protocol of ['Seedream', 'Qwen Image']) {
  const { jobId } = await call(
    'images/generations',
    { model: aliases.get(protocol), prompt: 'sample', referenceAssetIds: [assetId] },
    secret,
    202,
  );
  let job;
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    job = await call('jobs/' + jobId, undefined, secret);
    if (job.status === 'succeeded') break;
  }
  assert.equal(job.results.length, 1, protocol);
}
console.log('PASS Seedream and Qwen Image inline edits');
const catalog = await call('models', undefined, secret);
const old = await call('models', undefined, legacy);
assert(old.catalog.every((x: any) => x.kind === 'image'));
assert(!JSON.stringify(catalog).includes('upstream'));
const speech = 'audio/speech',
  chat = 'chat/completions',
  sessions = 'realtime/sessions';
const genText = (model: string) => ({
  model,
  messages: [
    { role: 'system', content: '测试' },
    { role: 'user', content: '问题' },
    { role: 'assistant', content: '回答' },
    { role: 'user', content: '继续' },
  ],
});
for (const vendor of ['火山方舟', '阿里百炼', 'DeepSeek', '智谱 GLM'] as const) {
  const alias = await add('Chat Completions', vendor);
  assert(providers[vendor].chat?.endsWith('/chat/completions'));
  assert((await call(chat, genText(alias), secret)).choices[0].message.content);
}
for (const [protocol, alias] of aliases) {
  const spec = specs[protocol as Protocol];
  if (!spec) continue;
  if (spec.kind === 'text') {
    const output = await call(chat, genText(alias), secret);
    assert(output.choices[0].message.content);
    assert.equal(output.model, alias);
  } else if (spec.kind === 'speech') {
    const bytes = await call(speech, { model: alias, input: '合成' }, secret);
    if (['Gemini TTS', 'Qwen TTS'].includes(protocol))
      assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    else assert.equal(bytes.readUInt16BE(), 0xfffb);
    await call(speech, { model: alias, input: '合成', voice: 'unknown' }, secret, 422);
  }
}
await call(chat, genText(aliases.get('Qwen TTS')!), secret, 422);
await call(
  speech,
  { model: aliases.get('OpenAI Speech'), input: 'test', url: 'http://mock:9090' },
  secret,
  400,
);
for (const path of [chat, speech, sessions]) await call(path, {}, legacy, 403);
console.log('PASS text, speech, vendor routes, legacy scope isolation, strict parameters');
const connect = (ticket: string) =>
  new WebSocket(root.replace('http:', 'ws:') + '/v1/realtime', ['gateway.v1', 'ticket.' + ticket]);
async function refused(ticket: string) {
  const socket = connect(ticket);
  socket.on('error', () => {});
  const [, res] = await once(socket, 'unexpected-response');
  assert.equal(res.statusCode, 403);
  res.resume();
  socket.terminate();
}
await refused('0'.repeat(64));
for (const [p, model] of aliases)
  if (specs[p as Protocol]?.kind === 'realtime') {
    const session = await call(sessions, { model }, secret, 201);
    const socket = connect(session.ticket);
    const timer = setTimeout(() => socket.terminate(), 8000);
    let turns = 0,
      bytes = 0,
      text = '';
    socket.on('message', (data, binary) => {
      if (binary) {
        bytes += (data as Buffer).length;
        return;
      }
      const msg = JSON.parse(data.toString());
      if (msg.type === 'error') throw new Error(p + msg.message);
      if (msg.type === 'transcript') text += msg.data;
      if (msg.type === 'done') turns++;
      if (msg.type === 'ready' || (msg.type === 'done' && turns === 1)) {
        socket.send(JSON.stringify({ type: 'start' }));
        socket.send(Buffer.alloc(session.inputRate));
        socket.send(JSON.stringify({ type: 'commit' }));
      }
      if (turns === 2) socket.close();
    });
    await once(socket, 'close');
    clearTimeout(timer);
    assert.equal(turns, 2, p);
    assert.equal(bytes, 12800);
    assert.match(text, /live OK/);
    await refused(session.ticket);
    console.log('PASS ' + p + ' two bidirectional turns and ticket replay rejection');
  }
const client = gateway(secret, root);
assert(await client.text(aliases.get('Gemini Text')!, 'test'));
assert.equal((await client.speech(aliases.get('Qwen TTS')!, 'test')).mime, 'audio/wav');
let received = 0;
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('client timeout')), 6500);
  client
    .live(
      aliases.get('Qwen Omni Realtime')!,
      (e, ws) => {
        if (e.type === 'ready') {
          ws.send('{"type":"start"}');
          ws.send(new Uint8Array(16000));
          ws.send('{"type":"commit"}');
        } else if (e.type === 'done') {
          ws.close();
          clearTimeout(timer);
          resolve();
        } else if (e.type === 'error') reject(new Error(e.message));
      },
      (bytes) => (received += bytes.byteLength),
    )
    .catch(reject);
});
assert.equal(received, 6400);
console.log('PASS standalone unified client');
const current = await call('settings');
const token = current.tokens.find((x: any) => x.name === '多模态 ' + uid);
const watching = await call(sessions, { model: aliases.get('Gemini Live') }, secret, 201);
const live = connect(watching.ticket);
const [ready] = await once(live, 'message');
assert.equal(JSON.parse(ready.toString()).type, 'ready');
const ended = once(live, 'close');
const deadline = setTimeout(() => live.terminate(), 6500);
await call('tokens', { id: token.id, scopes: ['text'] });
const [code] = await ended;
clearTimeout(deadline);
assert.equal(code, 1011);
console.log('PASS permission removal terminates active socket');
await call(sessions, { model: aliases.get('Gemini Live') }, secret, 403);
await call(chat, genText(aliases.get('Responses')!), secret);
console.log('PASS project scopes update');
