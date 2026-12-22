import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { requireThat } from '@gateway/ai-core';
import type { Model } from '@gateway/contracts';
import { kindOf } from '@gateway/contracts/catalog.ts';
import {
  baseOf,
  isSpecial,
  specials,
  type Purpose,
  type SpecialPurpose,
} from '@gateway/contracts/purposes.ts';
import { q } from '@api/database/db.ts';

export type Bindings = Map<SpecialPurpose, string | null>;
export async function readBindings(db?: PoolClient): Promise<Bindings> {
  const sql = 'select purpose,alias from purpose_defaults where purpose=any($1::text[])';
  const args = [specials];
  const rows = db ? (await db.query(sql, args)).rows : await q(sql, args);
  return new Map(rows.map(({ purpose, alias }) => [purpose, alias]));
}

export function assignment(p: Purpose, bindings: Bindings) {
  return isSpecial(p) ? bindings.get(p) : undefined;
}

const versions = new Map<Purpose, string>();
export function changeBinding(purpose: Purpose) {
  versions.set(purpose, randomUUID());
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

export function routeSnapshot(purpose: Purpose, bindings: Bindings) {
  const assigned = assignment(purpose, bindings);
  return {
    purpose,
    assigned,
    specialVersion: isSpecial(purpose) && versions.get(purpose),
    baseVersion: assigned === undefined && versions.get(baseOf(purpose)),
  };
}
export type RouteSnapshot = ReturnType<typeof routeSnapshot> & {
  alias: string;
  modelVersion: string;
};

export async function routeCurrent(route: RouteSnapshot, db?: PoolClient) {
  const { purpose, alias } = route;
  // 首次指定专项时表里还没有对应行，受理期间也须防止插入。
  if (db && isSpecial(purpose)) await db.query('lock table purpose_defaults in share mode');
  const bindings = isSpecial(purpose) ? await readBindings(db) : new Map();
  const current = routeSnapshot(purpose, bindings);
  return (
    current.assigned === route.assigned &&
    current.specialVersion === route.specialVersion &&
    current.baseVersion === route.baseVersion &&
    route.modelVersion === models.get(alias)
  );
}

export async function checkRoute(route: RouteSnapshot, db: PoolClient) {
  requireThat(
    await routeCurrent(route, db),
    '用途默认项已变更，请重新提交',
    409,
    'UNAVAILABLE',
  );
}
