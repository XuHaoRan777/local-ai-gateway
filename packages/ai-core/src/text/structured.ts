import { matchesJson } from './output.ts';
import type { ResponseFormat } from '../../../contracts/structured.ts';
import { Fault, requireThat } from '../providers/request.ts';

function complete(ok: unknown): asserts ok {
  requireThat(ok, '上游未完整生成结构结果', 502, 'INCOMPLETE');
}
function valid(ok: unknown): asserts ok {
  requireThat(ok, '上游拒答或返回的结果不符合指定结构', 502, 'FORMAT');
}

function resultOnly(part: any) {
  valid(
    part &&
      part.error == null &&
      part.refusal == null &&
      part.function_call == null &&
      (part.tool_calls == null || (Array.isArray(part.tool_calls) && !part.tool_calls.length)) &&
      part.tool_call == null,
  );
}

function chatContent(raw: any) {
  complete(raw.status == null || raw.status === 'completed');
  complete(Array.isArray(raw.choices) && raw.choices.length === 1);
  const choice = raw.choices[0];
  valid(choice?.finish_reason !== 'content_filter');
  complete(choice?.finish_reason === 'stop');
  resultOnly(choice);
  resultOnly(choice.message);
  valid(choice.message.role == null || choice.message.role === 'assistant');
  return choice.message.content;
}

function responseContent(raw: any) {
  complete(raw.status === 'completed' && Array.isArray(raw.output));
  // 允许推理元数据，绝不把其他输出（包括工具指令）过滤掉后再验正文。
  const messages = [];
  for (const item of raw.output) {
    resultOnly(item);
    if (item.type === 'message') messages.push(item);
    else {
      valid(item.type === 'reasoning');
      complete(item.status == null || item.status === 'completed');
    }
  }
  complete(messages.length === 1 && messages[0].status === 'completed');
  const { role, content } = messages[0];
  valid((role == null || role === 'assistant') && Array.isArray(content));
  return content
    .map((part: any) => {
      resultOnly(part);
      valid(part.type === 'output_text' && typeof part.text === 'string');
      return part.text;
    })
    .join('');
}

export function structuredText(responses: boolean, raw: any, format: ResponseFormat) {
  resultOnly(raw);
  valid(raw.incomplete_details?.reason !== 'content_filter');
  complete(raw.incomplete_details == null);
  const text = responses ? responseContent(raw) : chatContent(raw);
  valid(typeof text === 'string');
  let matches: boolean;
  try {
    matches = matchesJson(
      text,
      format.type === 'json_schema' ? format.json_schema.schema : undefined,
    );
  } catch {
    throw new Fault('上游未返回完整的 JSON 对象', 502, 'FORMAT');
  }
  valid(matches);
  return text;
}
