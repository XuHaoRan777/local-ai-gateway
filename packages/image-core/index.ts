import {
  capabilities,
  input,
  type Connection,
  type Model,
  type Input,
  type Template,
} from '../contracts/index.ts';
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
const parts = (p: string) => p.replace(/\[(\d*)\]/g, (_, n) => '.' + (n || '*')).split('.');
export function get(obj: any, path: string): any[] {
  return parts(path).reduce<any[]>(
    (xs, k) =>
      xs.flatMap((v) =>
        k === '*' ? (Array.isArray(v) ? v : []) : v && Object.hasOwn(v, k) ? [v[k]] : [],
      ),
    [obj],
  );
}
function put(obj: any, path: string, value: unknown) {
  const keys = parts(path);
  keys.forEach((k, i) => {
    requireThat(
      !['prototype', 'constructor', '__proto__'].includes(k) && obj && typeof obj === 'object',
      '模板路径冲突',
    );
    if (k === '*') {
      requireThat(Array.isArray(obj), '追加目标必须是数组');
      k = String(obj.length);
    }
    if (i === keys.length - 1) obj[k] = value;
    else obj = obj[k] ??= /^(?:\d+|\*)$/.test(keys[i + 1]) ? [] : {};
  });
}
export function normalize(m: Model, raw: unknown) {
  const v = input.parse(raw),
    c = capabilities(m);
  const operation: Input['operation'] = v.referenceAssetIds.length ? 'edit' : 'generate';
  requireThat(
    v.model === m.alias && (!v.operation || v.operation === operation),
    '模型或操作与参考图不一致',
  );
  requireThat(v.referenceAssetIds.length <= c.maxReferences, '请减少参考图或切换模型');
  const count = v.count ?? c.defaultCount;
  requireThat(count >= c.min && count <= c.max, '图片数量超出范围');
  for (const key of ['aspectRatio', 'resolution'] as const) {
    v[key] ??= c.defaults[key];
    requireThat(!v[key] || c[key].includes(v[key]), '模型不支持此比例或分辨率');
  }
  return { ...v, count, operation };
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
export function plan(
  c: Connection,
  m: Model,
  key: string,
  v?: Input,
  refs: Photo[] = [],
  id?: string,
): RequestPlan {
  const t = m.template,
    p = id ? t.poll : undefined;
  const route = p ? p.route : refs.length && v ? (t.editRoute ?? t.route) : t.route;
  const url = route
    ? c.base.replace(/\/$/, '') +
      route
        .replaceAll('{{model}}', encodeURIComponent(m.upstream))
        .replaceAll('{{taskId}}', encodeURIComponent(id ?? ''))
    : c.base;
  requireThat(!/[{}]/.test(url) && new URL(url).origin === new URL(c.base).origin, '路径或占位符错误');
  const headers: Record<string, string> = {};
  if (c.auth === 'bearer') headers.Authorization = 'Bearer ' + key;
  if (c.auth.startsWith('x-')) headers[c.auth] = key;
  if (m.protocol === 'Anthropic Messages') headers['anthropic-version'] = '2023-06-01';
  for (const [k, val] of Object.entries(t.headers)) {
    requireThat(
      !/^(host|content-.*|connection|transfer-encoding|cookie|proxy-.*|forwarded|x-forwarded-.*|upgrade|expect|te|trailer)$/i.test(
        k,
      ),
      '禁止覆盖传输头',
    );
    requireThat(
      !/authorization|token|secret|key/i.test(k) || val.includes('{{apiKey}}'),
      '认证头请使用 {{apiKey}}',
    );
    headers[k] = val.replaceAll('{{apiKey}}', () => key);
  }
  if (c.auth === 'custom')
    requireThat(
      Object.values(t.headers).some((x) => x.includes('{{apiKey}}')),
      '自定义认证头缺少 {{apiKey}}',
    );
  const body: Record<string, any> = {},
    files: RequestPlan['files'] = [];
  let format = t.format;
  if (p) {
    if (p.bodyPath) put(body, p.bodyPath, id!);
    format = 'json';
  } else if (v) {
    for (const [k, x] of Object.entries(t.fixed)) put(body, k, structuredClone(x));
    put(body, t.fields.prompt, v.prompt);
    if (t.fields.model) put(body, t.fields.model, m.upstream);
    if (t.fields.count) put(body, t.fields.count, v.count);
    for (const k of ['aspectRatio', 'resolution'] as const) {
      const x = t[k].find((o) => o.label === v[k])?.value;
      if (t.fields[k] && x != null) put(body, t.fields[k], x);
    }
    for (const photo of refs) {
      if (t.refs.mode === 'multipart') {
        format = 'multipart';
        files.push({ key: t.refs.path, photo });
      } else if (t.refs.mode === 'inline')
        put(
          body,
          t.refs.path,
          JSON.parse(
            JSON.stringify(t.refs.template)
              .replaceAll('{{mimeType}}', photo.mime)
              .replaceAll('{{base64}}', photo.data),
          ),
        );
    }
  }
  return { url, method: p?.method ?? t.method, headers, body, format, files };
}
export function assistant(
  c: Connection,
  m: Model,
  key: string,
  text: string,
  refs: Photo[],
  system = m.system,
) {
  const req = plan(c, m, key);
  requireThat(!refs.length || m.vision, '该辅助模型不支持识图');
  const claude = m.protocol === 'Anthropic Messages';
  const content = refs.length
    ? [
        ...refs.map(({ mime, data }) =>
          claude
            ? { type: 'image', source: { type: 'base64', media_type: mime, data } }
            : { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + data } },
        ),
        { type: 'text', text },
      ]
    : text;
  req.body = {
    model: m.upstream,
    ...(claude ? { system, max_tokens: 4096 } : {}),
    messages: [...(claude ? [] : [{ role: 'system', content: system }]), { role: 'user', content }],
  };
  return req;
}
export function results(t: Template, obj: any) {
  const images = t.images
    .flatMap((p) => get(obj, p))
    .filter((x) => typeof x === 'string' && x.length)
    .slice(0, 8) as string[];
  const usage: Record<string, number> = {};
  for (const [k, p] of Object.entries(t.usage)) {
    const n = get(obj, p)[0];
    if (typeof n === 'number' && Number.isFinite(n)) usage[k] = n;
  }
  return { images, usage };
}
export interface Adapter {
  credential(): Promise<string>;
  read(id: string): Promise<Photo>;
  send(req: RequestPlan): Promise<any>;
}
export async function submit(c: Connection, m: Model, raw: unknown, io: Adapter) {
  const v = normalize(m, raw);
  return io.send(
    plan(c, m, await io.credential(), v, await Promise.all(v.referenceAssetIds.map((x) => io.read(x)))),
  );
}
