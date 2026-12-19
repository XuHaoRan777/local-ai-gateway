import { z } from 'zod';
const label = z.string().trim().min(1).max(100);
export const alias = z.string().regex(/^[a-zA-Z0-9][-a-zA-Z0-9_.]{0,79}$/);
const count = z.int().min(1).max(8);
export const input = z.strictObject({
  model: alias,
  prompt: z
    .string()
    .max(16000)
    .refine((x) => !!x.trim()),
  originalPrompt: z.string().max(16000).optional(),
  operation: z.enum(['generate', 'edit']).optional(),
  referenceAssetIds: z.array(z.uuid()).max(8).default([]),
  aspectRatio: label.optional(),
  resolution: label.optional(),
  count: count.optional(),
});
export type Input = z.output<typeof input>;
export const common = { name: label, enabled: z.boolean(), primary: z.boolean() };
export const connection = z.strictObject({
  ...common,
  id: z.uuid().optional(),
  base: z.string().trim().max(500).url(),
  auth: z.enum(['bearer', 'x-api-key', 'x-goog-api-key', 'custom', 'none']),
  timeout: z.int().min(1).max(600),
  parallel: z.int().min(1).max(6),
});
export type Connection = z.infer<typeof connection>;
const path = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z_][\w-]*(?:\[(?:\d{1,2})?\]|\.[a-zA-Z_][\w-]*)*$/)
  .refine((x) => !/(?:__proto__|constructor|prototype)/i.test(x));
const options = z.array(z.strictObject({ label, value: z.json() })).max(40);
const endpoint = z
  .string()
  .max(500)
  .refine((s) => !s.includes('..') && !/%(?:2e|2f|5c)/i.test(s))
  .regex(/^(?:\/(?!\/)[\w./:{}%-]*)?$/);
const method = z.enum(['GET', 'POST']);
const mappings = z.strictObject({
  prompt: path,
  model: path.optional(),
  aspectRatio: path.optional(),
  resolution: path.optional(),
  count: path.optional(),
});
export const template = z
  .strictObject({
    method,
    route: endpoint,
    editRoute: endpoint.optional(),
    format: z.enum(['json', 'multipart']),
    headers: z.record(
      z.string().regex(/^[\w-]+$/),
      z
        .string()
        .max(400)
        .regex(/^[ -~]+$/),
    ),
    fields: mappings,
    fixed: z.record(path, z.json()),
    aspectRatio: options,
    resolution: options,
    min: count,
    max: count,
    defaultCount: count,
    refs: z.strictObject({
      mode: z.enum(['none', 'inline', 'multipart']),
      max: z.int().min(0).max(8),
      path,
      template: z.json().optional(),
    }),
    images: z.array(path).min(1).max(8),
    usage: z.record(alias, path),
    error: path.optional(),
    poll: z
      .strictObject({
        method,
        route: endpoint,
        id: path,
        status: path,
        done: label,
        failed: label,
        interval: z.int().min(250).max(60000),
        timeout: z.int().min(2).max(1800),
        bodyPath: path.optional(),
      })
      .optional(),
  })
  .refine(
    (t) =>
      t.min <= t.defaultCount &&
      t.defaultCount <= t.max &&
      (!!t.fields.count || t.max === 1) &&
      ['aspectRatio', 'resolution'].every((k) => {
        const f = k as 'aspectRatio' | 'resolution';
        return !!t.fields[f] === !!t[f].length && new Set(t[f].map((o) => o.label)).size === t[f].length;
      }) &&
      (t.refs.mode === 'none' ? t.refs.max === 0 : t.refs.max > 0) &&
      (t.refs.mode !== 'inline' ||
        (JSON.stringify(t.refs.template)?.includes('{{base64}}') &&
          (t.refs.max === 1 || t.refs.path.includes('[]')))) &&
      (!t.poll ||
        ((t.poll.route.includes('{{taskId}}') || (t.poll.method === 'POST' && !!t.poll.bodyPath)) &&
          t.poll.done !== t.poll.failed)),
  );
export type Template = z.infer<typeof template>;
export const model = z
  .strictObject({
    ...common,
    alias,
    connection: z.uuid(),
    upstream: label.regex(/^[\w.:/-]+$/),
    protocol: z.enum([
      'OpenAI',
      'Gemini',
      'configurable-http',
      'Chat Completions',
      'Anthropic Messages',
    ]),
    system: z.string().max(5000),
    vision: z.boolean(),
    template,
  })
  .refine((m) => !m.upstream.includes('..'));
export type Model = z.infer<typeof model>;
export function isImage(m: Model) {
  return ['OpenAI', 'Gemini', 'configurable-http'].includes(m.protocol);
}
const auto = { label: '自动', value: null };
export function preset(p: string): Template {
  const base: Template = {
    method: 'POST',
    route: '',
    format: 'json',
    headers: {},
    fields: { prompt: 'prompt', model: 'model' },
    fixed: {},
    aspectRatio: [],
    resolution: [],
    min: 1,
    max: 1,
    defaultCount: 1,
    refs: { mode: 'none', max: 0, path: 'image' },
    images: ['data[].b64_json', 'data[].url'],
    usage: { total: 'usage.total_tokens', input: 'usage.input_tokens', output: 'usage.output_tokens' },
    error: 'error.message',
  };
  if (p === 'OpenAI')
    return {
      ...base,
      route: '/v1/images/generations',
      editRoute: '/v1/images/edits',
      fields: { ...base.fields, aspectRatio: 'size', count: 'n' },
      aspectRatio: [
        auto,
        { label: '1:1', value: '1024x1024' },
        { label: '3:2', value: '1536x1024' },
        { label: '2:3', value: '1024x1536' },
      ],
      max: 4,
      refs: { mode: 'multipart', max: 4, path: 'image[]' },
    };
  if (p === 'Gemini')
    return {
      ...base,
      route: '/v1beta/models/{{model}}:generateContent',
      fields: {
        prompt: 'contents[0].parts[0].text',
        aspectRatio: 'generationConfig.imageConfig.aspectRatio',
        resolution: 'generationConfig.imageConfig.imageSize',
      },
      fixed: { 'generationConfig.responseModalities': ['IMAGE'] },
      aspectRatio: [
        auto,
        ...['1:1', '3:4', '4:3', '9:16', '16:9'].map((value) => ({ label: value, value })),
      ],
      resolution: [auto, ...['1K', '2K', '4K'].map((value) => ({ label: value.toLowerCase(), value }))],
      refs: {
        mode: 'inline',
        max: 4,
        path: 'contents[0].parts[]',
        template: { inlineData: { mimeType: '{{mimeType}}', data: '{{base64}}' } },
      },
      images: ['candidates[].content.parts[].inlineData.data'],
      usage: {
        total: 'usageMetadata.totalTokenCount',
        input: 'usageMetadata.promptTokenCount',
        output: 'usageMetadata.candidatesTokenCount',
      },
    };
  if (p === 'Chat Completions') base.route = '/v1/chat/completions';
  if (p === 'Anthropic Messages') base.route = '/v1/messages';
  return base;
}
export function capabilities(m: Model) {
  const t = m.template;
  return {
    alias: m.alias,
    name: m.name,
    primary: m.primary,
    aspectRatio: t.aspectRatio.map((o) => o.label),
    resolution: t.resolution.map((o) => o.label),
    min: t.min,
    max: t.max,
    defaultCount: t.defaultCount,
    maxReferences: t.refs.max,
    defaults: {
      aspectRatio: t.aspectRatio[0]?.label,
      resolution: t.resolution[0]?.label,
      count: t.defaultCount,
    },
  };
}
export type Cap = ReturnType<typeof capabilities>;
export type Job = {
  jobId: string;
  status: string;
  params: Input;
  name: string;
  results: string[];
  usage: Record<string, number>;
  error: string | null;
  created: string;
  elapsed: number;
};
