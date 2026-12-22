import type { PoolClient } from 'pg';
import { designOrigin, Fault, requireThat } from '@gateway/ai-core';
import { designLimits, type StudioDesign } from '@gateway/contracts/voice-designs.ts';
import { isDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { testOnly } from '@api/common/http.ts';
import { decrypt, hash, one, q, voiceTargetVersion } from '@api/database/db.ts';
import { readModel } from '../models/models.service.ts';
import { modelVersion, routeSnapshot } from '../models/purpose-routing.ts';
import { checkStudioTarget, studioTarget, withConfiguration } from '../models/verification.ts';

export type DesignRow = {
  id: string;
  alias: string;
  upstream: string;
  connection_id: string;
  target_version: string;
  provider_voice_id: string | null;
  status: StudioDesign['status'];
  remote_deletion: StudioDesign['remoteDeletion'];
  created_at: Date;
  checked_at: Date | null;
};

export async function findDesign(owner: string, id: string, db?: PoolClient): Promise<DesignRow> {
  const sql = 'select * from voice_designs where owner=$1 and id=$2';
  const args = [owner, id];
  const row = db ? (await db.query(sql + ' for update', args)).rows[0] : await one(sql, args);
  requireThat(row, '音色不存在', 404, 'NOT_FOUND');
  return row;
}

async function targetFor(owner: string, alias: string) {
  const studio = owner === 'studio';
  const selected = await readModel(studio ? alias : undefined, 'speech');
  const { m, c, secret } = selected;
  const origin = designOrigin(m, c, testOnly);
  if (!origin || !secret || !c.id || m.connection !== c.id ||
      await one('select 1 from models where cid=$1 and alias<>$2', [c.id, m.alias])) return;
  let key;
  try {
    key = decrypt(secret, c.id);
  } catch {
    return;
  }
  if (!key) return;
  const ref = studio ? studioTarget(m.alias) : undefined;
  const version = modelVersion(m.alias);
  const route = selected.route ?? (studio ? undefined :
    { ...routeSnapshot('speech', new Map()), alias: m.alias, modelVersion: version });
  return { m, c, key, credentialVersion: hash(secret), route, origin, ref, version,
    binding: voiceTargetVersion(origin, key) };
}

export type Target = NonNullable<Awaited<ReturnType<typeof targetFor>>>;

export function matches(row: DesignRow, target?: Target): target is Target {
  return !!target && row.alias === target.m.alias && row.connection_id === target.c.id &&
    row.upstream === target.m.upstream && row.target_version === target.binding;
}

export async function confirmTarget(db: PoolClient, target: Target) {
  const { c, m, ref, version } = target;
  const shared = await db.query('select 1 from models where cid=$1 and alias<>$2', [c.id, m.alias]);
  requireThat(!shared.rowCount && modelVersion(m.alias) === version,
    '音色目标已变化，请重新确认', 409, 'UNAVAILABLE');
  if (ref) checkStudioTarget(m.alias, ref);
}

export function describe(row: DesignRow, target?: Target): StudioDesign {
  const bound = matches(row, target);
  return {
    id: row.id, alias: row.alias, createdAt: row.created_at.toISOString(),
    checkedAt: row.checked_at?.toISOString() ?? null, status: row.status,
    available: bound && !!row.provider_voice_id && row.status === 'ready',
    remoteDeletion: row.remote_deletion,
    ...(bound && target.ref ? { targetRef: target.ref } : {}),
  };
}

// 外呼期间用户可以改绑或换证。回包按此时的配置投影，不继续展示过时的可用性。
export async function currentEntry(owner: string, id: string) {
  const row = await findDesign(owner, id);
  return describe(row, await selectedTarget(owner, row.alias));
}

export async function selectedTarget(owner: string, alias: string) {
  try {
    return await withConfiguration(() => targetFor(owner, alias));
  } catch (error) {
    // 配置停用、密文不可读或默认项不可用时，仍允许查本地记录和停用。
    if (error instanceof Fault && error.status === 422) return;
    throw error;
  }
}

export async function catalog(owner: string) {
  const rows: DesignRow[] = await q('select * from voice_designs where owner=$1 order by created_at desc', [owner]);
  const aliases = owner === 'studio'
    ? (await q("select alias from models where cfg->>'protocol'='Qwen TTS' order by alias")).map(r => r.alias)
    : [''];
  const targets = new Map<string, Target>();
  for (const alias of aliases) {
    const target = await selectedTarget(owner, alias);
    if (target) targets.set(target.m.alias, target);
  }
  return {
    targets: [...targets].map(([alias, t]) => ({ alias, limits: designLimits, ...(t.ref ? { targetRef: t.ref } : {}) })),
    designs: rows.map(row => describe(row, targets.get(row.alias))),
  };
}

export async function detail(owner: string, id: string) {
  const row = await one(`select d.*,c.request,c.diagnostic from voice_designs d
    join calls c on c.id=d.call_id and c.owner=d.owner where d.owner=$1 and d.id=$2`, [owner, id]);
  requireThat(row, '音色不存在', 404, 'NOT_FOUND');
  return {
    ...describe(row, await selectedTarget(owner, row.alias)),
    originalRequestId: row.request, diagnostic: isDiagnostic(row.diagnostic) ? row.diagnostic : null,
  };
}

export function requireTarget(target: Target | undefined, ref?: string): asserts target is Target {
  requireThat(!ref || target?.ref === ref, '请重新确认音色目标', 409, 'UNAVAILABLE');
  requireThat(target, '该空间未配置可用的百炼北京音色目标', 422, 'UNAVAILABLE');
  requireThat(target.ref === ref, '请先确认音色目标', 409, 'UNAVAILABLE');
}
