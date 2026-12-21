import { Fault, requireThat } from '../providers/request.ts';
import { parseUniqueObject } from './output.ts';
import { events } from './sse.ts';

function valid(ok: unknown): asserts ok {
  requireThat(ok, '上游文本流格式异常或拒绝生成', 502, 'FORMAT');
}
function complete(ok: unknown): asserts ok {
  requireThat(ok, '上游文本流未完整结束', 502, 'INCOMPLETE');
}
function textOnly(v: any) {
  valid(
    v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      v.error == null &&
      v.refusal == null &&
      v.tool_call == null &&
      v.function_call == null &&
      (v.tool_calls == null || (Array.isArray(v.tool_calls) && !v.tool_calls.length)),
  );
}

type Finish = 'stop' | 'length';
function chat(raw: any, finished?: Finish) {
  valid(raw.status == null || raw.status === 'completed');
  valid(raw.incomplete_details == null && Array.isArray(raw.choices));
  if (!raw.choices.length) {
    valid(raw.usage && typeof raw.usage === 'object' && !Array.isArray(raw.usage));
    return {};
  }
  valid(!finished && raw.choices.length === 1);
  const choice = raw.choices[0];
  textOnly(choice);
  valid(choice.index === 0 && choice.message == null);
  const { delta, finish_reason: reason } = choice;
  textOnly(delta);
  valid(delta.role == null || delta.role === 'assistant');
  valid(delta.content == null || typeof delta.content === 'string');
  valid(reason == null || reason === 'stop' || reason === 'length');
  return { delta: delta.content as string | undefined, reason: reason as Finish | undefined };
}

function partText(part: any) {
  textOnly(part);
  valid(part.type === 'output_text' && typeof part.text === 'string');
  return part.text as string;
}

function response(raw: any, received: string): Finish {
  textOnly(raw);
  const truncated = raw.status === 'incomplete';
  valid(raw.incomplete_details?.reason !== 'content_filter');
  if (truncated) complete(raw.incomplete_details?.reason === 'max_output_tokens');
  else complete(raw.status === 'completed' && raw.incomplete_details == null);
  valid(Array.isArray(raw.output));
  let message;
  for (const item of raw.output) {
    textOnly(item);
    if (item.type === 'reasoning') {
      complete(
        item.status == null ||
          item.status === 'completed' ||
          (truncated && item.status === 'incomplete'),
      );
      continue;
    }
    valid(!message && item.type === 'message' && item.role === 'assistant');
    message = item;
  }
  complete(
    message && (message.status === 'completed' || (truncated && message.status === 'incomplete')),
  );
  valid(Array.isArray(message.content) && message.content.map(partText).join('') === received);
  return truncated ? 'length' : 'stop';
}

function responseDelta(raw: any) {
  switch (raw.type) {
    case 'response.output_text.delta':
      valid(typeof raw.delta === 'string');
      return raw.delta as string;
    case 'response.output_text.done':
      valid(typeof raw.text === 'string');
      break;
    case 'response.content_part.added':
    case 'response.content_part.done':
      partText(raw.part);
      break;
    case 'response.output_item.added':
    case 'response.output_item.done': {
      const item = raw.item;
      textOnly(item);
      if (item.type === 'reasoning') break;
      valid(item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content));
      item.content.forEach(partText);
      break;
    }
    case 'response.created':
    case 'response.in_progress':
    case 'response.queued':
      textOnly(raw.response);
      valid(['in_progress', 'queued'].includes(raw.response.status));
      break;
    default:
      valid(
        /^response\.reasoning_(summary_part|summary_text|text)\.(added|delta|done)$/.test(raw.type),
      );
  }
}

// 只有通过校验的正文会交给宿主。用量先上报，后续异常仍可按最后一次累计值结算。
export async function readTextStream(
  source: AsyncIterable<Uint8Array>,
  options: {
    responses: boolean;
    maxBytes: number;
    key: string;
    report: (raw: unknown) => void;
    write: (delta: string) => Promise<void>;
  },
): Promise<Finish> {
  const { responses, key } = options;
  let reason: Finish | undefined;
  let ended = false,
    started = false;
  let leading = '',
    tail = '',
    received = '';
  for await (const { event, data } of events(source, options.maxBytes)) {
    valid(!ended);
    if (!responses && data === '[DONE]') {
      valid(!event || event === 'message');
      complete(reason);
      ended = true;
      continue;
    }
    let raw: any;
    try {
      raw = parseUniqueObject(data);
    } catch {
      throw new Fault('上游事件不是有效 JSON 对象', 502, 'FORMAT');
    }
    options.report(raw);
    if (responses && raw.response) options.report(raw.response);
    textOnly(raw);
    if (raw.type === 'ping' && (!event || event === 'ping')) continue;
    let delta;
    if (responses) {
      valid(typeof raw.type === 'string' && (!event || event === raw.type));
      if (raw.type === 'response.completed' || raw.type === 'response.incomplete') {
        valid(raw.response?.status === raw.type.slice('response.'.length));
        reason = response(raw.response, received);
        ended = true;
      } else delta = responseDelta(raw);
    } else {
      valid((!event || event === 'message') && raw.type == null);
      const part = chat(raw, reason);
      reason ??= part.reason;
      delta = part.delta;
    }
    if (!delta) continue;
    if (responses) received += delta;
    // 保留上一段的匹配窗口，阻止密钥最后一片离开网关。
    if (key) {
      const combined = tail + delta;
      valid(!combined.includes(key));
      tail = key.length > 1 ? combined.slice(1 - key.length) : '';
    }
    if (!started && !delta.trim()) {
      leading += delta;
      continue;
    }
    await options.write(leading + delta);
    leading = '';
    started = true;
  }
  complete(started && ended && reason);
  return reason;
}
