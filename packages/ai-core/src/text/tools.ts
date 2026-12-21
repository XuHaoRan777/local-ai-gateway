import { apiInputs } from '../../../contracts/index.ts';
import { toolLimits as limits } from '../../../contracts/operations.ts';
import { toolCalls, type ToolCall } from '../../../contracts/tools.ts';
import type { ObjectSchema } from '../../../contracts/structured.ts';
import { Fault, requireThat } from '../providers/request.ts';
import { argumentProblem } from './output.ts';

function checkGroup(
  calls: ToolCall[],
  content: string | null,
  definitions: Map<string, ObjectSchema>,
  used: Set<string>,
  upstream = false,
) {
  const problem = (message: string): never => {
    throw upstream ? new Fault(message, 502, 'FORMAT') : new Fault(message);
  };
  let size = content?.length ?? 0;
  for (const call of calls) {
    if (used.has(call.id)) problem('工具调用 ID 重复');
    used.add(call.id);
    const fn = call.function;
    const schema = definitions.get(fn.name) ?? problem('调用了未声明的工具');
    size += fn.arguments.length;
    if (size > limits.maxMessageLength) problem('工具调用消息过长');
    const error = argumentProblem(fn.arguments, schema);
    if (error) problem(error);
  }
  return size;
}

export function prepareTools(raw: unknown) {
  const parsed = apiInputs.tools.safeParse(raw);
  if (!parsed.success) {
    const { path } = parsed.error.issues[0];
    if (path.includes('parameters')) throw new Fault('工具参数 Schema 不符合严格对象子集');
    if (path[0] === 'tools') throw new Fault('工具定义无效');
    if (path[0] === 'tool_choice') throw new Fault('工具选择无效');
    throw new Fault('工具消息或请求组合无效');
  }
  const { messages, tools, tool_choice = 'auto', max_tokens, temperature } = parsed.data;
  const definitions = new Map(tools.map(({ function: f }) => [f.name, f.parameters]));
  requireThat(definitions.size === tools.length, '工具名称重复');
  requireThat(
    new TextEncoder().encode(JSON.stringify(tools)).length <= limits.maxToolBytes,
    '工具定义合计超过 64 KiB',
  );
  if (typeof tool_choice === 'object')
    requireThat(definitions.has(tool_choice.function.name), '选择了未声明的工具');

  const used = new Set<string>();
  const pending = new Set<string>();
  let total = 0;
  const turns = messages.map((m, i) => {
    const previous = messages[i - 1]?.role;
    const content = Array.isArray(m.content) ? m.content.map((b) => b.text).join('') : m.content;
    if (m.role === 'tool') {
      requireThat(pending.delete(m.tool_call_id), '工具结果 ID 无法匹配或重复');
    } else {
      requireThat(!pending.size, '工具结果未填齐，不能插入其他消息');
      requireThat(m.role !== 'system' || i === 0, '系统消息只能在首位');
    }
    if ('tool_calls' in m) {
      requireThat(previous === 'user' || previous === 'tool', '工具调用缺少用户输入或上一组结果');
      total += checkGroup(m.tool_calls, content, definitions, used);
      for (const call of m.tool_calls) pending.add(call.id);
    } else {
      requireThat(content && content.length <= limits.maxMessageLength, '工具消息过长');
      total += content.length;
    }
    requireThat(total <= limits.maxTotalLength, '工具历史总长度超限');
    return { ...m, content };
  });
  requireThat(!pending.size, '工具结果未填齐');
  const last = messages.at(-1)!.role;
  requireThat(last === 'user' || last === 'tool', '末条须为用户消息或完整工具结果');
  return {
    body: { messages: turns, tools, tool_choice, temperature, max_completion_tokens: max_tokens },
    read(raw: unknown, key: string) {
      const choice = readChoice(raw);
      const { content, tool_calls } = choice.message;
      if (tool_calls) {
        checkGroup(tool_calls, content, definitions, new Set(used), true);
        valid(
          tool_choice !== 'none' &&
            (typeof tool_choice !== 'object' ||
              tool_calls.every((c) => c.function.name === tool_choice.function.name)),
          '上游调用与工具选择不符',
        );
        for (const call of tool_calls) {
          valid(
            !key ||
              (!call.id.includes(key) &&
                !call.function.name.includes(key) &&
                !call.function.arguments.includes(key) &&
                !containsKey(JSON.parse(call.function.arguments), key)),
          );
        }
      } else valid(tool_choice === 'auto' || tool_choice === 'none', '上游未按选择调用工具');
      valid(!key || !content?.includes(key));
      return choice;
    },
  };
}

// 参数字符串可以用 JSON 转义隐藏凭据。只检查已经通过严格子集终验的有限深度对象。
function containsKey(value: unknown, key: string): boolean {
  if (typeof value === 'string') return value.includes(key);
  return (
    !!value &&
    typeof value === 'object' &&
    Object.entries(value).some(([k, v]) => k.includes(key) || containsKey(v, key))
  );
}

function valid(ok: unknown, message = '上游拒答或工具响应格式无效'): asserts ok {
  requireThat(ok, message, 502, 'FORMAT');
}
function complete(ok: unknown): asserts ok {
  requireThat(ok, '上游未完整生成工具响应', 502, 'INCOMPLETE');
}
function clean(item: any) {
  valid(
    item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      item.type !== 'error' &&
      item.type !== 'refusal' &&
      item.type !== 'content_filter' &&
      item.error == null &&
      item.refusal == null &&
      item.function_call == null &&
      item.tool_call == null &&
      item.tool_call_id == null &&
      item.delta == null &&
      item.incomplete_details?.reason !== 'content_filter',
  );
  complete((item.status == null || item.status === 'completed') && item.incomplete_details == null);
}

function readChoice(raw: any) {
  clean(raw);
  valid(
    (raw.object === undefined || raw.object === 'chat.completion') &&
      raw.tool_calls == null &&
      raw.output == null &&
      raw.finish_reason == null,
  );
  complete(Array.isArray(raw.choices) && raw.choices.length === 1);
  const choice = raw.choices[0];
  clean(choice);
  valid((choice.index === undefined || choice.index === 0) && choice.tool_calls == null);
  const reason = choice.finish_reason;
  valid(reason !== 'content_filter' && reason !== 'function_call');
  complete(reason === 'stop' || reason === 'tool_calls');
  const m = choice.message;
  clean(m);
  valid(m.role === 'assistant' && m.finish_reason == null);
  const content: string | null = m.content;
  // 仅在同一候选确有合规调用时允许空串。保留原文，不为缺字段的候选合成正文。
  valid(
    content === null ||
      content === '' ||
      (typeof content === 'string' && content.trim() && content.length <= limits.maxMessageLength),
    '上游工具消息缺少正文标记或正文格式无效',
  );
  const role = 'assistant' as const;
  if (m.tool_calls == null) {
    valid(reason === 'stop' && content !== null && content !== '');
    return { index: 0, message: { role, content }, finish_reason: 'stop' as const };
  }
  const calls = toolCalls.safeParse(m.tool_calls);
  valid(reason === 'tool_calls' && calls.success, '上游工具调用格式或完成标记无效');
  return {
    index: 0,
    message: { role, content, tool_calls: calls.data },
    finish_reason: 'tool_calls' as const,
  };
}
