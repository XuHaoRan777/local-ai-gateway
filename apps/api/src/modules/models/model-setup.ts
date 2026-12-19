import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connection, isImage, model } from '@gateway/contracts';
import { modelAuth } from '@gateway/contracts/presets.ts';
import { requireThat } from '@gateway/ai-core';
import { transaction } from '@api/database/db.ts';
import { parseConnection, writeConnection } from '../providers/providers.service.ts';
import { preview, writeModel } from './models.service.ts';

const setup = z.strictObject({
  connection: z.unknown(),
  model: z.record(z.string(), z.unknown()),
  previous: z.strictObject({ connection, model }).optional(),
});

// Model, endpoint and encrypted credential are saved as a single user action.
export async function modelSetup(raw: unknown, mode: 'preview' | 'create' | 'edit', imagesOnly = false) {
  const input = setup.parse(raw);
  const parsed = await parseConnection(input.connection);
  const c = connection.strip().parse(parsed);
  const key = parsed.key;
  const m = model.parse({ ...input.model, connection: c.id ?? randomUUID() });
  c.auth = modelAuth(c.auth, m);
  requireThat((!imagesOnly || isImage(m)) && m.enabled === c.enabled, '请检查模型配置');
  requireThat(!key || !JSON.stringify(m).includes(key), '密钥只可填在密钥栏');
  requireThat(c.auth !== 'none' || !key, '请在请求头中使用 {{apiKey}} 占位符');
  const plans = await preview(m, c);
  if (mode === 'preview') return plans;
  const edit = mode === 'edit';
  requireThat(edit === !!c.id && (edit || !input.previous), '模型标识与操作不匹配');
  return transaction(async (db) => {
    await db.query('lock table connections, models in share row exclusive mode');
    if (edit) {
      const before = input.previous;
      requireThat(before, '请刷新后重新编辑模型', 409, 'CONFLICT');
      const saved = await db.query(
        `select 1 from models m join connections c on c.id=m.cid
         where m.alias=$1 and m.cid=$2 and m.cfg=$3::jsonb and c.cfg=$4::jsonb for update`,
        [m.alias, c.id, before.model, before.connection],
      );
      requireThat(saved.rowCount, '模型已变更，请刷新后重新编辑', 409, 'CONFLICT');
      requireThat(
        !(
          await db.query("select 1 from jobs where model->>'alias'=$1 and ended is null limit 1", [
            m.alias,
          ])
        ).rowCount,
        '此模型仍有未完成任务，请稍后编辑',
        409,
        'CONFLICT',
      );
    }
    const { id } = await writeConnection(db, { ...parsed, auth: c.auth });
    await writeModel(db, { ...m, connection: id }, edit);
    return { id, alias: m.alias };
  });
}
