import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { requireThat } from '@gateway/ai-core';
import type { Model } from '@gateway/contracts';
import { kindOf } from '@gateway/contracts/catalog.ts';
import {
  baseOf,
  isSpecial,
  purposes,
  specials,
  type Purpose,
  type SpecialPurpose,
} from '@gateway/contracts/purposes.ts';
import { q } from '@api/database/db.ts';
import { projectOwner } from '../projects/grants.ts';

export type Bindings = Map<SpecialPurpose, string | null>;
export type Overrides = Map<Purpose, string | null>;
export async function readBindings(db?: PoolClient): Promise<Bindings> {
  const sql = 'select purpose,alias from purpose_defaults where purpose=any($1::text[])';
  const args = [specials];
  const rows = db ? (await db.query(sql, args)).rows : await q(sql, args);
  return new Map(rows.map(({ purpose, alias }) => [purpose, alias]));
}

export async function readOverrides(
  owner: string | undefined,
  db?: PoolClient,
): Promise<Overrides | undefined> {
  if (!owner) return;
  const sql = `select purpose,alias from project_purpose_defaults
    where project_id=$1 and purpose=any($2::text[])`;
  const args = [owner.slice(8), purposes];
  const rows = db ? (await db.query(sql, args)).rows : await q(sql, args);
  return new Map(rows.map(({ purpose, alias }) => [purpose, alias]));
}

// 只继承全局同一用途。全局专项继续跟随时，不能经过项目的基础项。
export function assignment(p: Purpose, bindings: Bindings, overrides?: Overrides) {
  const local = overrides?.get(p);
  return local !== undefined ? local : isSpecial(p) ? bindings.get(p) : undefined;
}

const versions = new Map<string, string>();
const key = (p: Purpose, owner?: string) => (owner ?? 'global') + ':' + p;
export function changeBinding(purpose: Purpose, owner?: string) {
  versions.set(key(purpose, owner), randomUUID());
}

export function basePurpose(kind: ReturnType<typeof kindOf>, edit = false) {
  return kind === 'image'
    ? edit
      ? 'image_edit'
      : 'image_generate'
    : kind === 'text'
      ? 'chat'
      : kind;
}

// 仅在提交后换代。基础角色与模型配置分开，避免全局切换影响独立指定的同一模型。
export function changeRoles(before?: Model, after?: Model) {
  for (const role of ['primary', 'editPrimary'] as const) {
    const purpose = (m?: Model) => m?.[role] && basePurpose(kindOf(m), role === 'editPrimary');
    const prev = purpose(before),
      next = purpose(after);
    if (prev === next) continue;
    if (prev) changeBinding(prev);
    if (next) changeBinding(next);
  }
}
const models = new Map<string, string>();
export function modelVersion(alias: string) {
  const generation = models.get(alias) ?? randomUUID();
  models.set(alias, generation);
  return generation;
}
export function changeModel(alias: string) {
  models.delete(alias);
}

export function routeSnapshot(
  purpose: Purpose,
  bindings: Bindings,
  owner?: string,
  overrides?: Overrides,
) {
  const local = overrides?.get(purpose);
  const assigned = assignment(purpose, bindings, overrides);
  return {
    purpose,
    owner,
    assigned,
    projectMode: local === undefined ? 'inherit' : local === null ? 'off' : 'assign',
    projectVersion: owner && versions.get(key(purpose, owner)),
    specialVersion: local === undefined && isSpecial(purpose) && versions.get(key(purpose)),
    baseVersion: assigned === undefined && versions.get(key(baseOf(purpose))),
  } as const;
}
export type RouteSnapshot = ReturnType<typeof routeSnapshot> & {
  alias: string;
  modelVersion: string;
};

export async function routeCurrent(route: RouteSnapshot, db?: PoolClient) {
  const { purpose, owner, alias } = route;
  // 无行也要互斥，避免在受理检查和 COMMIT 之间首次覆盖。
  if (db) {
    if (owner) await db.query('lock table project_purpose_defaults in share mode');
    if (isSpecial(purpose)) await db.query('lock table purpose_defaults in share mode');
  }
  const bindings = isSpecial(purpose) ? await readBindings(db) : new Map();
  const overrides = await readOverrides(owner, db);
  const current = routeSnapshot(purpose, bindings, owner, overrides);
  return (
    current.assigned === route.assigned &&
    current.projectMode === route.projectMode &&
    current.projectVersion === route.projectVersion &&
    current.specialVersion === route.specialVersion &&
    current.baseVersion === route.baseVersion &&
    route.modelVersion === models.get(alias)
  );
}

export async function checkRoute(route: RouteSnapshot, db: PoolClient) {
  requireThat(
    route.owner === projectOwner() && (await routeCurrent(route, db)),
    '用途默认项已变更，请重新提交',
    409,
    'UNAVAILABLE',
  );
}
