import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { requireThat, plan, normalize } from '@gateway/ai-core';
import { alias, connection, isImage } from '@gateway/contracts';
import { checkConnection, target } from '@api/common/http.ts';
import { safe } from '@api/common/sensitive.ts';
import { q, one, encrypt, transaction } from '@api/database/db.ts';

export async function settings() {
  return {
    connections: (
      await q('select cfg,secret is not null as keyed from connections order by cfg->>$$name$$')
    ).map((x) => ({ ...x.cfg, mask: x.keyed ? '••••••••' : '' })),
    models: (await q('select cfg from models order by alias')).map((x) => x.cfg),
    tokens: await q('select id,name,enabled,created,scopes from tokens order by created desc'),
  };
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
  requireThat(!url.search && !/[{}]/.test(c.base), '连接地址不能含查询参数或占位符');
  if (key)
    requireThat(key.length >= 8 && !JSON.stringify(c).includes(key), '密钥至少 8 位且只可填在密钥栏');
  await safe(c);
  return parsed;
}

export async function saveConnection(raw: unknown) {
  const input = await parseConnection(raw);
  return transaction((db) => writeConnection(db, input));
}

export async function writeConnection(
  db: PoolClient,
  input: Awaited<ReturnType<typeof parseConnection>>,
) {
  const { key, clear, ...c } = input;
  const id = c.id ?? randomUUID();
  await db.query('lock table connections in share row exclusive mode');
  const old = (await db.query('select * from connections where id=$1 for update', [id])).rows[0];
  requireThat(!c.id || old, '找不到连接', 404);
  if (old) {
    if (old.cfg.vendor !== c.vendor || old.cfg.base !== c.base)
      await db.query('delete from prices where alias in (select alias from models where cid=$1)', [id]);
    requireThat(
      !(await db.query("select 1 from jobs where conn->>'id'=$1 and ended is null limit 1", [id]))
        .rowCount,
      '此连接仍有未完成任务，请稍后编辑',
      409,
    );
    if (old.cfg.base !== c.base && old.secret) requireThat(clear || key, '变更地址需重新填写或清除密钥');
  }
  if (clear) requireThat(!key, '清除和替换密钥不能同时操作');
  const secret = clear ? null : key ? encrypt(key, id) : (old?.secret ?? null);
  requireThat(!c.enabled || c.auth === 'none' || secret, '请填入密钥或先停用连接');
  if (c.primary) await db.query('update connections set cfg=cfg||\'{"primary":false}\'::jsonb');
  await db.query(
    'insert into connections values($1,$2,$3) on conflict(id) do update set cfg=$2,secret=$3',
    [id, { ...c, id }, secret],
  );
  return { id };
}

export async function testConnection(raw: unknown) {
  const { id, alias: modelAlias } = z.strictObject({ id: z.uuid(), alias: alias.optional() }).parse(raw);
  const c = await one('select cfg from connections where id=$1', [id]);
  requireThat(c, '找不到连接', 404);
  if (modelAlias) {
    const m = (await one('select cfg from models where cid=$1 and alias=$2', [id, modelAlias]))?.cfg;
    requireThat(m && isImage(m), '找不到该连接的生图模型', 404, 'NOT_FOUND');
    // Resolve the saved generation URL only. HEAD never receives a key, headers or a body.
    const { url } = plan(c.cfg, m, '', normalize(m, { model: modelAlias, prompt: 'preview' }));
    return checkConnection(url);
  }
  return checkConnection(c.cfg.base);
}
export async function deleteConnection(id: string) {
  z.uuid().parse(id);
  requireThat(
    !(await one("select id from jobs where conn->>'id'=$1 and ended is null", [id])),
    '任务仍在使用此连接',
    409,
  );
  await q('delete from connections where id=$1', [id]);

  return {};
}
