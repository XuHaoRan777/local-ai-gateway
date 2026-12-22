import { latencyKeys, resourceKeys, type Measurements } from '@gateway/contracts/billing.ts';
import type { TransferCounter } from './diagnostic.ts';

export const noTransfers = { upstreamCalls: 0, polls: 0, downloads: 0 };

// 只保存已核实的标量。恢复旧任务时不能用本次进程看到的次数填补历史。
export function measurements(raw: unknown) {
  const clean: Measurements = {};
  if (raw && typeof raw === 'object') {
    for (const key of [...resourceKeys, ...latencyKeys]) {
      if (key === 'totalMs') continue;
      const n = (raw as Measurements)[key];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) continue;
      if (!key.endsWith('AudioMs') && !Number.isInteger(n)) continue;
      clean[key] = n;
    }
  }
  return clean;
}

export class MeasurementsRecorder {
  readonly values: Measurements;
  private queuedAt?: number;
  private sentAt?: number;
  private inputBytes = 0;
  private outputBytes = 0;
  images?: number;
  recordingMs?: number;

  constructor(
    private readonly started = Date.now(),
    private readonly checkpoint?: (values: Measurements) => void | Promise<void>,
    previous?: Measurements,
  ) {
    this.values = previous ?? { ...noTransfers, queueMs: 0 };
  }

  enterQueue() {
    this.queuedAt = Date.now();
  }

  leaveQueue() {
    if (this.queuedAt === undefined) return;
    this.values.queueMs = (this.values.queueMs ?? 0) + Math.max(0, Date.now() - this.queuedAt);
    this.queuedAt = undefined;
  }

  transfer: TransferCounter = (kind) => {
    const key = kind === 'calls' ? 'upstreamCalls' : kind;
    if (this.values[key] === undefined) return;
    this.values[key]++;
    if (kind === 'calls') {
      this.sentAt = Date.now();
      this.values.inputImages = this.images;
      if (this.recordingMs !== undefined) this.values.inputAudioMs = this.recordingMs;
    }
    this.save();
  };

  // 先持久化单项未知，避免重启时用上次读数覆盖刚发出但尚未落盘的请求。
  beforeRead(kind: 'polls' | 'downloads') {
    if (this.values[kind] !== undefined) return this.save(kind);
  }

  private save(pending?: 'polls' | 'downloads') {
    // 正在增长的音频不构成完整样本，只有正常结算时才保存。
    const snapshot = { ...this.values };
    delete snapshot.outputAudioMs;
    if (this.inputBytes || this.values.inputAudioMs === 0) delete snapshot.inputAudioMs;
    if (pending) delete snapshot[pending];
    return this.checkpoint?.(measurements(snapshot));
  }

  imageReady(observed = Date.now()) {
    if (this.sentAt === undefined || this.values.imageGenerationMs !== undefined) return;
    this.values.imageGenerationMs = Math.max(0, observed - this.sentAt);
    this.save();
  }

  text(value: unknown) {
    if (this.values.firstTextMs !== undefined || typeof value !== 'string' || !value.trim()) return;
    this.values.firstTextMs = Math.max(0, Date.now() - this.started);
    this.save();
  }

  audio() {
    if (this.values.firstAudioMs !== undefined) return;
    this.values.firstAudioMs = Math.max(0, Date.now() - this.started);
    this.save();
  }

  pcm(direction: 'input' | 'output', bytes: number, rate: number) {
    if (direction === 'input') this.values.inputAudioMs = (this.inputBytes += bytes) * 500 / rate;
    else this.values.outputAudioMs = (this.outputBytes += bytes) * 500 / rate;
  }

  finish() {
    this.leaveQueue();
    if (this.values.upstreamCalls === 0) {
      if (this.images !== undefined) this.values.inputImages = 0;
      if (this.recordingMs !== undefined) this.values.inputAudioMs = 0;
    }
    return measurements(this.values);
  }
}
