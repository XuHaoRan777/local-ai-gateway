import { z } from 'zod';
import { alias } from '@gateway/contracts';
import type { Report } from '@gateway/contracts/billing.ts';
import { requireThat } from '@gateway/ai-core';
import { one, transaction } from '@api/database/db.ts';

const monthSql = "to_char(clock_timestamp() at time zone 'Asia/Shanghai','YYYY-MM')";
// Derive the fallback per call, never from partial totals across different calls.
// PostgreSQL SUM(bigint) returns decimal strings. A missing measurement stays null.
const total = "coalesce((units->>'total')::bigint,(units->>'input')::bigint+(units->>'output')::bigint)";
const aggregate = `
 count(*) filter(where status<>'blocked')::int calls,
 count(*) filter(where status='succeeded')::int success,
 count(*) filter(where status in ('failed','interrupted'))::int failed,
 count(*) filter(where status='blocked')::int blocked,
 count(*) filter(where status='active')::int active,
 count(${total})::int reported,
 sum((units->>'input')::bigint) as "inputTokens",
 sum((units->>'output')::bigint) as "outputTokens",
 sum(${total}) as tokens`;

export async function ownUsage(project: string) {
  const usage = await one(
    `with current_month as (select ${monthSql} as month)
     select t.id as owner,t.name as project,t.enabled,m.month,u.*
     from tokens t cross join current_month m
     cross join lateral (select ${aggregate} from calls where owner=t.id::text and month=m.month) u
     where t.id=$1 and t.enabled`,
    [project],
  );
  requireThat(usage, '项目已停用', 403, 'FORBIDDEN');
  return usage;
}

const owner = z.union([z.uuid(), z.literal('studio')]);
const dimensions = { vendor: 'vendor', model: 'alias', project: 'owner' };
const states = {
  active: "status='active'",
  succeeded: "status='succeeded'",
  failed: "status in ('failed','interrupted')",
  blocked: "status='blocked'",
};
const filters = z.strictObject({
  month: z
    .string()
    .regex(/^20\d\d-(0[1-9]|1[012])$/)
    .optional(),
  owner: owner.optional(),
  source: z.enum(['chat', 'speech', 'realtime']).optional(),
  alias: alias.optional(),
  vendor: z.string().max(100).optional(),
  group: z.enum(['vendor', 'model', 'project']).default('vendor'),
  status: z.enum(['active', 'succeeded', 'failed', 'blocked']).optional(),
  page: z.coerce.number().int().min(1).max(10000000).default(1),
  id: z.uuid().optional(),
});
export async function report(raw: unknown): Promise<Report> {
  const v = filters.parse(raw);
  return transaction(async (db) => {
    await db.query('set transaction isolation level repeatable read read only');
    const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
    const { current } = (await rows('select ' + monthSql + ' as current'))[0];
    const month = v.month ?? current;
    const bind: string[] = [month];
    let where = ' from calls where month=$1';
    for (const field of ['owner', 'source', 'alias', 'vendor'] as const)
      if (v[field]) where += ' and ' + field + '=$' + bind.push(v[field]);
    if (v.status) where += ' and ' + states[v.status];
    if (v.id) {
      const n = '$' + bind.push(v.id);
      where += ' and (id=' + n + ' or request=' + n + ' or job=' + n + ')';
    }
    const totals = (await rows(`select ${aggregate} ${where}`, bind))[0];
    const by = dimensions[v.group];
    const label = v.group === 'project' ? '(array_agg(project order by started desc))[1]' : by;
    const groups = await rows(
      `select ${by} as key,${label} as label,${aggregate} ${where}
    group by ${by} order by tokens desc nulls last,calls desc,key`,
      bind,
    );
    const logs = await rows(
      `select id,request,job,owner,project,vendor,connection,alias,upstream,kind,source,
              started,ended,status,code,
              jsonb_strip_nulls(jsonb_build_object('input',units->'input','output',units->'output',
                'total',${total})) as units
       ${where} order by started desc,id desc limit 25 offset $${bind.length + 1}`,
      [...bind, (v.page - 1) * 25],
    );
    const projects = await rows(
      'select distinct on(owner) owner,project from calls where month=$1 order by owner,started desc',
      [month],
    );
    const choices = (
      await rows(
        'select array_agg(distinct vendor) vendors,array_agg(distinct alias) aliases from calls where month=$1',
        [month],
      )
    )[0];
    return {
      current,
      month,
      totals,
      groups,
      logs,
      projects,
      vendors: choices.vendors ?? [],
      aliases: choices.aliases ?? [],
    };
  });
}
