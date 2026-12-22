import { z } from 'zod';
import type { PoolClient } from 'pg';
import { requireThat } from '@gateway/ai-core';
import type { ProjectLimitEdit, ProjectLimits } from '@gateway/contracts/projects.ts';
import { authorizedTransaction } from './grants.ts';

const limit = z.int().min(0).max(2147483647).nullable();
const edit = z.strictObject({ revision: z.uuid(), monthlyCalls: limit, concurrentCalls: limit });

// 受理和管理使用同一口径。保留数据库原始时间精度，跨月时也只读一次时钟。
export async function occupancy(db: PoolClient, id: string) {
  const { rows } = await db.query<ProjectLimits & { started: string; name: string }>(
    `with instant as materialized (select clock_timestamp() as t),
          period as (select t, to_char(t at time zone 'Asia/Shanghai','YYYY-MM') as month from instant)
     select p.revision, p.name, monthly_call_limit as "monthlyCalls",
       concurrent_call_limit as "concurrentCalls", period.t::text as started, period.month,
       (select count(*)::int from calls where owner='project:'||p.id and month=period.month
          and status<>'blocked') as used,
       (select count(*)::int from calls where owner='project:'||p.id and status='active') as active
     from projects p cross join period where p.id=$1`,
    [id],
  );
  requireThat(rows[0], '项目不存在', 404, 'NOT_FOUND');
  return rows[0];
}

export function projectLimits(id: string, change?: { body: unknown }): Promise<ProjectLimits> {
  const project = z.uuid().parse(id);
  const input: ProjectLimitEdit | undefined = change && edit.parse(change.body);
  return authorizedTransaction(async (db) => {
    if (input) {
      const row = (
        await db.query('select enabled, revision from projects where id=$1 for update', [project])
      ).rows[0];
      requireThat(row, '项目不存在', 404, 'NOT_FOUND');
      requireThat(row.enabled, '项目已停用，限额只读', 409, 'CONFLICT');
      requireThat(row.revision === input.revision, '项目已更新，请刷新后重试', 409, 'CONFLICT');
      await db.query(
        `update projects set monthly_call_limit=$2, concurrent_call_limit=$3,
           revision=gen_random_uuid() where id=$1`,
        [project, input.monthlyCalls, input.concurrentCalls],
      );
    }
    const { revision, monthlyCalls, concurrentCalls, month, used, active } = await occupancy(
      db,
      project,
    );
    return { revision, monthlyCalls, concurrentCalls, month, used, active };
  });
}
