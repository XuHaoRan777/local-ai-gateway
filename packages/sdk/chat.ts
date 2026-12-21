import { GatewayError, fields } from './errors.ts';
import { openStream } from './http.ts';
import type { ChatStreamInput, ChatStreamEvent, CallOptions, ResponseInfo } from './types.ts';

// 检查实际会序列化的请求，避免变量、getter 或 toJSON 把整段方法切成流。
export function chatBody(input: object, mode: 'chat' | 'stream' | 'tools') {
  try {
    const body = JSON.parse(JSON.stringify(input));
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      'functions' in body ||
      'function_call' in body ||
      'tool_calls' in body ||
      'tool_call_id' in body ||
      ('stream' in body && (mode === 'stream' || body.stream !== false)) ||
      (mode === 'tools'
        ? !Array.isArray(body.tools) || !body.tools.length
        : 'tools' in body || 'tool_choice' in body) ||
      body.messages?.some(
        (m: Record<string, unknown>) =>
          'tools' in m ||
          'tool_choice' in m ||
          'function_call' in m ||
          'functions' in m ||
          (m.role === 'tool' && mode !== 'tools') ||
          ('tool_calls' in m && (mode !== 'tools' || m.role !== 'assistant')) ||
          ('tool_call_id' in m && (mode !== 'tools' || m.role !== 'tool')),
      )
    )
      throw new GatewayError('invalid');
    if (mode !== 'chat') {
      if (
        ('response_format' in body && body.response_format?.type !== 'text') ||
        !Array.isArray(body.messages) ||
        body.messages.some(
          (m: ChatStreamInput['messages'][number]) =>
            Array.isArray(m.content) && m.content.some((b) => b.type !== 'text'),
        )
      )
        throw new GatewayError('invalid');
      if (mode === 'stream') body.stream = true;
    }
    return body;
  } catch {
    throw new GatewayError('invalid');
  }
}

function validUsage(value: unknown) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([k, n]) =>
        ['prompt_tokens', 'completion_tokens', 'total_tokens'].includes(k) &&
        Number.isSafeInteger(n) &&
        n >= 0 &&
        n <= 1_000_000_000,
    )
  );
}

// SDK 可脱离服务端运行。合法事件只含顶层字段和 usage，逐个统计字符串外的属性分隔符，
// 以免 JSON.parse 折叠重名字段，把 error 或 length 覆盖成 stop。
function fieldCount(json: string) {
  let count = 0,
    quoted = false;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === '\\') i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && json[i] === ':') count++;
  }
  return count;
}

// 网关只写单行 JSON data。必须收到一个终态且没有尾随事件，才能交出 done。
async function* decode(
  parts: AsyncGenerator<Buffer>,
  info: ResponseInfo,
  signal: AbortSignal,
): AsyncGenerator<ChatStreamEvent> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const invalid = new GatewayError('protocol', info);
  let pending = '',
    started = false;
  let done: Extract<ChatStreamEvent, { type: 'done' }> | undefined;
  try {
    for await (const chunk of parts) {
      pending += decoder.decode(chunk, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      // 上游全流最多 64 MiB，单个合法事件也不会超出该量级（包括首段前导空白）。
      if (pending.length > 64 * 1024 * 1024) throw invalid;
      for (const frame of frames) {
        if (signal.aborted) throw new GatewayError('cancelled', info);
        if (done || !/^data:[^\r\n]+$/.test(frame)) throw invalid;
        const value = JSON.parse(frame.slice(5));
        const size = Object.keys(value).length;
        if (fieldCount(frame.slice(5)) !== size + Object.keys(value.usage ?? {}).length)
          throw invalid;
        if (value.type === 'delta' && size === 2 && typeof value.text === 'string' && value.text) {
          if (!started && !value.text.trim()) throw invalid;
          started = true;
          yield { type: 'delta', text: value.text };
        } else if (started && validUsage(value.usage)) {
          if (
            value.type === 'done' &&
            size === 3 &&
            ['stop', 'length'].includes(value.finish_reason)
          )
            done = value;
          else if (
            value.type === 'error' &&
            size === 6 &&
            typeof value.requestId === 'string' &&
            value.requestId &&
            value.code &&
            value.message &&
            typeof value.code === 'string' &&
            typeof value.message === 'string' &&
            typeof value.retryable === 'boolean'
          )
            throw new GatewayError('stream', { ...info, ...fields(value), usage: value.usage });
          else throw invalid;
        } else throw invalid;
      }
    }
    if (pending || decoder.decode()) throw invalid;
    if (!done) throw new GatewayError('stream', info);
    yield done;
  } catch (err) {
    if (signal.aborted) throw new GatewayError('cancelled', info);
    throw err instanceof GatewayError ? err : invalid;
  }
}

export async function textStream(origin: string, body: ChatStreamInput, options: CallOptions) {
  return openStream(
    origin,
    '/v1/chat/completions',
    'text/event-stream',
    chatBody(body, 'stream'),
    options,
    decode,
  );
}
