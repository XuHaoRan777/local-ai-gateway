import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { MetricReport } from '../../packages/contracts/billing.ts';
import { api, matches } from '../unit/public-contract.ts';
import { images, edits, stats } from './public-helpers.ts';
import { admin, bearer, change, duplicates, issue, list, page, path, send, snapshot, type Headers } from './project-fixture.ts';
import { setProject } from './project-defaults.ts';
import { saveLimits } from './project-limits.ts';
import { job, sdk } from './project-resources.ts';

export const enhanced = '/v1/usage?view=metrics';
export const billing = '/studio/billing?view=metrics';
export const metrics = (user: Headers, filter = ''): Promise<MetricReport> =>
  send(billing + filter, 200, user);

export async function denyMetrics(user: Headers, expired: Headers, a: Headers, b: Headers, id: string, request: string) {
  const query = '&group=project&page=1&id=' + request + '&projectId=' + id;
  const quiet = await snapshot();
  for (const h of [page, a, { ...page, ...a }, { ...page, ...b }, expired, admin('fake'),
    { ...user, ...a }, { ...user, Origin: 'null' }, { ...user, 'Sec-Fetch-Site': 'cross-site' }])
    await send(billing + query, 403, h);
  await duplicates(billing + query, 'X-Studio-Session', user['X-Studio-Session'], page);
  await duplicates(enhanced, 'Authorization', a.Authorization);
  for (const h of [{}, page, user, admin('fake'), { ...a, ...user }, { ...a, 'X-Studio': '1' },
    bearer(user['X-Studio-Session']), bearer('invalid')]) await send(enhanced, 403, h);
  const own = await send('/v1/usage', 200, b);
  for (const arg of ['name=other', 'projectId=' + id, 'owner=project:' + id, 'id=' + request,
    'source=chat', 'view=metrics', 'group=project', 'page=1']) {
    await send(enhanced + '&' + arg, 400, b);
    if (!arg.startsWith('view=')) assert.deepEqual(await send('/v1/usage?' + arg, 200, b), own);
  }
  for (const arg of ['group=owner', 'owner=studio', 'projectId=project:' + id, 'projectId=wrong',
    'source=image', 'purpose=other', 'group=project&group=model', 'page=1&page=1', 'page[]=1',
    'alias=abc&alias=def', 'view=metrics', 'status=unknown'])
    await send(billing + '&' + arg, 400, user);
  const scoped = await metrics(user, query);
  assert.equal(scoped.logs.length, 1);
  assert.equal(scoped.logs[0].projectId, id);
  assert.equal(scoped.logs[0].request, request);
  const history = await metrics(user, '&group=project&source=chat');
  assert(history.logs.every((l) => l.space === 'studio' && l.source === 'chat'));
  assert(history.projects.every((p) => p.key === 'studio'));
  assert.equal((await metrics(user, query + '&source=chat')).totals.calls, 0);
  assert.deepEqual(await snapshot(), quiet);
}

export async function parallelUsage(user: Headers) {
  const create = async () => issue(user, await send(path, 201, user, { name: '计量同名' }));
  const a = await create(), b = await create();
  const client = sdk(a.token);
  const ha = bearer(a.token), hb = bearer(b.token);
  await setProject(user, a.id, 'image_generate', 'route-image');
  await saveLimits(user, a.id, 1, null);
  const idempotencyKey = randomUUID();
  const input = { prompt: 'metric-pair' };
  const h = { ...hb, 'Idempotency-Key': idempotencyKey };
  const before = await stats();
  const [first, second] = await Promise.all([
    client.generate(input, { idempotencyKey }),
    send(images, 202, h, input),
  ]);
  const [one, two] = await Promise.all([job(ha, first.data.jobId), job(hb, second.jobId)]);
  assert.notEqual(first.data.jobId, second.jobId);
  assert.equal(one.results.length, 1);
  assert.equal(two.results.length, 1);
  const same = (await metrics(user, '&group=project')).groups.filter((g) => g.label === '计量同名');
  assert.deepEqual(same.map((g) => g.key).sort(), [a.id, b.id].sort());
  const silent = await snapshot();
  assert.equal((await client.generate(input, { idempotencyKey })).originalRequestId, first.originalRequestId);
  assert.equal((await send(images, 202, h, input)).jobId, second.jobId);
  for (const [headers, foreign] of [[ha, two], [hb, one]] as const) {
    await send(images, 409, { ...headers, 'Idempotency-Key': idempotencyKey }, { prompt: 'different' });
    await send('/v1/assets/' + foreign.results[0] + '/content', 404, headers);
    await send(edits, 404, headers, { ...input, referenceAssetIds: [foreign.results[0]] });
  }
  await send(images, 403, {}, input);
  await send(enhanced, 403);
  assert.deepEqual(await snapshot(), silent);
  const blocked = await send(images, 429, ha, input);
  assert.equal(blocked.code, 'PROJECT_MONTHLY_LIMIT');
  const other = await send(images, 202, hb, input);
  assert.equal((await job(hb, other.jobId)).status, 'succeeded');
  const project = (await list(user)).find((p) => p.id === a.id)!;
  await change(user, project, true, '计量改名');
  await saveLimits(user, a.id, null, null);
  const unlocked = await client.generate(input);
  assert.equal((await job(ha, unlocked.data.jobId)).status, 'succeeded');
  const schema = api.paths['/v1/usage'].get.responses[200].content['application/json'].schema;
  for (const [project, alias, headers, blocks] of [
    [a, 'route-image', ha, 1], [b, 'project-image', hb, 0],
  ] as const) {
    const summary = await send(enhanced, 200, headers);
    assert.deepEqual((await sdk(project.token).usageMetrics()).data, summary);
    assert(matches(schema, summary));
    assert.deepEqual([summary.calls, summary.blocked, summary.success, summary.successRate], [2, blocks, 2, 1]);
    assert.deepEqual(summary.blocks, blocks ? { PROJECT_MONTHLY_LIMIT: 1 } : {});
    assert.deepEqual(summary.metrics.upstreamCalls, { value: 2, samples: 2 + blocks });
    assert.deepEqual(summary.metrics.outputImages, { value: 2, samples: 2 });
    for (const key of ['totalMs', 'queueMs', 'imageGenerationMs']) assert.equal(summary.metrics[key].samples, 2);
    const requestIds: string[] = [];
    for (const group of ['project', 'purpose', 'vendor', 'model']) {
      const report = await metrics(user, '&group=' + group + '&projectId=' + project.id);
      assert.deepEqual({ ...report.totals, month: report.month }, summary);
      assert.equal(report.groups.length, 1);
      const { key, label, ...totals } = report.groups[0];
      assert.deepEqual(totals, report.totals);
      assert.equal(key, group === 'project' ? project.id : group === 'purpose' ? 'image_generate'
        : group === 'model' ? alias : report.logs[0].vendor);
      assert(label);
      assert.equal(report.logs.length, 2 + blocks);
      assert(report.logs.every((l) => l.projectId === project.id && l.alias === alias && l.space === 'project'));
      if (group === 'project') requestIds.push(...report.logs.map((l) => l.request));
      if (blocks) {
        assert.deepEqual(new Set(report.logs.map((l) => l.projectName)), new Set(['计量改名','计量同名']));
        const refusal = report.logs.find((l) => l.request === blocked.requestId)!;
        assert.equal(refusal.metrics.upstreamCalls, 0);
        for (const k of ['queueMs','totalMs','imageGenerationMs','firstTextMs','firstAudioMs'] as const)
          assert.equal(refusal.metrics[k], null);
      }
    }
    if (blocks) assert.deepEqual(requestIds.sort(),
      [first.originalRequestId, unlocked.originalRequestId, blocked.requestId].sort());
    else {
      const replay = await sdk(b.token).generate(input, { idempotencyKey });
      assert(requestIds.includes(replay.originalRequestId!));
    }
  }
  assert.equal((await stats())[images], (before[images] ?? 0) + 4);
  console.log('PASS parallel same-key projects, no cross-read, isolated limits, rotation of names, all four totals');
}
