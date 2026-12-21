import { directions } from './realtime.ts';
import { imageOutput, outputMapping, validOutputPaths } from './image-output.ts';
import { kindOf, protocols, vendors } from './catalog.ts';
import { qwenAudio, qwenOmni, qwenTts } from './qwen-audio.ts';
import {
  chatLimits, maxInstructionsLength, pitch, realtimeLimits, volume,
} from './operations.ts';
import { z } from 'zod';
import { toolFields } from './tools.ts';
import { responseFormat } from './structured.ts';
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
  vendor: z.enum(vendors).optional(),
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
    output: outputMapping(path).optional(),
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
      validOutputPaths(t) &&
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
export const voice = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\d_.:-]+$/u);
// 只允许百炼系统音色表中确有空格的完整 ID，选模后再核对是否属于该型号。
const voiceWithSpaces = (ids: string[]) => z.string().trim().pipe(z.union([voice, z.enum(ids)]));
const savedVoice = voiceWithSpaces([...qwenTts.spaced, ...qwenOmni.spaced]);
const speechVoice = voiceWithSpaces(qwenTts.spaced);
const realtimeVoice = voiceWithSpaces(qwenOmni.spaced);
export const model = z
  .strictObject({
    ...common,
    alias,
    connection: z.uuid(),
    upstream: label.regex(/^[\w.:/-]+$/),
    editPrimary: z.boolean().optional(),
    protocol: z.enum(protocols),
    voices: z.array(savedVoice).max(64).optional(),
    system: z.string().max(5000),
    vision: z.boolean(),
    template,
  })
  .refine((m) => !m.upstream.includes('..'))
  .refine((m) => !m.editPrimary || (kindOf(m) === 'image' && m.template.refs.max > 0), {
    message: '图生图默认模型必须支持参考图',
  })
  .refine((m) => !m.voices?.some((id) => id.includes(' ') && !qwenAudio(m.protocol)?.spaced.includes(id)));
export type Model = z.infer<typeof model>;
export { isImage, preset } from './presets.ts';
export function capabilities(m: Model) {
  const t = m.template;
  return {
    alias: m.alias,
    name: m.name,
    primary: m.primary,
    editPrimary: !!m.editPrimary,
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

const content = z
  .string()
  .max(chatLimits.maxMessageLength)
  .refine((s) => !!s.trim());
const message = z.strictObject({ role: z.enum(['system', 'user', 'assistant']), content });
const block = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: content }),
  z.strictObject({ type: z.literal('image_asset'), assetId: z.uuid() }),
]);
const publicMessage = z.union([
  message,
  z.strictObject({ role: z.literal('user'), content: z.array(block).nonempty() }),
]);
function textLength({ content }: z.infer<typeof publicMessage>) {
  return typeof content === 'string'
    ? content.length
    : content.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 0), 0);
}
const chatFields = {
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.int().min(1).max(chatLimits.maxOutputTokens).optional(),
  stream: z.literal(false).optional(),
};
function validConversation({ messages }: { messages: z.infer<typeof publicMessage>[] }) {
  return (
    messages.at(-1)?.role === 'user' &&
    messages.every(
      (m, i) => (m.role !== 'system' || i === 0) && textLength(m) <= chatLimits.maxMessageLength,
    ) &&
    messages.reduce((n, m) => n + textLength(m), 0) <= chatLimits.maxTotalLength
  );
}
const chatBody = z
  .strictObject({
    ...chatFields,
    stream: z.boolean().optional(),
    response_format: responseFormat.optional(),
    messages: z.array(publicMessage).min(1).max(chatLimits.maxMessages),
  })
  .refine(validConversation, { path: ['messages'] })
  .refine(
    ({ stream, response_format, messages }) =>
      !stream ||
      ((!response_format || response_format.type === 'text') &&
        messages.every(({ content }) =>
          typeof content === 'string' || content.every((block) => block.type === 'text'),
        )),
    { path: ['stream'] },
  );
export type PublicChatInput = z.infer<typeof chatBody>;
export const chatInput = z
  .strictObject({
    ...chatFields,
    model: alias,
    messages: z.array(message).min(1).max(chatLimits.maxMessages),
  })
  .refine(validConversation);
export type ChatInput = z.infer<typeof chatInput>;
// OpenAPI maxLength counts Unicode code points. Bound the string before expanding it.
const audioText = (limit: number) =>
  z.string().max(2 * limit).refine((x) => !!x.trim() && [...x].length <= limit);
export const speechInput = z.strictObject({
  model: alias,
  input: audioText(4000),
  voice: speechVoice.optional(),
  speed: z.number().min(0.5).max(2).optional(),
  format: z.enum(['mp3', 'wav']).optional(),
  sampleRate: z.int().min(8000).max(48000).optional(),
  volume: z.int().min(volume.min).max(volume.max).optional(),
  pitch: z.number().min(pitch.min).max(pitch.max).optional(),
  instructions: audioText(maxInstructionsLength).optional(),
});
export type SpeechInput = z.infer<typeof speechInput>;
export const sessionInput = z.strictObject({
  model: alias,
  voice: realtimeVoice.optional(),
  instructions: audioText(5000).optional(),
  mode: z.enum(realtimeLimits.modes).optional(),
  transcription: z.enum(directions).optional(),
});

// /v1 只接受业务参数。工作台和调用核心仍使用带别名的完整输入。
const publicImage = input.omit({ model: true }).extend({ output: imageOutput.optional() });
const publicSpeech = speechInput.omit({ model: true }).extend({
  language: z.enum(['zh', 'en']).optional(),
  emotion: z.enum(['happy', 'sad']).optional(),
  format: z.enum(['mp3', 'wav', 'pcm']).optional(),
});
export const apiInputs = {
  // 沿用原解析顺序和默认空数组，升级前受理的任务仍能按原摘要恢复。
  image: publicImage.refine((v) => !v.referenceAssetIds.length && v.operation !== 'edit' &&
    v.output?.preserveSize === undefined && v.output?.preserveAlpha === undefined),
  edit: publicImage.refine((v) => v.referenceAssetIds.length > 0 && v.operation !== 'generate'),
  text: chatBody,
  tools: z.strictObject({ ...chatFields, ...toolFields }),
  speech: publicSpeech.refine(v => !(v.emotion && v.instructions) && (v.format !== 'pcm' || !!v.sampleRate)),
  speechAligned: publicSpeech.required({ voice: true, format: true, sampleRate: true }).extend({
    alignment: z.strictObject({ granularity: z.literal('character') }),
  }).refine(v => !(v.emotion && v.instructions)),
  realtime: sessionInput.omit({ model: true }),
};
