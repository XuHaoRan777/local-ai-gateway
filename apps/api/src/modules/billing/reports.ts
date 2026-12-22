import { access } from '../projects/grants.ts';
import { z } from 'zod';
import { alias } from '@gateway/contracts';
import type { Report } from '@gateway/contracts/billing.ts';
import { isDiagnostic } from '@gateway/contracts/diagnostic.ts';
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

export function ownUsage(owner: string) {
  return one(
    `with current_month as (select ${monthSql} as month)
     select m.month,u.* from current_month m
     cross join lateral (select ${aggregate} from calls where owner=$1 and month=m.month) u`,
    [owner],
  );
}

const dimensions = { vendor: 'vendor', model: 'alias' };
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
  source: z.enum(['chat', 'speech', 'realtime', 'transcription']).optional(),
  alias: alias.optional(),
  vendor: z.string().max(100).optional(),
  group: z.enum(['vendor', 'model']).default('vendor'),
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
    // 历史的可选厂商和模型也属于对应工作台来源，用量概览继续提供全月选项。
    const scope = v.source
      ? " from calls where month=$1 and owner='studio' and source=$2"
      : ' from calls where month=$1' + (access().isolated ? '' :
        " and not exists (select from projects p where calls.owner='project:'||p.id)");
    const scopeValues = v.source ? [month, v.source] : [month];
    const bind = [...scopeValues];
    let where = scope;
    for (const field of ['alias', 'vendor'] as const)
      if (v[field]) where += ' and ' + field + '=$' + bind.push(v[field]);
    if (v.status) where += ' and ' + states[v.status];
    if (v.id) {
      const n = '$' + bind.push(v.id);
      where += ' and (id=' + n + ' or request=' + n + ' or job=' + n + ')';
    }
    const totals = (await rows(`select ${aggregate} ${where}`, bind))[0];
    const by = dimensions[v.group];
    const groups = await rows(
      `select ${by} as key,${by} as label,${aggregate} ${where}
    group by ${by} order by tokens desc nulls last,calls desc,key`,
      bind,
    );
    const logs = await rows(
      `select id,request,job,vendor,connection,alias,upstream,kind,source,
              started,ended,status,code,diagnostic,
              jsonb_strip_nulls(jsonb_build_object('input',units->'input','output',units->'output',
                'total',${total})) as units
       ${where} order by started desc,id desc limit 25 offset $${bind.length + 1}`,
      [...bind, (v.page - 1) * 25],
    );
    const choices = (
      await rows(
        'select array_agg(distinct vendor) vendors,array_agg(distinct alias) aliases' + scope,
        scopeValues,
      )
    )[0];
    return {
      current,
      month,
      totals,
      groups,
      logs: logs.map((row) => ({
        ...row, diagnostic: isDiagnostic(row.diagnostic) ? row.diagnostic : null,
      })),
      vendors: choices.vendors ?? [],
      aliases: choices.aliases ?? [],
    };
  });
}
