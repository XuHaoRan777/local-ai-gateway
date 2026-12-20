import type { Connection, Model, ChatInput } from '../../../contracts/index.ts';
import { requestBase, requireThat, type Photo } from '../providers/request.ts';

export function textPlan(
  c: Connection,
  m: Model,
  key: string,
  input: ChatInput,
  refs: Photo[] = [],
  system = '',
) {
  const req = requestBase(c, m, key);
  requireThat(!refs.length || m.vision, '该模型不支持识图');
  const messages = input.messages.filter((x) => x.role !== 'system');
  const instruction = [system, input.messages.find((x) => x.role === 'system')?.content]
    .filter(Boolean)
    .join('\n');
  const model = m.upstream,
    temperature = input.temperature,
    max = input.max_tokens;
  const last = messages.length - 1;
  if (m.protocol === 'Gemini Text') {
    req.body = {
      ...(instruction ? { systemInstruction: { parts: [{ text: instruction }] } } : {}),
      contents: messages.map(({ role, content }, i) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: [
          ...(i === last
            ? refs.map(({ mime, data }) => ({ inlineData: { mimeType: mime, data } }))
            : []),
          { text: content },
        ],
      })),
      generationConfig: { temperature, maxOutputTokens: max },
    };
  } else if (m.protocol === 'Responses') {
    req.body = {
      model,
      store: false,
      instructions: instruction || undefined,
      temperature,
      max_output_tokens: max,
      input: messages.map(({ role, content }, i) => ({
        role,
        content:
          i === last && refs.length
            ? [
                ...refs.map((x) => ({
                  type: 'input_image',
                  image_url: 'data:' + x.mime + ';base64,' + x.data,
                })),
                { type: 'input_text', text: content },
              ]
            : content,
      })),
    };
  } else {
    const claude = m.protocol === 'Anthropic Messages';
    const formatted = messages.map(({ role, content }, i) => ({
      role,
      content:
        i === last && refs.length
          ? [
              ...refs.map(({ mime, data }) =>
                claude
                  ? { type: 'image', source: { type: 'base64', media_type: mime, data } }
                  : { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + data } },
              ),
              { type: 'text', text: content },
            ]
          : content,
    }));
    req.body = {
      model,
      temperature,
      ...(claude ? { system: instruction || undefined, max_tokens: max ?? 4096 } : { max_tokens: max }),
      messages: [
        ...(!claude && instruction ? [{ role: 'system', content: instruction }] : []),
        ...formatted,
      ],
    };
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
  return textPlan(
    c,
    m,
    key,
    { model: m.alias, messages: [{ role: 'user', content: text }] },
    refs,
    system,
  );
}
export function readText(m: Model, raw: any) {
  const gem = m.protocol === 'Gemini Text',
    claude = m.protocol === 'Anthropic Messages',
    responses = m.protocol === 'Responses';
  const parts = gem
    ? raw?.candidates?.[0]?.content?.parts
    : claude
      ? raw?.content
      : responses
        ? raw?.output?.filter((x: any) => x.type === 'message').flatMap((x: any) => x.content)
        : null;
  const text = Array.isArray(parts)
    ? parts
        .filter(
          (x) => !x?.thought && typeof x?.text === 'string' && (!responses || x.type === 'output_text'),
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
    reason: ['length', 'MAX_TOKENS', 'max_tokens', 'incomplete'].includes(reason) ? 'length' : 'stop',
  };
}

export function readTokenUsage(raw: any) {
  const u = raw?.usageMetadata ?? raw?.usage ?? {};
  const usage: Record<string, number> = {};
  for (const [k, n] of Object.entries({
    prompt_tokens: u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount,
    completion_tokens: u.completion_tokens ?? u.output_tokens ?? u.candidatesTokenCount ?? u.responseTokenCount,
    total_tokens: u.total_tokens ?? u.totalTokenCount,
  })) {
    if (typeof n === 'number' && Number.isFinite(n)) usage[k] = n;
  }
  return usage;
}
