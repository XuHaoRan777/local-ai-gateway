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

export function transcriptionText(raw: any, key: string, strict: boolean): string {
  if (strict)
    requireThat(
      raw && typeof raw === 'object' && raw.error == null && !raw.code && !raw.errors,
      '厂商拒绝转写或返回错误',
      502,
      raw ? 'REJECTED' : 'FORMAT',
    );
  const text = raw?.text;
  requireThat(safeText(text, key), '厂商未返回有效的识别文本', 502, 'FORMAT');
  return text;
}

// 分词可能不带空白和标点，保留字母、数字、符号和原顺序。分人正文可带对应标签。
function comparable(text: string) {
  return text.normalize('NFC').replace(/[\s\p{P}]/gu, '');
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
  const expected = comparable(text);
  const plain = comparable(result.map((item) => item.text).join(''));
  valid(
    plain === expected ||
      (kind === 'speaker' &&
        comparable(result.map((item) => item.speaker + ': ' + item.text).join('\n')) === expected),
  );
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
      const line = text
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
  const result: DetailedTranscription = {
    text,
    applied,
    outcome: text.trim() ? 'recognized' : info.silent ? 'silence' : 'unrecognized',
  };
  if (raw.languages !== undefined || raw.language !== undefined) {
    const languages = raw.languages ?? [{ code: raw.language }];
    valid(Array.isArray(languages));
    result.detectedLanguages = languages.map((item) => {
      valid(safeText(item?.code, key) && item.code.trim());
      return item.code;
    });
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
      if (subtitle) result.subtitle = subtitles(result.segments);
    }
    if (timestamps !== 'segment') result.words = spans(raw.words, 'word', text, durationMs, key);
    if (result.segments && result.words) matchWords(result.segments, result.words);
  }
  return result;
}
