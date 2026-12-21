import type { CallDiagnostic, ChatResult } from './types.ts';

export type ErrorKind =
  'invalid' | 'http' | 'transport' | 'cancelled' | 'stream' | 'protocol' | 'realtime';
export type ErrorDetails = {
  status?: number;
  xRequestId?: string;
  originalRequestId?: string;
  diagnostic?: CallDiagnostic;
  code?: string;
  message?: string;
  retryable?: boolean;
  requestId?: string;
  closeCode?: number;
  usage?: ChatResult['usage'];
};

// Keep server text available for explicit inspection, away from stack traces and JSON logs.
export class GatewayError extends Error {
  readonly kind: ErrorKind;
  readonly #details: Readonly<ErrorDetails>;

  constructor(kind: ErrorKind, details: ErrorDetails = {}) {
    super('Gateway ' + kind);
    this.name = 'GatewayError';
    this.kind = kind;
    const { status, xRequestId, code, message, retryable, requestId, closeCode, usage } = details;
    const supplied = Object.entries({
      status,
      xRequestId,
      originalRequestId: details.originalRequestId,
      diagnostic: details.diagnostic,
      code,
      message,
      retryable,
      requestId,
      closeCode,
      usage,
    }).filter(([, value]) => value !== undefined);
    this.#details = Object.freeze(Object.fromEntries(supplied));
  }

  get details() {
    return this.#details;
  }
}

export function fields(value: unknown): ErrorDetails {
  if (!value || typeof value !== 'object') return {};
  const source = value as Record<string, unknown>;
  const data: ErrorDetails = {};
  for (const key of ['code', 'message', 'requestId'] as const) {
    if (typeof source[key] === 'string') data[key] = source[key];
  }
  if ('retryable' in value && typeof value.retryable === 'boolean')
    data.retryable = value.retryable;
  return data;
}

// 运行时只需 SDK 目录。未知字段和值均不向调用方作风险判断。
export function readDiagnostic(raw: unknown): CallDiagnostic | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 4)
    return;
  const { stage, upstreamState, retryable, duplicateChargeRisk } = raw as CallDiagnostic;
  if (
    !['validation', 'selection', 'upstream', 'polling', 'result', 'gateway'].includes(stage) ||
    !['not_sent', 'possible', 'rejected', 'received'].includes(upstreamState) ||
    typeof retryable !== 'boolean' ||
    duplicateChargeRisk !== (upstreamState !== 'not_sent') ||
    (retryable && duplicateChargeRisk) ||
    (stage === 'result' && upstreamState === 'not_sent') ||
    (stage === 'polling' && upstreamState !== 'possible' && upstreamState !== 'received') ||
    (upstreamState === 'rejected' && stage !== 'upstream' && stage !== 'gateway')
  ) return;
  return { stage, upstreamState, retryable, duplicateChargeRisk };
}

// JSON.parse 会静默折叠重复键。按字符串外的分隔符与实际解码的属性数比对，
// 同时覆盖转义后的同名键、嵌套用量和诊断字段。
export function uniqueJSON(json: string) {
  let count = 0, quoted = false;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === '\\') i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && json[i] === ':') count++;
  }
  const result = JSON.parse(json, (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value))
      count -= Object.keys(value).length;
    return value;
  });
  if (count) throw new Error();
  return result;
}
