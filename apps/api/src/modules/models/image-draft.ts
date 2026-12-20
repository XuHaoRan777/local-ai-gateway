import { isDeepStrictEqual } from 'node:util';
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

// 只有同一文档同时给出完整的提交与轮询示例，才用它们校正模型推断。
function taskMapping({ base, upstream, template: t }: z.infer<typeof draftResult>) {
  const { route, method, format, fields, headers, fixed, images, poll, max, defaultCount } = t;
  return {
    base,
    upstream,
    route,
    method,
    format,
    fields,
    headers,
    fixed,
    images,
    max,
    defaultCount,
    poll: poll && { ...poll, interval: undefined, timeout: undefined },
  };
}

function modelDraft(text: string, doc: string, example: ReturnType<typeof taskExample>) {
  let json;
  try {
    const content = text.match(/```json\s*([\s\S]*?)```/i)?.[1] ?? text;
    json = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
  } catch {
    if (!example) throw new Fault('文本模型未返回完整的 JSON 配置，请重试或换用其他文本模型');
  }
  const candidate = json?.template ? json : { template: json };
  if (typeof candidate.base === 'string' && candidate.base) {
    const prefix = candidate.base.replace(/\/$/, '');
    // 允许模型把已核实的 /v1 等路径前缀放进 base，最终始终使用文档给出的完整路径。
    const endpoint = example && example.base + example.template.route;
    candidate.base = checkSite(
      endpoint && (endpoint === prefix || endpoint.startsWith(prefix + '/'))
        ? example.base
        : candidate.base,
      doc,
    );
  }
  const t = candidate.template;
  if (Number.isInteger(t?.max) && t.max > 8) t.max = 8;
  if (Number.isInteger(t?.refs?.max) && t.refs.max > 8) t.refs.max = 8;
  // 如实抄录 cURL 的模型可能带回 Content-Type。与传输层相同的声明可以省略。
  const contentType = t?.format === 'multipart' ? 'multipart/form-data' : 'application/json';
  for (const [name, value] of Object.entries(t?.headers ?? {})) {
    if (
      name.toLowerCase() === 'content-type' &&
      typeof value === 'string' &&
      value.split(';')[0].trim().toLowerCase() === contentType
    )
      delete t.headers[name];
  }
  // 示例原图不能变成每次生成都发送的固定参数。兼有文件上传时保留真正的编辑配置。
  const linksOnly =
    /\bimage_urls\b[^\n]*(?:否|可选|optional)/i.test(doc) &&
    !/multipart|base64|data:image\/|--form\s|-F\s/i.test(doc);
  if (t && typeof t === 'object' && /\bimage_urls\b/.test(doc)) {
    for (const path of Object.keys(t.fixed ?? {})) {
      if (/^image_urls(?:$|\[|\.)/.test(path)) delete t.fixed[path];
    }
    if (linksOnly) {
      t.refs = { mode: 'none' };
      delete t.editRoute;
    }
  }
  if (t?.refs?.mode === 'none') t.refs = { mode: 'none', max: 0, path: 'image' };
  if (typeof t?.poll?.route === 'string') {
    t.poll.route = t.poll.route.replace(/\{\{?task_?id\}?\}/gi, '{{taskId}}');
  }
  return draftResult.safeParse(candidate);
}

export function readImageDraft(text: string, doc: string) {
  const example = taskExample(doc);
  let result = modelDraft(text, doc, example);
  const proposed = result.data;
  if (example && (!proposed || !isDeepStrictEqual(taskMapping(proposed), taskMapping(example)))) {
    checkSite(example.base, doc);
    // 文生图示例没有描述文件上传，保留同一接口单独列出的本地参考图配置。
    if (
      proposed?.template.refs.max &&
      (!proposed.base || proposed.base === example.base) &&
      proposed.template.route === example.template.route
    ) {
      example.template.refs = proposed.template.refs;
      example.template.editRoute = proposed.template.editRoute;
    }
    result = draftResult.safeParse(example);
  }
  if (!result.success) {
    const field = result.error.issues[0]?.path.slice(0, 2).join('.');
    throw new Fault(
      field
        ? '生成的配置字段不符合要求，请核对 ' + field
        : '生成的配置格式不正确，请重试或换用其他文本模型',
    );
  }
  return result.data;
}
