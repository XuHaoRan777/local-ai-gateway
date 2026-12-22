import { baseline, deliver, type OutputState } from './output.ts';
import { editLimits } from '@gateway/contracts/operations.ts';
import { z } from 'zod';
import { measurements } from '@api/common/measurements.ts';
import { admission, admitted, recorder, recordCall, finishCall, tokenUnits } from '../billing/billing.ts';
import type { Units } from '@gateway/contracts/billing.ts';
import { reserve, release } from '@api/common/concurrency.ts';
import { attachFailure, CallProgress, diagnostic } from '@api/common/diagnostic.ts';
import { setTimeout as wait } from 'node:timers/promises';
import { apiInputs, input, type Model, type Connection } from '@gateway/contracts';
import {
  Fault,
  get,
  imageUsage,
  plan,
  nativeOutput,
  normalize,
  requireThat,
  results,
  submit,
} from '@gateway/ai-core';
import { hash, q, one, decrypt, transaction } from '@api/database/db.ts';
import { send, download } from '@api/common/http.ts';
import { save, photo } from './storage.ts';
import { readModel } from '../models/models.service.ts';
import { capture, withConfiguration } from '../models/verification.ts';

// 只关联本进程首次受理、尚未结束的验证任务。任务号不进入样本。
const pending = new Map<string, (code?: string) => void>();
type Test = import('../capability-tests/batch.ts').Attempt;
const testing = new Map<string, Test>();
const projection =
  'id as "jobId",params,model->>\'name\' as name,status,results,error,usage,created,round(extract(epoch from (coalesce(ended,now())-created)))::int as elapsed';
export async function getJob(id: string, owner: string, output = false) {
  const extra = output
    ? ",output->'request' as output,coalesce(output->'reports','[]') as reports"
    : '';
  const row = await one(
    `select j.*,c.request,c.diagnostic from
     (select ${projection}${extra} from jobs where id=$1 and owner=$2) j
     left join calls c on c.job=j."jobId" and c.owner=$2`,
    [z.uuid().parse(id), owner],
  );
  requireThat(row, '任务不存在', 404, 'NOT_FOUND');
  const { request, diagnostic, ...job } = row;
  return { job, request, diagnostic };
}

export function studioJobs(offset: unknown) {
  return q(
    'select ' +
      projection +
      " from jobs where owner='studio' and (status<>'succeeded' or cardinality(results)>0) order by created desc limit 100 offset $1",
    [
      z.coerce
        .number()
        .int()
        .min(0)
        .parse(offset ?? 0),
    ],
  );
}

export async function create(
  owner: string,
  raw: unknown,
  request: string,
  idem?: string,
  operation: 'generate' | 'edit' = 'generate',
  verify = false,
  test?: Test,
) {
  const schema = operation === 'edit' ? apiInputs.edit : apiInputs.image;
  const parsed =
    test ? { ...schema.parse(raw), model: test.choice.alias } :
    owner === 'studio'
      ? { ...input.parse(raw), output: undefined }
      : { ...schema.parse(raw), model: undefined };
  const { output, ...v } = parsed;
  // 先按原请求恢复任务。默认配置变化不能让重试变成另一笔生图。
  const digest = hash(JSON.stringify(parsed));
  if (idem !== undefined) requireThat(/^[!-~]{1,128}$/.test(idem), '幂等键格式错误');
  const existing = async () => {
    const row = await one(
      `select j.id,j.hash,c.request from jobs j left join calls c on c.job=j.id and c.owner=j.owner
       where j.owner=$1 and j.idem=$2`, [owner, idem],
    );
    requireThat(!row || row.hash === digest, '幂等键已用于其他请求', 409, 'CONFLICT');
    return row && { jobId: row.id, request: row.request };
  };
  const prev = idem && (await existing());
  if (prev) return prev;
  let committing = false;
  let pendingTest: string | undefined;
  const enqueue = () =>
    admission(async (db) => {
      const { m, c, route } = await readModel(v.model, 'image', db, operation);
      if (output) nativeOutput(m.template, operation, output);
      let params;
      try {
        params = normalize(m, { ...v, model: m.alias });
      } catch (error) {
        if (error instanceof Fault) attachFailure(error, diagnostic('selection', 'not_sent'));
        throw error;
      }
      // PostgreSQL returns lower-case UUIDs. Keep the original spelling in the digest and job params.
      const refs = v.referenceAssetIds.map((id) => id.toLowerCase());
      const assets = (
        await db.query(
          "select id,bytes,path,mime from assets where id=any($1) and owner=$2 and (not hidden or $2='studio') for share",
          [refs, owner],
        )
      ).rows;
      requireThat(assets.length === new Set(refs).size, '找不到参考图', 404, 'NOT_FOUND');
      requireThat(
        refs.reduce((n, id) => n + assets.find((a) => a.id === id).bytes, 0) <=
          editLimits.maxTotalBytes,
        '参考图合计超过 24 MB',
      );
      if (output?.preserveAlpha || output?.preserveSize)
        await baseline(
          refs[0],
          owner,
          output,
          assets.find((a) => a.id === refs[0]),
        );
      const state: OutputState | null = output ? { request: output, reports: [] } : null;
      const job = (
        await db.query(
          'insert into jobs(owner,idem,hash,params,model,conn,refs,output) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(owner,idem) do nothing returning id',
          [owner, idem, digest, params, m, c, refs, state],
        )
      ).rows[0]?.id;
      const decision = job
        ? await recordCall(db, {
            owner, request, job, c, m, route, source: 'image',
            purpose: params.operation === 'edit' ? 'image_edit' : 'image_generate',
          })
        : undefined;
      if (decision?.blocked) {
        // 仅撤掉本事务为幂等竞争创建的占位，保留独立的拒绝证据。
        await db.query('delete from jobs where id=$1', [job]);
      } else if (job) {
        if (test) {
          test.admitting();
          testing.set(job, test);
          pendingTest = job;
        }
        // COMMIT 的回执丢失时，后台可能已领取任务，不能声称未发送。
        committing = true;
      }
      return { decision, job, alias: m.alias, route, count: params.count, referenceCount: refs.length };
    });
  const acceptJob = async () => {
    const { decision, job, alias, route, count, referenceCount } = await enqueue();
    if (decision?.blocked) throw decision.blocked;
    if (!job) return existing();
    admitted();
    if (test) test.queued();
    if (!verify) return { jobId: job, request };
    const edit = operation === 'edit';
    const accept = capture(alias, edit, undefined, route);
    const conditions = { count, referenceCount };
    const op = edit ? 'image_edit' : 'image_generate';
    pending.set(
      job,
      output
        ? accept({ operation: op, conditions: { ...conditions, output } })
        : edit
          ? accept({ operation: 'image_edit', conditions })
          : accept({ operation: 'image_generate', conditions }),
    );
    return { jobId: job, request };
  };
  try {
    return await (verify || test ? withConfiguration(acceptJob) : acceptJob());
  } catch (error) {
    if (pendingTest) testing.delete(pendingTest);
    if (committing && !(error instanceof Fault && [403,499].includes(error.status))) attachFailure(error, diagnostic('gateway', 'possible'));
    throw error;
  }
}
const busy = new Set<string>();
function finish(id: string) {
  busy.delete(id);
  release(id);
}
async function execute(j: any) {
  const c: Connection = j.conn,
    m: Model = j.model,
    t = m.template,
    p = t.poll;
  const test = testing.get(j.id);
  const call = j.call;
  const meter = call && recorder(call.id, new Date(call.started),
    j.upstream ? measurements(call.metrics) : undefined);
  const progress = new CallProgress(test?.count, meter ?? undefined);
  meter?.expectResults(!!p);
  if (meter && !j.upstream) {
    meter.values.queueMs = Math.max(0, +new Date(j.started) - +new Date(call.started));
    if (j.refs.length) meter.images = j.refs.length;
  }
  if (j.upstream) {
    // 结果与逐张报告只能在上次轮询完成后写入。重启后的查询不能抹掉该证据。
    progress.state = j.results.length || j.output?.reports?.length ? 'received' : 'possible';
  }
  let saved = j.results.length,
    issue = '';
  const units: Units = tokenUnits(j.usage ?? {});
  const usage = { ...j.usage };
  const observe = (body: unknown) => {
    Object.assign(usage, imageUsage(t, body));
    Object.assign(units, tokenUnits(usage));
  };
  const checkpoint = async (submitted = false) => {
    await transaction(async (db) => {
      if (submitted)
        await db.query("update jobs set usage=$2,status='running',upstream=$3 where id=$1", [
          j.id,
          usage,
          j.upstream ?? null,
        ]);
      else await db.query('update jobs set usage=$2 where id=$1', [j.id, usage]);
      await db.query("update calls set units=$2 where job=$1 and status='active'", [j.id, units]);
    });
  };
  const diagnostics = j.output ? { structured: false, report: observe } : undefined;
  const done = async (status: string, msg: string | null, code?: string) => {
    await transaction(async (db) => {
      const changed = await db.query('update jobs set ended=now(),status=$2,error=$3,usage=$4 where id=$1 and ended is null returning cardinality(results) as delivered', [
        j.id,
        status,
        msg,
        usage,
      ]);
      if (!changed.rowCount) return;
      await finishCall(
        db,
        j.owner,
        { job: j.id },
        {
          units,
          metrics: { ...progress.meter.finish(), outputImages: changed.rows[0].delivered },
          code: code ?? (status === 'succeeded' ? undefined : 'RESULT'),
          diagnostic: msg || status !== 'succeeded' ? progress.failure() : undefined,
        },
      );
    }).catch(async (error) => {
      const saved = await one('select status,ended from jobs where id=$1 for share', [j.id]);
      if (!saved?.ended || saved.status !== status) throw error;
    });
    if (test) {
      testing.delete(j.id);
      const reports: OutputState['reports'] = j.output.reports;
      const good = reports.filter(r => r.assetId);
      const first = good[0];
      const result = `合格 ${good.length} / ${Math.max(j.params.count, reports.length)} 张` +
        (first ? ` · ${first.width} × ${first.height} · ${first.format} · 全透明 ${((first.transparentRatio ?? 0) * 100).toFixed(2)}%` : '');
      const passed = status === 'succeeded' && !msg && good.length >= j.params.count;
      // 任务待核实也可能有明确的零交付结果。查询被拒则无法判断原推理的结果。
      const missingAll = code === 'INCOMPLETE' && progress.state === 'received';
      const unconfirmed = (status === 'needs_review' && !missingAll) ||
        (progress.stage === 'polling' && progress.state === 'possible' && code === 'REJECTED');
      test.finish(passed ? 'passed' : unconfirmed ? 'unknown' : 'failed',
        passed ? undefined : code ?? (msg && good.length ? 'INCOMPLETE' : 'RESULT'), result,
        passed ? undefined : progress.failure());
    }
    if (j.owner !== 'studio')
      await withConfiguration(() => {
        const finish = pending.get(j.id);
        pending.delete(j.id);
        if (status === 'needs_review' && code === 'INCOMPLETE') finish?.(code);
        if (status === 'failed') finish?.(code ?? 'RESULT');
        if (status === 'succeeded') finish?.(msg ? 'INCOMPLETE' : undefined);
      });
  };
  try {
    const row = await one('select secret from connections where id=$1', [c.id]);
    const key = c.auth === 'none' ? '' : decrypt(row.secret, c.id!);
    let response: any;
    // 用响应到达时间计时，只有对应槽位通过图片校验后才采纳这次观测。
    let observed: number;
    const confirmed = () => meter?.imageReady(observed);
    let direct: ReturnType<typeof results> | undefined;
    if (!j.upstream) {
      response = await submit(
        c,
        m,
        j.params,
        {
          credential: async () => key,
          read: (id) => photo(id, j.owner),
          send: (req) => send(req, c.timeout, progress, undefined, diagnostics, p ? 'submit' : 'result'),
        },
        j.output?.request,
      );
      if (!p) {
        // 部分交付可同时带有错误列表。模板实际提取到的成品优先于通用响应标记。
        observed = Date.now();
        direct = results(t, response);
        if (direct.images.length) progress.received();
      }
      if (j.output) observe(response);
      if (p) {
        const id = get(response, p.id)[0];
        requireThat(
          ['number', 'string'].includes(typeof id) && /^[\w:-]{1,200}$/.test(String(id)),
          '上游未返回有效任务 ID，请人工核实',
        );
        j.upstream = String(id);
        progress.sent();
      }
      if (j.output) await checkpoint(true);
      else
        await q("update jobs set status='running',upstream=$2 where id=$1", [
          j.id,
          j.upstream ?? null,
        ]);
    }
    if (p) {
      progress.stage = 'polling';
      const deadline = +new Date(j.started) + p.timeout * 1000;
      while (true) {
        await wait(p.interval);
        requireThat(Date.now() < deadline, '查询超时，请向供应商核实任务');
        response = await send(
          plan(c, m, key, undefined, [], j.upstream),
          Math.min(c.timeout, Math.ceil((deadline - Date.now()) / 1000)),
          progress,
          undefined,
          diagnostics,
          'poll',
        );
        const status = String(get(response, p.status)[0]);
        if (status === p.done) {
          progress.received();
          observed = Date.now();
          meter?.pollingComplete();
        }
        if (j.output && Object.keys(imageUsage(t, response)).length) {
          observe(response);
          await checkpoint();
        }
        if (status === p.done) break;
        if (status === p.failed)
          return await done(
            'failed',
            t.error && get(response, t.error).length
              ? '上游报告生成错误，请核对模型参数'
              : '上游任务失败，请检查供应商记录',
          );
      }
    }
    if (j.output) {
      const result = await deliver(j, t, response, progress.count, confirmed);
      return await done(
        result.status,
        result.message,
        result.status === 'needs_review' && result.incomplete ? 'INCOMPLETE' : undefined,
      );
    }
    const { images, usage: reported } = direct ?? results(t, response);
    Object.assign(usage, reported);
    Object.assign(units, {
      input: usage.input,
      output: usage.output,
      total: usage.total,
    });
    await q('update jobs set usage=$2 where id=$1', [j.id, usage]);
    requireThat(images.length, '未提取到图片，请核实上游结果和图片路径');
    for (const raw of images.slice(saved)) {
      try {
        await save(await download(raw, progress.count), j.owner, j.id, undefined, confirmed);
        saved++;
      } catch (e: any) {
        issue = e.code === 'ENOSPC' ? '磁盘空间不足' : '下载或解码失败，链接可能过期';
      }
    }
    const missing = Math.max(j.params.count, images.length) - saved;
    await done(
      saved ? 'succeeded' : 'needs_review',
      missing
        ? '已保存 ' + saved + ' 张，缺少 ' + missing + ' 张。' + (issue || '请核对上游返回数量')
        : null,
    );
  } catch (e: any) {
    const rejected = e instanceof Fault && e.code === 'REJECTED';
    await done(
      progress.state !== 'not_sent' && !rejected ? 'needs_review' : 'failed',
      e instanceof Fault ? e.message : '执行异常，请检查本地文件和上游记录',
      e instanceof Fault ? e.code : 'INTERNAL',
    );
  }
}
// One PostgreSQL advisory lock per deployment. Persist intent before contacting the provider.
export function worker() {
  let ticking = false;
  setInterval(async () => {
    if (ticking || busy.size >= 8) return;
    ticking = true;
    try {
      const candidates = await q(
        "select distinct on (conn->>'id') id,conn from jobs where (status='queued' or (status='running' and upstream is not null)) and not(id=any($1::uuid[])) order by conn->>'id',upstream nulls last,created",
        [[...busy.keys()]],
      );
      for (const { id, conn } of candidates) {
        if (busy.size >= 8 || !reserve(id, conn.id, conn.parallel)) continue;
        busy.add(id);
        try {
          // 续查时带回上一阶段已确认的读数，原子撤下可能继续增长的两项。
          // 同一条语句的 SELECT 看到修改前的快照。若再次重启，不能重复采用旧总数。
          const job = await one(
            `with claimed as (
               update jobs set status=case when upstream is null then 'submitting' else 'running' end,
                started=coalesce(started,clock_timestamp()) where id=$1 and
                (status='queued' or (status='running' and upstream is not null)) returning *
             ), reopened as (
               update calls c set metrics=c.metrics-'polls'-'downloads' from claimed j
               where j.upstream is not null and c.job=j.id and c.owner=j.owner and c.status='active'
                 and jsonb_typeof(c.metrics)='object'
             )
             select j.*, (select jsonb_build_object('id',id,'started',started,'metrics',metrics)
               from calls where job=j.id and owner=j.owner and status='active') as call from claimed j`,
            [id],
          );
          if (!job) {
            finish(id);
            continue;
          }
          void execute(job)
            .catch(() => process.exit(1))
            .finally(() => finish(id));
        } catch {
          finish(id);
          throw new Error();
        }
      }
    } catch {
      console.error('领取失败，等待数据库恢复');
    } finally {
      ticking = false;
    }
  }, 350);
}
