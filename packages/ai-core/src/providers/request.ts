import { modelAuth } from '../../../contracts/presets.ts';
import type { Connection, Model } from '../../../contracts/index.ts';
export class Fault extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = 'INVALID',
    readonly retryable = false,
  ) {
    super(message);
  }
}
export function requireThat(ok: unknown, msg: string, status = 400, code = 'INVALID'): asserts ok {
  if (!ok) throw new Fault(msg, status, code);
}

export type Photo = { mime: string; data: string };
export type RequestPlan = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, any>;
  format: string;
  files: { key: string; photo: Photo }[];
};
export function requestBase(
  c: Connection,
  m: Model,
  key: string,
  edit = false,
  id?: string,
): RequestPlan {
  const t = m.template,
    p = id ? t.poll : undefined;
  const route = p ? p.route : edit ? (t.editRoute ?? t.route) : t.route;
  const url = route
    ? c.base.replace(/\/$/, '') +
      route
        .replaceAll('{{model}}', encodeURIComponent(m.upstream))
        .replaceAll('{{taskId}}', encodeURIComponent(id ?? ''))
    : c.base;
  requireThat(!/[{}]/.test(url) && new URL(url).origin === new URL(c.base).origin, '路径或占位符错误');
  const headers: Record<string, string> = {};
  const auth = modelAuth(c.auth, m);
  if (auth === 'bearer') headers.Authorization = 'Bearer ' + key;
  if (auth.startsWith('x-')) headers[auth] = key;
  if (m.protocol === 'Anthropic Messages') headers['anthropic-version'] = '2023-06-01';
  for (const [k, val] of Object.entries(t.headers)) {
    requireThat(
      !/^(host|content-.*|connection|transfer-encoding|cookie|proxy-.*|forwarded|x-forwarded-.*|upgrade|sec-websocket-.*|origin|expect|te|trailer)$/i.test(
        k,
      ),
      '禁止覆盖传输头',
    );
    requireThat(
      !/authorization|token|secret|key/i.test(k) || val.includes('{{apiKey}}'),
      '认证头请使用 {{apiKey}}',
    );
    const previous = Object.keys(headers).find((name) => name.toLowerCase() === k.toLowerCase());
    if (previous) delete headers[previous];
    headers[k] = val.replaceAll('{{apiKey}}', () => key);
  }
  return {
    url,
    method: p?.method ?? t.method,
    headers,
    body: {},
    format: p ? 'json' : t.format,
    files: [],
  };
}
