import assert from 'node:assert/strict';
import { expected, logFor, metricFor } from './diagnostics.ts';
import { randomUUID } from 'node:crypto';
import { request as http } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import sharp from 'sharp';
import { chromium } from 'playwright-core';
import { createGateway } from '../../packages/sdk/index.ts';
import { preset } from '../../packages/contracts/index.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';
import { sql, replaceQaOriginal } from './legacy-fixture.ts';
import { api, matches } from '../unit/public-contract.ts';
import { request, images, edits, stats, baseURL, studio, standard } from './public-helpers.ts';

const sdk = createGateway(baseURL);
const view = '/v1/models?view=images';
const output = (id: string) => '/v1/jobs/' + id + '?view=output';
const edit = (id: string) => ({
  prompt: 'output-alpha',
  referenceAssetIds: [id],
  output: { preserveAlpha: true },
});
const catalog = async () => {
  const result = await request(view);
  assert(matches(api.components.schemas.ImagesCatalog, result));
  return result;
};
const sample = async (op = 'image_generate') =>
  (await catalog()).verification.find((s: any) => s.operation === op && 'output' in s.conditions);
async function finish(id: string) {
  for (let i = 0; i < 100; i++) {
    const job = await request(output(id));
    if (['succeeded', 'failed', 'needs_review'].includes(job.status)) return job;
    await wait(100);
  }
  assert.fail('output job timed out');
}
const state = async () => [
  sql(
    'select (select count(*) from jobs),(select count(*) from calls),(select count(*) from assets)',
  ),
  await stats(),
  await catalog(),
];
const upload = async (bytes: Buffer) =>
  (await sdk.upload(new File([new Uint8Array(bytes)], 'original.png'))).data.assetId;

export async function checkImageOutput(
  oldId: string,
  opaque: string,
  original: string,
  poll: object,
) {
  const legacy = await request(output(oldId));
  assert.deepEqual(legacy.reports, []);
  assert.equal(legacy.output, null);
  const rgba = await sharp(Buffer.from([1, 2, 3, 0, 8, 9, 10, 128, 0, 0, 0, 255]), {
    raw: { width: 3, height: 1, channels: 4 },
  })
    .png()
    .toBuffer();
  const id = await upload(rgba);
  const broken = await upload(rgba);
  const inaccessible = await upload(rgba);
  const before = await state();
  for (const path of [images, edits, output(oldId)]) {
    const body =
      path === images ? { prompt: 'output', output: {} } : path === edits ? edit(id) : undefined;
    for (const headers of [
      { Host: 'invalid.example' },
      { Origin: 'https://invalid.example' },
      { Authorization: 'obsolete' },
      { 'Sec-Fetch-Site': 'cross-site' },
      ...(body ? [{ 'X-Verify-Capability': ['1', '1'] }, { 'X-Verify-Capability': '2' }] : []),
    ]) {
      const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        http(
          baseURL + path,
          {
            method: body ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json', ...headers },
          },
          resolve,
        )
          .on('error', reject)
          .end(JSON.stringify(body));
      });
      res.resume();
      assert.equal(res.statusCode, 'X-Verify-Capability' in headers ? 400 : 403);
    }
    if (body)
      for (const invalid of [
        { model: original },
        { owner: 'studio' },
        { output: { background: 'solid', color: '#bad' } },
        { output: { background: 'transparent', outputFormat: 'jpeg' } },
        { output: { preserveAlpha: true, preserveSize: false } },
        { output: { preserveAlpha: true, outputFormat: 'jpeg' } },
        { output: { preserveAlpha: true, background: 'solid', color: '#112233' } },
      ])
        await request(path, { ...body, ...invalid }, 400, undefined, true);
    if (body)
      await request(path, { ...body, output: { background: 'auto' } }, 422, undefined, true);
  }
  await request(edits, edit(opaque), 400);
  await request(edits, edit(randomUUID()), 404);
  await request(images, { prompt: 'qa', output: { preserveSize: false } }, 400);
  const fake = randomUUID();
  sql(`insert into jobs(id,owner,hash,model,conn,params,refs,status)
       values('${fake}','studio','fake','{}','{}','{}','{}','failed')`);
  await request(output(fake) + '&owner=studio', undefined, 404);
  sql(`delete from jobs where id='${fake}'`);
  for (const fields of ["owner='studio'", "owner='former'", "owner='local',hidden=true"]) {
    sql(`update assets set ${fields} where id='${inaccessible}'`);
    await request(edits, edit(inaccessible), 404);
    await request(edits, { ...edit(id), referenceAssetIds: [id, inaccessible] }, 404);
    for (const part of ['thumb', 'content'])
      await request('/v1/assets/' + inaccessible + '/' + part + '?owner=studio', undefined, 404);
  }
  sql(
    `update assets set owner='local',hidden=false,path='result/${inaccessible}' where id='${inaccessible}'`,
  );
  await request(edits, edit(inaccessible), 410);
  replaceQaOriginal(broken, Buffer.from('broken'));
  await request(edits, edit(broken), 400);
  replaceQaOriginal(broken, Buffer.alloc(12 * 1024 * 1024 + 1));
  await request(edits, edit(broken), 400);
  sql(`update assets set path='original/${inaccessible}' where id='${inaccessible}'`);
  await request(output(oldId) + '&view=output').then((j) => assert(!('reports' in j)));
  assert.deepEqual(await state(), before);

  const saved = async (alias: string) =>
    snapshot(
      (await studio('settings', undefined, 'GET')).models.find(
        (m: SavedModel) => m.alias === alias,
      ),
    );
  const previous = await saved(original);
  const template = preset('OpenAI');
  const mapping = {
    background: 'background',
    outputFormat: 'output_format',
    combinations: [
      { background: 'transparent' as const, outputFormat: 'png' as const },
      { outputFormat: 'jpeg' as const },
    ],
  };
  template.output = { generate: mapping, edit: mapping };
  const model = { ...previous.model, template };
  await studio('models', { ...previous, previous, model }, 'PUT');
  assert.deepEqual((await saved(original)).model.template.output, template.output);
  assert.equal((await sample()).conditions.output, null);
  assert.deepEqual((await sdk.images()).data, await catalog());
  const oldSample = (await sdk.conversation()).data.verification.filter((s) =>
    s.operation.startsWith('image'),
  );
  const key = randomUUID();
  const body = { prompt: 'output-mixed', count: 4, output: {} };
  const jobs = await Promise.all(
    Array.from({ length: 5 }, () => sdk.generate(body, { verify: true, idempotencyKey: key })),
  );
  const jobId = jobs[0].data.jobId;
  assert(jobs.every((j) => j.data.jobId === jobId));
  await request(images, { ...body, output: { outputFormat: 'jpeg' } }, 409, key);
  await request(edits, edit(id), 409, key);
  const mixed = await finish(jobId);
  assert.equal(mixed.status, 'succeeded');
  assert(mixed.error);
  const sampleMetrics = (await metricFor(jobId)).metrics;
  assert.deepEqual([sampleMetrics.upstreamCalls, sampleMetrics.downloads, sampleMetrics.outputImages], [1,0,1]);
  assert.notEqual(sampleMetrics.imageGenerationMs, null);
  assert.deepEqual(
    mixed.reports.map((r: any) => r.violations),
    [['missing'], [], ['missing'], ['invalid']],
  );
  assert.deepEqual(mixed.results, [mixed.reports[1].assetId]);
  assert.equal(sql(`select count(*),max(units->>'total') from calls where job='${jobId}'`), '1|44');
  assert.equal((await sample()).status, 'failed');
  const ordinary = (await sdk.job(jobId)).data;
  assert(matches(api.components.schemas.Job, ordinary));
  assert(!('reports' in ordinary || 'output' in ordinary.params));
  const generate = async (prompt: string, output = {}) =>
    finish((await sdk.generate({ prompt, output }, { verify: true })).data.jobId);
  const corrupt = await generate('output-corrupt');
  assert.equal(corrupt.status, 'failed');
  assert.deepEqual(corrupt.reports.map((r: any) => r.violations), [['invalid'], ['invalid']]);
  const invalid = (await metricFor(corrupt.jobId)).metrics;
  assert.equal(invalid.imageGenerationMs, null);
  assert.equal(invalid.outputImages, 0);
  const failed = await generate('disguise', { outputFormat: 'jpeg' });
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.results, []);
  assert.equal(failed.reports[0].format, 'png');
  assert.deepEqual(failed.reports[0].violations, ['format']);
  assert.equal((await generate('output-reject')).usage.total, 71);
  const unknown = await sample();
  assert.equal((await generate('disconnect')).status, 'needs_review');
  assert.deepEqual(await sample(), unknown);
  const blank = await generate('output-empty');
  assert.deepEqual(blank.reports[0].violations, ['missing']);
  assert.equal((await sample()).code, 'INCOMPLETE');
  const solid = await generate('output-solid', { background: 'solid', color: '#543210' });
  const report = solid.reports[0];
  assert.equal(report.source, 'composite');
  assert.equal(report.hasAlpha, false);
  const file = await sdk.content(report.assetId);
  assert.deepEqual([...(await sharp(file.data).raw().toBuffer()).subarray(0, 3)], [84, 50, 16]);
  assert.equal((await sample()).status, 'verified');
  const alpha = await finish((await sdk.edit(edit(id), { verify: true })).data.jobId);
  assert.deepEqual((await sdk.output(alpha.jobId)).data, alpha);
  assert.equal(alpha.reports[0].transparentRatio, 1 / 3);
  assert.equal(alpha.reports[0].semiTransparentRatio, 1 / 3);
  assert.equal(alpha.reports[0].width, 3);
  // Chrome 使用自己的 PNG 解码器，分别比对原生和合成成品。
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage();
    for (const job of [alpha, solid]) {
      const bytes = (await sdk.content(job.results[0])).data;
      const actual = await page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
        const { width, height } = bitmap;
        const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        const a = pixels.filter((_, i) => i % 4 === 3);
        return {
          width,
          height,
          transparentRatio: a.filter((v) => v === 0).length / a.length,
          semiTransparentRatio: a.filter((v) => v > 0 && v < 255).length / a.length,
        };
      }, Array.from(bytes));
      for (const [key, value] of Object.entries(actual)) assert.equal(job.reports[0][key], value);
    }
  } finally {
    await browser.close();
  }
  assert.equal((await sample('image_edit')).status, 'verified');
  assert.deepEqual(
    (await sdk.conversation()).data.verification.filter((s) => s.operation.startsWith('image')),
    oldSample,
  );
  assert(!JSON.stringify((await catalog()).verification).includes(id));
  const current = await saved(original);
  await studio('models', { ...previous, previous: current }, 'PUT');
  assert.equal((await sample()).status, 'stale');

  // 第三个下载由模拟厂商挂起，真实重启时前两个位置已落库。
  const alias = 'output-recovery';
  await studio('models', {
    model: {
      ...model,
      alias,
      connection: undefined,
      editPrimary: false,
      template: { ...template, route: '/output-submit', poll },
    },
    connection: standard,
  });
  const recovered = await request(
    images,
    { prompt: 'resume-output', count: 3, output: {} },
    202,
    undefined,
    true,
  );
  for (let i = 0; i < 60 && !(await stats()).blocked; i++) await wait(100);
  const initial = await request(output(recovered.jobId));
  assert.equal(initial.reports.length, 2);
  assert.equal(initial.reports[1].assetId, initial.results[0]);
  // 第二个任务也已交付一张。重启后查询 503，已保存的结果仍是上次收到成品的证据。
  const recheck = await sdk.generate({ prompt: 'resume-unavailable', count: 2, output: {} });
  const interrupted = recheck.data.jobId;
  for (let i = 0; i < 60 && !(await stats()).recheckBlocked; i++) await wait(100);
  assert((await stats()).recheckBlocked);
  const active = (await metricFor(recovered.jobId)).metrics;
  const generation = active.imageGenerationMs;
  assert.deepEqual([active.upstreamCalls, active.polls, active.downloads], [1, 1, null]);
  assert.notEqual(generation, null);
  const partial = await request(output(interrupted));
  assert.equal(partial.results.length, 1);
  const restore = await saved(original);
  await studio('models', { ...previous, previous: restore }, 'PUT');
  assert.equal((await sdk.generate(body, { idempotencyKey: key })).data.jobId, jobId);
  return async (queued: string) => {
    const after = await finish(recovered.jobId);
    assert.deepEqual(after.reports.slice(0, 2), initial.reports);
    assert.deepEqual(
      after.results,
      after.reports.slice(1).map((r: any) => r.assetId),
    );
    assert.equal(after.results.length, 2);
    assert.equal(after.usage.input, 9);
    const resumed = (await metricFor(recovered.jobId)).metrics;
    assert.equal(resumed.imageGenerationMs, generation);
    assert.deepEqual([resumed.upstreamCalls, resumed.polls, resumed.downloads, resumed.outputImages], [1,2,null,2]);
    const retried = await finish(interrupted);
    assert.equal(retried.status, 'needs_review');
    assert.deepEqual(retried.results, partial.results);
    const failed = (await metricFor(interrupted)).metrics;
    assert.deepEqual([failed.upstreamCalls, failed.polls, failed.downloads, failed.outputImages], [1,3,null,1]);
    // 挂起时未结束的下载阶段没有完整证据，不能用恢复后的次数代替。独立核对模拟厂商。
    const observed = await stats();
    assert.deepEqual([observed['/recovery-image'], observed.blocked], [1, 2]);
    assert.deepEqual([observed['/recheck-image'], observed.recheckBlocked], [1, 1]);
    const diagnostic = expected('polling', 'received');
    assert.deepEqual((await sdk.output(interrupted)).diagnostic, diagnostic);
    assert.deepEqual((await sdk.job(interrupted)).diagnostic, diagnostic);
    assert.deepEqual((await logFor(interrupted)).diagnostic, diagnostic);
    assert.equal((await stats())['/poll/recheck'], 3);
    assert.equal((await stats())['/output-submit'], 2);
    assert.equal((await finish(queued)).reports.length, 1);
    assert.equal((await sample()).status, 'unverified');
    await studio('models/' + alias, undefined, 'DELETE');
    console.log('PASS output mapping, isolation, validation, metering, recovery by original index');
  };
}
