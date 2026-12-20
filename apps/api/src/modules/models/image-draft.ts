import { z } from 'zod';
import { preset, template } from '@gateway/contracts';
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
  const candidate = json?.template ? json : { template: json };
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
  const sameRequest =
    example &&
    t.route === example.template.route &&
    t.method === 'POST' &&
    t.format === 'json' &&
    (!candidate.base || candidate.base === example.base) &&
    (!candidate.upstream || candidate.upstream === example.upstream);
  if (example && sameRequest) {
    candidate.base ||= checkSite(example.base, doc);
    candidate.upstream ??= example.upstream;
    t.poll ??= example.template.poll;
    t.images ??= example.template.images;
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
  const result = draftResult.safeParse(candidate);
  if (!result.success) {
    const field = result.error.issues[0]?.path.slice(0, 2).join('.');
    if (field === 'template.error')
      throw new Fault(
        'AI 生成的错误消息路径（template.error）无效。请补充错误响应示例，或注明文档没有提供错误消息路径。',
      );
    throw new Fault(
      field
        ? '生成的配置字段不符合要求，请核对 ' + field
        : '生成的配置格式不正确，请重试或换用其他文本模型',
    );
  }
  return notice ? { ...result.data, notice } : result.data;
}
