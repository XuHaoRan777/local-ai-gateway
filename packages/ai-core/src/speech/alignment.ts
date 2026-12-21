import type { AlignedSpeech } from '../../../contracts/speech.ts';
import { requireThat } from '../providers/request.ts';

type Word = {
  text: string;
  begin_index: number;
  end_index: number;
  begin_time: number;
  end_time: number;
};

function valid(ok: unknown, message: string): asserts ok {
  requireThat(ok, message, 502, 'FORMAT');
}

// 文本位置属于当前句。时间使用厂商返回的毫秒值，不用句子长度或音频包大小推算。
export class SpeechTimeline {
  private next = 0;
  private current?: Word[];
  private previousBytes = 0;
  private invalidAudio = false;
  private characters: AlignedSpeech['alignment']['characters'] = [];
  private size = 2;
  private encoder = new TextEncoder();

  constructor(private readonly sampleBytes: () => number) {}

  observe(output: { type?: unknown; sentence?: unknown; finish_reason?: unknown }, audio: boolean) {
    if (output.finish_reason === 'stop') {
      valid(!output.type && !output.sentence && !audio, '合成终态与句子事件冲突');
      return;
    }
    const { type } = output;
    valid((type === 'sentence-synthesis') === audio, '合成音频块缺失或事件类型冲突');
    const sentence = output.sentence as { index?: unknown; words?: unknown } | undefined;
    valid(
      sentence?.index === this.next && Array.isArray(sentence.words),
      '合成句子编号或字级列表异常',
    );
    if (type === 'sentence-begin') {
      valid(!this.current, '合成句子重复开始');
      this.current = [];
    } else valid(type === 'sentence-synthesis' || type === 'sentence-end', '合成句子事件异常');
    valid(this.current, '缺少句子开始事件');

    // 同一句的前缀可以在多个事件中重现。位置、文本和时间必须全部一致。
    for (const [i, word] of (sentence.words as Word[]).entries()) {
      valid(word && typeof word.text === 'string' && word.text.trim(), '字级文本缺失');
      const {
        text,
        begin_time: startMs,
        end_time: endMs,
        begin_index: begin,
        end_index: end,
      } = word;
      valid(
        Number.isSafeInteger(begin) && begin >= 0 && Number.isSafeInteger(end) && end > begin,
        '字级文本位置异常',
      );
      valid(
        Number.isSafeInteger(startMs) &&
          startMs >= 0 &&
          Number.isSafeInteger(endMs) &&
          endMs > startMs,
        '字级时间区间无效',
      );
      const previous = this.current[i];
      if (previous) {
        valid(
          previous.text === text &&
            previous.begin_time === startMs &&
            previous.end_time === endMs &&
            previous.begin_index === begin &&
            previous.end_index === end,
          '重复的字级事件冲突',
        );
        continue;
      }
      valid(begin >= (this.current.at(-1)?.end_index ?? 0), '字级文本位置倒序或重叠');
      valid(startMs >= (this.characters.at(-1)?.endMs ?? 0), '字级时间倒序或重叠');
      const item = { text, startMs, endMs };
      this.size +=
        this.encoder.encode(JSON.stringify(item)).length + Number(this.characters.length > 0);
      requireThat(this.size <= 4 * 1024 * 1024, '字级时间轴过大', 502, 'LIMIT');
      this.characters.push(item);
      this.current.push(word);
    }
    if (type === 'sentence-end') {
      const bytes = this.sampleBytes();
      this.invalidAudio ||= bytes <= this.previousBytes || bytes % 2 !== 0;
      this.previousBytes = bytes;
      valid(
        this.current.length && sentence.words.length === this.current.length,
        '句子缺少完整字级时间轴',
      );
      this.current = undefined;
      this.next++;
    }
  }

  finish(durationMs: number): AlignedSpeech['alignment'] {
    requireThat(!this.current, '合成句子未结束', 502, 'INCOMPLETE');
    valid(!this.invalidAudio, '句子缺少完整音频样本');
    valid(this.characters.length, '缺少字级时间轴');
    valid(this.characters.at(-1)!.endMs <= durationMs, '字级时间超出成品时长');
    return { source: 'provider', granularity: 'character', characters: this.characters };
  }
}
