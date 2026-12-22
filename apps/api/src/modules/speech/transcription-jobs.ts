import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { CallProgress, diagnostic } from '@api/common/diagnostic.ts';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Fault, requireThat } from '@gateway/ai-core';
import {
  transcriptionJobLimits,
  type TranscriptionJob,
  type TranscriptionJobSummary,
  type TranscriptionOptions,
} from '@gateway/contracts/transcription.ts';
import type { Units } from '@gateway/contracts/billing.ts';

// 每个占位都预留一份最大结果。终态只存序列化字节，避免长期保留上游对象和处理闭包。
const maxEntries = 64;
const maxActive = 8;
const maxResultBytes = 1024 * 1024;
const lifetime = transcriptionJobLimits.retentionSeconds * 1000;
type Success = Extract<TranscriptionJob, { status: 'succeeded' }>;
type Accepted = {
  progress?: CallProgress;
  run: (units: Units, signal: AbortSignal, progress: CallProgress) => Promise<Success['result']>;
  release: () => void;
  settle: (units: Units, code?: string, detail?: CallDiagnostic) => Promise<void>;
  complete?: (code?: string) => void;
};
type Running = {
  aborter?: AbortController;
  done: Promise<TranscriptionJobSummary>;
};
type Finished = {
  expires: number;
  detail?: CallDiagnostic;
  timer: NodeJS.Timeout;
  outcome:
    | { status: 'succeeded'; result: Buffer }
    | { status: 'failed'; error: { code: string; message: string } }
    | { status: 'cancelled' };
};
type Entry = {
  input: string;
  requestId: string;
  state: Running | Finished;
};

export function recordingDigest(bytes: Buffer, options?: TranscriptionOptions) {
  // 按实际发送的默认值比较，保留热词及其顺序。基础请求和显式 auto 不等价。
  const normalized = options
    ? [
        options.language ?? 'auto',
        options.keywords,
        options.punctuation,
        options.timestamps ?? (options.diarization || options.subtitle ? 'segment' : null),
        options.diarization,
        options.subtitle,
      ]
    : null;
  return createHash('sha256').update(JSON.stringify(normalized)).update(bytes).digest('hex');
}

function failure(error: unknown) {
  return error instanceof Fault
    ? { code: error.code, message: error.message }
    : { code: 'INTERNAL', message: '转写处理异常，请核对调用记录' };
}

function summary({ requestId, state }: Entry): TranscriptionJobSummary {
  return { requestId, status: 'outcome' in state ? state.outcome.status : 'running' };
}

export class TranscriptionJobs {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<
    string,
    { input: string; ready: Promise<TranscriptionJobSummary> }
  >();
  private active = 0;

  private remove(key: string, entry: Entry) {
    if (this.entries.get(key) !== entry || !('expires' in entry.state)) return;
    clearTimeout(entry.state.timer);
    this.entries.delete(key);
  }

  private lookup(key: string) {
    const entry = this.entries.get(key);
    if (entry && 'expires' in entry.state && entry.state.expires <= Date.now()) {
      this.remove(key, entry);
      return;
    }
    return entry;
  }

  private requireEntry(key: string) {
    const entry = this.lookup(key);
    requireThat(entry, '转写任务不存在或已过期', 404, 'NOT_FOUND');
    return entry;
  }

  get(key: string, describe?: (detail: CallDiagnostic) => void): TranscriptionJob {
    const { requestId, state } = this.requireEntry(key);
    if (!('outcome' in state)) return { requestId, status: 'running' };
    const { expires, outcome, detail } = state;
    if (detail) describe?.(detail);
    const info = { requestId, expiresAt: new Date(expires).toISOString() };
    return outcome.status === 'succeeded'
      ? { ...info, status: outcome.status, result: JSON.parse(outcome.result.toString()) }
      : { ...info, ...outcome };
  }

  async cancel(key: string): Promise<TranscriptionJobSummary> {
    const entry = this.requireEntry(key);
    const running = entry.state;
    if ('outcome' in running) return summary(entry);
    running.aborter?.abort();
    return running.done;
  }

  async submit(
    key: string,
    input: string,
    requestId: string,
    prepare: () => Promise<Accepted>,
  ): Promise<TranscriptionJobSummary> {
    const existing = this.lookup(key) ?? this.pending.get(key);
    if (existing) {
      requireThat(existing.input === input, '任务凭据已用于不同录音或选项', 409, 'CONFLICT');
      return 'ready' in existing ? existing.ready : summary(existing);
    }
    if (this.entries.size + this.pending.size >= maxEntries)
      for (const id of this.entries.keys()) this.lookup(id);
    if (this.active >= maxActive || this.entries.size + this.pending.size >= maxEntries)
      throw new Fault('转写任务容量不足，请稍后再试', 429, 'BUSY', true);

    // 首次选模之前同步占位。受理事务未提交时不能查到任务，同体重放共享受理结果。
    this.active++;
    const ready = Promise.resolve()
      .then(prepare)
      .then((work) => {
        const aborter = new AbortController();
        const done = Promise.resolve().then(() => this.execute(key, requestId, aborter, work));
        this.entries.set(key, { input, requestId, state: { aborter, done } });
        return { requestId, status: 'running' } as const;
      });
    this.pending.set(key, { input, ready });
    try {
      return await ready;
    } catch (error) {
      this.active--;
      throw error;
    } finally {
      this.pending.delete(key);
    }
  }

  private async execute(
    key: string,
    requestId: string,
    aborter: AbortController,
    work: Accepted,
  ): Promise<TranscriptionJobSummary> {
    const units: Units = {};
    const progress = work.progress ?? new CallProgress();
    let outcome: Finished['outcome'];
    try {
      const value = await work.run(units, aborter.signal, progress);
      const json = JSON.stringify(value);
      requireThat(Buffer.byteLength(json) <= maxResultBytes, '转写结果超过保留上限', 502, 'LIMIT');
      progress.meter.text(value.text);
      outcome = { status: 'succeeded', result: Buffer.from(json) };
    } catch (e) {
      outcome = { status: 'failed', error: failure(e) };
    }
    // 在第一次结算等待前确定唯一赢家。其后的取消只能等候这次结算。
    const entry = this.entries.get(key)!;
    if ('aborter' in entry.state) delete entry.state.aborter;
    if (aborter.signal.aborted) outcome = { status: 'cancelled' };
    let detail = outcome.status === 'succeeded' ? undefined : progress.failure();
    work.release();
    try {
      const code =
        outcome.status === 'failed'
          ? outcome.error.code
          : outcome.status === 'cancelled'
            ? 'CANCELLED'
            : undefined;
      try {
        await work.settle(units, code, detail);
      } catch {
        // 仅重试原 ID 的本地记账。finishCall 限定 active，即使前次已提交也不会二次结算。
        await delay(100);
        await work.settle(units, code, detail);
      }
      if (code !== 'CANCELLED') work.complete?.(code);
    } catch {
      detail = diagnostic('gateway', progress.state);
      outcome = {
        status: 'failed',
        error: { code: 'INTERNAL', message: '调用结算异常，请核对用量记录' },
      };
    }
    this.active--;
    this.retain(key, entry, outcome, detail);
    return { requestId, status: outcome.status };
  }

  private retain(key: string, entry: Entry, outcome: Finished['outcome'], detail?: CallDiagnostic) {
    const timer = setTimeout(() => this.remove(key, entry), lifetime);
    timer.unref();
    entry.state = { expires: Date.now() + lifetime, timer, outcome, detail };
  }
}
