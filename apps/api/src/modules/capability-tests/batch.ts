import { access, type Grant } from '../projects/grants.ts';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Fault, requireThat } from '@gateway/ai-core';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import type {
  RecordingSample,
  TestBatch,
  TestSummary,
} from '@gateway/contracts/capability-tests.ts';
import { failureOf } from '@api/common/diagnostic.ts';
import { acceptSample } from '../models/test-history.ts';
import { withConfiguration } from '../models/verification.ts';
import { catalog, checkChoice, source, type Choice } from './catalog.ts';

export const lifetime = 30 * 60_000;
const confirmations = new Map<string, { expires: number; grant: Grant }>();
const batches = new Map<string, { grant: Grant; batch: Batch; stop: () => void }>();
export function preview() {
  return withConfiguration(async () => {
    const { preview } = await catalog();
    if (confirmations.size >= 128) confirmations.delete(confirmations.keys().next().value!);
    confirmations.set(preview.confirmationRef, { grant: access(), expires: Date.now() + 5 * 60_000 });
    return preview;
  });
}

const manifest = z.strictObject({
  confirmationRef: z.uuid(),
  maxCalls: z.int().positive().max(32),
  items: z
    .array(
      z.strictObject({
        caseId: z.string().min(1),
        targetRef: z.string().regex(/^[a-f0-9]{64}$/),
        recording: z
          .strictObject({
            format: z.enum(['wav', 'mp3']),
            digest: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(32),
});
type Item = Choice & { recording?: RecordingSample };
export function createBatch(raw: unknown) {
  const { items, confirmationRef, maxCalls } = manifest.parse(raw);
  requireThat(maxCalls <= items.length, '次数不能超过清单长度');
  requireThat(new Set(items.map((i) => i.targetRef)).size === items.length, '请移除重复测试项');
  return withConfiguration(async () => {
    const grant = access();
    const confirmation = confirmations.get(confirmationRef);
    const expires = confirmation?.grant === grant ? confirmation.expires : 0;
    requireThat(expires > Date.now(), '确认已过期或已使用，请重新预览', 409, 'CONFLICT');
    const { choices } = await catalog(confirmationRef);
    const selected = items.map(({ caseId, targetRef, recording }) => {
      const choice = choices.get(targetRef);
      requireThat(
        choice && choice.caseId === caseId,
        '目标或条件已变化，请重新确认',
        409,
        'UNAVAILABLE',
      );
      requireThat(!!recording === choice.purpose.startsWith('transcription'), '请核对录音样本');
      return { ...choice, recording };
    });
    access();
    requireThat(expires > Date.now(), '确认已过期', 409, 'CONFLICT');
    if (batches.size >= 128) {
      const old = [...batches.values()].find(({ batch }) => batch.finished);
      requireThat(old, '运行批次过多', 429, 'BUSY');
      old.stop();
    }
    confirmations.delete(confirmationRef);
    const batch = new Batch(selected, maxCalls);
    const stop = () => {
      clearTimeout(timer);
      grant.signal.removeEventListener('abort', stop);
      batch.stop();
      batches.delete(batch.view.batchId);
    };
    const timer = setTimeout(stop, lifetime).unref();
    grant.signal.addEventListener('abort', stop, { once: true });
    batches.set(batch.view.batchId, { grant, batch, stop });
    return batch.view;
  });
}
export function getBatch(id: string) {
  const found = batches.get(id);
  const b = found?.grant === access() ? found.batch : undefined;
  requireThat(
    b && b.expires > Date.now(),
    '找不到批次或已过期，外呼次数未知，请核对调用日志',
    404,
    'NOT_FOUND',
  );
  return b;
}

export class Batch {
  readonly expires = Date.now() + lifetime;
  readonly view: TestBatch;
  private next = 0;
  private active?: Attempt;
  constructor(
    private readonly items: Item[],
    maxCalls: number,
  ) {
    this.view = {
      batchId: randomUUID(),
      maxCalls,
      reservedCalls: 0,
      stopped: false,
      items: items.map(({ caseId, alias, selection, conditions, recording }) => ({
        caseId,
        alias,
        selection,
        conditions: recording ? conditions + ' · ' + recording.format.toUpperCase() : conditions,
        status: 'pending',
        source,
        calls: 0,
        polls: 0,
        downloads: 0,
      })),
    };
  }
  get finished() {
    return !this.active && (this.view.stopped || this.next >= this.view.maxCalls);
  }
  // 在第一个 await（包括读文件、排队和选模）前独占下一项。
  start(index: number, ref: unknown, request: string) {
    const item = this.items[index];
    requireThat(
      this.expires > Date.now() &&
        !this.active &&
        !this.finished &&
        index === this.next &&
        item &&
        this.view.reservedCalls < this.view.maxCalls,
      '批次已停止、超限或当前项尚未终结',
      409,
      'CONFLICT',
    );
    requireThat(ref === item.targetRef, '发送目标不匹配，请重新确认', 409, 'UNAVAILABLE');
    return (this.active = new Attempt(this, item, this.view.items[index], request));
  }
  owns(attempt: Attempt) {
    return this.active === attempt && !this.view.stopped && Date.now() < this.expires;
  }
  complete(attempt: Attempt, halt: boolean) {
    if (this.active !== attempt) return;
    this.active = undefined;
    this.next++;
    if (halt) this.stop();
    else if (this.finished) this.skip();
  }
  private skip() {
    for (const item of this.view.items) if (item.status === 'pending') item.status = 'skipped';
  }
  stop() {
    this.view.stopped = true;
    this.skip();
    this.active?.cancel();
    return this.view;
  }
}

export class Attempt {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private readonly started = Date.now();
  private accepted?: ReturnType<typeof acceptSample>;
  private reserved = false;
  private done = false;
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly batch: Batch,
    readonly choice: Item,
    readonly summary: TestSummary,
    readonly request: string,
  ) {
    summary.status = 'running';
  }
  get live() {
    return !this.done && !this.signal.aborted && this.batch.owns(this);
  }
  check = () => {
    requireThat(this.live, '批次已停止或过期', 409, 'CANCELLED');
    checkChoice(this.choice);
  };
  private reserve() {
    if (!this.reserved) {
      this.batch.view.reservedCalls++;
      this.reserved = true;
    }
  }
  ticket() {
    this.check();
    this.reserve();
    this.summary.requestId = this.request;
    this.summary.status = 'ticket';
    this.timer = setTimeout(() => {
      if (!this.accepted) this.finish('incomplete', 'TICKET_EXPIRED');
    }, 30_000).unref();
  }
  // 受理事务内最后检查，序号按受理顺序分配。事务失败时丢弃闭包。
  admitting = () => {
    this.check();
    this.accepted = acceptSample(this.choice, this.choice.recording?.format);
  };
  commit = () => {
    if (this.done) return;
    clearTimeout(this.timer);
    this.reserve();
    this.summary.requestId = this.request;
    this.summary.status = 'running';
  };
  queued() {
    this.commit();
    this.summary.status = 'queued';
  }
  count = (kind: 'calls' | 'polls' | 'downloads') => {
    const n = this.summary[kind];
    if (n !== null) this.summary[kind] = n + 1;
    if (kind === 'calls') this.summary.status = 'running';
  };
  first = () => {
    this.summary.firstOutputMs ??= Date.now() - this.started;
  };
  cancel() {
    this.controller.abort();
    if (!this.accepted) this.finish('cancelled', 'CANCELLED');
  }
  fail(error: unknown) {
    const fault = error instanceof Fault ? error : new Fault('执行异常', 500, 'INTERNAL');
    const detail = failureOf(error, fault);
    const uncertain = detail.upstreamState === 'possible';
    if (!this.summary.requestId && detail.upstreamState === 'possible') {
      this.reserve();
      this.summary.requestId = this.request;
      this.summary.calls = this.summary.polls = this.summary.downloads = null;
    }
    let status: TestSummary['status'] = this.summary.requestId ? 'failed' : 'blocked';
    if (this.signal.aborted || fault.code === 'CANCELLED') status = 'cancelled';
    else if (uncertain && fault.code === 'INCOMPLETE') status = 'incomplete';
    else if (uncertain && ['INTERNAL', 'TRANSPORT', 'TIMEOUT'].includes(fault.code))
      status = 'unknown';
    this.finish(status, fault.code, undefined, detail);
  }
  finish(
    status: TestSummary['status'],
    code?: string,
    result?: string,
    diagnostic?: CallDiagnostic,
  ) {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.timer);
    if (this.signal.aborted && !['image_generate', 'image_edit'].includes(this.choice.purpose)) {
      status = 'cancelled';
      code = 'CANCELLED';
    }
    Object.assign(this.summary, {
      status,
      code,
      result,
      diagnostic,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - this.started,
    });
    if (!this.signal.aborted && this.summary.calls) this.accepted?.(this.summary);
    this.batch.complete(
      this,
      (status !== 'passed' && status !== 'failed') || diagnostic?.upstreamState === 'possible',
    );
  }
}
