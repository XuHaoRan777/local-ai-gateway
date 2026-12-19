import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isImage, model } from '@gateway/contracts';
import { requireThat } from '@gateway/ai-core';
import { transaction } from '@api/database/db.ts';
import { parseConnection, writeConnection } from '../providers/providers.service.ts';
import { preview, writeModel } from './models.service.ts';

const setup = z.strictObject({ connection: z.unknown(), model: z.record(z.string(), z.unknown()) });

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
      // A connection can be renamed separately. A stale model form must not rename it back.
      const { rows } = await db.query(
        "select m.alias,m.cfg,c.cfg->>'name' as name from models m join connections c on c.id=m.cid where m.cid=$1",
        [c.id],
      );
      requireThat(
        rows.length === 1 &&
          rows[0].alias === m.alias &&
          isImage(rows[0].cfg) &&
          rows[0].name === c.name,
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
