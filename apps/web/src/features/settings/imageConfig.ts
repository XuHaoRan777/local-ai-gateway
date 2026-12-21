import {
  extractAuth,
  fullUrl,
  modelHeaders,
  presetBase,
  providerLabel,
  splitEndpoint,
  stableAlias,
} from './modelConfig';
import { preset, template, type Connection, type Model, type Template } from '@gateway/contracts';
import type { Protocol } from '@gateway/contracts/catalog';

export type Pair = { label: string; value: string };
type Json = Template['fixed'][string];

export const imagePresets = ['OpenAI', 'Gemini', 'Seedream', 'Qwen Image', 'configurable-http'] as const;
function fail(message: string): never {
  throw new Error(message);
}

function jsonText(value: Json) {
  if (typeof value !== 'string' || /^\s*[[{"]/.test(value)) return JSON.stringify(value);
  try {
    JSON.parse(value);
    return JSON.stringify(value);
  } catch {
    return value;
  }
}

function valueOf(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    if (/^\s*[[{"]/.test(text)) fail('请检查参数值的 JSON 格式');
    return text;
  }
}

function pairs(entries: Record<string, Json>, raw = false): Pair[] {
  return Object.entries(entries).map(([label, value]) => ({
    label,
    value: raw ? String(value) : jsonText(value),
  }));
}

function readPairs(rows: Pair[], header: true): Record<string, string>;
function readPairs(rows: Pair[]): Record<string, Json>;
function readPairs(rows: Pair[], header = false) {
  const keys = new Set<string>();
  return Object.fromEntries(
    rows
      .filter((x) => x.label.trim() || x.value.trim())
      .map(({ label, value }) => {
        const key = label.trim();
        const unique = header ? key.toLowerCase() : key;
        if (!key || keys.has(unique))
          fail(header ? '请求头名称不能为空或重复' : '额外参数路径不能为空或重复');
        keys.add(unique);
        if (header && /authorization|token|secret|key/i.test(key) && !value.includes('{{apiKey}}'))
          fail('认证头只填 {{apiKey}} 占位符，请把真实密钥填在基础配置中');
        if (header && unique === 'content-type') fail('Content-Type 由请求格式自动设置');
        return [key, header ? value.trim() : valueOf(value)];
      }),
  );
}

export function makeDraft(protocol: Protocol, url: string, upstream: string, t: Template) {
  const options = (list: Template['aspectRatio']) =>
    list.map((o) => ({ label: o.label, value: jsonText(o.value) }));
  return {
    name: '',
    alias: '',
    enabled: true,
    primary: false,
    editPrimary: false,
    timeout: 300,
    parallel: 1,
    protocol,
    url,
    upstream,
    t,
    headers: pairs(t.headers, true),
    extra: pairs(t.fixed),
    outputMapping: t.output ? JSON.stringify(t.output, null, 2) : '',
    aspectRatio: options(t.aspectRatio),
    resolution: options(t.resolution),
    refTemplate: t.refs.template === undefined ? '' : jsonText(t.refs.template),
  };
}
export type ImageDraft = ReturnType<typeof makeDraft>;

export function startImage(protocol: Protocol = 'OpenAI') {
  const t = preset(protocol);
  t.headers =
    protocol === 'Gemini' ? { 'x-goog-api-key': '{{apiKey}}' } : { Authorization: 'Bearer {{apiKey}}' };
  if (protocol === 'OpenAI') {
    t.fields.resolution = 'quality';
    t.resolution = ['auto', 'low', 'medium', 'high'].map((value) => ({ label: value, value }));
    t.fixed.output_format = 'png';
  }
  return makeDraft(protocol, presetBase(protocol) + t.route, '', t);
}

export function editImage(c: Connection, m: Model) {
  const t = structuredClone(m.template);
  t.headers = modelHeaders(c, m);
  return {
    ...makeDraft(m.protocol, fullUrl(c.base, t.route), m.upstream, t),
    name: m.name,
    alias: m.alias,
    enabled: m.enabled && c.enabled,
    primary: m.primary,
    editPrimary: !!m.editPrimary,
    timeout: c.timeout,
    parallel: c.parallel,
  };
}

// Header names and paths are editable rows, not request data. Assemble only on preview/save.
export function buildImageConfig(
  d: ImageDraft,
  existing?: Connection,
  models: readonly Pick<Model, 'alias'>[] = [],
  enteredKey = false,
) {
  const { base, route } = splitEndpoint(d.url, existing);
  const headers = readPairs(d.headers, true);
  const fixed = readPairs(d.extra);
  const bodyModel = typeof fixed.model === 'string' ? fixed.model.trim() : '';
  const namedRoute = /\/models\/([\w.-]+):/.exec(route)?.[1];
  const needsModel =
    d.t.fields.model || [route, d.t.editRoute, d.t.poll?.route].some((r) => r?.includes('{{model}}'));
  const upstream =
    d.upstream.trim() || bodyModel || namedRoute || (needsModel ? '' : 'configurable-http');
  if (!upstream) fail('请在基础配置填写模型快照（上游模型 ID）');
  if (d.t.fields.model === 'model' && bodyModel && bodyModel === upstream) delete fixed.model;
  const name = d.name.trim() || upstream;
  const alias = stableAlias(d.alias, upstream, models);
  const t = { ...d.t, route, headers, fixed };
  if (d.outputMapping.trim()) {
    const mapping = template.shape.output.safeParse(valueOf(d.outputMapping));
    if (!mapping.success) fail('请检查输出映射的字段路径和原生组合');
    t.output = mapping.data;
  } else delete t.output;
  const auth = extractAuth(headers, existing, enteredKey);
  for (const field of ['aspectRatio', 'resolution'] as const) {
    t[field] = d[field].map(({ label, value }) => ({ label: label.trim(), value: valueOf(value) }));
  }
  if (t.refs.mode === 'inline') t.refs = { ...t.refs, template: valueOf(d.refTemplate) };
  const paths = [...Object.values(t.fields), ...Object.keys(fixed)].filter(Boolean);
  if (new Set(paths).size !== paths.length)
    fail('同一个请求体路径只能配置一次，请检查模型、参数映射和额外参数');
  const parsed = template.safeParse(t);
  if (!parsed.success)
    fail(
      '请检查 HTTP 模板的路径、数量与选项设置（' +
        (parsed.error.issues[0]?.path.join('.') || '参数范围') +
        '）',
    );
  const connection: Connection = {
    id: existing?.id,
    ...providerLabel(base, existing),
    enabled: d.enabled,
    primary: existing?.primary ?? false,
    base,
    auth,
    timeout: d.timeout,
    parallel: d.parallel,
  };
  const model: Omit<Model, 'connection'> = {
    name,
    alias,
    upstream,
    enabled: d.enabled,
    primary: d.primary,
    editPrimary: d.editPrimary,
    protocol: d.protocol,
    template: parsed.data,
    vision: false,
    system: '',
  };
  return { connection, model };
}

type OldOption = { label: string; value?: Json } | Json;
type OldField = { path?: string; enabled?: boolean; options?: OldOption[]; defaultValue?: Json };
function mapOptions(field: OldField) {
  const items = (field.options || []).map((opt) => {
    if (
      typeof opt === 'object' &&
      opt !== null &&
      !Array.isArray(opt) &&
      typeof opt.label === 'string'
    ) {
      return { label: opt.label, value: Object.hasOwn(opt, 'value') ? opt.value! : opt.label };
    }
    return { label: String(opt), value: opt as Json };
  });
  if (field.defaultValue !== undefined) {
    const pos = items.findIndex(
      (o) =>
        o.label === field.defaultValue || JSON.stringify(o.value) === JSON.stringify(field.defaultValue),
    );
    if (pos > 0) items.unshift(...items.splice(pos, 1));
    if (pos < 0) fail('默认值必须在参数选项中');
  }
  if (!items.length) fail('请给启用的比例和分辨率配置选项');
  return items;
}

function legacyHeaders(request: { headers?: Record<string, string>; contentType?: string }) {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(request.headers || {})) {
    if (k.toLowerCase() === 'content-type') {
      const expected = request.contentType === 'multipart' ? 'multipart/form-data' : 'application/json';
      if (v.split(';')[0].trim().toLowerCase() !== expected) fail('Content-Type 与请求格式不匹配');
    } else headers[k] = v;
  }
  return headers;
}

// Translate the old workbench's request/response layout once. Only the native
// template is persisted. The gateway owns the content type and multipart boundary.
export function importImageConfig(source: string) {
  let config;
  try {
    config = JSON.parse(source);
  } catch {
    fail('请粘贴有效的 JSON 配置');
  }
  const sourceConfig = config?.httpConfig || config || {};
  const { request: r, response, polling: p } = sourceConfig;
  const b = r?.body;
  if (
    !r?.url ||
    !b?.prompt?.path ||
    b.prompt.enabled === false ||
    !response?.images ||
    sourceConfig.bindings
  )
    fail('需要旧工作台 request.body 参数配置与 response.images 返回格式');
  const endpoint = splitEndpoint(r.url);
  const t = preset('configurable-http');
  t.method = r.method ?? 'POST';
  t.format = r.contentType ?? 'json';
  t.route = endpoint.route;
  t.headers = legacyHeaders(r);
  t.fields = { prompt: b.prompt.path };
  const rows: Pair[] = (b.extra || []).map((x: { path: string; value: Json }) => ({
    label: x.path,
    value: jsonText(x.value),
  }));
  t.fixed = readPairs(rows);
  let upstream = '';
  if (typeof t.fixed.model === 'string') {
    upstream = t.fixed.model;
    delete t.fixed.model;
    t.fields.model = 'model';
  } else {
    upstream = /\/models\/([\w.-]+):/.exec(t.route)?.[1] || '';
    if (upstream) t.route = t.route.replace('/models/' + upstream + ':', '/models/{{model}}:');
  }
  for (const k of ['aspectRatio', 'resolution'] as const) {
    const f = b[k];
    if (f?.path && f.enabled !== false) {
      t.fields[k] = f.path;
      t[k] = mapOptions(f);
    }
  }
  const q = b.quantity;
  if (q?.path && q.enabled !== false) {
    t.fields.count = q.path;
    t.min = q.min ?? 1;
    t.max = q.max ?? 1;
    t.defaultCount = q.defaultValue ?? t.min;
  }
  const refs = b.referenceImages ?? sourceConfig.referenceImages;
  if (refs && refs.mode !== 'none') {
    if (!['inlineBase64', 'multipart'].includes(refs.mode))
      fail('网关只支持内联参考图或 multipart 文件');
    if (refs.mode === 'multipart' && t.format !== 'multipart') fail('文件参考图需要 multipart 请求格式');
    t.refs = {
      mode: refs.mode === 'inlineBase64' ? 'inline' : 'multipart',
      path: refs.mode === 'multipart' ? refs.fieldName : refs.path,
      max: Math.min(refs.maxCount ?? 8, 8),
      template: refs.template,
    };
  }
  if (p) {
    const poll = splitEndpoint(p.request.url);
    if (
      poll.base !== endpoint.base ||
      JSON.stringify(legacyHeaders(p.request)) !== JSON.stringify(t.headers)
    )
      fail('轮询须与提交使用相同站点和请求头');
    if (p.request.body || !p.failureValue || (p.timeoutMs ?? 0) % 1000)
      fail('请核实轮询请求体、失败状态与整秒超时');
    t.poll = {
      method: p.request.method ?? 'GET',
      route: poll.route,
      id: p.taskIdPath,
      status: p.statusPath,
      done: p.successValue,
      failed: p.failureValue,
      interval: p.intervalMs ?? 5000,
      timeout: (p.timeoutMs ?? 300000) / 1000,
    };
  }
  const { images, usage } = p?.response || response;
  t.images = [images.type === 'url' ? images.urlPath : images.dataPath];
  t.usage = {};
  if (usage?.totalTokensPath) t.usage.total = usage.totalTokensPath;
  if (usage?.inputTokensPath) t.usage.input = usage.inputTokensPath;
  if (usage?.outputTokensPath) t.usage.output = usage.outputTokensPath;
  const checked = template.safeParse(t);
  if (!checked.success)
    fail(
      '旧模板含有无效或暂不支持的字段，请检查 ' +
        (checked.error.issues[0]?.path.join('.') || '路径与参数范围'),
    );
  const draft = makeDraft('configurable-http', endpoint.base + t.route, upstream, checked.data);
  if (typeof config?.name === 'string') draft.name = config.name;
  if (!draft.upstream && typeof config?.modelName === 'string') draft.upstream = config.modelName;
  readPairs(draft.headers, true);
  return draft;
}
