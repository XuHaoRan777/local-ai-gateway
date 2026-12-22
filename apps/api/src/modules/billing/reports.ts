import { access } from '../projects/grants.ts';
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

const purposeKeys = [...purposes, 'assistant', 'voice_design', 'unknown'] as const;
const failures = [
  'INVALID', 'UNAVAILABLE', 'CANCELLED', 'RESTART', 'REJECTED', 'TRANSPORT', 'TIMEOUT',
  'FORMAT', 'LIMIT', 'RESULT', 'INCOMPLETE', 'INTERNAL', 'MISSING', 'DISK_FULL', 'NOT_FOUND',
  'SESSION', 'FRAME', 'DISCONNECTED', 'AUDIO_LIMIT', 'CONGESTION', 'SESSION_LIMIT', 'CONFIG_CHANGED',
  'CONFIG_CHECK', 'UPSTREAM', 'UPSTREAM_CLOSED', 'UPSTREAM_RESPONSE', 'HANDSHAKE_TIMEOUT', 'START_FAILED',
];
const blocks = ['PROJECT_MONTHLY_LIMIT', 'PROJECT_CONCURRENCY_LIMIT'];
// 下面所有拼入 SQL 的键和枚举都来自代码常量。用户筛选始终走绑定参数。
const literals = (choices: readonly string[]) => choices.map((k) => `'${k}'`).join(',');
const reason = `case
 when status='blocked' then case when code in (${literals(blocks)}) then code else 'unknown' end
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
    ${latencyKeys.some((k) => k === key) ? "and status<>'blocked'" : ''}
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
 ${counts(blocks, "status='blocked'")} blocks,
 jsonb_build_object(${keys.map((k) =>
    `'${k}',jsonb_build_object('samples',count("${k}"),'value',${latencyKeys.some((v) => v === k) ? 'avg' : 'sum'}("${k}"))`
  ).join(',')}) metrics`;

const publicView = z.strictObject({ view: z.literal('metrics') });
export function ownUsage(owner: string, query: Record<string, unknown>) {
  const metrics = Object.hasOwn(query, 'view');
  if (metrics) publicView.parse(query);
  return one(
    `with current_month as (select ${monthSql} as month)
     select m.month,u.* from current_month m
     cross join lateral (select ${metrics ? enhanced : aggregate} from
       (select status,units${metrics ? ',' + measured : ''} from calls where owner=$1 and month=m.month) own) u`,
    [owner],
  );
}

const dimensions = { vendor: 'vendor', model: 'alias', project: 'space_key', purpose: 'usage_purpose' };
const projectLabel = `case space_key when 'studio' then '工作台' when 'local' then '共享'
  when 'legacy' then '旧记录' else (array_agg(project order by started desc,id desc))[1] end`;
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
const metricFilters = filters.extend({
  view: z.literal('metrics'),
  group: z.enum(['vendor', 'model', 'project', 'purpose']).default('vendor'),
  purpose: z.enum(purposeKeys).optional(),
  projectId: z.union([z.enum(['studio', 'local', 'legacy']), z.uuid()]).optional(),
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
    // 候选、分组、日志、分页与汇总共用同一个授权快照。旧归属不按项目名匹配。
    const restrict = v.source ? " and c.owner='studio' and source=$2"
      : access().isolated ? '' : ' and p.id is null';
    const scope = `select c.*,p.id::text as pid,
      case when c.owner in ('studio','local') then c.owner else coalesce(p.id::text,'legacy') end as space_key,
      case when purpose in (${literals(purposeKeys)}) then purpose else 'unknown' end as usage_purpose
      from calls c left join projects p on c.owner='project:'||p.id
      where month=$1${restrict}`;
    const scopeValues = v.source ? [month, v.source] : [month];
    const bind = [...scopeValues];
    let where = ' from visible where true';
    for (const field of ['alias', 'vendor'] as const)
      if (v[field]) where += ' and ' + field + '=$' + bind.push(v[field]);
    if ('projectId' in v && v.projectId) where += ' and space_key=$' + bind.push(v.projectId.toLowerCase());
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
    const label = v.group === 'project' ? projectLabel : by;
    const totals = (await rows(`${selected} select ${stats} from filtered`, bind))[0];
    const groups = await rows(
      `${selected} select ${by} as key,${label} as label,${stats} from filtered
       group by ${by} order by tokens desc nulls last,calls desc,key`, bind,
    );
    const extra = metrics ? `,
       case when pid is null then space_key else 'project' end as space,pid as "projectId",
       case when pid is not null then project end as "projectName",usage_purpose as purpose,${detail} metrics` : '';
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
    const projects = metrics ? await rows(
      `with visible as (${scope}) select space_key as key,${projectLabel} as label
       from visible group by space_key order by label,key`, scopeValues,
    ) : [];
    return {
      current, month, totals, groups,
      logs: logs.map((row) => ({
        ...row, diagnostic: isDiagnostic(row.diagnostic) ? row.diagnostic : null,
      })),
      vendors: choices.vendors ?? [],
      aliases: choices.aliases ?? [],
      ...(metrics ? { projects, purposes: choices.purposes ?? [] } : {}),
    };
  });
}
