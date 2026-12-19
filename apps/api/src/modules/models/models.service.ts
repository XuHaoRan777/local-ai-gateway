import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  requireThat,
  livePlan,
  speechPlan,
  textPlan,
  plan,
  normalize,
  assistant,
} from '@gateway/ai-core';
import { model, isImage, capabilities, type Connection, type Model } from '@gateway/contracts';
import { kindOf, protocols, specs, describe, type Capability } from '@gateway/contracts/catalog.ts';
import { q, one, transaction, decrypt } from '@api/database/db.ts';
import { safe } from '@api/common/sensitive.ts';
import { target } from '@api/common/http.ts';

export async function listModels(scopes: readonly Capability[], admin: boolean) {
  const models = (
    await q(
      "select m.cfg from models m join connections c on c.id=m.cid where (m.cfg->>'enabled')::boolean and (c.cfg->>'enabled')::boolean order by m.alias",
    )
  )
    .map((x) => x.cfg)
    .filter((m) => scopes.includes(kindOf(m)));
  const catalog = models.map(describe);
  return {
    catalog,
    models: models.filter(isImage).map(capabilities),
    ...(admin
      ? {
          helpers: models
            .filter((x) => kindOf(x) === 'text')
            .map(({ name, alias, vision, primary }) => ({ name, alias, vision, primary })),
        }
      : {}),
  };
}

export async function resolveModel(alias: string, kind: Capability) {
  const row = await one(
    'select m.cfg model,c.cfg conn,c.secret from models m join connections c on m.cid=c.id where m.alias=$1',
    [alias],
  );
  const m: Model = row?.model,
    c: Connection = row?.conn;
  requireThat(
    m?.enabled && c.enabled && kindOf(m) === kind,
    '未找到该用途的可用模型',
    422,
    'UNAVAILABLE',
  );
  return { m, c, key: c.auth === 'none' ? '' : decrypt(row.secret, c.id!) };
}

export async function preview(raw: unknown, supplied?: Connection) {
  const m = model.parse(raw);
  await safe(JSON.stringify(m).replaceAll('data:{{mimeType}};base64,{{base64}}', '[inline]'));
  if (!isImage(m))
    requireThat(
      m.template.method === 'POST' && m.template.format === 'json' && !m.template.poll,
      '文本与音频协议使用标准的 JSON 配置',
    );
  if (kindOf(m) === 'realtime')
    requireThat(!Object.keys(m.template.headers).length, '实时语音仅允许标准认证，不能附带自定义请求头');
  requireThat(
    !Object.keys(m.template.fixed).some((k) =>
      /api_?key|authorization|(?:^|\.)password|secret|token$/i.test(k),
    ),
    '固定参数请勿包含凭据',
  );
  const c: Connection =
    supplied ?? (await one('select cfg from connections where id=$1', [m.connection]))?.cfg;
  requireThat(c, '请先配置连接');
  const key = '••••••••',
    prompt = '[示例提示词]';
  const sample = { mime: 'image/png', data: '[图片]' };
  if (kindOf(m) === 'realtime') {
    requireThat(c.auth !== 'custom', '实时语音请选择标准认证');
    const live = livePlan(c, { ...m, system: m.system ? '[系统提示词]' : '' }, key);
    const u = target(live.url);
    u.searchParams.delete('key');
    return [
      {
        url: u.href.replace(/^http/, 'ws'),
        auth: c.auth,
        setup: live.setup,
        inputRate: live.inputRate,
        outputRate: live.outputRate,
      },
    ];
  }
  const reqs = isImage(m)
    ? [
        plan(c, m, key, normalize(m, { model: m.alias, prompt })),
        ...(m.template.refs.max
          ? [
              plan(
                c,
                m,
                key,
                normalize(m, { model: m.alias, prompt, referenceAssetIds: [randomUUID()] }),
                [sample],
              ),
            ]
          : []),
        ...(m.template.poll ? [plan(c, m, key, undefined, [], 'TASK_ID')] : []),
      ]
    : kindOf(m) === 'speech'
      ? [speechPlan(c, m, key, { model: m.alias, input: '[示例文本]' })]
      : [
          textPlan(c, m, key, { model: m.alias, messages: [{ role: 'user', content: prompt }] }),
          assistant(c, m, key, prompt, [], '[助手系统提示词]'),
        ];
  for (const r of reqs) {
    target(r.url);
    requireThat(!(r.method === 'GET' && r.files.length), 'GET 不支持 multipart');
    for (const k of Object.keys(r.headers)) if (k !== 'anthropic-version') r.headers[k] = '••••••••';
  }
  return reqs;
}
export async function saveModel(raw: unknown, edit: boolean) {
  const m = model.parse(raw);
  await preview(m);
  await transaction((db) => writeModel(db, m, edit));
  return { ok: true };
}

export async function writeModel(db: PoolClient, m: Model, edit: boolean) {
  await db.query('lock table models in share row exclusive mode');
  if (edit)
    await db.query(
      "delete from prices p using models m where p.alias=m.alias and m.alias=$1 and (m.cid<>$2 or m.cfg->>'upstream'<>$3 or m.cfg->>'protocol'<>$4)",
      [m.alias, m.connection, m.upstream, m.protocol],
    );
  if (m.primary)
    await db.query(
      "update models set cfg=cfg||'{\"primary\":false}'::jsonb where cfg->>'protocol'=any($1::text[])",
      [protocols.filter((p) => specs[p].kind === kindOf(m))],
    );
  const r = await db.query(
    edit ? 'update models set cid=$2,cfg=$3 where alias=$1' : 'insert into models values($1,$2,$3)',
    [m.alias, m.connection, m],
  );
  requireThat(r.rowCount, '模型已删除', 404);
}

export async function deleteModel(id: string) {
  requireThat(
    !(await one("select id from jobs where model->>'alias'=$1 and ended is null", [id])),
    '模型仍有任务',
    409,
  );
  await q('delete from models where alias=$1', [id]);

  return {};
}
