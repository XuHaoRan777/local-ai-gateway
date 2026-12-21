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

// 允许多段正文。逐段核对完成事件和最终快照，绝不把汇总内容再发一遍。
class ResponseText {
  private readonly parts: string[] = [];
  private readonly reasoningDone: { index?: number; id?: string; status?: string }[] = [];
  private itemId?: string;
  private outputIndex?: number;
  private itemStatus?: string;
  private textDone = false;
  private partDone = false;

  private identify(id: unknown, index: unknown) {
    if (id !== undefined) {
      valid(typeof id === 'string' && id && (!this.itemId || this.itemId === id));
      this.itemId = id;
    }
    if (index !== undefined) {
      valid(
        typeof index === 'number' &&
          Number.isSafeInteger(index) &&
          index >= 0 &&
          (this.outputIndex === undefined || this.outputIndex === index),
      );
      this.outputIndex = index;
    }
  }

  private message(item: any) {
    textOnly(item);
    valid(item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content));
    valid(
      item.content.length === this.parts.length &&
        item.content.every((part: any, i: number) => partText(part) === this.parts[i]),
    );
  }

  finish(raw: any): Finish {
    textOnly(raw);
    const truncated = raw.status === 'incomplete';
    valid(raw.incomplete_details?.reason !== 'content_filter');
    if (truncated) complete(raw.incomplete_details?.reason === 'max_output_tokens');
    else complete(raw.status === 'completed' && raw.incomplete_details == null);
    valid(Array.isArray(raw.output));
    let message;
    let reasoning = 0;
    for (const [index, item] of raw.output.entries()) {
      textOnly(item);
      if (item.type === 'reasoning') {
        const done = this.reasoningDone[reasoning];
        if (
          done &&
          (done.index === undefined || done.index === index) &&
          (done.id === undefined || done.id === item.id)
        ) {
          complete(!done.status || item.status === done.status);
          reasoning++;
        }
        complete(
          item.status == null ||
            item.status === 'completed' ||
            (truncated && item.status === 'incomplete'),
        );
        continue;
      }
      valid(!message);
      this.identify(item.id, index);
      this.message(item);
      message = item;
    }
    complete(reasoning === this.reasoningDone.length);
    complete(
      message &&
        (message.status === 'completed' || (truncated && message.status === 'incomplete')) &&
        (!this.itemStatus || this.itemStatus === message.status),
    );
    return truncated ? 'length' : 'stop';
  }

  read(raw: any): string | undefined {
    switch (raw.type) {
      case 'response.created':
      case 'response.in_progress':
      case 'response.queued':
        textOnly(raw.response);
        valid(['in_progress', 'queued'].includes(raw.response.status));
        return;
      case 'response.output_item.added':
      case 'response.output_item.done': {
        const item = raw.item;
        textOnly(item);
        if (item.type === 'reasoning') {
          if (raw.type === 'response.output_item.done') {
            complete(
              item.status == null || item.status === 'completed' || item.status === 'incomplete',
            );
            this.reasoningDone.push({ index: raw.output_index, id: item.id, status: item.status });
          } else valid(item.status == null || item.status === 'in_progress');
          return;
        }
        valid(!this.itemStatus);
        this.identify(item.id, raw.output_index);
        this.message(item);
        if (raw.type === 'response.output_item.done') {
          complete(item.status === 'completed' || item.status === 'incomplete');
          this.itemStatus = item.status;
        } else valid(!this.parts.length && item.status === 'in_progress');
        return;
      }
    }
    if (/^response\.reasoning_(summary_part|summary_text|text)\.(added|delta|done)$/.test(raw.type))
      return;
    valid(!this.itemStatus);
    this.identify(raw.item_id, raw.output_index);
    const i = raw.content_index === undefined ? 0 : raw.content_index;
    valid(
      Number.isSafeInteger(i) && i >= 0 && (i === this.parts.length || i === this.parts.length - 1),
    );
    if (i === this.parts.length) {
      this.parts.push('');
      this.textDone = this.partDone = false;
    }
    valid(!this.partDone);
    switch (raw.type) {
      case 'response.output_text.delta':
        valid(!this.textDone && typeof raw.delta === 'string');
        this.parts[i] += raw.delta;
        return raw.delta;
      case 'response.output_text.done':
        valid(!this.textDone && raw.text === this.parts[i]);
        this.textDone = true;
        return;
      case 'response.content_part.added':
        valid(!this.textDone && !this.parts[i] && partText(raw.part) === '');
        return;
      case 'response.content_part.done':
        valid(partText(raw.part) === this.parts[i]);
        this.partDone = true;
        return;
      default:
        valid(false);
    }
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
  const response = new ResponseText();
  let leading = '',
    tail = '';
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
    valid(raw);
    options.report(raw);
    if (responses && raw.response) options.report(raw.response);
    textOnly(raw);
    if (raw.type === 'ping' && (!event || event === 'ping')) continue;
    let delta;
    if (responses) {
      valid(typeof raw.type === 'string' && (!event || event === raw.type));
      if (raw.type === 'response.completed' || raw.type === 'response.incomplete') {
        valid(raw.response?.status === raw.type.slice('response.'.length));
        reason = response.finish(raw.response);
        ended = true;
      } else delta = response.read(raw);
    } else {
      valid((!event || event === 'message') && raw.type == null);
      const part = chat(raw, reason);
      reason ??= part.reason;
      delta = part.delta;
    }
    if (!delta) continue;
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
