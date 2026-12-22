import { systemVoices } from './voices.ts';
import { projectOwner, authorizedTransaction } from '../projects/grants.ts';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { requireThat } from '@gateway/ai-core';
import { alias, type Model, type Connection } from '@gateway/contracts';
import { purposeOf } from '@gateway/contracts/catalog.ts';
import {
  baseOf,
  defaultKinds,
  isSpecial,
  purposes,
  specials,
  type PurposeDefault,
  type Purpose,
} from '@gateway/contracts/purposes.ts';
import { hash, q } from '@api/database/db.ts';
import { PurposeViews, selectedRows, type CatalogRow } from './purpose-catalog.ts';
import { changeBinding, readBindings, routeSnapshot } from './purpose-routing.ts';
import { invalidate, studioTarget, withConfiguration } from './verification.ts';

export async function settingsRows(db?: PoolClient) {
  const sql = `select m.cfg model, c.cfg endpoint, c.secret is not null as keyed,
    exists(select 1 from models other where other.cid=m.cid and other.alias<>m.alias) as shared
    from models m join connections c on c.id=m.cid order by m.alias`;
  const rows: { model: Model; endpoint: Connection; keyed: boolean; shared: boolean }[] = db
    ? (await db.query(sql)).rows
    : await q(sql);
  return rows;
}

export function catalogRows(rows: Awaited<ReturnType<typeof settingsRows>>): CatalogRow[] {
  return rows.map(({ model: cfg, endpoint: { base, auth, enabled, timeout }, keyed, shared }) => {
    const row = { cfg, base, auth, connected: enabled, timeout, keyed, shared };
    if (!projectOwner()) return row;
    if (!['speech', 'realtime'].includes(purposeOf(cfg))) return { ...row, cfg: { ...cfg, voices: [] } };
    const voices = systemVoices(cfg, base);
    return { ...row, cfg: { ...cfg, voices }, voiceBlocked: !voices.length };
  });
}

function describeSetting(views: PurposeViews, purpose: Purpose): PurposeDefault {
  const { rows, bindings } = views;
  const base = baseOf(purpose);
  const family = rows.filter((row) => purposeOf(row.cfg) === defaultKinds[base]);
  const assigned = isSpecial(purpose) ? bindings.get(purpose) : undefined;
  const selected = selectedRows(rows, bindings, purpose);
  const candidates = family.flatMap((row) => {
    const cfg = { ...row.cfg, [purpose === 'image_edit' ? 'editPrimary' : 'primary']: true };
    const option = new PurposeViews([{ ...row, cfg }], new Map()).entry(purpose);
    return option.status === 'callable' ? [cfg.alias] : [];
  });
  const revision = hash(
    JSON.stringify([
      isSpecial(purpose) ? routeSnapshot(purpose, bindings) : purpose,
      family.map((row) => [row, studioTarget(row.cfg.alias)]),
    ]),
  );
  return {
    ...views.entry(purpose),
    configuredAlias:
      assigned !== undefined ? assigned : selected.length === 1 ? selected[0].cfg.alias : null,
    candidates,
    revision,
  };
}

export async function purposeDefaults(rows: Awaited<ReturnType<typeof settingsRows>>) {
  const views = new PurposeViews(catalogRows(rows), await readBindings());
  return purposes.map((purpose) => describeSetting(views, purpose));
}

const edit = z.strictObject({
  purpose: z.enum(specials),
  revision: z.string().min(1),
});
const write = z.discriminatedUnion('mode', [
  edit.extend({ mode: z.literal('assign'), alias }),
  edit.extend({ mode: z.literal('off') }),
  edit.extend({ mode: z.literal('inherit') }),
]);

export function savePurpose(raw: unknown) {
  const input = write.parse(raw);
  const { purpose, mode } = input;
  const next = mode === 'assign' ? input.alias : mode === 'off' ? null : undefined;
  return withConfiguration(async () => {
    const { views, before, changed } = await authorizedTransaction(async (db) => {
      await db.query(
        'lock table connections, models, purpose_defaults in share row exclusive mode',
      );
      const views = new PurposeViews(catalogRows(await settingsRows(db)), await readBindings(db));
      const before = describeSetting(views, purpose);
      requireThat(
        input.revision === before.revision,
        '配置已变化，请刷新后重新选择',
        409,
        'CONFLICT',
      );
      requireThat(
        !next || before.candidates.includes(next),
        '不支持该用途或目标不可用',
        422,
        'UNAVAILABLE',
      );
      const changed = views.bindings.get(purpose) !== next;
      if (changed) {
        if (next === undefined) {
          await db.query('delete from purpose_defaults where purpose=$1', [purpose]);
          views.bindings.delete(purpose);
        } else {
          await db.query(
            `insert into purpose_defaults(purpose,alias) values($1,$2)
            on conflict(purpose) do update set alias=excluded.alias`,
            [purpose, next],
          );
          views.bindings.set(purpose, next);
        }
      }
      return { views, before, changed };
    });
    if (changed) {
      changeBinding(purpose);
      if (before.configuredAlias) invalidate(before.configuredAlias, purpose);
    }
    return describeSetting(views, purpose);
  });
}
