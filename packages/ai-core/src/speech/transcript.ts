import type {
  AppliedTranscription,
  DetailedTranscription,
  TranscriptionSpan,
} from '../../../contracts/transcription.ts';
import { requireThat } from '../providers/request.ts';

type RecordingInfo = { durationMs?: number; silent: boolean };
type Segment = TranscriptionSpan & { speaker?: string };
function valid(ok: unknown): asserts ok {
  requireThat(ok, '厂商转写结果或时间标注无效', 502, 'FORMAT');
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
      ? (status === undefined || ['ok', 'success', 'succeeded', 'completed', 'done'].includes(status)) &&
        (raw.completed === undefined || raw.completed === true) &&
        (raw.success === undefined || raw.success === true)
      : !['partial', 'incomplete', 'in_progress', 'queued'].includes(status) && raw.completed !== false,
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

// 分词可能不带空白和标点，保留字母、数字、符号和原顺序。分人正文可带对应标签。
function comparable(text: string) {
  return text.normalize('NFC').replace(/[\s\p{P}]/gu, '');
}

// 保留冒号，避免把普通正文的首字母当成说话人。标签必须和分段顺序一致。
function withLabels(text: string) {
  return text.normalize('NFC').replaceAll('：', ':').replace(/\s/gu, '');
}

function spans(
  input: unknown,
  kind: 'word' | 'segment' | 'speaker',
  text: string,
  durationMs: number,
  key: string,
): Segment[] {
  if (input === undefined && !text.trim()) return [];
  valid(Array.isArray(input) && !!input.length === !!text.trim());
  let previous = 0;
  const result = input.map((item): Segment => {
    const label = kind === 'word' ? item?.word : item?.text;
    valid(safeText(label, key) && label.trim());
    const { start, end, speaker } = item;
    valid(
      Number.isFinite(start) &&
        Number.isFinite(end) &&
        start >= previous &&
        end > start &&
        end <= durationMs / 1000 + Number.EPSILON * Math.max(1, end),
    );
    previous = end;
    const startMs = Math.round(start * 1000);
    const endMs = Math.round(end * 1000);
    valid(startMs < endMs && endMs <= durationMs);
    if (kind === 'speaker') {
      valid(safeText(speaker, key) && /^[a-z\d_-]+$/i.test(speaker));
      return { text: label, startMs, endMs, speaker };
    }
    return { text: label, startMs, endMs };
  });
  const combined = result.map((item) => item.text).join('');
  valid(safeText(combined, key));
  if (kind === 'speaker') {
    const speakers = result.map((item) => item.speaker!);
    valid(safeText(speakers.join(''), key));
    const labels = new Set(speakers);
    for (const item of result) {
      const prefix = /^\s*([a-z\d_-]+)\s*[:：]/i.exec(item.text)?.[1];
      if (prefix && (labels.has(prefix) || /^[A-Z]$/.test(prefix))) valid(prefix === item.speaker);
    }
    const labeled = result.map((item) => item.speaker + ': ' + item.text).join('\n');
    const expected = withLabels(text);
    valid(withLabels(combined) === expected || withLabels(labeled) === expected);
  } else valid(comparable(combined) === comparable(text));
  return result;
}

// 双粒度必须描述同一时间段里的同一段文字，不能把停顿中的词匹配到别的句段。
function matchWords(segments: Segment[], words: TranscriptionSpan[]) {
  let i = 0;
  for (const segment of segments) {
    const start = i;
    while (i < words.length && words[i].startMs < segment.endMs) {
      valid(words[i].startMs >= segment.startMs && words[i].endMs <= segment.endMs);
      i++;
    }
    valid(
      comparable(
        words
          .slice(start, i)
          .map((w) => w.text)
          .join(''),
      ) === comparable(segment.text),
    );
  }
  valid(i === words.length);
}

function time(ms: number) {
  const pad = (v: number, digits = 2) => String(Math.floor(v)).padStart(digits, '0');
  return (
    pad(ms / 3600000) +
    ':' +
    pad((ms / 60000) % 60) +
    ':' +
    pad((ms / 1000) % 60) +
    ',' +
    pad(ms % 1000, 3)
  );
}
function subtitles(segments: Segment[]) {
  return segments
    .map(({ startMs, endMs, text, speaker }, i) => {
      // 有些兼容响应的分段正文也带标签，SRT 只列一次。
      const content =
        speaker && /^\s*([a-z\d_-]+)\s*[:：]/i.exec(text)?.[1] === speaker
          ? text.slice(text.search(/[:：]/u) + 1)
          : text;
      const line = content
        .trim()
        .replace(/[\s\p{Cc}]+/gu, ' ')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;');
      valid(line.trim());
      return (
        i +
        1 +
        '\n' +
        time(startMs) +
        ' --> ' +
        time(endMs) +
        '\n' +
        (speaker ? speaker + ': ' : '') +
        line +
        '\n'
      );
    })
    .join('\n');
}

export function detailedTranscript(
  raw: any,
  applied: AppliedTranscription,
  info: RecordingInfo,
  key: string,
): DetailedTranscription {
  const text = transcriptionText(raw, key, true);
  if (raw.duration !== undefined) valid(Number.isFinite(raw.duration) && raw.duration >= 0);
  const result: DetailedTranscription = {
    text,
    applied,
    outcome: text.trim() ? 'recognized' : info.silent ? 'silence' : 'unrecognized',
  };
  if (raw.languages !== undefined || raw.language !== undefined) {
    const languages = raw.languages ?? [{ code: raw.language }];
    valid(Array.isArray(languages));
    const detected = languages.map((item) => {
      valid(safeText(item?.code, key) && item.code.trim());
      return item.code;
    });
    valid(safeText(detected.join(''), key));
    result.detectedLanguages = detected;
  }
  const { timestamps, diarization, subtitle } = applied;
  if (timestamps) {
    const { durationMs } = info;
    valid(durationMs && Number.isFinite(durationMs));
    result.durationMs = durationMs;
    if (timestamps !== 'word') {
      result.segments = spans(
        raw.segments,
        diarization ? 'speaker' : 'segment',
        text,
        durationMs,
        key,
      );
      if (subtitle) {
        result.subtitle = subtitles(result.segments);
        valid(safeText(result.subtitle, key));
      }
    }
    if (timestamps !== 'segment') result.words = spans(raw.words, 'word', text, durationMs, key);
    if (result.segments && result.words) matchWords(result.segments, result.words);
    // 厂商可能按解码后时长上报，文件时长仍是权威。两条时间轴均须落在上报范围内。
    if (raw.duration !== undefined) {
      const last = Math.max(result.segments?.at(-1)?.endMs ?? 0, result.words?.at(-1)?.endMs ?? 0);
      valid(last <= Math.round(raw.duration * 1000));
    }
  }
  return result;
}
