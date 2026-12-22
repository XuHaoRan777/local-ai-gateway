import { access, authorizedTransaction, context } from '../projects/grants.ts';
import { checkRoute, type RouteSnapshot } from '../models/purpose-routing.ts';
import type { PoolClient } from 'pg';
import { asrProtocol, kindOf } from '@gateway/contracts/catalog.ts';
import type { Connection, Model } from '@gateway/contracts';
import type { Units } from '@gateway/contracts/billing.ts';
import { Fault, requireThat } from '@gateway/ai-core';
import { transaction, hash } from '@api/database/db.ts';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { attachFailure, CallProgress, diagnostic } from '@api/common/diagnostic.ts';

type Intent = {
  owner: string;
  request: string;
  m: Model;
  c: Connection;
  source: 'image' | 'assistant' | 'chat' | 'speech' | 'realtime' | 'transcription';
  job?: string;
  credentialVersion?: string;
  route?: RouteSnapshot;
  beforeAccept?: (db: PoolClient) => Promise<void>;
  test?: Pick<import('../capability-tests/batch.ts').Attempt, 'admitting' | 'commit' | 'count'>;
};

export function reportedTokens(usage: Record<string, number>) {
  return tokenUnits({
    input: usage.prompt_tokens,
    output: usage.completion_tokens,
    total: usage.total_tokens,
  });
}

export function tokenUnits(raw: Units) {
  const clean: Units = {};
  for (const key of ['input', 'output', 'total'] as const) {
    const n = raw[key];
    if (n != null && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000) clean[key] = n;
  }
  return clean;
}

// 图像任务和模型快照在同一事务中写入。
export async function recordCall(
  db: PoolClient,
  { owner, request, m, c, source, job, credentialVersion, route }: Intent,
) {
  // 项目按用途单独复核角色。另一个默认标记的变化不改变此模型的调用配置。
  const modelMatch = !route?.owner ? 'm.cfg=$2' :
    "m.cfg-'primary'-'editPrimary'=$2::jsonb-'primary'-'editPrimary'" +
    (route.assigned !== undefined ? '' : route.purpose === 'image_edit'
      ? " and (m.cfg->>'editPrimary')::boolean" : " and (m.cfg->>'primary')::boolean");
  const config = await db.query(
    `select ${credentialVersion ? 'c.secret' : '1'} from models m join connections c on c.id=m.cid
     where m.alias=$1 and ${modelMatch} and c.cfg=$3 for share of m,c`,
    [m.alias, m, c],
  );
  requireThat(
    config.rowCount &&
      (!credentialVersion || credentialVersion === hash(config.rows[0].secret ?? '')),
    '模型配置已更新，请重新提交',
    409,
    'UNAVAILABLE',
  );
  // 兼容旧表中非空的 project 快照列，现有记录保持原样。
  const grant = access();
  requireThat(grant.owner === owner, '调用归属无效', 403, 'FORBIDDEN');
  const space = grant.name ?? (owner === 'studio' ? '个人工作台' : '本机 API');
  // 实时识别的自定义连接名通常包含业务空间域名，不能进入历史。
  const asr = m.protocol === asrProtocol;
  const vendor = asr ? '阿里百炼' : c.vendor && c.vendor !== '自定义' ? c.vendor : c.name;
  const { rows } = await db.query(
    `insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
                       started,month,status,units)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,t,to_char(t at time zone 'Asia/Shanghai','YYYY-MM'),'active','{}'
     from (select clock_timestamp() as t) s returning id`,
    [request, job, owner, space, vendor, asr ? '百炼实时识别' : c.name, m.alias, m.upstream, kindOf(m), source],
  );
  if (grant.name) {
    // 先等调用写入，最后才短暂锁定项目。停用不能被等待受理的调用挡住。
    const current = (await db.query('select name from projects where id=$1 for share', [owner.slice(8)])).rows[0];
    requireThat(current && grant.valid, '访问已失效', 403, 'FORBIDDEN');
    if (current.name !== space)
      await db.query('update calls set project=$2 where id=$1', [rows[0].id, current.name]);
  }
  if (route) await checkRoute(route, db);
  return rows[0].id as string;
}
export function admitted() {
  context.getStore()!.committed = true;
}

export const beginCall = async (intent: Intent) => {
  const call = await authorizedTransaction(async (db) => {
    const id = await recordCall(db, intent);
    // 提交前已观察到的断连或素材失效连同本次调用记录一起回滚。
    await intent.beforeAccept?.(db);
    intent.test?.admitting();
    return id;
  });
  admitted();
  return call;
};

type Outcome = { units?: Units; code?: string; diagnostic?: CallDiagnostic };
export async function finishCall(
  db: PoolClient,
  owner: string,
  key: { job: string } | { id: string },
  { units, code, diagnostic }: Outcome,
) {
  await db.query(
    `update calls set ended=clock_timestamp(),status=$3,code=$4,units=units || $5::jsonb,diagnostic=$6
     where ${'job' in key ? 'job' : 'id'}=$1 and owner=$2 and status='active'`,
    [
      'job' in key ? key.job : key.id,
      owner,
      code ? 'failed' : 'succeeded',
      code,
      tokenUnits(units ?? {}),
      diagnostic,
    ],
  );
}
export const endCall = (owner: string, id: string, outcome: Outcome) =>
  transaction((db) => finishCall(db, owner, { id }, outcome));

export async function metered<T>(
  intent: Intent,
  fn: (units: Units, progress: CallProgress) => Promise<T>,
  accepted?: () => ((code?: string) => void) | undefined,
) {
  const id = await beginCall(intent);
  intent.test?.commit();
  const progress = new CallProgress(intent.test?.count);
  const units: Units = {};
  let complete: ReturnType<NonNullable<typeof accepted>>;
  let result: T;
  try {
    complete = accepted?.();
    result = await fn(units, progress);
    // 一些兼容服务在非终态响应中也会附带正文。测试必须取得完整结果。
    if (intent.test) requireThat(progress.state === 'received', '上游未返回完整结果', 502, 'INCOMPLETE');
  } catch (e) {
    const code = e instanceof Fault ? e.code : 'INTERNAL';
    const detail = progress.failure(e instanceof Fault && e.retryable);
    try {
      await endCall(intent.owner, id, { code, units, diagnostic: detail });
      if (code !== 'CANCELLED') complete?.(code);
    } catch (error) {
      attachFailure(error, diagnostic('gateway', progress.state));
    }
    attachFailure(e, detail);
  }
  try {
    await endCall(intent.owner, id, { units });
    complete?.();
  } catch (error) {
    attachFailure(error, diagnostic('gateway', progress.state));
  }
  return result;
}
