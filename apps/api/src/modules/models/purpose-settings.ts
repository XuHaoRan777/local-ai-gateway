import type { PoolClient } from 'pg';
import { z } from 'zod';
import { requireThat } from '@gateway/ai-core';
import { alias, type Model, type Connection } from '@gateway/contracts';
import { kindOf, protocols } from '@gateway/contracts/catalog.ts';
import { currentConfig } from './operations.ts';
import {
  baseOf,
  defaultKinds,
  isSpecial,
  purposes,
  specials,
  type PurposeDefault,
  type Purpose,
} from '@gateway/contracts/purposes.ts';
import { hash, q, transaction } from '@api/database/db.ts';
import { PurposeViews, selectedRows, type CatalogRow } from './purpose-catalog.ts';
import {
  changeBinding,
  readBindings,
  routeSnapshot,
} from './purpose-routing.ts';
import { invalidate, studioTarget, withConfiguration } from './verification.ts';

export async function settingsRows(db?: PoolClient) {
  const sql = `select case when exists (
      select 1 from voice_designs d where d.provider_voice_id = any(
        array(select jsonb_array_elements_text(m.cfg->'voices'))
      )
    ) then m.cfg-'voices' else m.cfg end model, c.cfg endpoint, c.secret is not null as keyed
    from models m join connections c on c.id=m.cid
    where m.cfg->>'protocol'=any($1::text[])
      and (not (m.cfg ? 'voices') or jsonb_typeof(m.cfg->'voices')='array')
    order by m.alias`;
  const rows: { model: Model; endpoint: Connection; keyed: boolean }[] = db
    ? (await db.query(sql, [protocols])).rows
    : await q(sql, [protocols]);
  return rows.filter(({ model, endpoint }) => currentConfig(model, endpoint));
}

export function catalogRows(rows: Awaited<ReturnType<typeof settingsRows>>): CatalogRow[] {
  return rows.map(({ model: cfg, endpoint: { base, auth, enabled }, keyed }) =>
    ({ cfg, base, auth, connected: enabled, keyed }));
}

function choices(rows: CatalogRow[], purpose: Purpose) {
  const family = rows.filter((row) => kindOf(row.cfg) === defaultKinds[baseOf(purpose)]);
  const candidates = family.flatMap((row) => {
    const cfg = { ...row.cfg, [purpose === 'image_edit' ? 'editPrimary' : 'primary']: true };
    const option = new PurposeViews([{ ...row, cfg }], new Map()).entry(purpose);
    return option.status === 'callable' ? [cfg.alias] : [];
  });
  return { family, candidates };
}

function describeSetting(views: PurposeViews, purpose: Purpose): PurposeDefault {
  const { rows, bindings } = views;
  const { family, candidates } = choices(rows, purpose);
  const assigned = isSpecial(purpose) ? bindings.get(purpose) : undefined;
  const selected = selectedRows(rows, bindings, purpose);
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

const edit = z.strictObject({ purpose: z.enum(specials), revision: z.string().min(1) });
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
    const { views, before, changed } = await transaction(async (db) => {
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
