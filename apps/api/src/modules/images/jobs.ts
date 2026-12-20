import { editLimits } from '@gateway/contracts/operations.ts';
import { z } from 'zod';
import { recordCall, finishCall } from '../billing/billing.ts';
import type { Units } from '@gateway/contracts/billing.ts';
import { reserve, release } from '@api/common/concurrency.ts';
import { setTimeout as wait } from 'node:timers/promises';
import { apiInputs, input, type Model, type Connection } from '@gateway/contracts';
import { Fault, get, plan, normalize, requireThat, results, submit } from '@gateway/ai-core';
import { hash, q, one, decrypt, transaction } from '@api/database/db.ts';
import { send, download } from '@api/common/http.ts';
import { save, photo } from './storage.ts';
import { readModel } from '../models/models.service.ts';
import { capture, withConfiguration } from '../models/verification.ts';

// 只关联本进程首次受理、尚未结束的验证任务。任务号不进入样本。
const pending = new Map<string, (code?: string) => void>();
const projection =
  'id as "jobId",params,model->>\'name\' as name,status,results,error,usage,created,round(extract(epoch from (coalesce(ended,now())-created)))::int as elapsed';
export async function getJob(id: string, owner: string) {
  const job = await one('select ' + projection + ' from jobs where id=$1 and owner=$2', [
    z.uuid().parse(id),
    owner,
  ]);
  requireThat(job, '任务不存在', 404, 'NOT_FOUND');
  return job;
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
) {
  const schema = operation === 'edit' ? apiInputs.edit : apiInputs.image;
  const v = owner === 'studio' ? input.parse(raw) : { ...schema.parse(raw), model: undefined };
  // 先按原请求恢复任务。默认配置变化不能让重试变成另一笔生图。
  const digest = hash(JSON.stringify(v));
  if (idem !== undefined) requireThat(/^[!-~]{1,128}$/.test(idem), '幂等键格式错误');
  const existing = async () => {
    const row = await one('select id,hash from jobs where owner=$1 and idem=$2', [owner, idem]);
    requireThat(!row || row.hash === digest, '幂等键已用于其他请求', 409, 'CONFLICT');
    return row?.id;
  };
  const prev = idem && (await existing());
  if (prev) return { jobId: prev };
  const enqueue = () =>
    transaction(async (db) => {
      const { m, c } = await readModel(v.model, 'image', db, operation);
      const params = normalize(m, { ...v, model: m.alias });
      // PostgreSQL returns lower-case UUIDs. Keep the original spelling in the digest and job params.
      const refs = v.referenceAssetIds.map((id) => id.toLowerCase());
      const assets = (
        await db.query('select id,bytes from assets where id=any($1) and owner=$2 for share', [
          refs,
          owner,
        ])
      ).rows;
      requireThat(assets.length === new Set(refs).size, '找不到参考图', 404, 'NOT_FOUND');
      requireThat(
        refs.reduce((n, id) => n + assets.find((a) => a.id === id).bytes, 0) <=
          editLimits.maxTotalBytes,
        '参考图合计超过 24 MB',
      );
      const job = (
        await db.query(
          'insert into jobs(owner,idem,hash,params,model,conn,refs) values($1,$2,$3,$4,$5,$6,$7) on conflict(owner,idem) do nothing returning id',
          [owner, idem, digest, params, m, c, refs],
        )
      ).rows[0]?.id;
      if (job) {
        await recordCall(db, { owner, request, job, c, m, source: 'image' });
      }
      return { job, alias: m.alias, count: params.count, referenceCount: refs.length };
    });
  if (!verify) return { jobId: (await enqueue()).job ?? (await existing()) };
  return withConfiguration(async () => {
    const { job, alias, count, referenceCount } = await enqueue();
    if (!job) return { jobId: await existing() };
    const edit = operation === 'edit';
    pending.set(
      job,
      capture(
        alias,
        edit,
      )({
        operation: edit ? 'image_edit' : 'image_generate',
        conditions: { count, referenceCount },
      }),
    );
    return { jobId: job };
  });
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
  let sent = !!j.upstream,
    saved = j.results.length,
    issue = '';
  const units: Units = {};
  const done = async (status: string, msg: string | null, code?: string) => {
    await transaction(async (db) => {
      await db.query('update jobs set ended=now(),status=$2,error=$3 where id=$1', [
        j.id,
        status,
        msg,
      ]);
      await finishCall(
        db,
        j.owner,
        { job: j.id },
        {
          units,
          code: code ?? (status === 'succeeded' ? undefined : 'RESULT'),
        },
      );
    });
    if (j.owner === 'local')
      await withConfiguration(() => {
        const finish = pending.get(j.id);
        pending.delete(j.id);
        if (status === 'failed') finish?.(code ?? 'RESULT');
        if (status === 'succeeded') finish?.(msg ? 'INCOMPLETE' : undefined);
      });
  };
  try {
    const row = await one('select secret from connections where id=$1', [c.id]);
    const key = c.auth === 'none' ? '' : decrypt(row.secret, c.id!);
    let response: any;
    if (!j.upstream) {
      response = await submit(c, m, j.params, {
        credential: async () => key,
        read: (id) => photo(id, j.owner),
        send: (req) => {
          sent = true;
          return send(req, c.timeout);
        },
      });
      if (p) {
        const id = get(response, p.id)[0];
        requireThat(
          ['number', 'string'].includes(typeof id) && /^[\w:-]{1,200}$/.test(String(id)),
          '上游未返回有效任务 ID，请人工核实',
        );
        j.upstream = String(id);
      }
      await q("update jobs set status='running',upstream=$2 where id=$1", [
        j.id,
        j.upstream ?? null,
      ]);
    }
    if (p) {
      const deadline = +new Date(j.started) + p.timeout * 1000;
      while (true) {
        await wait(p.interval);
        requireThat(Date.now() < deadline, '查询超时，请向供应商核实任务');
        response = await send(
          plan(c, m, key, undefined, [], j.upstream),
          Math.min(c.timeout, Math.ceil((deadline - Date.now()) / 1000)),
          true,
        );
        const status = String(get(response, p.status)[0]);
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
    const { images, usage } = results(t, response);
    Object.assign(units, {
      input: usage.input,
      output: usage.output,
      total: usage.total,
    });
    await q('update jobs set usage=$2 where id=$1', [j.id, usage]);
    requireThat(images.length, '未提取到图片，请核实上游结果和图片路径');
    for (const raw of images.slice(saved)) {
      try {
        await save(await download(raw), j.owner, j.id);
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
      sent && !rejected ? 'needs_review' : 'failed',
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
          const job = await one(
            "update jobs set status=case when upstream is null then 'submitting' else 'running' end,started=coalesce(started,now()) where id=$1 and (status='queued' or (status='running' and upstream is not null)) returning *",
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
