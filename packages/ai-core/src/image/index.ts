import { outputLimits, type ImageOutput } from '../../../contracts/image-output.ts';
import { requestBase, requireThat, type Photo, type RequestPlan } from '../providers/request.ts';
import {
  capabilities,
  input,
  type Connection,
  type Model,
  type Input,
  type Template,
} from '../../../contracts/index.ts';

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

export function nativeOutput(t: Template, op: 'generate' | 'edit', output: ImageOutput) {
  const limits = outputLimits(t, op);
  if (!output.background && !output.outputFormat) return;
  const choice =
    output.background === 'solid'
      ? limits.local.solid?.from
      : limits.native.find(
          (c) => c.background === output.background && c.outputFormat === output.outputFormat,
        );
  requireThat(choice, '默认模型未声明该输出组合', 422, 'UNAVAILABLE');
  return choice;
}

export function plan(
  c: Connection,
  m: Model,
  key: string,
  v?: Input,
  refs: Photo[] = [],
  id?: string,
  output?: ImageOutput,
): RequestPlan {
  const t = m.template,
    p = id ? t.poll : undefined;

  const { url, headers } = requestBase(c, m, key, !!(refs.length && v), id);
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
    if (output) {
      const op = refs.length ? 'edit' : 'generate';
      const choice = nativeOutput(t, op, output);
      const mapping = t.output?.[op];
      for (const k of ['background', 'outputFormat'] as const)
        if (choice?.[k] && mapping?.[k]) put(body, mapping[k], choice[k]);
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

// 仅通配数组展开之后，缺失的子字段才代表一个失败位置。
export function resultSlots(t: Template, body: unknown) {
  const slots: unknown[] = [];
  function visit(value: any, keys: string[], i: number, expanded: boolean) {
    if (slots.length === 8) return;
    if (i === keys.length) return void slots.push(value);
    const k = keys[i];
    if (k === '*' && Array.isArray(value) && value.length) {
      for (const child of value) {
        visit(child, keys, i + 1, true);
        if (slots.length >= 8) break;
      }
    } else if (k !== '*' && value && typeof value === 'object' && Object.hasOwn(value, k)) {
      visit(value[k], keys, i + 1, expanded);
    } else if (expanded) slots.push(undefined);
  }
  for (const path of t.images) {
    // 同一数组常同时声明 data[].url 和 data[].b64_json，整条未命中不编号。
    if (get(body, path).length) visit(body, parts(path), 0, false);
  }
  return slots;
}

export function results(t: Template, obj: any) {
  const images = t.images
    .flatMap((p) => get(obj, p))
    .filter((x) => typeof x === 'string' && x.length)
    .slice(0, 8) as string[];
  return { images, usage: imageUsage(t, obj) };
}

export function imageUsage(t: Template, obj: unknown) {
  const usage: Record<string, number> = {};
  for (const [k, p] of Object.entries(t.usage)) {
    const n = get(obj, p)[0];
    if (typeof n === 'number' && Number.isFinite(n)) usage[k] = n;
  }
  return usage;
}
export interface Adapter {
  credential(): Promise<string>;
  read(id: string): Promise<Photo>;
  send(req: RequestPlan): Promise<any>;
}
export async function submit(
  c: Connection,
  m: Model,
  raw: unknown,
  io: Adapter,
  output?: ImageOutput,
) {
  const v = normalize(m, raw);
  return io.send(
    plan(
      c,
      m,
      await io.credential(),
      v,
      await Promise.all(v.referenceAssetIds.map((x) => io.read(x))),
      undefined,
      output,
    ),
  );
}
