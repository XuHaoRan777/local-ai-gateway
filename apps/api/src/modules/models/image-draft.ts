import { z } from 'zod';
import { preset, template, type Template } from '@gateway/contracts';
import { Fault, requireThat } from '@gateway/ai-core';
import { target } from '@api/common/http.ts';

const draftResult = z.strictObject({
  base: z.string().max(500).optional(),
  upstream: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[\w.:/-]+$/)
    .refine((s) => !s.includes('..'))
    .optional(),
  template,
});

// 只提取文生图请求的已知参数，不复制示例提示词、图片地址或额外字段。
const generation = z.strictObject({
  model: z.string(),
  prompt: z.string(),
  size: z.string().optional(),
  resolution: z.string().optional(),
  quality: z.string().optional(),
  n: z.int().optional(),
});

// 只读示例中的字面量，不执行命令。要求文生图请求和 Python 轮询示例能相互印证。
function taskExample(doc: string) {
  const command = doc
    .replace(/\\[ \t]*\r?\n/g, ' ')
    .match(
      /\bcurl\s+-X\s+POST\s+["']?(https?:\/\/[\w.:-]+)(\/[\w./-]*images\/generations)["']?([^\r\n]*?)\s-d\s+'(\{[^']+\})'/i,
    );
  if (!command) return;
  const [, base, route, headers, body] = command;
  if (!/Authorization:\s*Bearer /i.test(headers) || !/application\/json/i.test(headers)) return;
  const origin = doc.match(/\bBASE_URL\s*=\s*["']([^"']+)["']/)?.[1];
  const submit = doc.match(/requests\.post\(\s*f["']\{BASE_URL\}([^"']+)["']/)?.[1];
  const poll = doc.match(/requests\.get\(\s*f["']\{BASE_URL\}(\/[\w./-]+)\{task_id\}["']/)?.[1];
  const id = doc.match(/task_id\s*=\s*\w+\.json\(\)\[['"](\w+)['"]\]/)?.[1];
  const list = doc.match(/,\s*item\s+in\s+enumerate\(\s*\w+\[['"](\w+)['"]\]/)?.[1];
  if (
    origin !== base ||
    submit !== route ||
    !poll ||
    !id ||
    !list ||
    !/\[['"]status['"]\]\s*==\s*["']completed["']/.test(doc) ||
    !/\[['"]status['"]\]\s*==\s*["']failed["']/.test(doc) ||
    !/\bitem\[['"]url['"]\]/.test(doc)
  )
    return;

  let sample: z.infer<typeof generation>;
  try {
    sample = generation.parse(JSON.parse(body));
  } catch {
    return;
  }
  const t = preset('configurable-http');
  t.route = route;
  t.headers = { Authorization: 'Bearer {{apiKey}}' };
  if (typeof sample.n === 'number') {
    t.fields.count = 'n';
    const limit = doc.match(/\bn\s+integer[^\n]*?\b1\s*[-~–]\s*(\d+)/i)?.[1];
    t.max = Math.min(8, Number(limit ?? 1));
  }
  for (const [field, key, pattern] of [
    ['aspectRatio', 'size', /\b(?:auto|\d{1,2}:\d{1,2})\b/g],
    ['resolution', 'resolution', /\b\d{1,2}K\b/gi],
  ] as const) {
    if (!sample[key]) continue;
    const line = doc.split('\n').find((s) => s.trimStart().startsWith(key));
    const values = new Set<string>([...(line?.match(pattern) ?? []), sample[key]]);
    const preferred = line?.match(/默认\s*(\d+K)\b/i)?.[1] ?? sample[key];
    values.delete(preferred);
    t.fields[field] = key;
    t[field] = [preferred, ...values].map((value) => ({ label: value, value }));
  }
  if (sample.quality) t.fixed.quality = sample.quality;
  const query = {
    method: 'GET',
    route: poll + '{{taskId}}',
    id,
    status: 'status',
    done: 'completed',
    failed: 'failed',
    interval: 5000,
    timeout: 300,
  } as const;
  t.images = [list + '[].url'];
  t.usage = {};
  t.error = 'error';
  return { base, upstream: sample.model, template: { ...t, poll: query } };
}

function checkSite(base: string, doc: string) {
  const url = target(base);
  const origins = doc.match(/https?:\/\/[\w.:-]+(?=\/|[\s"'`)]|$)/gi);
  requireThat(
    (base === url.origin || base === url.origin + '/') && origins?.includes(url.origin),
    '草稿的接口站点与文档不符，请核对文档中的完整请求地址',
  );
  return url.origin;
}

// fixed 既可以把路径写成键，也可以直接嵌套 JSON。只移除原图，保留同级参数。
function removeFixedImage(obj: unknown, field: string, parent = '') {
  if (!obj || typeof obj !== 'object' || !field || field.length > 200) return;
  for (const [key, value] of Object.entries(obj)) {
    const path = Array.isArray(obj)
      ? parent + '[' + (field.startsWith(parent + '[]') ? '' : key) + ']'
      : parent
        ? parent + '.' + key
        : key;
    if (path === field || path.startsWith(field + '[') || path.startsWith(field + '.'))
      Reflect.deleteProperty(obj, key);
    else if (field.startsWith(path + '.') || field.startsWith(path + '['))
      removeFixedImage(value, field, path);
  }
}

// 模型可能沿用 usage 的对象或 images 的数组写法。只解开单一路径，仍由模板校验路径。
function errorPath(value: unknown) {
  if (value == null) return undefined;
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (!keys.length) return undefined;
    if (keys.length !== 1) return value;
    if (Array.isArray(value)) value = value[0];
    else if ('path' in value) value = value.path;
    else if ('message' in value) value = value.message;
  }
  if (typeof value !== 'string') return value;
  const path = value.trim();
  return path ? path.replace(/^\$\./, '') : undefined;
}

// 先读模型结果。文档示例只在缺少 JSON 或同一接口缺字段时使用。
export function readImageDraft(
  text: string,
  doc: string,
): z.infer<typeof draftResult> & { notice?: string } {
  const example = taskExample(doc);
  let json;
  let notice: string | undefined;
  try {
    const content = text.match(/```json\s*([\s\S]*?)```/i)?.[1] ?? text;
    json = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
  } catch {
    json = example;
    if (!json) throw new Fault('文本模型未返回完整的 JSON 配置，请重试或换用其他文本模型');
    notice = 'AI 未返回完整配置，已按文档中的提交和轮询示例生成草稿。';
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Fault('缺少图像请求模板');
  const { base: origin, upstream: model, template: nested, ...flat } = json;
  const candidate = { base: origin || undefined, upstream: model, template: nested ?? flat };
  const t = candidate.template;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Fault('缺少图像请求模板');

  const urlMode = t.refs?.mode === 'url' || t.refs?.mode === 'urlArray';
  if (typeof candidate.base === 'string' && candidate.base) {
    const prefix = candidate.base.replace(/\/$/, '');
    // 只拆分可由文档核实的完整地址或公共前缀，避免把生成路径加到查询路径上。
    if (example && prefix.startsWith(example.base + '/')) {
      const path = prefix.slice(example.base.length);
      const fullRoute = (route: unknown) =>
        typeof route === 'string' &&
        /^\/(?!\/)/.test(route) &&
        route !== path &&
        !route.startsWith(path + '/')
          ? path + route
          : route;
      if (path === example.template.route && (t.route === '' || t.route === path)) {
        candidate.base = example.base;
        t.route = path;
      } else if (fullRoute(t.route) === example.template.route) {
        candidate.base = example.base;
        t.route = example.template.route;
        if (t.editRoute) t.editRoute = fullRoute(t.editRoute);
        if (t.poll?.route) t.poll.route = fullRoute(t.poll.route);
      }
    }
    candidate.base = checkSite(candidate.base, doc);
  }
  if (typeof t.route === 'string' && /^https?:\/\//i.test(t.route)) {
    const site = target(t.route).origin;
    requireThat(!candidate.base || candidate.base === site, '请求地址与接口站点不一致');
    candidate.base = checkSite(site, doc);
    t.route = t.route.slice(site.length);
  }
  const sameRequest =
    example &&
    t.route === example.template.route &&
    (t.method ?? 'POST') === 'POST' &&
    (t.format ?? 'json') === 'json' &&
    (!candidate.base || candidate.base === example.base) &&
    (!candidate.upstream || candidate.upstream === example.upstream);
  if (example && sameRequest) {
    candidate.base ||= checkSite(example.base, doc);
    candidate.upstream ??= example.upstream;
    t.poll ??= example.template.poll;
    if (
      t.poll &&
      typeof t.poll === 'object' &&
      (!t.poll.route || t.poll.route === example.template.poll.route) &&
      (!t.poll.method || t.poll.method === example.template.poll.method)
    ) {
      for (const [k, v] of Object.entries(example.template.poll))
        if (t.poll[k] == null || t.poll[k] === '') t.poll[k] = v;
    }
    if (!t.images || (Array.isArray(t.images) && !t.images.length))
      t.images = example.template.images;
    t.fields ??= example.template.fields;
    if (typeof t.fields === 'object') {
      t.fields.prompt ||= example.template.fields.prompt;
      if (!t.fixed?.model && !template.safeParse(t).success)
        t.fields.model ??= example.template.fields.model;
    }
  }
  if (Number.isInteger(t.max) && t.max > 8) t.max = 8;
  if (Number.isInteger(t.refs?.max) && t.refs.max > 8) t.refs.max = 8;
  // 传输层自动声明 Content-Type。保留不匹配的声明交给预览校验。
  const contentType = t.format === 'multipart' ? 'multipart/form-data' : 'application/json';
  for (const [name, value] of Object.entries(t.headers ?? {})) {
    if (
      name.toLowerCase() === 'content-type' &&
      typeof value === 'string' &&
      value.split(';')[0].trim().toLowerCase() === contentType
    )
      delete t.headers[name];
  }
  if (typeof t.poll?.route === 'string') {
    t.poll.route = t.poll.route.replace(/\{\{?task_?id\}?\}/gi, '{{taskId}}');
  }

  // 公网链接是文档信息，不是可交给执行器的本地上传方式。
  if (urlMode) {
    requireThat(
      t.refs.required === false || (t.refs.required === undefined && sameRequest),
      '接口需要公网参考图链接。网关不托管本地图片，请选用支持文件上传或内联图片的接口。',
    );
    if (typeof t.refs.path === 'string')
      removeFixedImage(t.fixed, t.refs.path.replace(/\[\]$/, ''));
    t.refs = { mode: 'none' };
    delete t.editRoute;
    notice = '接口可接收公网图片链接。网关不提供图床，当前草稿仅配置文生图。';
  }
  // 示例地址不能成为每次请求的固定原图，保留动态注入的参考图字段。
  removeFixedImage(t.fixed, 'image_urls');
  if (t.refs?.mode === 'none') t.refs = { mode: 'none', max: 0, path: t.refs.path || 'image' };
  if (t.refs?.mode === 'inline') {
    if (t.refs.path === 'image_urls' && (t.refs.max > 1 || /\bimage_urls\s+array\b/i.test(doc)))
      t.refs.path = 'image_urls[]';
    if (t.refs.template === '{{dataUrl}}') t.refs.template = 'data:{{mimeType}};base64,{{base64}}';
  }

  const error = errorPath(t.error);
  if (error === undefined) delete t.error;
  else t.error = error;
  if (typeof t.images === 'string') t.images = [t.images];
  const result = draftResult.safeParse(candidate);
  if (result.success) return notice ? { ...result.data, notice } : result.data;

  // 只接收已知表单字段。空值留给用户修正，不能把厂商预设当作识别结果。
  const base = draftResult.shape.base.safeParse(candidate.base).data;
  const upstream = draftResult.shape.upstream.safeParse(candidate.upstream).data;
  const hints: string[] = notice ? [notice] : [];
  if (candidate.upstream && !upstream) hints.push('模型 ID 格式有误，已留空。');
  const form = recoverTemplate(t, hints);
  requireThat(
    base ||
      upstream ||
      form.route ||
      form.fields.prompt ||
      form.images.length ||
      form.poll?.route ||
      form.poll?.id ||
      form.fields.model ||
      form.refs.max ||
      Object.keys(form.fixed).length ||
      Object.keys(form.headers).length,
    '没有识别到可用的配置，请补充请求或响应示例。',
  );
  return { base, upstream, template: form, notice: hints.join(' ') || undefined };
}

function recoverTemplate(raw: Record<string, unknown>, hints: string[]): Template {
  const shape = template.shape;
  const record = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const route = (v: unknown) => {
    if (v == null) return '';
    const parsed = shape.route.safeParse(v);
    requireThat(parsed.success, '请求路径无效，请核对文档中的接口地址');
    return parsed.data;
  };
  const fields = record(raw.fields);
  const paths = shape.fields.shape;
  const path = (v: unknown) => paths.prompt.safeParse(v).data;
  const mapped: Template['fields'] = { prompt: path(fields.prompt) ?? '' };
  for (const k of ['model', 'count', 'aspectRatio', 'resolution'] as const) {
    const value = path(fields[k]);
    if (value) mapped[k] = value;
  }
  const images = (Array.isArray(raw.images) ? raw.images : [])
    .flatMap((v) => path(v) ?? [])
    .slice(0, 8);
  const poll = record(raw.poll);
  const query = shape.poll.unwrap().shape;
  const refs = record(raw.refs);
  const mode = shape.refs.shape.mode.safeParse(refs.mode).data;
  const max = mapped.count ? (shape.max.safeParse(raw.max).data ?? 1) : 1;
  const min = Math.min(shape.min.safeParse(raw.min).data ?? 1, max);
  const headers = shape.headers.safeParse(raw.headers ?? {});
  const fixed = shape.fixed.safeParse(raw.fixed ?? {});
  requireThat(headers.success && fixed.success, '请求头或固定参数格式有误，请核对请求示例');
  const method = shape.method.safeParse(raw.method).data;
  const format = shape.format.safeParse(raw.format).data;
  if (!method || !format) hints.push('请求方式或格式不完整，请核对请求摘要。');
  if (raw.error != null && !path(raw.error)) hints.push('已忽略无效的可选错误路径。');
  // 传输方式待选时暂用 none 和正上限保留候选字段，这个组合无法通过正式模板校验。
  const pendingRefs =
    !mode && (path(refs.path) || raw.editRoute || shape.max.safeParse(refs.max).success);
  if (raw.refs && !mode && !pendingRefs)
    hints.push('未识别到支持的参考图传输方式，暂未配置本地参考图。');
  const form: Template = {
    method: method ?? 'POST',
    format: format ?? 'json',
    route: route(raw.route),
    headers: headers.data,
    fixed: fixed.data,
    fields: mapped,
    aspectRatio: shape.aspectRatio.safeParse(raw.aspectRatio).data ?? [],
    resolution: shape.resolution.safeParse(raw.resolution).data ?? [],
    min,
    max,
    defaultCount: Math.max(
      min,
      Math.min(max, shape.defaultCount.safeParse(raw.defaultCount).data ?? min),
    ),
    images,
    usage: shape.usage.safeParse(raw.usage).data ?? {},
    refs:
      pendingRefs || (mode && mode !== 'none')
        ? {
            mode: mode ?? 'none',
            path: path(refs.path) ?? '',
            max: shape.max.safeParse(refs.max).data ?? 1,
            template: shape.refs.shape.template.safeParse(refs.template).data,
          }
        : { mode: 'none', max: 0, path: 'image' },
  };
  if (raw.editRoute && form.refs.max) form.editRoute = route(raw.editRoute);
  if (path(raw.error)) form.error = path(raw.error);
  if (raw.poll != null && raw.poll !== false) {
    form.poll = {
      method: query.method.safeParse(poll.method).data ?? 'GET',
      route: route(poll.route),
      id: path(poll.id) ?? '',
      status: path(poll.status) ?? '',
      done: query.done.safeParse(poll.done).data ?? '',
      failed: query.failed.safeParse(poll.failed).data ?? '',
      interval: query.interval.safeParse(poll.interval).data ?? 5000,
      timeout: query.timeout.safeParse(poll.timeout).data ?? 300,
      bodyPath: path(poll.bodyPath),
    };
  }
  return form;
}
