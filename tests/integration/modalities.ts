import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket from 'ws';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { qwenFileModel, qwenFileProtocol } from '../../packages/contracts/qwen-file.ts';
import { preset } from '../../packages/contracts/index.ts';
import {
  asrModel, asrProtocol, protocols,
  providers,
  kindOf,
  specs,
  type Protocol,
  type Vendor,
} from '../../packages/contracts/catalog.ts';
const root = 'http://127.0.0.1:18787';
const uid = randomUUID().slice(0, 7);
async function call(
  url: string,
  data?: unknown,
  space: 'studio' | 'v1' = 'studio',
  status = 200,
  method = data ? 'POST' : 'GET',
) {
  const r = await fetch(root + '/' + space + '/' + url, {
    method,
    headers: {
      // WebSocket 回合之间不复用 Docker 映射端口上的空闲 HTTP 连接。
      Connection: 'close',
      ...(space === 'studio' ? { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(r.status, status, url + ' ' + r.status);
  if (r.headers.get('content-type')?.startsWith('audio/')) return Buffer.from(await r.arrayBuffer());
  return (await r.json()) as any;
}
async function makeDefault(alias: string) {
  const models: SavedModel[] = (await call('settings')).models;
  const previous = snapshot(models.find((m) => m.alias === alias)!);
  const model = { ...previous.model, primary: true,
    ...(kindOf(previous.model) === 'image' ? { editPrimary: true } : {}) };
  await call('models', { ...previous, model, previous }, 'studio', 200, 'PUT');
}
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
  const omni = protocol === 'Qwen Omni Realtime';
  const cfg = {
    ...enabled,
    primary: protocol !== qwenFileProtocol,
    name: protocol + ' ' + uid,
    alias,
    upstream: protocol === qwenFileProtocol ? qwenFileModel : protocol === asrProtocol ? asrModel : omni ? 'qwen3.5-omni-plus-realtime' : 'sample',
    protocol,
    system: '',
    template: omni
      ? { ...preset(protocol, vendor), route: '/compatible-mode/v1' }
      : preset(protocol, vendor),
    ...(omni ? { voices: ['Liora Mira', 'kept-omni'] } : {}),
    vision: false,
  };
  const connection = protocol.startsWith('Gemini') ? google : other;
  const preview = await call('preview', {
    model: cfg,
    connection: { ...connection, key: undefined },
  });
  assert(!JSON.stringify(preview).includes(connection.key));
  assert(!JSON.stringify(preview).includes('?key='));
  if (omni) {
    assert.equal(preview[0].url, 'ws://mock:9090/api-ws/v1/realtime?model=' + cfg.upstream);
    assert.equal(preview[0].setup.session.voice, 'Liora Mira');
  }
  await call('models', { model: cfg, connection });
  aliases.set(vendor === '自定义' ? protocol : vendor, alias);
  return alias;
}
for (const p of protocols)
  if (kindOf({ protocol: p }) !== 'image' || p === 'Seedream' || p === 'Qwen Image') await add(p);
await call('models/' + aliases.get(qwenFileProtocol), undefined, 'studio', 200, 'DELETE');
const recognition = aliases.get(asrProtocol)!;
assert.equal((await call('models?view=realtime_asr', undefined, 'v1')).operations[0].alias, recognition);
assert(!(await call('models', undefined, 'v1')).catalog.some((m: SavedModel) => m.alias === recognition));
await call('models/' + recognition, undefined, 'studio', 200, 'DELETE');
const form = new FormData();
form.append('file', await (await fetch('http://127.0.0.1:19090/image')).blob(), 'a.png');
const { assetId } = (await (
  await fetch(root + '/v1/assets', {
    method: 'POST',
    body: form,
  })
).json()) as any;
for (const protocol of ['Seedream', 'Qwen Image']) {
  await makeDefault(aliases.get(protocol)!);
  const { jobId } = await call(
    'images/edits',
    {
      prompt: 'sample',
      referenceAssetIds: [assetId],
    },
    'v1',
    202,
  );
  let job;
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    job = await call('jobs/' + jobId, undefined, 'v1');
    if (job.status === 'succeeded') break;
  }
  assert.equal(job.params.model, aliases.get(protocol));
  assert.equal(job.results.length, 1, protocol);
}
console.log('PASS Seedream and Qwen Image inline edits');
const catalog = await call('models', undefined, 'v1');
assert.deepEqual(
  new Set(catalog.catalog.map((m: any) => m.kind)),
  new Set(['image', 'text', 'speech', 'realtime','transcription']),
);
assert(!JSON.stringify(catalog).includes('upstream'));
const speech = 'audio/speech',
  chat = 'chat/completions',
  sessions = 'realtime/sessions';
const textBody = {
  messages: [
    { role: 'system', content: '测试' },
    { role: 'user', content: '问题' },
    { role: 'assistant', content: '回答' },
    { role: 'user', content: '继续' },
  ],
};
for (const vendor of ['火山方舟', '阿里百炼', 'DeepSeek', '智谱 GLM'] as const) {
  const alias = await add('Chat Completions', vendor);
  assert(providers[vendor].chat?.endsWith('/chat/completions'));
  assert.equal((await call(chat, textBody, 'v1')).model, alias);
}
for (const [protocol, alias] of aliases) {
  const spec = specs[protocol as Protocol];
  if (!spec) continue;
  if (spec.kind === 'text') {
    await makeDefault(alias);
    const output = await call(chat, textBody, 'v1');
    assert(output.choices[0].message.content);
    assert.equal(output.model, alias);
  } else if (spec.kind === 'speech') {
    await makeDefault(alias);
    const bytes = await call(speech, { input: '合成' }, 'v1');
    if (['Gemini TTS', 'Qwen TTS'].includes(protocol))
      assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    else assert.equal(bytes.readUInt16BE(), 0xfffb);
    await call(speech, { input: '合成', voice: 'unknown' }, 'v1', 422);
  }
}
await call(chat, { ...textBody, model: aliases.get('Qwen TTS') }, 'studio', 422);
await call(chat, { ...textBody, model: aliases.get('Responses') }, 'v1', 400);
{
  const alias = 'qwen-tts-' + uid;
  const model = {
    ...enabled,
    primary: true,
    name: '百炼旧配置 ' + uid,
    alias,
    upstream: 'qwen-audio-3.1-tts-plus',
    protocol: 'Qwen TTS',
    system: '',
    vision: false,
    voices: ['longanlingxin_v3.1', 'kept-custom'],
    template: { ...preset('Qwen TTS'), route: '/compatible-mode/v1' },
  };
  const [plan] = await call('preview', { model, connection: other });
  assert.equal(plan.url, other.base + '/api/v1/services/audio/tts/SpeechSynthesizer');
  assert.equal(plan.body.input.voice, model.voices[0]);
  await call('models', { model, connection: other });
  for (const space of ['studio', 'v1'] as const) {
    const row = (await call('models', undefined, space)).catalog.find(
      (m: any) => m.alias === alias,
    );
    assert.deepEqual(row.voices, [
      ...model.voices,
      'xunanchuan_v3.1',
      'longanhuan_v3.1',
      'longanfengyue_v3.1',
    ]);
    assert(!('upstream' in row) && !('base' in row));
    if (space === 'studio') assert.equal(row.voiceLabels[2], '许南川');
    else assert(!('voiceLabels' in row));
    // Successful Studio syntheses belong to the browser history fixture.
    if (space === 'v1') {
      for (const voice of [undefined, 'xunanchuan_v3.1', 'kept-custom']) {
        const bytes = await call(speech, { voice, input: '测试' }, space);
        assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
      }
    }
    for (const voice of ['Cherry', 'yuxiaoyun_v3.1', '龙安灵心', 'unknown']) {
      const rejected = await call(speech, {
        ...(space === 'studio' ? { model: alias } : {}), voice, input: '测试',
      }, space, 422);
      assert.equal(rejected.code, 'VOICE');
    }
  }
  assert.deepEqual(
    (await call('settings')).models.find((m: any) => m.alias === alias).voices,
    model.voices,
  );
  console.log(
    'PASS Qwen workspace and local API matching voices, legacy route, custom ID and wrong-model rejection',
  );
}
await call(
  speech,
  {
    input: 'test',
    url: 'http://mock:9090',
  },
  'v1',
  400,
);
console.log('PASS text, speech, vendor routes, strict parameters');
const connect = (ticket: string, origin?: string, headers?: Record<string, string>) =>
  new WebSocket(root.replace('http:', 'ws:') + '/v1/realtime', ['gateway.v1', 'ticket.' + ticket], {
    origin,
    headers,
  });
async function refused(ticket: string, origin?: string, headers?: Record<string, string>) {
  const socket = connect(ticket, origin, headers);
  socket.on('error', () => {});
  const [, res] = await once(socket, 'unexpected-response');
  assert.equal(res.statusCode, 403);
  res.resume();
  socket.terminate();
}
await refused('0'.repeat(64));
{
  const model = aliases.get('Qwen Omni Realtime')!;
  for (const space of ['studio', 'v1'] as const) {
    const row = (await call('models', undefined, space)).catalog.find(
      (m: any) => m.alias === model,
    );
    assert.equal(row.voices.length, 57);
    assert.deepEqual(row.voices.slice(0, 3), ['Liora Mira', 'kept-omni', 'Tina']);
    assert(row.voices.includes('Theo Calm') && row.voices.includes('Ethan'));
    assert(!row.voices.includes('longanlingxin') && !('base' in row) && !('upstream' in row));
    if (space === 'studio') assert.equal(row.voiceLabels[0], '清欢');
    else assert(!('voiceLabels' in row));
    const body = space === 'studio' ? { model } : {};
    for (const voice of ['longanlingxin', 'Cherry', '清欢', 'unknown']) {
      const rejected = await call(sessions, { ...body, voice }, space, 422);
      assert.equal(rejected.code, 'VOICE');
      assert(!('ticket' in rejected));
    }
    await call(sessions, { ...body, voice: 'Liora  Mira' }, space, 400);
    await call(sessions, { ...body, voice: 'kept-omni' }, space, 201);
  }
  assert.deepEqual((await call('settings')).models.find((m: any) => m.alias === model).voices, [
    'Liora Mira',
    'kept-omni',
  ]);
  console.log(
    'PASS Omni voice lists, preserved default and custom ID, incompatible voices denied before tickets',
  );
}
const sameOriginOnly = await call(sessions, { model: aliases.get('Gemini Live') }, 'studio', 201);
await refused(sameOriginOnly.ticket);
await refused(sameOriginOnly.ticket, root, { Authorization: 'Bearer obsolete' });
await refused(sameOriginOnly.ticket, root, { 'Sec-Fetch-Site': 'cross-site' });
await refused(sameOriginOnly.ticket, 'http://127.0.0.1:5173');
for (const [p, model] of aliases)
  if (specs[p as Protocol]?.kind === 'realtime') {
    const voice = p === 'Qwen Omni Realtime' ? 'Theo Calm' : undefined;
    await makeDefault(model);
    const session = await call(sessions, { voice }, 'v1', 201);
    await refused(session.ticket, 'http://127.0.0.1:5173');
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
const previousTicket = await call(sessions, {}, 'v1', 201);
const beforeSwitch = await call('usage', undefined, 'v1');
await makeDefault(aliases.get('Gemini Live')!);
const stale = connect(previousTicket.ticket);
const staleClose = once(stale, 'close', { signal: AbortSignal.timeout(6500) });
const [rejected] = await once(stale, 'message', { signal: AbortSignal.timeout(6500) });
assert.equal(JSON.parse(rejected.toString()).type, 'error');
assert.equal((await staleClose)[0], 1011);
assert.equal((await call('usage', undefined, 'v1')).calls, beforeSwitch.calls);
console.log('PASS changing realtime default invalidates an unused ticket before billing');
const watching = await call(sessions, {}, 'v1', 201);
const live = connect(watching.ticket);
const [ready] = await once(live, 'message');
assert.equal(JSON.parse(ready.toString()).type, 'ready');
const ended = once(live, 'close');
const deadline = setTimeout(() => live.terminate(), 6500);
const deleted = await fetch(root + '/studio/models/' + aliases.get('Gemini Live'), {
  method: 'DELETE',
  headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1', Connection: 'close' },
});
assert.equal(deleted.status, 200);
const [code] = await ended;
clearTimeout(deadline);
assert.equal(code, 1011);
console.log('PASS model removal terminates active socket');
await call(sessions, {}, 'v1', 422);
await call(chat, textBody, 'v1');
console.log('PASS other models remain available');
