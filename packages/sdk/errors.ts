import type { ChatResult } from './types.ts';

export type ErrorKind =
  'invalid' | 'http' | 'transport' | 'cancelled' | 'stream' | 'protocol' | 'realtime';
export type ErrorDetails = {
  status?: number;
  xRequestId?: string;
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
