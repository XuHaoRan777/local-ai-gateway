import { access, authorizedTransaction, context, projectOwner } from '../projects/grants.ts';
import { occupancy } from '../projects/limits.ts';
import type { ProjectLimitCode } from '@gateway/contracts/projects.ts';
import { checkRoute, type RouteSnapshot } from '../models/purpose-routing.ts';
import type { PoolClient } from 'pg';
import { asrProtocol, kindOf } from '@gateway/contracts/catalog.ts';
import type { Connection, Model } from '@gateway/contracts';
import type { Units, UsagePurpose, Measurements } from '@gateway/contracts/billing.ts';
import { Fault, requireThat } from '@gateway/ai-core';
import { MeasurementsRecorder, measurements, noTransfers } from '@api/common/measurements.ts';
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

export class ProjectLimit extends Fault {
  constructor(
    code: ProjectLimitCode,
    readonly request: string,
    readonly id: string,
  ) {
    super(
      code === 'PROJECT_MONTHLY_LIMIT'
        ? '项目本月受理次数已用尽，可等到下月。月限为 0 时须请管理员调高或解除'
        : '项目并发已满，可等在途调用结束。并发上限为 0 时须请管理员调高或解除',
      429,
      code,
    );
  }
}

// 等到 calls 可写后再锁项目，撤权或改绑可以先完成。项目锁先于用途锁。
async function lockProject(db: PoolClient, project: string) {
  await db.query('lock table calls in row exclusive mode');
  const current = await db.query('select id from projects where id=$1 and enabled for update', [
    project,
  ]);
  requireThat(current.rowCount && access().valid, '访问已失效', 403, 'FORBIDDEN');
}

// 长录音并发同键共用第一次受理判定。每个跟随者仍要按自己的请求 ID 留痕。
export async function recordSharedBlock(error: ProjectLimit, request: string) {
  const { owner } = access();
  await admission(async (db) => {
    await lockProject(db, owner.slice(8));
    const result = await db.query(
      `insert into calls(request,owner,project,vendor,connection,alias,upstream,kind,source,
                         started,month,ended,status,code,units,purpose,metrics,diagnostic)
       select $1,owner,project,vendor,connection,alias,upstream,kind,source,
              started,month,ended,status,code,'{}',purpose,metrics,diagnostic from calls
       where id=$2 and owner=$3 and status='blocked' returning id`,
      [request, error.id, owner],
    );
    requireThat(result.rowCount === 1, '无法确认拦截记录', 500, 'INTERNAL');
    return { decision: { id: result.rows[0].id, blocked: error } };
  });
}

type Decision = { id: string; blocked?: ProjectLimit };

export async function lockCallConfig(
  db: PoolClient,
  { m, c, credentialVersion, route }: Pick<Intent, 'm' | 'c' | 'credentialVersion' | 'route'>,
) {
  // 项目按用途单独复核角色。另一个默认标记的变化不改变此模型的调用配置。
  const modelMatch = !route?.owner
    ? 'm.cfg=$2'
    : "m.cfg-'primary'-'editPrimary'=$2::jsonb-'primary'-'editPrimary'" +
      (route.assigned !== undefined
        ? ''
        : route.purpose === 'image_edit'
          ? " and (m.cfg->>'editPrimary')::boolean"
          : " and (m.cfg->>'primary')::boolean");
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
}

// 图像任务和模型快照在同一事务中写入。拒绝也是待提交的结果，不能在事务内抛出。
export async function recordCall(
  db: PoolClient,
  { owner, request, m, c, source, purpose, job, credentialVersion, route, beforeAccept, designSpeech: intentDesign }: Intent,
): Promise<Decision & { started: Date }> {
  await lockCallConfig(db, { m, c, credentialVersion, route });
  const grant = access();
  requireThat(grant.owner === owner, '调用归属无效', 403, 'FORBIDDEN');
  const project = projectOwner()?.slice(8);
  let limits: Awaited<ReturnType<typeof occupancy>> | undefined;
  let code: ProjectLimitCode | undefined;
  if (project) {
    await lockProject(db, project);
    if (route) await checkRoute(route, db);
    await beforeAccept?.(db);
    // 在取得锁后的新语句中读快照，才能看到等锁期间提交的最后一个名额。
    limits = await occupancy(db, project);
    if (limits.monthlyCalls !== null && limits.used >= limits.monthlyCalls)
      code = 'PROJECT_MONTHLY_LIMIT';
    else if (limits.concurrentCalls !== null && limits.active >= limits.concurrentCalls)
      code = 'PROJECT_CONCURRENCY_LIMIT';
  }
  const space = limits?.name ?? (owner === 'studio' ? '个人工作台' : '本机 API');
  // 实时识别的自定义连接名通常包含业务空间域名，不能进入历史。
  const asr = m.protocol === asrProtocol;
  const design = source === 'voice_design' || (source === 'speech' && intentDesign);
  const vendor = asr || design ? '阿里百炼' : c.vendor && c.vendor !== '自定义' ? c.vendor : c.name;
  const { rows } = await db.query(
    `insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
                       started,month,status,units,ended,code,diagnostic,purpose,metrics)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,t,to_char(t at time zone 'Asia/Shanghai','YYYY-MM'),
            $12,'{}',case when $12='blocked' then t end,$13,$14,$15,$16
     from (select coalesce($11::timestamptz, clock_timestamp()) as t) s returning id,started`,
    [
      request,
      code ? null : job,
      owner,
      space,
      vendor,
      asr ? '百炼实时识别' : design ? '百炼音色设计' : c.name,
      m.alias,
      m.upstream,
      kindOf(m),
      source,
      limits?.started,
      code ? 'blocked' : 'active',
      code,
      code ? diagnostic('selection', 'not_sent') : null,
      purpose,
      code ? noTransfers : null,
    ],
  );
  if (!project) {
    if (route) await checkRoute(route, db);
    await beforeAccept?.(db);
  }
  const id: string = rows[0].id;
  return { id, started: rows[0].started as Date, blocked: code && new ProjectLimit(code, request, id) };
}

export async function lockDesignId(db: PoolClient, owner: string, id: string) {
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [owner + ':' + id]);
}

// 仅在 COMMIT 回执不明时核对本次原 ID。等待原事务释放项目锁，不重跑准入或推理。
export async function admission<T extends { decision?: Decision }>(
  fn: (db: PoolClient) => Promise<T>,
  design?: { owner: string; id: string },
) {
  let pending: T | undefined;
  const owner = projectOwner() ?? design?.owner;
  try {
    return await authorizedTransaction(async (db) => {
      pending = await fn(db);
      return pending;
    });
  } catch (error) {
    const decision = pending?.decision;
    if (!pending || !owner || !decision || error instanceof Fault) throw error;
    const committed = await transaction(async (db) => {
      if (design) await lockDesignId(db, design.owner, design.id);
      else await db.query('select id from projects where id=$1 for share', [owner.slice(8)]);
      return (
        await db.query('select status from calls where id=$1 and owner=$2', [decision.id, owner])
      ).rows[0];
    });
    if (!committed || !!decision.blocked !== (committed.status === 'blocked')) throw error;
    return pending;
  }
}
export function admitted() {
  context.getStore()!.committed = true;
}

export const beginCall = async (intent: Intent) => {
  const { decision } = await admission(async (db) => {
    const decision = await recordCall(db, intent);
    intent.test?.admitting();
    return { decision };
  });
  if (decision.blocked) throw decision.blocked;
  admitted();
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
