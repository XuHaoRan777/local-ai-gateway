import { requireThat } from '../providers/request.ts';

function valid(ok: unknown): asserts ok {
  requireThat(ok, '厂商转写结果无效', 502, 'FORMAT');
}

function safeText(value: unknown, key: string): value is string {
  return (
    typeof value === 'string' && !/[\p{Cs}\u0000]/u.test(value) && (!key || !value.includes(key))
  );
}

function checkTranscriptEnvelope(raw: any, qwen = false) {
  valid(raw && typeof raw === 'object' && !Array.isArray(raw));
  const status = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : raw.status;
  requireThat(
    raw.error == null &&
      !raw.code &&
      !raw.errors &&
      raw.success !== false &&
      !['failed', 'error', 'rejected', 'cancelled', 'canceled'].includes(status),
    '厂商拒绝转写或返回错误',
    502,
    'REJECTED',
  );
  requireThat(
    qwen
      ? (status === undefined ||
          ['ok', 'success', 'succeeded', 'completed', 'done'].includes(status)) &&
          (raw.completed === undefined || raw.completed === true) &&
          (raw.success === undefined || raw.success === true)
      : !['partial', 'incomplete', 'in_progress', 'queued'].includes(status) &&
          raw.completed !== false,
    '厂商转写尚未完成',
    502,
    'INCOMPLETE',
  );
}

export function qwenFileText(raw: any, key: string): string {
  checkTranscriptEnvelope(raw, true);
  const { output } = raw;
  checkTranscriptEnvelope(output, true);
  if (output.sentence != null) {
    checkTranscriptEnvelope(output.sentence, true);
    const end = output.sentence.sentence_end;
    requireThat(end === undefined || end === true, '厂商转写尚未完成', 502, 'INCOMPLETE');
  }
  // sentence.text 只包含最后一句。非流式 output.text 是本次录音的完整文本。
  return checkedText(output.text, key, true);
}

export function transcriptionText(raw: any, key: string, strict: boolean): string {
  if (strict) checkTranscriptEnvelope(raw);
  return checkedText(raw?.text, key, strict);
}

function checkedText(text: unknown, key: string, strict: boolean): string {
  requireThat(
    typeof text === 'string' && (strict ? safeText(text, key) : !key || !text.includes(key)),
    '厂商未返回有效的识别文本',
    502,
    'FORMAT',
  );
  return text;
}
