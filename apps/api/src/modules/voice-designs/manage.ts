import { checkedVoice, confirmDeletion, designPlan, Fault, requireThat } from '@gateway/ai-core';
import { CallProgress } from '@api/common/diagnostic.ts';
import { acquire } from '@api/common/concurrency.ts';
import { send } from '@api/common/http.ts';
import { q, transaction } from '@api/database/db.ts';
import { admitted, lockCallConfig } from '../billing/billing.ts';
import { checkRoute } from '../models/purpose-routing.ts';
import { authorizedTransaction } from '../projects/grants.ts';
import {
  confirmTarget, currentEntry, findDesign, matches, requireTarget, selectedTarget,
  type Target, type DesignRow,
} from './targets.ts';

async function selection(owner: string, id: string, ref?: string, local = false) {
  const row = await findDesign(owner, id);
  const selected = await selectedTarget(owner, row.alias);
  const target = matches(row, selected) ? selected : undefined;
  if (!local || target || ref !== undefined) requireTarget(target, ref);
  return { row, target };
}

function usable(row: DesignRow) {
  requireThat(row.status === 'ready' && row.provider_voice_id, '音色尚不可用，请核对审核状态', 409, 'CONFLICT');
  return row.provider_voice_id;
}

export async function forSynthesis(owner: string, id: string, ref?: string) {
  const { row, target } = await selection(owner, id, ref);
  requireTarget(target, ref);
  const providerId = usable(row);
  return {
    selection: target, providerId,
    check: async (db: import('pg').PoolClient) => {
      await confirmTarget(db, target);
      const current = await findDesign(owner, id, db);
      requireThat(matches(current, target) && usable(current) === providerId,
        '音色已变更，请重新选择', 409, 'UNAVAILABLE');
    },
  };
}

async function checkBinding(db: import('pg').PoolClient, target: Target) {
  await lockCallConfig(db, target);
  if (target.route) await checkRoute(target.route, db);
  await confirmTarget(db, target);
}

// 单进程执行锁下，同一音色只允许一个在途查询。查询不持有跨网络的数据库锁。
const refreshing = new Set<string>();
export async function refreshDesign(owner: string, id: string, ref?: string) {
  const { target } = await selection(owner, id, ref);
  requireTarget(target, ref);
  const key = owner + ':' + id;
  requireThat(!refreshing.has(key), '音色正在核对', 409, 'CONFLICT');
  refreshing.add(key);
  let release: (() => void) | undefined;
  try {
    const { voice, deleted } = await authorizedTransaction(async db => {
      await checkBinding(db, target);
      const row = await findDesign(owner, id, db);
      const deleted = row.status === 'deleted';
      requireThat(matches(row, target) && row.provider_voice_id && (!deleted || row.remote_deletion === 'unknown'),
        '没有可核对的音色，不能自动重建或补删', 409, 'CONFLICT');
      release = acquire(target.c);
      return { voice: row.provider_voice_id, deleted };
    });
    admitted();
    const progress = new CallProgress();
    let status: DesignRow['status'] = 'unknown';
    let missing = false;
    try {
      const plan = designPlan(target.origin, target.key, { action: 'query_voice', voice });
      const report = (body: any) => {
        missing = ['VoiceNotFound', 'VoiceNotExist', 'VoiceExpired'].includes(body?.code);
      };
      const body = await send(plan, target.c.timeout, progress, { strictRecording: true, report });
      if (progress.state === 'received') status = checkedVoice(body, voice);
      else report(body);
    } catch {
      // 传输故障、缺字段或身份不一致均不能沿用上一次的可用结论。
    }
    if (missing) status = 'unavailable';
    if (deleted) {
      if (status !== 'unknown' && status !== 'unavailable')
        await q(`update voice_designs set remote_deletion='failed',checked_at=clock_timestamp()
          where owner=$1 and id=$2 and remote_deletion='unknown'`, [owner, id]);
    } else {
      await q(`update voice_designs set status=$3,
        checked_at=case when $3='unknown' then checked_at else clock_timestamp() end
        where owner=$1 and id=$2 and status<>'deleted'`, [owner, id, status]);
    }
    return currentEntry(owner, id);
  } finally {
    release?.();
    refreshing.delete(key);
  }
}

// 占用从本地写入前持续到终态核实。避免丢失提交回执时把另一笔删除标成未发。
const deleting = new Set<string>();
async function recordDeletion(owner: string, id: string, state: DesignRow['remote_deletion']) {
  const save = () => transaction(async db => {
    // COMMIT 在途断连时旧快照尚无 pending。先按主键等原事务释放行锁，再判断结果。
    const row = await findDesign(owner, id, db);
    if (row.remote_deletion !== 'pending') return false;
    await db.query(`update voice_designs set remote_deletion=$3,
      checked_at=case when $3='deleted' then clock_timestamp() else checked_at end
      where owner=$1 and id=$2`, [owner, id, state]);
    return true;
  });
  return save().catch(save);
}

export async function deleteDesign(owner: string, id: string, ref?: string) {
  const { target } = await selection(owner, id, ref, true);
  const key = owner + ':' + id;
  let release: (() => void) | undefined;
  try {
    const voice = await authorizedTransaction(async db => {
      if (target) await checkBinding(db, target);
      const row = await findDesign(owner, id, db);
      if (deleting.has(key) || ['pending', 'deleted', 'unknown'].includes(row.remote_deletion)) return;
      const voice = row.provider_voice_id;
      if (matches(row, target) && voice) {
        try {
          release = acquire(target.c);
          deleting.add(key);
        } catch (error) {
          if (!(error instanceof Fault && error.code === 'BUSY')) throw error;
        }
      }
      await db.query(`update voice_designs set status='deleted',remote_deletion=$3
        where owner=$1 and id=$2`, [owner, id, release ? 'pending' : 'not_sent']);
      return release ? voice : undefined;
    }).catch(async error => {
      // 只核对本次已写入的 pending，原事务回滚或授权拒绝时绝不改变资源状态。
      if (!release || error instanceof Fault || !await recordDeletion(owner, id, 'not_sent'))
        throw error;
      return undefined;
    });
    admitted();
    if (target && voice) {
      const progress = new CallProgress();
      let remote: DesignRow['remote_deletion'] = 'unknown';
      try {
        const plan = designPlan(target.origin, target.key, { action: 'delete_voice', voice });
        const body = await send(plan, target.c.timeout, progress, { strictRecording: true });
        if (progress.state === 'received') {
          confirmDeletion(body);
          remote = 'deleted';
        } else if (progress.state === 'rejected') remote = 'failed';
      } catch {
        if (progress.state === 'rejected') remote = 'failed';
        if (progress.state === 'not_sent') remote = 'not_sent';
      }
      await recordDeletion(owner, id, remote);
    }
    return currentEntry(owner, id);
  } finally {
    release?.();
    if (release) deleting.delete(key);
  }
}
