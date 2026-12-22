import { authorizedTransaction, projectOwner } from '../projects/grants.ts';
import type { SpecialPurpose } from '@gateway/contracts/purposes.ts';
import { basePurpose, changeRoles, modelVersion, readBindings, readOverrides, routeSnapshot } from './purpose-routing.ts';
import { supportsAsr } from './realtime-catalog.ts';
import { catalogRows, settingsRows } from './purpose-settings.ts';
import { PurposeViews } from './purpose-catalog.ts';
import { checkSavedVoices, voiceEntries } from './voices.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  requireThat,
  livePlan, asrPlan,
  speechPlan,
  transcriptionPlan,
  textPlan,
  plan,
  normalize,
  assistant,
} from '@gateway/ai-core';
import { model, isImage, capabilities, type Connection, type Model } from '@gateway/contracts';
import { purposeOf, asrProtocol, kindOf, protocols, describe, type Capability } from '@gateway/contracts/catalog.ts';
import { q, decrypt, hash } from '@api/database/db.ts';
import { safe } from '@api/common/sensitive.ts';
import { target, testOnly } from '@api/common/http.ts';
import {
  acceptsReferences,
  fileAvailable,
  defaultField,
  enabled,
  imageOperations,
} from './operations.ts';
import {
  capture,
  captureStudio,
  checkStudioTarget,
  forget,
  studioTarget,
  verification,
  withConfiguration,
} from './verification.ts';

type CatalogView =
  | 'purposes' | 'capabilities' | 'verification' | 'multimodal' | 'conversation' | 'images' | 'detection'
  | 'speech' | 'alignment' | 'transcription' | 'transcription_jobs' | 'realtime_transcripts' | 'realtime_asr';

export function listModels(admin: boolean, view?: CatalogView) {
  return withConfiguration(() => catalogView(admin, view));
}

export function listVoices(admin: boolean) {
  return withConfiguration(async () => {
    const rows = catalogRows(await settingsRows());
    const views = new PurposeViews(rows, await readBindings(), await readOverrides(projectOwner()));
    const ops = views.operations();
    const stream = ops.find(op => op.operation === 'speech_stream');
    const voices = rows.flatMap(({ cfg, base, connected }) => {
      if (!enabled(cfg, connected) || (!admin && !ops.some(op =>
        op.status === 'callable' && (op.operation === 'speech' || op.operation === 'realtime') &&
          op.alias === cfg.alias))) return [];
      const entries = voiceEntries(cfg, base);
      if (kindOf(cfg) !== 'speech') return entries;
      if (!admin) {
        if (stream?.status !== 'callable' || stream.alias !== cfg.alias)
          for (const entry of entries) if (entry.kind === 'speech') delete entry.limits.speech_stream;
        return entries;
      }
      const targetRef = studioTarget(cfg.alias);
      return entries.map(entry => ({ ...entry, targetRef }));
    });
    return { voices };
  });
}

async function catalogView(admin: boolean, view?: CatalogView) {
  const all = catalogRows(await settingsRows());
  const overrides = await readOverrides(projectOwner());
  const views = new PurposeViews(all, !admin && view ? await readBindings() : new Map(), overrides);
  if (!admin && view === 'realtime_asr') return views.asr();
  if (!admin && view === 'purposes') return views.catalog();
  if (!admin && view === 'realtime_transcripts') return views.transcripts();
  if (!admin && view === 'speech') return views.speech();
  if (!admin && view === 'alignment') return views.alignment();
  if (!admin && view === 'transcription_jobs') return views.jobs();
  if (!admin && view === 'transcription') return views.detailed();
  const rows = overrides ? views.defaults() : all.filter(({ cfg }) => cfg.protocol !== asrProtocol &&
    (admin || cfg.primary || cfg.editPrimary));
  const visible = rows.filter(({ cfg, connected, base, auth, keyed, voiceBlocked }) =>
    !voiceBlocked && enabled(cfg, connected) &&
    (purposeOf(cfg) !== 'transcription' || fileAvailable(cfg, { base, auth }, !!keyed)));
  const models = visible.map((row) => row.cfg);
  const catalog = visible.map(({ cfg, base }) => describe(cfg, base, admin));
  const defaults = { catalog, models: models.filter(isImage).map(capabilities) };
  if (!admin && view === 'detection') {
    const ops = views.detection();
    return { ...defaults, operations: ops, verification: verification(ops, true, 'detection') };
  }
  if (!admin && view === 'images') {
    const ops = views.operations('conversation');
    return { ...defaults, operations: imageOperations(rows, ops), verification: verification(ops, true, true) };
  }
  if (!admin && (view === 'multimodal' || view === 'conversation')) {
    const ops = view === 'conversation' ? views.operations(view) : views.operations(true);
    return { ...defaults, operations: ops, verification: verification(ops, true) };
  }
  const ops = !admin && view ? views.operations() : undefined;
  return {
    ...defaults,
    ...(ops ? { operations: ops } : {}),
    ...(ops && view === 'verification' ? { verification: verification(ops) } : {}),
    ...(admin
      ? {
          helpers: models
            .filter((x) => kindOf(x) === 'text')
            .map(({ name, alias, vision, primary }) => ({ name, alias, vision, primary })),
        }
      : {}),
  };
}

type Purpose = Capability | 'realtime_asr';
const protocolsFor = (kind: Purpose) => protocols.filter((protocol) => purposeOf({ protocol }) === kind);

// 工作台指定别名，本机 API 只读该类别的默认项。生图在受理事务中锁定快照。
export async function readModel(
  alias: string | undefined,
  kind: Purpose,
  db?: PoolClient,
  operation: 'generate' | 'edit' = 'generate',
  special?: SpecialPurpose,
) {
  const owner = projectOwner();
  const purpose = special ?? basePurpose(kind, operation === 'edit');
  const choice = alias === undefined && (owner || special)
    ? routeSnapshot(purpose, special ? await readBindings(db) : new Map(), owner, await readOverrides(owner, db))
    : undefined;
  requireThat(choice?.assigned !== null, '该用途已停用', 422, 'UNAVAILABLE');
  const selected = choice?.assigned ?? alias;
  const byDefault = selected === undefined;
  const field = defaultField(operation === 'edit');
  const from =
    ' from models m join connections c on m.cid=c.id where ' +
    (byDefault
      ? "(m.cfg->>$2::text)::boolean and m.cfg->>'protocol'=any($1::text[])"
      : 'm.alias=$1');
  const args = byDefault ? [protocolsFor(kind), field] : [selected];
  const rows = db
    ? (await db.query('select m.cfg model,c.cfg conn' + from + ' for share', args)).rows
    : await q('select m.cfg model,c.cfg conn,c.secret' + (kind === 'realtime_asr'
      ? ',exists(select 1 from models other where other.cid=m.cid and other.alias<>m.alias) as shared'
      : '') + from, args);
  const row = rows[0];
  const m: Model = row?.model,
    c: Connection = row?.conn;
  requireThat(
    rows.length === 1 &&
      enabled(m, c.enabled) &&
      purposeOf(m) === kind &&
      (kind !== 'transcription' || fileAvailable(m, c, !!row.secret)) &&
      (kind !== 'realtime_asr' || (!row.shared && row.secret && supportsAsr(m, c))) &&
      (operation !== 'edit' || acceptsReferences(m)),
    byDefault ? '请在设置中为该用途启用一个默认模型' : '未找到该用途的可用模型',
    422,
    'UNAVAILABLE',
  );
  if (kind === 'speech' || kind === 'realtime') await checkSavedVoices(m, db);
  const route = choice && { ...choice, alias: m.alias, modelVersion: modelVersion(m.alias) };
  return { m, c, secret: row.secret, route };
}

export async function resolveModel(
  alias: string | undefined,
  kind: Purpose,
  verify = false,
  targetRef?: string,
  special?: SpecialPurpose,
) {
  const { m, c, secret, accept, route } = await withConfiguration(async () => {
    if (targetRef !== undefined) checkStudioTarget(alias, targetRef);
    const row = await readModel(alias, kind, undefined, 'generate', special);
    const accept = verify
      ? targetRef === undefined
        ? capture(row.m.alias, false, special, row.route)
        : captureStudio(row.m.alias)
      : undefined;
    return { ...row, accept };
  });
  return {
    m,
    c,
    accept,
    route,
    key: c.auth === 'none' ? '' : decrypt(secret, c.id!),
    credentialVersion: hash(secret ?? ''),
  };
}

export async function preview(raw: unknown, c: Connection) {
  const m = model.parse(raw);
  await safe(JSON.stringify(m).replaceAll('data:{{mimeType}};base64,{{base64}}', '[inline]'));
  if (!isImage(m))
    requireThat(
      m.template.method === 'POST' && m.template.format === 'json' && !m.template.poll,
      '文本与音频协议使用标准的 JSON 配置',
    );
  if (kindOf(m) === 'realtime')
    requireThat(
      !Object.keys(m.template.headers).length,
      '实时语音仅允许标准认证，不能附带自定义请求头',
    );
  requireThat(
    !Object.keys(m.template.fixed).some((k) =>
      /api_?key|authorization|(?:^|\.)password|secret|token$/i.test(k),
    ),
    '固定参数请勿包含凭据',
  );
  const key = '••••••••',
    prompt = '[示例提示词]';
  const sample = { mime: 'image/png', data: '[图片]' };
  if (m.protocol === asrProtocol) {
    requireThat(supportsAsr(m, c), '请使用百炼北京或新加坡业务空间、实时识别型号、标准路径及 Bearer 认证');
    const live = asrPlan(c, m, key);
    return [{ url: target(live.url).href.replace(/^http/, 'ws'), auth: c.auth,
      setup: live.setup, inputRate: live.inputRate }];
  }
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
        ...(['generate', 'edit'] as const).flatMap(op => {
          if (!m.template.output?.[op]) return [];
          const refs = op === 'edit' ? [sample] : [];
          const v = normalize(m, { model: m.alias, prompt, referenceAssetIds: refs.map(() => randomUUID()) });
          return m.template.output?.[op]?.combinations.map(choice =>
            plan(c, m, key, v, refs, undefined, choice)) ?? [];
        }),
        ...(m.template.poll ? [plan(c, m, key, undefined, [], 'TASK_ID')] : []),
      ]
    : kindOf(m) === 'transcription'
      ? [transcriptionPlan(c, m, key, { mock: testOnly })]
      : kindOf(m) === 'speech'
        ? [speechPlan(c, m, key, { model: m.alias, input: '[示例文本]' })]
        : [
            textPlan(c, m, key, { model: m.alias, messages: [{ role: 'user', content: prompt }] }),
            assistant(c, m, key, prompt, [], '[助手系统提示词]'),
          ];
  for (const r of reqs) {
    target(r.url);
    requireThat(!(r.method === 'GET' && r.files.length), 'GET 不支持 multipart');
    for (const k of Object.keys(r.headers))
      if (k !== 'anthropic-version') r.headers[k] = '••••••••';
  }
  return reqs;
}
export async function writeModel(db: PoolClient, m: Model, edit: boolean) {
  await db.query('lock table models in share row exclusive mode');
  await checkSavedVoices(m, db);
  const displaced = [];
  for (const role of ['primary', 'editPrimary'] as const) {
    if (!m[role]) continue;
    const replaced = await db.query(
      `update models set cfg=jsonb_set(cfg,array[$2::text],'false')
       where cfg->>'protocol'=any($1::text[]) and (cfg->>$2::text)::boolean and alias<>$3 returning alias`,
      [protocolsFor(purposeOf(m)), role, m.alias],
    );
    for (const { alias } of replaced.rows) displaced.push({ alias, role });
  }
  const r = await db.query(
    edit ? 'update models set cid=$2,cfg=$3 where alias=$1' : 'insert into models values($1,$2,$3)',
    [m.alias, m.connection, m],
  );
  requireThat(r.rowCount, '模型已删除', 404);
  return displaced;
}

// 反向拆分也不能把其他用途的原密钥留给独立识别。调用方已锁定配置表。
export async function checkAsrDetach(db: PoolClient, cid: string, alias: string, asr: boolean) {
  const other = await db.query(
    `select 1 from models where cid=$1 and alias<>$2 and ($3 or cfg->>'protocol'=$4) limit 1`,
    [cid, alias, asr, asrProtocol],
  );
  requireThat(!other.rowCount, '实时识别不能继承共享连接，请先删除共享的实时识别项再单独新增');
}

export function deleteModel(id: string) {
  return withConfiguration(async () => {
    const removed = await removeModel(id);
    changeRoles(removed);
    forget(id);
    return {};
  });
}

async function removeModel(id: string) {
  return authorizedTransaction(async (db) => {
    await db.query('lock table connections, models in share row exclusive mode');
    const row = (await db.query('select cid,cfg from models where alias=$1 for update', [id])).rows[0];
    if (!row) return;
    requireThat(
      !(
        await db.query("select 1 from jobs where model->>'alias'=$1 and ended is null limit 1", [
          id,
        ])
      ).rowCount,
      '模型仍有任务',
      409,
      'CONFLICT',
    );
    if (row.cfg.protocol !== asrProtocol) await checkAsrDetach(db, row.cid, id, false);
    await db.query('delete from models where alias=$1', [id]);
    await db.query(
      `delete from connections c where c.id=$1 and not exists(select 1 from models where cid=c.id)
       and not exists(select 1 from jobs where conn->>'id'=c.id::text and ended is null)`,
      [row.cid],
    );
    return row.cfg as Model;
  });
}
