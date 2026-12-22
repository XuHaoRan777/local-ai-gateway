import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { request as http } from 'node:http';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { createGateway } from '../../packages/sdk/index.ts';
import { preset } from '../../packages/contracts/index.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { api, matches } from '../unit/public-contract.ts';
import { consumer } from '../sdk-consumer.ts';
import { disconnectedRequest, holdCalls, replaceQaOriginal, sql } from './legacy-fixture.ts';
import {
  baseURL,
  chat,
  mock,
  key,
  marked,
  request,
  stats,
  usage,
  standard,
  studio,
  verifiedView,
} from './public-helpers.ts';

const sdk = createGateway(baseURL);
const alias = 'vision-qa';
const exact = 'gpt-6.3-astra';
const view = '/v1/models?view=multimodal';
const asset = (assetId: string) => ({ type: 'image_asset' as const, assetId });
const text = (text: string) => ({ type: 'text' as const, text });
const body = (id: string, label = 'vision-private') => ({
  messages: [{ role: 'user' as const, content: [asset(id), text(label)] }],
});
async function catalog() {
  const result = (await sdk.multimodal()).data;
  assert(matches(api.components.schemas.MultimodalCatalog, result));
  assert.deepEqual(result, await request(view));
  assert(!JSON.stringify(result).includes(exact));
  return result;
}
const sample = async () => (await catalog()).verification.find((s) => s.operation === 'vision');
const wire = async () => (await fetch(mock + '/vision-body')).json();

export async function configure(change: object = {}, connection: object = {}) {
  const { models } = await studio('settings', undefined, 'GET');
  const previous = snapshot(models.find((m: SavedModel) => m.alias === alias));
  await studio(
    'models',
    {
      previous,
      model: { ...previous.model, ...change },
      connection: { ...previous.connection, ...connection },
    },
    'PUT',
  );
}

async function unchanged(run: () => Promise<void>) {
  const state = async () => [
    await stats(),
    await usage(),
    await sample(),
    await verifiedView(),
    sql('select count(*) from calls'),
  ];
  const before = await state();
  await run();
  assert.deepEqual(await state(), before);
}

// Node fetch rewrites Host and coalesces repeated headers. Exercise the original wire values.
export async function rejectChat(
  input: object,
  headers: Record<string, string | string[]>,
  status: number,
  path = chat,
) {
  const encoded = input instanceof FormData ? new Response(input) : undefined;
  const req = http(baseURL + path, {
    method: 'POST',
    headers: {
      'Content-Type': encoded?.headers.get('content-type') ?? 'application/json',
      'X-Verify-Capability': '1',
      ...headers,
    },
  });
  const result = once(req, 'response');
  req.end(encoded ? Buffer.from(await encoded.arrayBuffer()) : JSON.stringify(input));
  const [res] = await result;
  let data = '';
  for await (const chunk of res) data += chunk;
  assert.equal(res.statusCode, status);
  const err = JSON.parse(data);
  assert.equal(err.requestId, res.headers['x-request-id']);
  assert.equal(
    err.code,
    ({ 400: 'INVALID', 403: 'FORBIDDEN', 404: 'NOT_FOUND' } as Record<number, string>)[status],
  );
  for (const value of [
    key,
    'vision-private',
    'data:image/',
    ...(JSON.stringify(input).match(/[a-f0-9-]{36}/gi) ?? []),
  ])
    assert(!data.includes(value));
}

export async function guardCases(input: object, path = chat) {
  for (const headers of [
    { Authorization: 'old-token' },
    { Origin: 'http://127.0.0.1:19090' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { Host: 'invalid.test' },
  ] as Record<string, string>[])
    await rejectChat(input, headers, 403, path);
  for (const value of ['0', ['1', '1']])
    await rejectChat(input, { 'X-Verify-Capability': value }, 400, path);
}

export async function upload(bytes: Buffer) {
  return (await sdk.upload(new File([new Uint8Array(bytes)], 'private.png'))).data.assetId;
}
async function invalidAssets(id: string, bytes: Buffer) {
  const other = await upload(bytes);
  const missing = randomUUID();
  sql(
    `insert into assets(id,owner,path,mime,bytes) values ('${missing}','local','original/${missing}','image/png',10)`,
  );
  const mixed = (other: string) => ({
    messages: [{ role: 'user', content: [asset(id), text('vision-private'), asset(other)] }],
  });
  const studioHeaders = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
  await unchanged(async () => {
    await guardCases(body(id));
    await rejectChat({ ...body(id), model: alias }, studioHeaders, 400, '/studio/chat/completions');
    for (const field of [{ model: alias }, { owner: 'studio' }, { stream: true }])
      await rejectChat({ ...body(id), ...field }, studioHeaders, 400);
    for (const change of ["owner='studio'", "owner='legacy'", "owner='local',hidden=true"]) {
      sql(`update assets set ${change} where id='${other}'`);
      await rejectChat(mixed(other), studioHeaders, 404);
    }
    await rejectChat(mixed(randomUUID()), studioHeaders, 404);
    sql(`delete from assets where id='${other}'`);
    await rejectChat(mixed(other), studioHeaders, 404);
    assert.equal((await marked(chat, mixed(missing), 410)).code, 'MISSING');
    await marked(chat, { messages: Array(5).fill(body(id).messages[0]) }, 400);
    const damaged = await upload(bytes);
    sql(`update assets set mime='image/jpeg' where id='${damaged}'`);
    await marked(chat, mixed(damaged), 400);
    sql(`update assets set mime='image/png' where id='${damaged}'`);
    const jpeg = await sharp(bytes).jpeg().toBuffer();
    const jpegId = await upload(jpeg);
    jpeg[jpeg.length - 1] = 0x26;
    replaceQaOriginal(jpegId, jpeg);
    await marked(chat, mixed(jpegId), 400);
    const tooWide = await sharp({
      create: { width: 8001, height: 4000, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const animated = await sharp(randomBytes(48), {
      raw: { width: 2, height: 8, channels: 3, pageHeight: 4 },
    })
      .webp()
      .toBuffer();
    const badCrc = Buffer.from(bytes);
    badCrc[badCrc.length - 1] ^= 255;
    for (const data of [
      badCrc,
      Buffer.alloc(bytes.length),
      bytes.subarray(0, -8),
      tooWide,
      animated,
      Buffer.alloc(12582913),
    ]) {
      replaceQaOriginal(damaged, data);
      if (data === animated) sql(`update assets set mime='image/webp' where id='${damaged}'`);
      await marked(chat, mixed(damaged), 400);
    }
    const large = await upload(
      await sharp(randomBytes(1600 * 1500 * 3), { raw: { width: 1600, height: 1500, channels: 3 } })
        .png()
        .toBuffer(),
    );
    await marked(
      chat,
      {
        messages: [
          {
            role: 'user',
            content: [asset(large), asset(large.toUpperCase()), asset(large), asset(large)],
          },
        ],
      },
      400,
    );
  });
}

export async function waitUntil(check: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await wait(25);
  }
  assert.fail('condition timed out');
}

export async function beforeAcceptance(input: object, path = chat, headers = {}) {
  const id = randomUUID();
  const encoded = input instanceof FormData ? new Response(input) : undefined;
  const payload = encoded ? Buffer.from(await encoded.arrayBuffer()) : JSON.stringify(input);
  const lock = holdCalls();
  const closed = once(lock, 'close');
  let admission = '';
  try {
    await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const req = http(baseURL + path, {
      method: 'POST',
      agent: false,
      headers: {
        ...headers,
        'Content-Type': encoded?.headers.get('content-type') ?? 'application/json',
        ...(!path.startsWith('/v1/voice-designs') && { 'X-Verify-Capability': '1' }),
        'X-QA-Disconnect': id,
      },
    });
    const response = once(req, 'response');
    response.catch(() => {});
    req.end(payload);
    try {
      await waitUntil(async () => {
        admission = sql(
          "select concat(pid,':',extract(epoch from xact_start)) from pg_stat_activity " +
          "where (query like 'insert into calls%' or query like 'lock table calls%') and wait_event_type='Lock'",
        );
        return !!admission;
      });
      assert.match(admission, /^\d+:\d+\.\d+$/);
    } finally {
      req.destroy(new Error('qa disconnect'));
    }
    await assert.rejects(response, /qa disconnect/);
    // 客户端取消不代表网关已收到断连。确认网关侧的 close 之后才放行受理事务。
    await waitUntil(async () => disconnectedRequest() === id);
  } finally {
    lock.stdin.end('rollback;\n');
    await closed;
  }
  // 放锁后等原事务结束，不能把尚未执行 INSERT 的项目事务当成已经回滚。
  await waitUntil(async () =>
    sql("select count(*) from pg_stat_activity where concat(pid,':',extract(epoch from xact_start))='" +
      admission + "'") === '0',
  );
}

async function failures(id: string) {
  await unchanged(() => beforeAcceptance(body(id)));
  for (const [label, code, known] of [
    ['vision-reject', 'REJECTED', true],
    ['vision-empty', 'FORMAT', true],
    ['vision-malformed', 'FORMAT', false],
    ['vision-disconnect', 'TRANSPORT', false],
    ['vision-timeout', 'TRANSPORT', false],
  ] as const) {
    const before = await usage();
    const sent = (await stats())[chat];
    const error = await marked(chat, body(id, label), 502);
    assert.equal(error.code, code);
    assert.match(error.requestId, /^[a-f0-9-]{36}$/);
    assert.equal((await stats())[chat], sent + 1);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + 1);
    assert.equal(Number(after.tokens) - Number(before.tokens), known ? 13 : 0);
    const row = JSON.parse(
      sql(`select row_to_json(calls) from calls where request='${error.requestId}'`),
    );
    assert.deepEqual(row.units, known ? { input: 13, output: 0, total: 13 } : {});
    assert.equal(row.code, code);
    const s = await sample();
    assert(s?.status === 'failed' && s.code === code);
    for (const value of [label, id, key, 'base64'])
      assert(!JSON.stringify([row, s, error]).includes(value));
  }
  const prior = await sample();
  const start = await usage();
  const sent = (await stats())[chat];
  const controller = new AbortController();
  const pending = sdk.chat(body(id, 'vision-delay'), { signal: controller.signal, verify: true });
  await waitUntil(async () => (await stats())[chat] === sent + 1);
  controller.abort();
  await assert.rejects(pending, { kind: 'cancelled' });
  await waitUntil(async () => !(await usage()).active);
  const end = await usage();
  assert.equal(end.calls, start.calls + 1);
  assert.equal(end.success, start.success + 1);
  assert.equal(Number(end.tokens) - Number(start.tokens), 13);
  assert.equal((await stats())[chat], sent + 1);
  assert.deepEqual(await sample(), prior);
  const pendingOlder = marked(chat, body(id, 'vision-delay'));
  await waitUntil(async () => (await stats())[chat] === sent + 2);
  await marked(chat, body(id, 'vision-empty'), 502);
  const newer = await sample();
  await pendingOlder;
  assert.deepEqual(await sample(), newer);
}

async function examples(red: Buffer, blue: Buffer) {
  const { cwd, dispose } = consumer();
  try {
    writeFileSync(join(cwd, 'red.png'), red);
    writeFileSync(join(cwd, 'blue.png'), blue);
    for (const name of ['direct', 'sdk']) {
      const files = name === 'direct' ? ['red.png', 'blue.png'] : ['blue.png', 'red.png'];
      const start = (await stats())[chat];
      const output = execFileSync(
        process.execPath,
        ['examples/' + name + '.ts', baseURL, 'vision', ...files],
        { cwd, encoding: 'utf8', timeout: 35000 },
      );
      assert.deepEqual(output.trim().split(/\r?\n/), ['image reply', 'image reply']);
      assert.equal((await stats())[chat], start + 2);
      const { messages } = await wire();
      assert.equal(messages.length, 3);
      assert.equal(messages[1].content, 'image reply');
      assert.equal(
        messages[0].content[0].image_url.url,
        'data:image/png;base64,' + (name === 'direct' ? red : blue).toString('base64'),
      );
    }
  } finally {
    dispose();
  }
}

export async function checkVision(generated: string) {
  const png = (background: string) =>
    sharp({ create: { width: 24, height: 18, channels: 3, background } })
      .png()
      .toBuffer();
  const red = await png('red'),
    blue = await png('blue');
  const first = await upload(red),
    second = await upload(blue);
  const original = Buffer.from((await sdk.content(generated)).data);
  const config = {
    name: alias,
    alias,
    protocol: 'Chat Completions',
    template: preset('Chat Completions'),
    primary: true,
    enabled: true,
    upstream: exact,
    vision: true,
    system: 'private-system',
  };
  await studio('models', { model: config, connection: { ...standard, timeout: 1 } });
  const op = async () => (await catalog()).operations.find((o) => o.operation === 'vision')!;
  const initial = await op();
  assert(initial.status === 'callable' && initial.operation === 'vision');
  assert.equal(initial.providerSupport, true);
  assert.equal(initial.limits.maxImages, 4);
  assert(initial.limits.responseFormats.includes('text'));
  assert.equal((await sample())?.status, 'unverified');
  assert.deepEqual(await request(view + '&view=multimodal'), await request('/v1/models'));
  assert.deepEqual(
    await studio('models?view=multimodal', undefined, 'GET'),
    await studio('models', undefined, 'GET'),
  );
  await invalidAssets(first, red);
  await configure({ enabled: false }, { enabled: false });
  await unchanged(async () => {
    assert.equal((await op()).status, 'disabled');
    await marked(chat, body(first), 422);
  });
  await configure({ enabled: true }, { enabled: true });
  sql("update models set cfg=jsonb_set(cfg,'{primary}','true') where alias='other-writer'");
  try {
    await unchanged(async () => {
      assert.equal((await op()).status, 'unsupported');
      await marked(chat, body(first), 422);
    });
  } finally {
    sql("update models set cfg=jsonb_set(cfg,'{primary}','false') where alias='other-writer'");
  }
  for (const mime of ['jpeg', 'webp'] as const) {
    const bytes = await sharp(red).toFormat(mime).toBuffer();
    await request(chat, body(await upload(bytes)));
    assert.equal(
      (await wire()).messages[0].content[0].image_url.url,
      'data:image/' + mime + ';base64,' + bytes.toString('base64'),
    );
  }
  const legacy = await verifiedView();
  assert.equal(legacy.operations.find((o) => o.operation === 'vision')?.adapted, false);
  const markedText = await marked(chat, {
    messages: [{ role: 'user', content: [text('a'), text('b')] }],
  });
  assert.equal(markedText.model, alias);
  assert.equal((await wire()).messages[0].content, 'ab');
  assert.deepEqual(
    (await verifiedView()).verification.find((s) => s.operation === 'chat')?.conditions,
    {},
  );
  assert.deepEqual((await catalog()).verification.find((s) => s.operation === 'chat')?.conditions, {
    format: 'text',
  });
  for (const protocol of ['Chat Completions', 'Responses'] as const) {
    if (protocol === 'Responses') await configure({ protocol, template: preset(protocol) });
    const responses = protocol === 'Responses';
    const route = responses ? '/v1/responses' : chat;
    const before = await verifiedView();
    const count = (await stats())[route] ?? 0;
    const start = await usage();
    const input = {
      messages: [
        { role: 'system', content: 'own' },
        { role: 'user', content: [asset(first.toUpperCase()), text('between'), asset(second)] },
        { role: 'assistant', content: 'first reply' },
        { role: 'user', content: [text('again'), asset(first), asset(generated)] },
        { role: 'user', content: 'last' },
      ],
    };
    const result = await marked(chat, input);
    const [measured] = (await studio('billing?view=metrics&projectId=local', undefined, 'GET')).logs;
    assert.equal(measured.purpose, 'vision');
    assert.equal(measured.metrics.inputImages, 4);
    assert.notEqual(measured.metrics.firstTextMs, null);
    assert.equal(result.choices[0].message.content, 'image reply');
    assert.equal((await stats())[route], count + 1);
    assert.equal((await usage()).calls, start.calls + 1);
    assert.equal(Number((await usage()).tokens) - Number(start.tokens), 13);
    const img = (bytes: Buffer) => {
      const url = 'data:image/png;base64,' + bytes.toString('base64');
      return responses
        ? { type: 'input_image', image_url: url }
        : { type: 'image_url', image_url: { url } };
    };
    const txt = (text: string) => ({ type: responses ? 'input_text' : 'text', text });
    const messages = [
      { role: 'user', content: [img(red), txt('between'), img(blue)] },
      { role: 'assistant', content: 'first reply' },
      { role: 'user', content: [txt('again'), img(red), img(original)] },
      { role: 'user', content: 'last' },
    ];
    assert.deepEqual(
      await wire(),
      responses
        ? { model: exact, store: false, instructions: 'own', input: messages }
        : { model: exact, messages: [input.messages[0], ...messages] },
    );
    assert.deepEqual(await verifiedView(), before);
    const s = await sample();
    assert.equal(s?.status, 'verified');
    assert.deepEqual(s?.conditions, { format: 'text', imageCount: 4 });
    await request(chat, body(first));
    assert.deepEqual(await sample(), s);
    if (!responses) {
      await examples(red, blue);
      const noisy = await upload(
        await sharp(randomBytes(128 * 128 * 3), {
          raw: { width: 128, height: 128, channels: 3 },
        })
          .png()
          .toBuffer(),
      );
      await failures(noisy);
    } else {
      for (const label of ['vision-failed', 'vision-cancelled', 'vision-error']) {
        const count = (await stats())[route];
        const error = await marked(chat, body(first, label), 502);
        assert.equal(error.code, 'FORMAT');
        assert.match(error.requestId, /^[a-f0-9-]{36}$/);
        const row = JSON.parse(
          sql(`select row_to_json(calls) from calls where request='${error.requestId}'`),
        );
        assert.deepEqual(row.units, { input: 13, output: 0, total: 13 });
        assert.equal(row.status, 'failed');
        const result = await sample();
        assert(result?.status === 'failed' && result.code === 'FORMAT');
        assert.equal((await stats())[route], count + 1);
        assert(!JSON.stringify([error, row, result]).includes('private-partial'));
      }
    }
  }
  await configure({ vision: false });
  assert.equal((await op()).providerSupport, true);
  await marked(chat, { messages: [{ role: 'user', content: [text('a'), text('b')] }] });
  for (const change of [
    { vision: false },
    { vision: true, upstream: exact + '-other' },
    { upstream: exact, protocol: 'Gemini Text', template: preset('Gemini Text') },
    { primary: false },
  ]) {
    await configure(change);
    await unchanged(async () => {
      assert.notEqual((await op()).status, 'callable');
      await marked(chat, body(first), 422);
    });
  }
  await configure(config);
  assert.equal((await sample())?.status, 'stale');
  assert(!(await stats()).leaked);
  console.log(
    'PASS vision: original bytes and order, old views, SDK and HTTP, assets, guards, cancellation, failures and usage',
  );
}
