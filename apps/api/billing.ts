import type { PoolClient } from 'pg';
import { kindOf } from '../../packages/contracts/catalog.ts';
import type { Connection, Model } from '../../packages/contracts/index.ts';
import type { Rate, Units } from '../../packages/contracts/billing.ts';
import { Fault, requireThat } from '../../packages/model-core/request.ts';
import { transaction } from './db.ts';
import { measure, quantities } from './money.ts';

export const monthSql = "to_char(clock_timestamp() at time zone 'Asia/Shanghai','YYYY-MM')";
export const aggregate = `
 count(*) filter(where status<>'blocked')::int calls,
 count(*) filter(where status='succeeded')::int success,
 count(*) filter(where status in ('failed','interrupted'))::int failed,
 count(*) filter(where status='blocked')::int blocked,
 count(*) filter(where status='active')::int active,
 count(*) filter(where ended is not null and cost is null)::int unknown,
 count(*) filter(where cost is null and reserved is null)::int uncovered,
 count(*) filter(where cost>reserved)::int excess,
 coalesce(sum(cost),0) cost,
 coalesce(sum(reserved) filter(where cost is null),0) held`;
export const balances = `
 with projects as (select 'studio' as owner,'个人工作台' as project,true enabled
                   union all select id::text,name,enabled from tokens),
 usage as (select owner,${aggregate} from calls where month=$1 group by owner)
 select p.*,amount,amount-coalesce(cost,0)-coalesce(held,0) available,
 coalesce(cost,0) cost,coalesce(held,0) held,coalesce(calls,0) calls,coalesce(success,0) success,
 coalesce(failed,0) failed,coalesce(blocked,0) blocked,coalesce(active,0) active,coalesce(unknown,0) unknown,
 coalesce(uncovered,0) uncovered,coalesce(excess,0) excess
 from projects p left join budgets using(owner) left join usage using(owner)`;

// One short transaction per admission. All writers for the same project take the same lock.
// Never hold a DB connection while waiting for a vendor or for a queued job.
export async function lockOwner(db: PoolClient, owner: string) {
  await db.query("select pg_advisory_xact_lock(hashtextextended('budget:'||$1,0))", [owner]);
}
export type Intent = {
  owner: string;
  request: string;
  m: Model;
  c: Connection;
  source: 'image' | 'assistant' | 'chat' | 'speech' | 'realtime';
  job?: string;
  units?: Units;
};
export function vendor(c: Connection) {
  return c.vendor && c.vendor !== '自定义' ? c.vendor : c.name;
}
export async function admit(db: PoolClient, { owner, request, m, c, source, job, units = {} }: Intent) {
  const config = (
    await db.query(
      `select rate from models m join connections c on c.id=m.cid
 left join prices p on p.alias=m.alias where m.alias=$1 and m.cfg=$2 and c.cfg=$3 for share of m,c`,
      [m.alias, m, c],
    )
  ).rows[0];
  requireThat(config, '模型配置已更新，请重新提交', 409, 'UNAVAILABLE');
  const rate: Rate | null = config.rate;
  const reserved = measure(rate, units, true);
  await lockOwner(db, owner);
  const { started, month } = (
    await db.query(
      `select t started,to_char(t at time zone 'Asia/Shanghai','YYYY-MM') as month from (select clock_timestamp() t) s`,
    )
  ).rows[0];
  // Unlimited projects skip the ledger scan. For capped projects, only read this owner's month.
  const account = (
    await db.query(
      `
 select case when $2='studio' then '个人工作台' else t.name end project,
        $2='studio' or coalesce(t.enabled,false) enabled,
        b.amount,b.amount=0 paused,coalesce(s.uncovered,false) uncovered,
        b.amount < coalesce(s.committed,0)+$3::numeric insufficient
 from (select $2::text owner) p
 left join tokens t on t.id::text=p.owner
 left join budgets b using(owner)
 left join lateral (
   select sum(coalesce(cost,reserved)) committed,bool_or(cost is null and reserved is null) uncovered
   from calls where month=$1 and owner=b.owner
 ) s on true`,
      [month, owner, reserved],
    )
  ).rows[0];
  requireThat(account?.enabled, '项目已停用', 403, 'FORBIDDEN');
  let error: Fault | undefined;
  if (account.amount != null) {
    if (account.paused) error = new Fault('项目预算为零，已暂停调用', 402, 'BUDGET_EXCEEDED');
    else if (reserved == null)
      error = new Fault('项目设有预算，请先为模型配置价格', 402, 'PRICE_REQUIRED');
    else if (account.uncovered)
      error = new Fault('本月有未定价的调用，请先在调用日志中核账', 402, 'COST_UNKNOWN');
    else if (account.insufficient)
      error = new Fault('本月剩余预算不足以预占此次调用，请检查项目预算', 402, 'BUDGET_EXCEEDED');
  }
  const { id } = (
    await db.query(
      `insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
 started,month,status,code,units,rate,reserved,cost,ended)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
      [
        request,
        error ? null : job,
        owner,
        account.project,
        vendor(c),
        c.name,
        m.alias,
        m.upstream,
        kindOf(m),
        source,
        started,
        month,
        error ? 'blocked' : 'active',
        error?.code,
        quantities(units),
        rate,
        error ? null : reserved,
        error ? '0' : null,
        error ? started : null,
      ],
    )
  ).rows[0];
  return { id: id as string, error };
}
export async function beginCall(intent: Intent) {
  const result = await transaction((db) => admit(db, intent));
  if (result.error) throw result.error;
  return result.id;
}
type Outcome = { units?: Units; code?: string; free?: boolean; known?: boolean };
export async function settle(
  db: PoolClient,
  owner: string,
  key: { job: string } | { id: string },
  outcome: Outcome,
) {
  await lockOwner(db, owner);
  const row = (
    await db.query(
      `select id,rate,units from calls where ${'job' in key ? 'job' : 'id'}=$1 and status='active' and owner=$2 for update`,
      ['job' in key ? key.job : key.id, owner],
    )
  ).rows[0];
  if (!row) return; // Legacy image jobs submitted before this migration have no admission.
  const units = quantities({ ...row.units, ...outcome.units });
  const cost = outcome.free ? '0' : outcome.code && !outcome.known ? null : measure(row.rate, units);
  await db.query(
    `update calls set ended=clock_timestamp(),status=$2,code=$3,units=$4,cost=$5,original=$5 where id=$1`,
    [row.id, outcome.code ? 'failed' : 'succeeded', outcome.code, units, cost],
  );
}
export const endCall = (owner: string, id: string, outcome: Outcome) =>
  transaction((db) => settle(db, owner, { id }, outcome));

export async function metered<T>(intent: Intent, fn: (units: Units) => Promise<T>) {
  const id = await beginCall(intent);
  const units: Units = {};
  let result: T;
  try {
    result = await fn(units);
  } catch (e) {
    const code = e instanceof Fault ? e.code : 'INTERNAL';
    await endCall(intent.owner, id, {
      code,
      known: Object.keys(units).length > 0,
      free: code === 'REJECTED' && intent.source !== 'speech',
      units,
    });
    throw e;
  }
  await endCall(intent.owner, id, { units });
  return result;
}
