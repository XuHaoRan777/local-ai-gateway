import type { Connection, Model, PublicChatInput, ChatInput } from '../../../contracts/index.ts';
import type { ResponseFormat } from '../../../contracts/structured.ts';
import { requestBase, requireThat, type Photo } from '../providers/request.ts';
import { structuredText } from './structured.ts';

type Part = string | Photo;
function formatPart(protocol: Model['protocol'], part: Part) {
  if (typeof part === 'string') {
    if (protocol === 'Gemini Text') return { text: part };
    return { type: protocol === 'Responses' ? 'input_text' : 'text', text: part };
  }
  const { mime, data } = part;
  if (protocol === 'Gemini Text') return { inlineData: { mimeType: mime, data } };
  if (protocol === 'Anthropic Messages')
    return { type: 'image', source: { type: 'base64', media_type: mime, data } };
  const url = 'data:' + mime + ';base64,' + data;
  return protocol === 'Responses'
    ? { type: 'input_image', image_url: url }
    : { type: 'image_url', image_url: { url } };
}

export function textPlan(
  c: Connection,
  m: Model,
  key: string,
  input: PublicChatInput | ChatInput,
  photos: ReadonlyMap<string, Photo> = new Map(),
) {
  const messages = input.messages.map(({ role, content }) => {
    if (typeof content === 'string') return { role, content };
    const parts = content.map((block) => {
      if (block.type === 'text') return block.text;
      const photo = photos.get(block.assetId.toLowerCase());
      requireThat(photo && m.vision, '图片不可用');
      return photo;
    });
    return {
      role,
      content: parts.every((part) => typeof part === 'string') ? parts.join('') : parts,
    };
  });
  return buildText(c, m, key, { ...input, messages });
}

function buildText(
  c: Connection,
  m: Model,
  key: string,
  input: Omit<PublicChatInput, 'messages'> & {
    messages: { role: string; content: string | Part[] }[];
  },
) {
  const req = requestBase(c, m, key);
  const format = input.response_format;
  const structured = format && format.type !== 'text';
  let instruction = input.messages.find((x) => x.role === 'system')?.content;
  if (format?.type === 'json_object')
    instruction = [instruction, '请只输出一个完整的 JSON 对象。'].filter(Boolean).join('\n');
  const messages = input.messages
    .filter((x) => x.role !== 'system')
    .map(({ role, content }) => ({
      role,
      content:
        typeof content === 'string' ? content : content.map((part) => formatPart(m.protocol, part)),
    }));
  const model = m.upstream,
    temperature = input.temperature,
    max = input.max_tokens;
  if (m.protocol === 'Gemini Text') {
    req.body = {
      ...(instruction ? { systemInstruction: { parts: [{ text: instruction }] } } : {}),
      contents: messages.map(({ role, content }) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: typeof content === 'string' ? [{ text: content }] : content,
      })),
      generationConfig: { temperature, maxOutputTokens: max },
    };
  } else if (m.protocol === 'Responses') {
    req.body = {
      model,
      store: false,
      ...(structured
        ? {
            text: {
              format:
                format.type === 'json_schema'
                  ? { type: format.type, ...format.json_schema }
                  : format,
            },
          }
        : {}),
      instructions: instruction || undefined,
      temperature,
      max_output_tokens: max,
      input: messages,
    };
  } else {
    const claude = m.protocol === 'Anthropic Messages';
    req.body = {
      model,
      temperature,
      ...(structured ? { response_format: format } : {}),
      ...(claude
        ? { system: instruction || undefined, max_tokens: max ?? 4096 }
        : input.stream
          ? { max_completion_tokens: max }
          : { max_tokens: max }),
      messages: [
        ...(!claude && instruction ? [{ role: 'system', content: instruction }] : []),
        ...messages,
      ],
    };
  }
  if (input.stream) {
    req.body.stream = true;
    if (m.protocol === 'Chat Completions') req.body.stream_options = { include_usage: true };
  }
  return req;
}

// Only the image assistant inherits its configured writing prompt. Project requests use their own instructions.
export function assistant(
  c: Connection,
  m: Model,
  key: string,
  text: string,
  refs: Photo[],
  system = m.system,
) {
  requireThat(!refs.length || m.vision, '该模型不支持识图');
  return buildText(c, m, key, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: refs.length ? [...refs, text] : text },
    ],
  });
}
export function readText(m: Model, raw: any, format?: ResponseFormat) {
  if (format && format.type !== 'text')
    return {
      text: structuredText(m.protocol === 'Responses', raw, format),
      usage: readTokenUsage(raw),
      reason: 'stop',
    };
  const gem = m.protocol === 'Gemini Text',
    claude = m.protocol === 'Anthropic Messages',
    responses = m.protocol === 'Responses';
  // 兼容中转可能以 HTTP 200 返回错误对象，甚至附有失败前的部分正文。
  requireThat(
    raw?.error == null && !['failed', 'cancelled', 'canceled'].includes(raw?.status),
    '上游返回错误，请检查模型与调用记录',
    502,
    'FORMAT',
  );
  const parts = gem
    ? raw?.candidates?.[0]?.content?.parts
    : claude
      ? raw?.content
      : responses
        ? (Array.isArray(raw?.output) ? raw.output : [])
            .filter((x: any) => x?.type === 'message')
            .flatMap((x: any) => x.content)
        : null;
  const text = Array.isArray(parts)
    ? parts
        .filter(
          (x) =>
            !x?.thought && typeof x?.text === 'string' && (!responses || x.type === 'output_text'),
        )
        .map((x) => x.text)
        .join('')
    : raw?.choices?.[0]?.message?.content;
  requireThat(
    typeof text === 'string' && text.trim(),
    '未收到文本，请检查模型和响应格式',
    502,
    'FORMAT',
  );
  const reason =
    raw?.choices?.[0]?.finish_reason ??
    raw?.candidates?.[0]?.finishReason ??
    raw?.stop_reason ??
    raw?.status;
  return {
    text,
    usage: readTokenUsage(raw),
    reason: ['length', 'MAX_TOKENS', 'max_tokens', 'incomplete'].includes(reason)
      ? 'length'
      : 'stop',
  };
}

export function readTokenUsage(raw: any) {
  const u = raw?.usageMetadata ?? raw?.usage ?? {};
  const usage: Record<string, number> = {};
  for (const [k, n] of Object.entries({
    prompt_tokens: u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount,
    completion_tokens:
      u.completion_tokens ?? u.output_tokens ?? u.candidatesTokenCount ?? u.responseTokenCount,
    total_tokens: u.total_tokens ?? u.totalTokenCount,
  })) {
    if (typeof n === 'number' && Number.isFinite(n)) usage[k] = n;
  }
  return usage;
}
