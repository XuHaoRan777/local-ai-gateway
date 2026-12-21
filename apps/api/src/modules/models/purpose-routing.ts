import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { requireThat } from '@gateway/ai-core';
import { type SpecialPurpose } from '@gateway/contracts/purposes.ts';
import { q } from '@api/database/db.ts';

export type Bindings = Map<SpecialPurpose, string | null>;
export async function readBindings(db?: PoolClient): Promise<Bindings> {
  const sql = 'select purpose,alias from purpose_defaults';
  const rows = db ? (await db.query(sql)).rows : await q(sql);
  return new Map(rows.map(({ purpose, alias }) => [purpose, alias]));
}

// 仅十个专用项。提交后换代，避免切走又切回时，旧请求、编辑或票据重新生效。
const versions = new Map<SpecialPurpose, string>();
export function changeBinding(purpose: SpecialPurpose) {
  versions.set(purpose, randomUUID());
}

export function routeSnapshot(purpose: SpecialPurpose, bindings: Bindings) {
  return { purpose, assigned: bindings.get(purpose), version: versions.get(purpose) };
}
export type RouteSnapshot = ReturnType<typeof routeSnapshot>;

export async function routeCurrent(route: RouteSnapshot, db?: PoolClient) {
  // 跟随状态没有行，行锁不能阻止首次指定。与映射写入互斥至受理事务提交。
  if (db) await db.query('lock table purpose_defaults in share mode');
  const current = await readBindings(db);
  return (
    route.assigned === current.get(route.purpose) && route.version === versions.get(route.purpose)
  );
}

export async function checkRoute(route: RouteSnapshot, db: PoolClient) {
  requireThat(await routeCurrent(route, db), '用途默认项已变更，请重新提交', 409, 'UNAVAILABLE');
}
