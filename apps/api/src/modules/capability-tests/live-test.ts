import { requireThat } from '@gateway/ai-core';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import type { Attempt } from './batch.ts';

// 只观察协议层验证过的帧。限制真正开始的轮次，自动断句也不能多送一轮。
export class LiveTest {
  private started = 0;
  private interrupted = false;
  private done = false;
  private detectedEnd = false;
  private audio = 0;
  private readonly interrupt: boolean;
  constructor(readonly attempt: Attempt) {
    this.interrupt = attempt.choice.caseId === 'realtime_interrupt';
  }
  valid() {
    try {
      this.attempt.check();
      return true;
    } catch {
      return false;
    }
  }
  start = () => {
    requireThat(
      !this.started || (this.started === 1 && this.interrupt && this.interrupted),
      '已达确认轮次',
    );
    this.started++;
    this.audio = 0;
  };
  observe(msg: unknown) {
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
    if (msg.type === 'interrupted' && this.started === 1) this.interrupted = true;
    if (msg.type === 'done') this.done = true;
  }
  automaticEnd = () => {
    this.detectedEnd = true;
  };
  play(bytes: number) {
    this.audio += bytes;
  }
  settle(code: string | undefined, detail: CallDiagnostic, explicit: boolean) {
    const { attempt } = this;
    if (code || !explicit) {
      const end = (status: 'blocked' | 'incomplete' | 'cancelled' | 'failed' | 'unknown') =>
        attempt.finish(status, code ?? 'DISCONNECTED', undefined, detail);
      if (!attempt.summary.calls) return end('blocked');
      if (!code || ['DISCONNECTED', 'CONFIG_CHECK', 'CONGESTION'].includes(code))
        return end('unknown');
      if (code === 'SESSION_LIMIT' || (code === 'TIMEOUT' && detail.stage !== 'upstream'))
        return end('incomplete');
      if (['FRAME', 'CANCELLED', 'CONFIG_CHANGED'].includes(code))
        return end('cancelled');
      return end('failed');
    }
    const id = attempt.choice.caseId;
    const passed =
      this.done &&
      this.started === (this.interrupt ? 2 : 1) &&
      this.interrupted === this.interrupt &&
      this.audio > 0 &&
      (id !== 'realtime_auto' || this.detectedEnd);
    const result =
      `发言 ${this.started} 轮 · 打断 ${Number(this.interrupted)} 轮 · 末轮音频 ${this.audio / 2} 样本`;
    attempt.finish(passed ? 'passed' : 'incomplete', passed ? undefined : 'INCOMPLETE', result);
  }
}
