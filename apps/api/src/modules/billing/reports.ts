import { z } from 'zod';
import { alias } from '@gateway/contracts';
import { latencyKeys, resourceKeys, type Metric, type MetricReport, type Report } from '@gateway/contracts/billing.ts';
import { purposes } from '@gateway/contracts/purposes.ts';
import { isDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { one, transaction } from '@api/database/db.ts';

const monthSql = "to_char(clock_timestamp() at time zone 'Asia/Shanghai','YYYY-MM')";
// Derive the fallback per call, never from partial totals across different calls.
// PostgreSQL SUM(bigint) returns decimal strings. A missing measurement stays null.
const total = "coalesce((units->>'total')::bigint,(units->>'input')::bigint+(units->>'output')::bigint)";
const accepted = "status in ('active','succeeded','failed','interrupted')";
const aggregate = `
 count(*)::int calls,
 count(*) filter(where status='succeeded')::int success,
 count(*) filter(where status in ('failed','interrupted'))::int failed,
 count(*) filter(where status='active')::int active,
 count(${total})::int reported,
 sum((units->>'input')::bigint) as "inputTokens",
 sum((units->>'output')::bigint) as "outputTokens",
 sum(${total}) as tokens`;

const purposeKeys = [...purposes, 'assistant', 'voice_design', 'unknown'] as const;
const failures = [
  'INVALID', 'UNAVAILABLE', 'CANCELLED', 'RESTART', 'REJECTED', 'TRANSPORT', 'TIMEOUT',
  'FORMAT', 'LIMIT', 'RESULT', 'INCOMPLETE', 'INTERNAL', 'MISSING', 'DISK_FULL', 'NOT_FOUND',
  'SESSION', 'FRAME', 'DISCONNECTED', 'AUDIO_LIMIT', 'CONGESTION', 'SESSION_LIMIT', 'CONFIG_CHANGED',
  'CONFIG_CHECK', 'UPSTREAM', 'UPSTREAM_CLOSED', 'UPSTREAM_RESPONSE', 'HANDSHAKE_TIMEOUT', 'START_FAILED',
];
// 下面所有拼入 SQL 的键和枚举都来自代码常量。用户筛选始终走绑定参数。
const literals = (choices: readonly string[]) => choices.map((k) => `'${k}'`).join(',');
const reason = `case
 when status in ('failed','interrupted') then case when code in (${literals(failures)}) then code else 'unknown' end
 else null end`;
const counts = (codes: string[], condition: string) =>
  `jsonb_strip_nulls(jsonb_build_object(${[...codes, 'unknown'].map((code) =>
    `'${code}',nullif(count(*) filter(where ${condition} and reason='${code}'),0)`).join(',')}))`;

const keys = [...resourceKeys, ...latencyKeys];
function measure(key: Metric) {
  if (key === 'totalMs')
    return `case when status in ('succeeded','failed','interrupted') and isfinite(started) and isfinite(ended)
      then greatest(0,floor(extract(epoch from ended)*1000)-floor(extract(epoch from started)*1000)) end`;
  const value = `(metrics->>'${key}')::numeric`;
  // 先检查 JSON 类型再转数值。分项独立校验，损坏的一个值不能使整份历史不可读。
  return `case when jsonb_typeof(metrics->'${key}')='number'
    then case when ${value} between 0 and 9007199254740991
      ${key.endsWith('AudioMs') ? '' : `and trunc(${value})=${value}`} then ${value} end end`;
}
const measured = `${reason} as reason,${keys.map((k) => `${measure(k)} as "${k}"`).join(',')}`;
const detail = `jsonb_build_object(${keys.map((k) => `'${k}',"${k}"`).join(',')})`;
const enhanced = `${aggregate},
 count(units->>'input')::int as "inputReported",count(units->>'output')::int as "outputReported",
 (count(*) filter(where status='succeeded'))::float8 /
 nullif(count(*) filter(where status in ('succeeded','failed','interrupted')),0) as "successRate",
 ${counts(failures, "status in ('failed','interrupted')")} failures,
 jsonb_build_object(${keys.map((k) =>
    `'${k}',jsonb_build_object('samples',count("${k}"),'value',${latencyKeys.some((v) => v === k) ? 'avg' : 'sum'}("${k}"))`
  ).join(',')}) metrics`;

const publicView = z.strictObject({ view: z.literal('metrics') });
export function ownUsage(query: Record<string, unknown>) {
  const metrics = Object.hasOwn(query, 'view');
  if (metrics) publicView.parse(query);
  return one(
    `with current_month as (select ${monthSql} as month)
     select m.month,u.* from current_month m
     cross join lateral (select ${metrics ? enhanced : aggregate} from
       (select status,units${metrics ? ',' + measured : ''} from calls
        where owner='local' and ${accepted} and month=m.month) own) u`,
  );
}

const dimensions = { vendor: 'vendor', model: 'alias', purpose: 'usage_purpose' };
const states = {
  active: "status='active'",
  succeeded: "status='succeeded'",
  failed: "status in ('failed','interrupted')",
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
  status: z.enum(['active', 'succeeded', 'failed']).optional(),
  page: z.coerce.number().int().min(1).max(10000000).default(1),
  id: z.uuid().optional(),
});
const metricFilters = filters.extend({
  view: z.literal('metrics'),
  group: z.enum(['vendor', 'model', 'purpose']).default('vendor'),
  purpose: z.enum(purposeKeys).optional(),
  page: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(10000000)).default(1),
});

export async function report(raw: Record<string, unknown>): Promise<Report | MetricReport> {
  const metrics = Object.hasOwn(raw, 'view');
  const v = metrics ? metricFilters.parse(raw) : filters.parse(raw);
  return transaction(async (db) => {
    await db.query('set transaction isolation level repeatable read read only');
    const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
    const { current } = (await rows('select ' + monthSql + ' as current'))[0];
    const month = v.month ?? current;
    // 候选、汇总和分页只读两个入口的受理记录，历史页再限定工作台来源。
    const restrict = v.source ? "owner='studio' and source=$2" : "owner in ('studio','local')";
    const scope = `select id,request,job,vendor,connection,alias,upstream,kind,source,
      started,ended,status,code,diagnostic,units,metrics,
      case when purpose in (${literals(purposeKeys)}) then purpose else 'unknown' end as usage_purpose
      from calls where month=$1 and ${restrict} and ${accepted}`;
    const scopeValues = v.source ? [month, v.source] : [month];
    const bind = [...scopeValues];
    let where = ' from visible where true';
    for (const field of ['alias', 'vendor'] as const)
      if (v[field]) where += ' and ' + field + '=$' + bind.push(v[field]);
    if ('purpose' in v && v.purpose) where += ' and usage_purpose=$' + bind.push(v.purpose);
    if (v.status) where += ' and ' + states[v.status];
    if (v.id) {
      const n = '$' + bind.push(v.id);
      where += ' and (id=' + n + ' or request=' + n + ' or job=' + n + ')';
    }
    const selected = `with visible as (${scope}), filtered as (
      select *${metrics ? ',' + measured : ''}${where})`;
    const stats = metrics ? enhanced : aggregate;
    const by = dimensions[v.group];
    const totals = (await rows(`${selected} select ${stats} from filtered`, bind))[0];
    const groups = await rows(
      `${selected} select ${by} as key,${by} as label,${stats} from filtered
       group by ${by} order by tokens desc nulls last,calls desc,key`, bind,
    );
    const extra = metrics ? `,usage_purpose as purpose,${detail} metrics` : '';
    const logs = await rows(
      `${selected} select id,request,job,vendor,connection,alias,upstream,kind,source,
              started,ended,status,${metrics ? "nullif(reason,'unknown')" : 'code'} as code,diagnostic,
              jsonb_strip_nulls(jsonb_build_object('input',units->'input','output',units->'output',
                'total',${total})) as units${extra}
       from filtered order by started desc,id desc limit 25 offset $${bind.length + 1}`,
      [...bind, (v.page - 1) * 25],
    );
    const choices = (await rows(
      `with visible as (${scope})
       select array_agg(distinct vendor) vendors,array_agg(distinct alias) aliases
       ${metrics ? ',array_agg(distinct usage_purpose) purposes' : ''} from visible`, scopeValues,
    ))[0];
    return {
      current, month, totals, groups,
      logs: logs.map((row) => ({
        ...row, diagnostic: isDiagnostic(row.diagnostic) ? row.diagnostic : null,
      })),
      vendors: choices.vendors ?? [],
      aliases: choices.aliases ?? [],
      ...(metrics ? { purposes: choices.purposes ?? [] } : {}),
    };
  });
}
