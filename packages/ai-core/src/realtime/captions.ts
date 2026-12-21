import type { Caption, Transcription } from '../../../contracts/realtime.ts';
import { requireThat } from '../providers/request.ts';
import { readTokenUsage } from '../text/index.ts';

type Turn = {
  id: number;
  input?: string;
  response?: string;
  output?: string;
  cancelled?: boolean;
  ended?: boolean;
  audio?: boolean;
  inputFinal?: boolean;
  outputFinal?: boolean;
  events: Set<string>;
};

function id(value: unknown): string {
  requireThat(typeof value === 'string' && value.trim() && value.length <= 256, '缺少事件标识');
  return value;
}

// 同时最多一条无关联号的 commit 或 create 在等待确认。打断后等旧确认/终态再放行。
export class OmniCaptions {
  private turn?: Turn;
  private items = new Set<string>();
  private responses = new Set<string>();

  constructor(
    private readonly selected: Transcription,
    private readonly io: {
      upstream: (message: unknown) => void;
      caption: (event: Caption) => void;
      play: (data: string) => void;
      settled: (usage: Record<string, number>) => void;
      end: (interrupted: boolean) => void;
    },
  ) {}

  commit(turnId: number) {
    requireThat(!this.turn, '仍有未决轮次');
    this.turn = { id: turnId, events: new Set() };
    this.io.upstream({ type: 'input_audio_buffer.commit' });
  }

  interrupt() {
    const t = this.turn;
    requireThat(t, '没有可打断的轮次');
    if (t.ended) {
      this.turn = undefined;
      return false;
    }
    t.cancelled = true;
    if (t.response) this.io.upstream({ type: 'response.cancel' });
    return true;
  }

  private end(interrupted: boolean) {
    this.turn = undefined;
    this.io.end(interrupted);
  }

  receive(msg: any) {
    const type = msg?.type;
    requireThat(typeof type === 'string' && type && type !== 'error', '实时模型响应异常');
    const t = this.turn;
    if (!t) return;
    if (type === 'input_audio_buffer.committed') {
      const input = id(msg.item_id);
      if (this.items.has(input)) return;
      requireThat(!msg.error && !t.input, '提交确认异常');
      this.items.add(input);
      t.input = input;
      if (t.cancelled) return this.end(true);
      this.io.upstream({ type: 'response.create' });
      return;
    }
    if (type === 'response.created') {
      const response = id(msg.response?.id);
      if (this.responses.has(response)) return;
      requireThat(!msg.error && !msg.response.error && t.input && !t.response, '未请求的回复');
      this.responses.add(response);
      t.response = response;
      if (t.cancelled) this.io.upstream({ type: 'response.cancel' });
      return;
    }
    if (type === 'response.done') {
      if (id(msg.response?.id) !== t.response || t.ended) return;
      if (t.cancelled || msg.response.status === 'cancelled') return this.end(true);
      requireThat(
        !msg.error &&
          !msg.response.error &&
          !msg.response.status_details?.error &&
          msg.response.status === 'completed',
        '回复未完成',
      );
      this.io.settled(readTokenUsage(msg.response));
      t.ended = true;
      requireThat(t.audio, '缺少回复音频');
    } else if (t.cancelled) return;
    else if (type.startsWith('conversation.item.input_audio_transcription.')) {
      if (this.selected === 'output' || id(msg.item_id) !== t.input || t.inputFinal) return;
      const final = type === 'conversation.item.input_audio_transcription.completed';
      requireThat(
        !msg.error && (final || type === 'conversation.item.input_audio_transcription.delta'),
        '输入识别失败',
      );
      if (final) {
        requireThat(typeof msg.transcript === 'string' && msg.transcript.trim(), '输入终稿为空');
        t.inputFinal = true;
        this.io.caption({
          type: 'caption',
          turnId: t.id,
          direction: 'input',
          phase: 'final',
          update: 'replace',
          text: msg.transcript,
        });
      } else if (this.fresh(t, msg)) {
        requireThat(typeof msg.text === 'string' && typeof msg.stash === 'string', '输入转录异常');
        this.io.caption({
          type: 'caption',
          turnId: t.id,
          direction: 'input',
          phase: 'partial',
          update: 'replace',
          text: msg.text + msg.stash,
        });
      }
    } else if (
      [
        'response.audio.delta',
        'response.audio_transcript.delta',
        'response.audio_transcript.done',
        'response.output_item.added',
      ].includes(type)
    ) {
      if (id(msg.response_id) !== t.response) return;
      requireThat(!msg.error, '回复异常');
      const item = id(type === 'response.output_item.added' ? msg.item?.id : msg.item_id);
      if (!t.output) {
        requireThat(!this.items.has(item), '输出不属于本轮');
        this.items.add(item);
        t.output = item;
      }
      requireThat(t.output === item, '回复条目不匹配');
      if (type === 'response.output_item.added') return;
      if (type === 'response.audio.delta') {
        if (!t.ended && this.fresh(t, msg)) {
          this.io.play(msg.delta);
          t.audio = true;
        }
      } else if (this.selected !== 'input' && !t.outputFinal) {
        if (type.endsWith('.done')) {
          requireThat(typeof msg.transcript === 'string' && msg.transcript.trim(), '回复终稿为空');
          t.outputFinal = true;
          this.io.caption({
            type: 'caption',
            turnId: t.id,
            direction: 'output',
            phase: 'final',
            update: 'replace',
            text: msg.transcript,
          });
        } else if (this.fresh(t, msg)) {
          requireThat(typeof msg.delta === 'string', '回复转录异常');
          this.io.caption({
            type: 'caption',
            turnId: t.id,
            direction: 'output',
            phase: 'partial',
            update: 'append',
            text: msg.delta,
          });
        }
      }
    }
    if (
      t.ended &&
      (t.inputFinal || this.selected === 'output') &&
      (t.outputFinal || this.selected === 'input')
    )
      this.end(false);
  }

  private fresh(t: Turn, msg: any) {
    const event = id(msg.event_id);
    if (t.events.has(event)) return false;
    t.events.add(event);
    return true;
  }
}
