import { randomBytes } from 'node:crypto';
import { Fault, createdVoice, designPlan, designPreview, readTokenUsage, requireThat } from '@gateway/ai-core';
import type { VoiceDesignCreated, VoiceDesignInput } from '@gateway/contracts/voice-designs.ts';
import { acquire } from '@api/common/concurrency.ts';
import { CallProgress, attachFailure, diagnostic } from '@api/common/diagnostic.ts';
import { send } from '@api/common/http.ts';
import { one, transaction } from '@api/database/db.ts';
import {
  finishCall, recordCall, recorder, reportedTokens,
} from '../billing/billing.ts';
import { audioProduct, decodeAudio } from '../speech/audio.ts';
import { confirmTarget, currentEntry, requireTarget, selectedTarget, type Target } from './targets.ts';

export async function createDesign(
  owner: string, request: string, connected: () => void, input: VoiceDesignInput, alias: string, ref?: string,
) {
  const { id } = input;
  const check = 'select 1 from voice_designs where owner=$1 and id=$2';
  const conflict = '音色 ID 已受理，请按原 ID 核对';
  requireThat(!await one(check, [owner, id]), conflict, 409, 'CONFLICT');
  const target = await selectedTarget(owner, alias);
  requireTarget(target, ref);
  const { m, c, credentialVersion, route, binding } = target;
  let release: (() => void) | undefined;
  try {
    const lock = (db: import('pg').PoolClient) =>
      db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [owner + ':' + id]);
    let pending: Awaited<ReturnType<typeof recordCall>> | undefined;
    const decision = await transaction(async db => {
      await lock(db);
      const previous = await db.query(check, [owner, id]);
      requireThat(!previous.rowCount, conflict, 409, 'CONFLICT');
      release = acquire(c);
      const call = await recordCall(db, {
        owner, request, m, c, credentialVersion, route, source: 'voice_design', purpose: 'voice_design',
        beforeAccept: client => confirmTarget(client, target),
      });
      await db.query(`insert into voice_designs(owner,id,call_id,alias,connection_id,upstream,target_version,status)
        values($1,$2,$3,$4,$5,$6,$7,'creating')`, [owner, id, call.id, m.alias, c.id, m.upstream, binding]);
      connected();
      pending = call;
      return call;
    }).catch(async error => {
      // 提交回执不明时，只认本次已落库的创建和调用，不重试受理。
      const call = pending;
      if (!call) throw error;
      return transaction(async db => {
        await lock(db);
        const result = await db.query(check + ' and call_id=$3', [owner, id, call.id]);
        if (!result.rowCount) throw error;
        return call;
      });
    });
    return await submit(owner, input, target, decision);
  } finally {
    release?.();
  }
}

// 受理后继续读取创建回执，即使前端已离开也尽可能保留可核实的清理线索。
async function submit(
  owner: string, input: VoiceDesignInput, target: Target, call: { id: string; started: Date },
): Promise<VoiceDesignCreated> {
  const progress = new CallProgress(undefined, recorder(call.id, call.started));
  const units = {};
  const report = (body: unknown) => Object.assign(units, reportedTokens(readTokenUsage(body)));
  let providerId: string | undefined;
  let preview: VoiceDesignCreated['preview'] | undefined;
  let failure: unknown;
  try {
    const prefix = randomBytes(5).toString('hex');
    const req = designPlan(target.origin, target.key, { action: 'create_voice', prefix, input });
    const body = await send(req, target.c.timeout, progress, { strictRecording: true, report });
    report(body);
    requireThat(progress.state === 'received', '无法确认厂商受理结果，请按原 ID 核对', 502, 'REJECTED');
    providerId = createdVoice(body, prefix);
    const bytes = decodeAudio(designPreview(body));
    const { metadata } = audioProduct(bytes, 24000);
    requireThat(metadata.format === 'wav', '预览格式无效，请按原 ID 核对', 502, 'FORMAT');
    progress.meter.audio();
    progress.meter.values.outputAudioMs = metadata.durationMs;
    preview = { base64: bytes.toString('base64'), format: 'wav', sampleRate: 24000 };
  } catch (error) {
    failure = error;
  }

  const metrics = progress.meter.finish();
  const settle = () => transaction(async db => {
    if (providerId) {
      // 与模型保存互斥。唯一索引兜底，同一 ID 的跨空间认领也只允许一次。
      await db.query('lock table models in share mode');
      await db.query('select pg_advisory_xact_lock(hashtextextended($1,1))', [providerId]);
      const used = await db.query(`select exists(select from models where cfg->'voices' ? $1)
        or exists(select from voice_designs where provider_voice_id=$1 and call_id<>$2) taken`,
        [providerId, call.id]);
      if (used.rows[0].taken) {
        providerId = undefined;
        failure = new Fault('无法确认音色归属，请按原 ID 核对', 502, 'FORMAT');
      }
    }
    const status = providerId ? 'pending' :
      progress.state === 'rejected' || progress.state === 'not_sent' ? 'failed' : 'unknown';
    await db.query(`update voice_designs set provider_voice_id=$3,
      status=case when status='deleted' then status else $4 end,
      checked_at=case when $4='failed' then clock_timestamp() else checked_at end
      where owner=$1 and call_id=$2 and (status='creating' or (status='deleted' and provider_voice_id is null))`,
      [owner, call.id, providerId, status]);
    await finishCall(db, owner, call, {
      metrics, units, ...(failure ? {
        diagnostic: progress.failure(), code: failure instanceof Fault ? failure.code : 'INTERNAL',
      } : {}),
    });
  });
  // 仅补写原调用的终态。回执不明时也不重复提交创建。
  try {
    await settle().catch(settle);
    if (!failure && preview) return { design: await currentEntry(owner, input.id), preview };
  } catch (error) {
    attachFailure(error, diagnostic('gateway', progress.state));
  }
  attachFailure(failure, progress.failure());
}
