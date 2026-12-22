import { MeasurementsRecorder } from './measurements.ts';
import type { FastifyRequest } from 'fastify';
import { Fault, requireThat } from '@gateway/ai-core';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { isProjectLimit } from '@gateway/contracts/projects.ts';

export function diagnostic(
  stage: CallDiagnostic['stage'],
  upstreamState: CallDiagnostic['upstreamState'],
  retryable = false,
): CallDiagnostic {
  return { stage, upstreamState, retryable, duplicateChargeRisk: upstreamState !== 'not_sent' };
}

// 每次受理独享。排队、组装请求、读素材不表示已发出，后续下载不能改写推理进度。
export type TransferCounter = (kind: 'calls' | 'polls' | 'downloads') => void;
export class CallProgress {
  constructor(private readonly observe?: TransferCounter, readonly meter = new MeasurementsRecorder()) {}
  readonly count: TransferCounter = (kind) => {
    this.observe?.(kind);
    this.meter.transfer(kind);
  };
  stage: CallDiagnostic['stage'] = 'gateway';
  state: CallDiagnostic['upstreamState'] = 'not_sent';

  sent() {
    this.stage = 'upstream';
    this.state = 'possible';
  }

  received() {
    this.stage = 'result';
    this.state = 'received';
  }

  // HTTP 完整结束后，协议解析器仍可能发现截断。只包住厂商结果的解析，
  // 不包住后续下载或本地终验，避免它们的失败抹掉已收到的结果。
  parse<T>(read: () => T): T {
    try {
      return read();
    } catch (error) {
      if (error instanceof Fault && ['INCOMPLETE', 'REJECTED'].includes(error.code) &&
          this.state === 'received') this.sent();
      throw error;
    }
  }

  failure(retryable = false) {
    return diagnostic(this.stage, this.state, retryable);
  }
}

// 跨过 Nest 的异常处理边界，仍抛原异常，保留原有错误映射。
const failures = new WeakMap<object, CallDiagnostic>();
export function attachFailure(error: unknown, detail: CallDiagnostic): never {
  const cause = error instanceof Error ? error : new Error();
  failures.set(cause, detail);
  throw cause;
}

export function failureOf(error: unknown, mapped: Fault) {
  const known = error instanceof Error && failures.get(error);
  if (known) return known;
  // 受理后的错误由调用点标记。这里仅处理尚未开始推理的路由/参数和选模检查。
  const selection = mapped.status === 422 || ['BUSY', 'UNAVAILABLE'].includes(mapped.code) || isProjectLimit(mapped.code);
  return diagnostic(
    selection ? 'selection' : mapped.status >= 500 ? 'gateway' : 'validation',
    'not_sent',
    mapped.retryable,
  );
}

const calls = new Set([
  ...['/v1/', '/studio/'].flatMap((prefix) =>
    ['voice-designs', 'voice-designs/:id/speech', 'chat/completions', 'images/generations', 'audio/speech', 'audio/speech/stream',
      'audio/transcriptions', 'realtime/sessions', 'realtime/transcription-sessions']
      .map((path) => prefix + path),
  ),
  '/v1/images/edits',
  '/v1/images/detections',
  '/v1/audio/transcription-jobs',
  '/studio/audio/transcriptions/test',
  '/studio/assist',
]);

export function isCall(req: { method: string; routeOptions: { url?: string } }) {
  return req.method === 'POST' && calls.has(req.routeOptions.url ?? '');
}

export function describeFailure(
  reply: { header(name: string, value: string): unknown },
  detail: CallDiagnostic,
) {
  reply.header('X-Failure-Stage', detail.stage);
  reply.header('X-Upstream-State', detail.upstreamState);
  reply.header('X-Retryable', String(detail.retryable));
  reply.header('X-Duplicate-Charge-Risk', String(detail.duplicateChargeRisk));
}

export function wantsDetails(req: FastifyRequest) {
  const value = req.headers['x-error-details'];
  if (value === undefined) return false;
  requireThat(value === '1', 'X-Error-Details 只能提供一次，值为 1');
  return true;
}
