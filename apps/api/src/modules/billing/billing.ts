import { checkRoute, type RouteSnapshot } from '../models/purpose-routing.ts';
import type { PoolClient } from 'pg';
import { kindOf } from '@gateway/contracts/catalog.ts';
import type { Connection, Model } from '@gateway/contracts';
import type { Units, UsagePurpose, Measurements } from '@gateway/contracts/billing.ts';
import { Fault, requireThat } from '@gateway/ai-core';
import { MeasurementsRecorder, measurements } from '@api/common/measurements.ts';
import { transaction, hash, q } from '@api/database/db.ts';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { attachFailure, CallProgress, diagnostic } from '@api/common/diagnostic.ts';

type Intent = {
  owner: string;
  request: string;
  m: Model;
  c: Connection;
  source: 'voice_design' | 'image' | 'assistant' | 'chat' | 'speech' | 'realtime' | 'transcription';
  purpose: UsagePurpose;
  designSpeech?: boolean;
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

export async function lockCallConfig(
  db: PoolClient,
  { m, c, credentialVersion }: Pick<Intent, 'm' | 'c' | 'credentialVersion'>,
) {
  const config = await db.query(
    `select ${credentialVersion ? 'c.secret' : '1'} from models m join connections c on c.id=m.cid
     where m.alias=$1 and m.cfg=$2 and c.cfg=$3 for share of m,c`,
    [m.alias, m, c],
  );
  requireThat(
    config.rowCount &&
      (!credentialVersion || credentialVersion === hash(config.rows[0].secret ?? '')),
    '模型配置已更新，请重新提交',
    409,
    'UNAVAILABLE',
  );
}

// 图像任务和模型快照在同一事务中写入。
export async function recordCall(
  db: PoolClient,
  { owner, request, m, c, source, purpose, job, credentialVersion, route, beforeAccept, designSpeech: intentDesign }: Intent,
) {
  await lockCallConfig(db, { m, c, credentialVersion });
  const space = owner === 'studio' ? '个人工作台' : '本机 API';
  const design = source === 'voice_design' || (source === 'speech' && intentDesign);
  const vendor = design ? '阿里百炼' : c.vendor && c.vendor !== '自定义' ? c.vendor : c.name;
  const { rows } = await db.query(
    `insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
                       started,month,status,units,purpose)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,t,to_char(t at time zone 'Asia/Shanghai','YYYY-MM'),
            'active','{}',$11
     from (select clock_timestamp() as t) s returning id,started`,
    [
      request,
      job,
      owner,
      space,
      vendor,
      design ? '百炼音色设计' : c.name,
      m.alias,
      m.upstream,
      kindOf(m),
      source,
      purpose,
    ],
  );
  if (route) await checkRoute(route, db);
  await beforeAccept?.(db);
  return { id: rows[0].id as string, started: rows[0].started as Date };
}

export const beginCall = async (intent: Intent) => {
  const decision = await transaction(async (db) => {
    const call = await recordCall(db, intent);
    intent.test?.admitting();
    return call;
  });
  return {
    id: decision.id,
    progress: new CallProgress(intent.test?.count, recorder(decision.id, decision.started)),
  };
};

// 仅提交数值快照。推理外发、首段、图像就绪和读取阶段结束时才写，不按分片写；迟到写不能覆盖终态。
export function recorder(id: string, started: Date, previous?: Measurements) {
  let pending = Promise.resolve();
  return new MeasurementsRecorder(+started, (values) => {
    pending = pending.then(async () => {
      await q("update calls set metrics=$2 where id=$1 and status='active'", [id, values]);
    }).catch(() => {
      console.error('调用计量快照未保存');
    });
  }, previous);
}

type Outcome = { metrics: Measurements; units?: Units; code?: string; diagnostic?: CallDiagnostic };
export async function finishCall(
  db: PoolClient,
  owner: string,
  key: { job: string } | { id: string },
  { units, code, diagnostic, metrics }: Outcome,
) {
  await db.query(
    `update calls set ended=clock_timestamp(),status=$3,code=$4,units=units || $5::jsonb,diagnostic=$6,metrics=$7
     where ${'job' in key ? 'job' : 'id'}=$1 and owner=$2 and status='active'`,
    [
      'job' in key ? key.job : key.id,
      owner,
      code ? 'failed' : 'succeeded',
      code,
      tokenUnits(units ?? {}),
      diagnostic,
      measurements(metrics),
    ],
  );
}
export async function endCall(owner: string, id: string, outcome: Outcome) {
  try {
    await transaction((db) => finishCall(db, owner, { id }, outcome));
  } catch (error) {
    const row = await transaction(
      async (db) =>
        (await db.query('select status from calls where id=$1 and owner=$2 for share', [id, owner]))
          .rows[0],
    );
    if (!row || row.status === 'active') throw error;
  }
}

export async function metered<T>(
  intent: Intent,
  fn: (units: Units, progress: CallProgress) => Promise<T>,
  accepted?: () => ((code?: string) => void) | undefined,
) {
  const { id, progress } = await beginCall(intent);
  intent.test?.commit();
  const units: Units = {};
  let complete: ReturnType<NonNullable<typeof accepted>>;
  let result: T;
  try {
    complete = accepted?.();
    result = await fn(units, progress);
    // 一些兼容服务在非终态响应中也会附带正文。测试必须取得完整结果。
    if (intent.test)
      requireThat(progress.state === 'received', '上游未返回完整结果', 502, 'INCOMPLETE');
  } catch (e) {
    const code = e instanceof Fault ? e.code : 'INTERNAL';
    const detail = progress.failure(e instanceof Fault && e.retryable);
    try {
      await endCall(intent.owner, id, { code, units, diagnostic: detail, metrics: progress.meter.finish() });
      if (code !== 'CANCELLED') complete?.(code);
    } catch (error) {
      attachFailure(error, diagnostic('gateway', progress.state));
    }
    attachFailure(e, detail);
  }
  try {
    await endCall(intent.owner, id, { units, metrics: progress.meter.finish() });
    complete?.();
  } catch (error) {
    attachFailure(error, diagnostic('gateway', progress.state));
  }
  return result;
}
