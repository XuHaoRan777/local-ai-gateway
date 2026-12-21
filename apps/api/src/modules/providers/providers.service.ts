import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { requireThat, plan, normalize } from '@gateway/ai-core';
import { asrProtocol, purposeOf } from '@gateway/contracts/catalog.ts';
import { alias, connection, isImage, type Model, type Connection } from '@gateway/contracts';
import { checkConnection, target } from '@api/common/http.ts';
import { safe } from '@api/common/sensitive.ts';
import { realtimeTargets } from '../models/realtime-catalog.ts';
import { enabled, fileAvailable } from '../models/operations.ts';
import { transcriptionChecks, withConfiguration } from '../models/verification.ts';
import { q, one, encrypt, decrypt } from '@api/database/db.ts';

export async function settings() {
  return withConfiguration(async () => {
    const rows: { model: Model; endpoint: Connection; keyed: boolean }[] =
      await q(`select m.cfg model, c.cfg endpoint, c.secret is not null as keyed
               from models m join connections c on c.id=m.cid order by m.alias`);
    return {
      models: rows.map(({ model, endpoint, keyed }) => ({
        ...model,
        endpoint: { ...endpoint, mask: keyed ? '••••••••' : '' },
      })),
      realtimeTargets: rows.flatMap(({ model, endpoint, keyed }) =>
        model.protocol === asrProtocol && (!keyed || rows.some(other =>
          other.model.alias !== model.alias && other.endpoint.id === endpoint.id))
          ? [] : realtimeTargets(model, endpoint)),
      transcriptionChecks: rows.flatMap(({ model, endpoint, keyed }) =>
        purposeOf(model) === 'transcription' && enabled(model, endpoint.enabled) &&
          fileAvailable(model, endpoint, keyed)
          ? transcriptionChecks(model.alias)
          : [],
      ),
    };
  });
}
export async function parseConnection(raw: unknown) {
  const parsed = connection
    .extend({
      key: z
        .string()
        .trim()
        .max(4096)
        .regex(/^[!-~]*$/)
        .optional(),
      clear: z.boolean().optional(),
    })
    .parse(raw);
  const { key, ...c } = parsed;
  const url = target(c.base);
  requireThat(!url.search && !/[{}]/.test(c.base), '请求地址不能含查询参数或主机占位符');
  if (key)
    requireThat(key.length >= 8 && !JSON.stringify(c).includes(key), '密钥至少 8 位且只可填在密钥栏');
  await safe(c);
  return parsed;
}

export async function writeConnection(
  db: PoolClient,
  input: Awaited<ReturnType<typeof parseConnection>>,
) {
  const { key, clear, ...c } = input;
  // The caller holds both configuration table locks and has checked the model snapshot.
  const old =
    c.id &&
    (
      await db.query(
        `select c.secret, c.cfg, (select count(*) > 1 from models where cid=c.id) shared
       from connections c where id=$1 for update`,
        [c.id],
      )
    ).rows[0];
  requireThat(!c.id || old, '模型配置已变更，请刷新', 409, 'CONFLICT');
  if (old?.secret && !clear && !key) {
    requireThat(old.cfg.auth !== 'none' || c.auth === 'none', '免认证模型启用认证需重新填写密钥');
  }
  if (clear) requireThat(!key, '清除和替换密钥不能同时操作');

  // Detach an edited model from a legacy shared record. The encrypted key is bound to its row ID.
  const id = !c.id || old.shared ? randomUUID() : c.id;
  let secret = old?.secret ?? null;
  let credentialChanged = false;
  if (clear) {
    credentialChanged = !!secret;
    secret = null;
  } else if (key) {
    // 重填同值仍按原规则刷新票据版本。验证样本只关心实际密钥是否变化。
    credentialChanged = true;
    if (secret && c.id) {
      try {
        credentialChanged = decrypt(secret, c.id) !== key;
      } catch {
        // 旧密文无法读取时仍允许替换，原验证不再有效。
      }
    }
    secret = encrypt(key, id);
  } else if (secret && c.id && id !== c.id) secret = encrypt(decrypt(secret, c.id), id);
  requireThat(!c.enabled || c.auth === 'none' || secret, '请填入密钥或先停用模型');
  await db.query(
    'insert into connections values($1,$2,$3) on conflict(id) do update set cfg=$2,secret=$3',
    [id, { ...c, id, primary: false }, secret],
  );
  return { id, credentialChanged };
}

export async function testConnection(raw: unknown) {
  const input = z.strictObject({ alias, id: z.uuid().optional() }).parse(raw);
  const row = await one(
    'select m.cfg model,c.cfg endpoint from models m join connections c on m.cid=c.id where m.alias=$1',
    [input.alias],
  );
  requireThat(
    row && isImage(row.model) && (!input.id || input.id === row.endpoint.id),
    '找不到生图模型',
    404,
    'NOT_FOUND',
  );
  const { url } = plan(
    row.endpoint,
    row.model,
    '',
    normalize(row.model, { model: input.alias, prompt: 'preview' }),
  );
  return checkConnection(url);
}
