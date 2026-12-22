import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { MetricReport, Report } from '../../packages/contracts/billing.ts';
import { createGateway } from '../../packages/sdk/index.ts';
import { baseURL } from './public-helpers.ts';
import { page, send, snapshot } from './local-fixture.ts';
import { sql } from './legacy-fixture.ts';

export async function usageMetrics() {
  const studio = '/studio/billing?';
  const usage = '/v1/usage';
  const advanced = usage + '?view=metrics';
  const client = createGateway(baseURL);
  const own = await send(usage, 200);
  const metrics = await send(advanced, 200);
  assert.deepEqual((await client.usageMetrics()).data, metrics);
  assert.deepEqual((await client.usage()).data, own);

  const request = randomUUID();
  const hidden = 'project:' + randomUUID();
  const other = randomUUID();
  // 两种旧归属、旧拦截与两个入口混排，包含同名和可直接命中的请求 ID。
  sql(`insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
         started,month,ended,status,units,purpose,metrics)
       select case when n=1 then '${request}'::uuid else gen_random_uuid() end,
         case n%4 when 0 then 'studio' when 1 then '${hidden}' when 2 then 'local' else '${other}' end,
         '同名',case when n%2=1 then 'hidden-vendor' else 'both' end,'conn',
         case when n%2=1 then 'hidden-model' else 'kept' end,'fixture','text','chat',
         t,'2006-01',t,case when n=54 then 'blocked' else 'succeeded' end,
         '{"total":2}',case when n%2=1 then 'speech' else 'chat' end,'{"upstreamCalls":1}'
       from generate_series(1,54) n, lateral (select timestamptz '2006-01-01' + n*interval '1 minute' t) a;
       insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
         started,month,ended,status,units)
       select gen_random_uuid(),o,'工作台','hidden-vendor','conn','old','fixture','text','chat',
         now(),to_char(now() at time zone 'Asia/Shanghai','YYYY-MM'),now(),
         case when o='local' then 'blocked' else 'succeeded' end,'{"total":99}'
       from unnest(array['${hidden}','${other}','local']) o`);
  const before = await snapshot();
  for (const view of ['', 'view=metrics&']) {
    const report = (filter: string): Promise<Report> => send(studio + view + 'month=2006-01' + filter, 200, page);
    for (const arg of ['projectId=local', 'projectId=' + other, 'owner=studio', 'group=project', 'status=blocked'])
      await send(studio + view + arg, 400, page);
    const first = await report('&page=1');
    const second = await report('&page=2');
    assert.deepEqual(first.totals, second.totals);
    assert.deepEqual(first.groups, second.groups);
    assert.deepEqual(first.vendors, ['both']);
    assert.deepEqual(first.aliases, ['kept']);
    assert.equal(first.totals.calls, 26);
    assert.equal(first.groups[0].tokens, '52');
    assert.deepEqual([first.logs.length, second.logs.length], [25, 1]);
    assert.equal(new Set([...first.logs, ...second.logs].map(r => r.id)).size, 26);
    const byId = await report('&id=' + request);
    assert.equal(byId.totals.calls, 0);
    assert.deepEqual(byId.logs, []);
    assert.deepEqual(byId.groups, []);
    assert.equal((await report('&source=chat')).totals.calls, 13);
    assert(!/hidden-|"(?:owner|project|projectId|projectName|space|projects|blocked|blocks)"/.test(
      JSON.stringify([first, second, byId, own, metrics])));
  }
  for (const [group, label] of [['vendor','both'], ['model','kept'], ['purpose','chat']]) {
    const report: MetricReport = await send(studio + 'view=metrics&month=2006-01&group=' + group, 200, page);
    assert.deepEqual(report.purposes, ['chat']);
    assert.equal(report.totals.metrics.upstreamCalls.value, 26);
    assert.deepEqual(report.groups, [{ ...report.totals, key: label, label }]);
  }
  for (const arg of ['group=owner','owner=studio','source=image','purpose=other',
    'group=project&group=model','page=1&page=1','page[]=1','page=0','page=1.5','view=metrics'])
    await send(studio + 'view=metrics&' + arg, 400, page);
  for (const arg of ['projectId=' + other, 'owner=' + hidden, 'id=' + request, 'source=chat', 'group=project', 'page=1']) {
    await send(advanced + '&' + arg, 400);
    assert.deepEqual(await send(usage + '?' + arg, 200, page), own);
  }
  assert.deepEqual((await client.usageMetrics()).data, metrics);
  assert.deepEqual(await snapshot(), before);
  console.log('PASS local-only public usage, studio plus local reports, no other owners, blocks, filter or paging leaks');
}
