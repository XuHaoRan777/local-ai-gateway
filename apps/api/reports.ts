import { z } from 'zod';
import { alias } from '../../packages/contracts/index.ts';
import { kindOf } from '../../packages/contracts/catalog.ts';
import { options, type Report } from '../../packages/contracts/billing.ts';
import { requireThat } from '../../packages/model-core/request.ts';
import { aggregate, balances, monthSql, lockOwner, vendor } from './billing.ts';
import { amount, price } from './money.ts';
import { one, q, transaction } from './db.ts';

const owner = z.union([z.uuid(), z.literal('studio')]);
export async function saveRate(raw: unknown) {
  const v = z.strictObject({ alias, rate: price.nullable() }).parse(raw);
  return transaction(async (db) => {
    const m = (await db.query('select cfg from models where alias=$1 for update', [v.alias])).rows[0]
      ?.cfg;
    requireThat(m, '找不到模型', 404);
    if (!v.rate) await db.query('delete from prices where alias=$1', [v.alias]);
    else {
      requireThat(options[kindOf(m)].includes(v.rate.unit), '计价方式与模型不匹配');
      await db.query(
        `insert into prices(alias,rate) values($1,$2)
    on conflict(alias) do update set rate=$2,changed=clock_timestamp()`,
        [v.alias, v.rate],
      );
    }
    return { ok: true };
  });
}
export async function saveBudget(raw: unknown) {
  const v = z.strictObject({ owner, amount: amount.nullable() }).parse(raw);
  return transaction(async (db) => {
    await lockOwner(db, v.owner);
    if (v.owner !== 'studio')
      requireThat(
        (await db.query('select 1 from tokens where id=$1 for share', [v.owner])).rowCount,
        '找不到项目',
        404,
      );
    if (v.amount == null) await db.query('delete from budgets where owner=$1', [v.owner]);
    else
      await db.query('insert into budgets values($1,$2) on conflict(owner) do update set amount=$2', [
        v.owner,
        v.amount,
      ]);
    return { ok: true };
  });
}
export async function reconcile(raw: unknown) {
  const v = z.strictObject({ id: z.uuid(), amount, previous: amount.nullable() }).parse(raw);
  return transaction(async (db) => {
    const row = (
      await db.query("select owner from calls where id=$1 and status not in ('active','blocked')", [
        v.id,
      ])
    ).rows[0];
    requireThat(row, '请选择已结束的调用', 409);
    await lockOwner(db, row.owner);
    const result = await db.query(
      `update calls set cost=$2,reconciled=clock_timestamp() where id=$1 and cost is not distinct from $3::numeric`,
      [v.id, v.amount, v.previous],
    );
    requireThat(result.rowCount, '费用已发生变化，请刷新日志', 409, 'CONFLICT');
    await db.query('insert into adjustments(call_id,previous,amount) values($1,$2,$3)', [
      v.id,
      v.previous,
      v.amount,
    ]);
    return { ok: true };
  });
}
export async function adjustments(raw: unknown) {
  const { id } = z.strictObject({ id: z.uuid() }).parse(raw);
  return q('select previous,amount,changed from adjustments where call_id=$1 order by id desc', [id]);
}
export async function ownUsage(project: string) {
  const { month } = await one('select ' + monthSql + ' as month');
  const balance = await one('select * from (' + balances + ') b where owner=$2', [month, project]);
  return { ...balance, month, currency: 'CNY' };
}

const dimensions = { vendor: 'vendor', model: 'alias', project: 'owner' };
const states = {
  pending: 'ended is not null and cost is null',
  active: "status='active'",
  succeeded: "status='succeeded'",
  failed: "status in ('failed','interrupted')",
  blocked: "status='blocked'",
  excess: 'cost>reserved',
};
const filters = z.strictObject({
  month: z
    .string()
    .regex(/^20\d\d-(0[1-9]|1[012])$/)
    .optional(),
  owner: owner.optional(),
  alias: alias.optional(),
  vendor: z.string().max(100).optional(),
  group: z.enum(['vendor', 'model', 'project']).default('vendor'),
  status: z.enum(['pending', 'active', 'succeeded', 'failed', 'blocked', 'excess']).optional(),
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
    for (const field of ['owner', 'alias', 'vendor'] as const)
      if (v[field]) where += ' and ' + field + '=$' + bind.push(v[field]);
    if (v.status) where += ' and ' + states[v.status];
    if (v.id) {
      const n = '$' + bind.push(v.id);
      where += ' and (id=' + n + ' or request=' + n + ' or job=' + n + ')';
    }
    const totals = (
      await rows(
        `select ${aggregate},
    sum(coalesce((units->>'total')::bigint,(units->>'input')::bigint+(units->>'output')::bigint)) as tokens,
    sum((units->>'images')::bigint) as images,
    sum((units->>'characters')::bigint) filter(where status='succeeded') as characters,
    sum((units->>'ms')::bigint) as ms
    ${where}`,
        bind,
      )
    )[0];
    const by = dimensions[v.group];
    const label = v.group === 'project' ? '(array_agg(project order by started desc))[1]' : by;
    const groups = await rows(
      `select ${by} as key,${label} as label,${aggregate} ${where}
    group by ${by} order by cost desc,calls desc,key`,
      bind,
    );
    const logs = await rows(
      'select *' + where + ' order by started desc,id desc limit 25 offset $' + (bind.length + 1),
      [...bind, (v.page - 1) * 25],
    );
    const budgets = await rows(balances + " order by (owner='studio') desc,enabled desc,project,owner", [
      current,
    ]);
    const prices = (
      await rows(`select m.cfg as model,c.cfg as conn,p.rate,p.changed from models m join connections c on m.cid=c.id
    left join prices p on p.alias=m.alias order by m.alias`)
    ).map(({ model: m, conn, rate, changed }) => ({
      alias: m.alias,
      name: m.name,
      kind: kindOf(m),
      upstream: m.upstream,
      vendor: vendor(conn),
      rate,
      changed,
    }));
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
      budgets,
      prices,
      projects,
      vendors: choices.vendors ?? [],
      aliases: choices.aliases ?? [],
    };
  });
}
