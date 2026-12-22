import { checkSavedVoices } from './voices.ts';
import { authorizedTransaction } from '../projects/grants.ts';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { connection, isImage, model } from '@gateway/contracts';
import { testOnly } from '@api/common/http.ts';
import { qwenFileMode } from '@gateway/contracts/qwen-file.ts';
import { asrProtocol } from '@gateway/contracts/catalog.ts';
import { modelAuth } from '@gateway/contracts/presets.ts';
import { requireThat } from '@gateway/ai-core';
import { parseConnection, writeConnection } from '../providers/providers.service.ts';
import { changeRoles, readBindings } from './purpose-routing.ts';
import { invalidate, withConfiguration } from './verification.ts';
import { checkAsrDetach, preview, writeModel } from './models.service.ts';

const setup = z.strictObject({
  connection: z.unknown(),
  model: z.record(z.string(), z.unknown()),
  previous: z.strictObject({ connection, model }).optional(),
});

// Model, endpoint and encrypted credential are saved as a single user action.
export async function modelSetup(
  raw: unknown,
  mode: 'preview' | 'create' | 'edit',
  imagesOnly = false,
) {
  const input = setup.parse(raw);
  const parsed = await parseConnection(input.connection);
  const c = connection.strip().parse(parsed);
  const key = parsed.key;
  const m = model.parse({ ...input.model, connection: c.id ?? randomUUID() });
  if (m.protocol === asrProtocol) {
    requireThat(c.auth === 'bearer' && !m.system && !m.voices?.length && !m.vision,
      '实时识别仅允许标准认证与语音输入');
    requireThat(!input.model.connection || input.model.connection === c.id, '请单独配置实时识别连接');
  }
  if (qwenFileMode(m, c, testOnly))
    requireThat(c.auth === 'bearer', '百炼文件转写仅支持 Bearer 认证');
  c.auth = modelAuth(c.auth, m);
  requireThat((!imagesOnly || isImage(m)) && m.enabled === c.enabled, '请检查模型配置');
  requireThat(!key || !JSON.stringify(m).includes(key), '密钥只可填在密钥栏');
  requireThat(c.auth !== 'none' || !key, '请在请求头中使用 {{apiKey}} 占位符');
  await checkSavedVoices(m);
  const plans = await preview(m, c);
  if (mode === 'preview') return plans;
  const edit = mode === 'edit';
  requireThat(edit === !!c.id && (edit || !input.previous), '模型标识与操作不匹配');
  return withConfiguration(async () => {
    const { id, credentialChanged, displaced, bindings } = await authorizedTransaction(async (db) => {
      await db.query('lock table connections, models in share row exclusive mode');
      if (edit) {
        const before = input.previous;
        requireThat(before, '请刷新后重新编辑模型', 409, 'CONFLICT');
        requireThat((before.model.protocol === asrProtocol) === (m.protocol === asrProtocol),
          '实时识别须单独新增，不能与其他用途互转');
        const saved = await db.query(
          `select 1 from models m join connections c on c.id=m.cid
         where m.alias=$1 and m.cid=$2 and m.cfg=$3::jsonb and c.cfg=$4::jsonb for update`,
          [m.alias, c.id, before.model, before.connection],
        );
        requireThat(saved.rowCount, '模型已变更，请刷新后重新编辑', 409, 'CONFLICT');
        requireThat(
          !(
            await db.query(
              "select 1 from jobs where model->>'alias'=$1 and ended is null limit 1",
              [m.alias],
            )
          ).rowCount,
          '此模型仍有未完成任务，请稍后编辑',
          409,
          'CONFLICT',
        );
      }
      if (edit) await checkAsrDetach(db, c.id!, m.alias, m.protocol === asrProtocol);
      const saved = await writeConnection(db, { ...parsed, auth: c.auth });
      const displaced = await writeModel(db, { ...m, connection: saved.id }, edit);
      return { ...saved, displaced, bindings: await readBindings(db) };
    });
    // 锁内已核对 previous 与数据库一致。只在 COMMIT 后淘汰结果，包括被挤掉的默认项。
    for (const item of displaced) invalidate(item.alias, item.role, bindings);
    const before = input.previous;
    changeRoles(before?.model, m);
    if (before) {
      const withoutRoles = (value: typeof m) => ({ ...value, primary: false, editPrimary: false });
      if (
        credentialChanged ||
        // 旧共享连接分拆时新分配的行 ID 和重加密不改变其他用途的调用配置。
        !isDeepStrictEqual(before.connection, { ...c, primary: false }) ||
        !isDeepStrictEqual(withoutRoles(before.model), withoutRoles(m))
      ) {
        invalidate(m.alias);
      } else {
        if (m.primary !== before.model.primary) invalidate(m.alias, 'primary', bindings);
        if (!!m.editPrimary !== !!before.model.editPrimary) invalidate(m.alias, 'editPrimary');
      }
    }
    return { id, alias: m.alias };
  });
}
