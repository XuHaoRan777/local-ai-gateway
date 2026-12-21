import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { chromium } from 'playwright-core';
import { preset } from '../../packages/contracts/index.ts';
import { createGateway, type DetectionResult } from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, matches } from '../unit/public-contract.ts';
import { holdCalls, sql, replaceQaOriginal } from './legacy-fixture.ts';
import {
  beforeAcceptance,
  configure,
  guardCases,
  rejectChat,
  upload,
  waitUntil,
} from './vision.ts';
import { staleTarget } from './chat-stream.ts';
import {
  baseURL,
  key,
  marked,
  chat,
  mock,
  request,
  stats,
  usage,
  example,
} from './public-helpers.ts';

const sdk = createGateway(baseURL);
const path = '/v1/images/detections';
const view = '/v1/models?view=detection';
const catalog = async () => {
  const result = (await sdk.detection()).data;
  assert(matches(api.components.schemas.DetectionCatalog, result));
  assert.deepEqual(result, await request(view));
  return result;
};
const sample = async () =>
  (await catalog()).verification.find((v) => v.operation === 'image_detect');
const body = (assetId: string, target = 'vision-private') => ({
  assetId,
  source: 'vision_estimate' as const,
  mode: 'target' as const,
  target,
  keypoints: ['中心', '鼻尖'],
});
const state = async () => [
  await stats(),
  await usage(),
  await sample(),
  sql('select (select count(*) from jobs),(select count(*) from calls)'),
];
async function unchanged(run: () => Promise<void>) {
  const before = await state();
  await run();
  assert.deepEqual(await state(), before);
}

async function cleanupRace(assetId: string) {
  const lock = holdCalls();
  const closed = once(lock, 'close');
  try {
    await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const pending = marked(path, body(assetId), 404);
    await waitUntil(
      async () =>
        sql(
          "select count(*) from pg_stat_activity where query like 'insert into calls%' and wait_event_type='Lock'",
        ) === '1',
    );
    lock.stdin.end(`delete from assets where id='${assetId}'; commit;\n`);
    await closed;
    assert.equal((await pending).code, 'NOT_FOUND');
  } finally {
    if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    await closed;
  }
}

async function preflight(id: string, bytes: Buffer) {
  const good = body(id);
  const other = await upload(bytes);
  const damaged = await upload(bytes);
  const missing = randomUUID();
  sql(
    `insert into assets(id,owner,path,mime,bytes) values ('${missing}','local','original/${missing}','image/png',5)`,
  );
  await unchanged(async () => {
    await guardCases(good, path);
    for (const invalid of [
      { owner: 'studio' },
      { project: 'legacy' },
      { model: 'vision-qa' },
      { url: 'https://example.org' },
      { assetId: 'data:image/png;base64,AAAA' },
      { assetId: '../private' },
      { assetId: 'https://example.org' },
      { keypoints: [] },
      { keypoints: [' '] },
      { keypoints: ['a', 'a'] },
      { keypoints: ['a'.repeat(65)] },
      { keypoints: ['🌍'.repeat(33)] },
      { target: '🌍'.repeat(129) },
      { keypoints: Array.from({ length: 33 }, (_, i) => String(i)) },
      { target: 'a'.repeat(257) },
      { target: ' ' },
      { target: undefined },
      { mode: 'subject' },
      { mode: 'wrong' },
      { source: 'wrong' },
      { crop: { x: 1, y: 2, width: 320, height: 10 } },
      { crop: { x: 1.2, y: 0, width: 1, height: 2 } },
    ])
      await rejectChat(
        { ...good, ...invalid },
        { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
        400,
        path,
      );
    await marked(path, { ...good, source: 'detector' }, 422);
    for (const change of ["owner='studio'", "owner='legacy'", "owner='local',hidden=true"]) {
      sql(`update assets set ${change} where id='${other}'`);
      await rejectChat(body(other), { 'X-Studio': '1' }, 404, path);
    }
    sql(`delete from assets where id='${other}'`);
    for (const asset of [other, randomUUID()]) await marked(path, body(asset), 404);
    assert.equal((await marked(path, body(missing), 410)).code, 'MISSING');
    const animated = await sharp(randomBytes(48), {
      raw: { width: 2, height: 8, channels: 3, pageHeight: 4 },
    })
      .webp()
      .toBuffer();
    const large = await sharp({
      create: { width: 8001, height: 4000, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    for (const data of [Buffer.from('broken'), large, Buffer.alloc(12582913), animated]) {
      replaceQaOriginal(damaged, data);
      if (data === animated) sql(`update assets set mime='image/webp' where id='${damaged}'`);
      await marked(path, body(damaged), 400);
    }
    await beforeAcceptance(good, path);
    await cleanupRace(await upload(bytes));
    await staleTarget(
      "update models set cfg=jsonb_set(cfg,'{system}','\"new\"') where alias='vision-qa'",
      good,
      path,
    );
    await staleTarget(
      "update connections set secret=null where id=(select cid from models where alias='vision-qa')",
      good,
      path,
    );
  });
  await configure({ system: 'detect setup' }, { key });
  for (const [change, status] of [
    [{ vision: false }, 'unsupported'],
    [{ vision: true, upstream: 'other' }, 'unsupported'],
    [{ upstream: 'gpt-6.3-astra', primary: false }, 'unconfigured'],
    [{ primary: true, enabled: false }, 'disabled'],
  ] as const) {
    await configure(change, 'enabled' in change ? { enabled: false } : {});
    await unchanged(async () => {
      assert.equal((await catalog()).operations.at(-1)?.status, status);
      await marked(path, good, 422);
    });
  }
  await configure({ enabled: true }, { enabled: true, timeout: 2 });
}

async function protocol(id: string, responses: boolean) {
  const route = responses ? '/v1/responses' : chat;
  const op = (await catalog()).operations.find((o) => o.operation === 'image_detect');
  assert(op?.operation === 'image_detect' && op.status === 'callable' && op.alias === 'vision-qa');
  assert.equal(op.providerSupport, null);
  assert.deepEqual(op.limits.sources, ['vision_estimate']);
  const legacy = [(await sdk.conversation()).data, (await sdk.images()).data];
  const crop = { x: 11, y: 17, width: 200, height: 150 };
  const result = await marked(path, { ...body(id), crop });
  assert.deepEqual(result.objects, [
    {
      id: '1',
      label: 'red',
      bbox: { x: 51, y: 37, width: 80, height: 80 },
      keypoints: [{ name: '中心', x: 91, y: 77 }],
    },
  ]);
  assert.deepEqual(result.crop, crop);
  const sent = await (await fetch(mock + '/vision-body')).json();
  const schema = responses ? sent.text.format : sent.response_format.json_schema;
  assert(schema.strict && schema.name === 'image_detect');
  assert(!JSON.stringify(sent).includes(id));
  const parts = (sent.input ?? sent.messages).at(-1).content;
  assert.equal(parts.length, 2);
  const url = responses ? parts[0].image_url : parts[0].image_url.url;
  const meta = await sharp(Buffer.from(url.split(',')[1], 'base64')).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [200, 150, undefined]);
  const verified = await sample();
  assert(verified?.status === 'verified' && verified.source === 'mock');
  assert.deepEqual(verified.conditions, {
    source: 'vision_estimate',
    mode: 'target',
    keypointCount: 2,
  });
  const multiple = (await sdk.detect({ ...body(id, 'two-items'), mode: 'multiple' })).data;
  assert.equal(new Set(multiple.objects.map((o) => o.id)).size, 2);
  assert.deepEqual(
    (await request(path, { assetId: id, mode: 'subject', source: 'vision_estimate' })).objects[0]
      .keypoints,
    [],
  );
  assert.deepEqual(await sample(), verified);
  for (const [label, code] of [
    ['vision-reject', 'REJECTED'],
    ['vision-timeout', 'TRANSPORT'],
    ['vision-malformed', 'FORMAT'],
    ['struct-empty', 'FORMAT'],
    ['struct-invalid', 'FORMAT'],
    ['struct-refusal', 'FORMAT'],
    ['struct-length', 'INCOMPLETE'],
    ['struct-partial', 'INCOMPLETE'],
    ['detect-pending', 'INCOMPLETE'],
    ['detect-conflict', 'INCOMPLETE'],
    ['detect-refusal', 'FORMAT'],
    ...[
      'two-items',
      'too-many',
      'bad-box',
      'out-box',
      'out-point',
      'dup-name',
      'bad-name',
      'infinite',
      'bad-key',
      'echo-instruction',
      'echo-input',
      'echo-photo',
      'edge-x',
      'edge-y',
    ].map((name) => [name, 'FORMAT']),
  ]) {
    const count = (await stats())[route] ?? 0;
    const before = await usage();
    const error = await marked(
      path,
      { ...body(id, label), mode: label === 'too-many' ? 'multiple' : 'target' },
      502,
    );
    assert.equal(error.code, code, label);
    const after = await usage();
    assert.equal(after.calls, before.calls + 1);
    assert.equal(after.failed, before.failed + 1);
    assert.equal((await stats())[route], count + 1);
    const row = JSON.parse(
      sql(`select row_to_json(calls) from calls where request='${error.requestId}'`),
    );
    assert.equal(row.source, 'chat');
    assert.deepEqual(
      row.units,
      ['vision-timeout', 'vision-malformed'].includes(label)
        ? {}
        : { input: 13, output: 0, total: 13 },
    );
    const current = await sample();
    assert(current?.status === 'failed' && current.code === code);
    for (const value of [key, id, 'private-point', 'private-refusal', 'base64', '中心', label])
      assert(!JSON.stringify([error, row, current]).includes(value));
  }
  const empty = await marked(path, body(id, 'no-match'));
  assert.deepEqual(empty.objects, []);
  assert.equal((await sample())?.status, 'verified');
  assert.deepEqual([(await sdk.conversation()).data, (await sdk.images()).data], legacy);
}

async function concurrency(id: string) {
  const start = async (control?: AbortController) => {
    const count = (await stats())[chat];
    const pending = sdk.detect(body(id, 'vision-delay'), { signal: control?.signal, verify: true });
    await waitUntil(async () => (await stats())[chat] === count + 1);
    return { pending };
  };
  const prior = await sample();
  const before = await usage();
  const control = new AbortController();
  const cancel = await start(control);
  control.abort();
  await assert.rejects(cancel.pending, { kind: 'cancelled' });
  await waitUntil(async () => !(await usage()).active);
  assert.equal((await usage()).success, before.success + 1);
  assert.deepEqual(await sample(), prior);
  const old = await start();
  await marked(path, body(id, 'bad-box'), 502);
  const newer = await sample();
  await old.pending;
  assert.deepEqual(await sample(), newer);
  const first = await start();
  const second = await start();
  const count = (await stats())[chat];
  await marked(path, body(id), 429);
  assert.equal((await stats())[chat], count);
  await configure({ system: 'changed during detection' });
  await Promise.all([first.pending, second.pending]);
  assert.equal((await sample())?.status, 'stale');
}

async function mirror() {
  const sent = (await stats())[chat];
  const { jobId } = (await sdk.generate({ prompt: 'mirror-result', output: {} })).data;
  await waitUntil(async () => (await sdk.job(jobId)).data.status === 'succeeded');
  const { reports, results } = (await sdk.output(jobId)).data;
  const assetId = results[0];
  assert.equal(reports[0].assetId, assetId);
  const bytes = (await sdk.content(assetId)).data;
  assert.equal((await stats())[chat], sent);
  const result: DetectionResult = await request(path, { ...example(path), assetId });
  assert.deepEqual([result.orientation, result.width, result.height], [5, 320, 200]);
  assert.deepEqual([reports[0].width, reports[0].height], [320, 200]);
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<canvas width="320" height="200"></canvas>');
    const png = await page.evaluate(
      async ({ src, result }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.querySelector('canvas')!;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const { bbox, keypoints } = result.objects[0];
        const { x, y, width, height } = bbox;
        const p = keypoints[0];
        if (
          img.width !== 320 ||
          img.height !== 200 ||
          ctx.getImageData(p.x, p.y, 1, 1).data[1] !== 0 ||
          ctx.getImageData(x, y, 1, 1).data[1] !== 0 ||
          ctx.getImageData(x + width - 1, y + height - 1, 1, 1).data[1] !== 0 ||
          ctx.getImageData(x - 1, y, 1, 1).data[1] !== 255 ||
          ctx.getImageData(x, y + height, 1, 1).data[1] !== 255
        )
          throw Error('EXIF or overlay mismatch');
        ctx.strokeStyle = 'blue';
        ctx.strokeRect(x, y, width, height);
        ctx.fillStyle = 'yellow';
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        return canvas.toDataURL();
      },
      { src: 'data:image/png;base64,' + Buffer.from(bytes).toString('base64'), result },
    );
    writeFileSync('.local/reports/detection-mirror.png', Buffer.from(png.split(',')[1], 'base64'));
  } finally {
    await browser.close();
  }
  const { cwd, dispose } = consumer();
  try {
    for (const name of ['direct', 'sdk']) {
      const args = ['examples/' + name + '.ts', baseURL, 'detect', assetId];
      const options = { cwd, encoding: 'utf8' as const, timeout: 35000 };
      assert.match(
        execFileSync(process.execPath, args, options),
        /red 50 25 100 100\r?\n中心 100 75/,
      );
      assert.match(execFileSync(process.execPath, [...args, 'no-match'], options), /未检出/);
      const bad = spawnSync(process.execPath, [...args, 'bad-box'], options);
      assert(bad.status && bad.stderr.includes('FORMAT'));
    }
  } finally {
    dispose();
  }
}

export async function checkDetection() {
  const bytes = await sharp({
    create: { width: 320, height: 200, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const id = await upload(bytes);
  assert.equal((await sample())?.status, 'unverified');
  await preflight(id, bytes);
  await mirror();
  const jobs = sql('select count(*) from jobs');
  await protocol(id, false);
  await concurrency(id);
  await configure({ protocol: 'Responses', template: preset('Responses') });
  await protocol(id, true);
  await configure(
    { protocol: 'Chat Completions', template: preset('Chat Completions') },
    { timeout: 1 },
  );
  assert.equal(sql('select count(*) from jobs'), jobs);
  console.log(
    'PASS detection: access, races, mirror, examples, both protocols, settlement and samples',
  );
}
