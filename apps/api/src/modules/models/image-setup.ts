import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connection, isImage, model } from '@gateway/contracts';
import { requireThat } from '@gateway/ai-core';
import { transaction } from '@api/database/db.ts';
import { parseConnection, writeConnection } from '../providers/providers.service.ts';
import { preview, writeModel } from './models.service.ts';

const setup = z.strictObject({
  connection: z.unknown(),
  model: z.record(z.string(), z.unknown()),
  previous: z.strictObject({ connection, model }).optional(),
});

// A single editor owns one connection and one image model. Shared credentials
// must still be edited explicitly on the connection page.
export async function imageSetup(raw: unknown, mode: 'preview' | 'create' | 'edit') {
  const input = setup.parse(raw);
  const parsed = await parseConnection(input.connection);
  const { key, clear, ...c } = parsed;
  const m = model.parse({ ...input.model, connection: c.id ?? randomUUID() });
  requireThat(
    isImage(m) && m.enabled === c.enabled && (!!c.id || c.name === m.name),
    '请检查生图模型和连接设置',
  );
  requireThat(!clear && (!key || !JSON.stringify(m).includes(key)), '密钥只可填在密钥栏');
  requireThat(c.auth !== 'none' || !key, '请在请求头配置 {{apiKey}} 占位符');
  const plans = await preview(m, c);
  if (mode === 'preview') return plans;
  const edit = mode === 'edit';
  requireThat(edit === !!c.id, '模型与连接不匹配');
  return transaction(async (db) => {
    // Lock in a consistent order before checking for other references.
    await db.query('lock table connections, models in share row exclusive mode');
    if (edit) {
      // The two records can also be edited separately. Compare the original
      // non-secret settings while locked, before writing either record or prices.
      const before = input.previous;
      requireThat(before, '请刷新后重新编辑生图配置', 409, 'CONFLICT');
      const { rows } = await db.query(
        `select m.alias, c.cfg=$2::jsonb and m.cfg=$3::jsonb as unchanged
           from models m join connections c on c.id=m.cid where m.cid=$1`,
        [c.id, before.connection, before.model],
      );
      requireThat(
        rows.length === 1 &&
          rows[0].alias === m.alias &&
          rows[0].unchanged &&
          isImage(before.model) &&
          before.connection.name === c.name,
        '连接或模型已变更，请刷新后重新编辑',
        409,
        'CONFLICT',
      );
    }
    const { id } = await writeConnection(db, parsed);
    await writeModel(db, { ...m, connection: id }, edit);
    return { id, alias: m.alias };
  });
}
