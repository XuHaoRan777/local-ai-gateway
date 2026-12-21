import { asrEvent, readTokenUsage, requireThat } from '@gateway/ai-core';
import { asrLimits } from '@gateway/contracts/realtime.ts';
import type { Units } from '@gateway/contracts/billing.ts';
import { reportedTokens } from '../billing/billing.ts';
import { sessionTokens } from './turns.ts';
import { VoiceActivity } from './voice-activity.ts';

const frameBytes = asrLimits.inputRate * 2;
const capacity = frameBytes * asrLimits.maxAudioSeconds;
const minBytes = (frameBytes * asrLimits.minTurnMs) / 1000;
type Turn = {
  turnId: number;
  interrupted?: boolean;
  deadline: number;
  deferredId?: boolean;
  anonymousItem?: boolean;
  id?: string;
};

type Transport = {
  notify: (message: unknown) => void;
  beforeTurn?: () => void;
  submit: (audio: Buffer, sent: () => void) => void;
  finish: () => void;
  complete: () => void;
  reset: (ms: number) => void;
};

// 未提交录音只在本机。带标识的确认允许交错回稿，无标识的确认等该轮结束再上送下一轮。
export class AsrTurns {
  private input?: { turnId: number; start: number };
  private detector?: VoiceActivity;
  private turnId = 0;
  private audio = Buffer.alloc(capacity);
  private offset = 0;
  private pending = new Set<Turn>();
  private queue: { turn: Turn; audio: Buffer }[] = [];
  private awaiting?: Turn;
  private sent = false;
  private items = new Map<string, Turn>();
  private closing = false;
  private finishing = false;
  private seen = new Set<string>();
  units?: Units;
  completed = false;

  constructor(
    private readonly auto: boolean,
    private readonly timeout: number,
    private readonly io: Transport,
  ) {}

  get waitingForReply() {
    return this.pending.size > 0 || this.finishing;
  }

  dispose() {
    this.detector = undefined;
    this.audio = Buffer.alloc(0);
    this.queue = [];
    this.pending.clear();
    this.items.clear();
    this.seen.clear();
  }

  private reset() {
    const first = this.pending.values().next().value;
    this.io.reset(
      first
        ? Math.max(1, first.deadline - Date.now())
        : this.finishing
          ? this.timeout
          : asrLimits.idleSeconds * 1000,
    );
  }
  private start() {
    this.io.beforeTurn?.();
    requireThat(!this.input, '已经开始发言');
    requireThat(capacity - this.offset >= minBytes, '本次识别音频已达上限', 400, 'AUDIO_LIMIT');
    this.input = { turnId: ++this.turnId, start: this.offset };
    this.io.notify({ type: 'turn_started', turnId: this.turnId });
    if (this.auto) this.io.notify({ type: 'speech_started' });
  }
  private append(data: Buffer) {
    requireThat(this.input, '请先开始发言');
    requireThat(this.offset + data.length <= capacity, '累计音频超过 60 秒', 400, 'AUDIO_LIMIT');
    this.offset += data.copy(this.audio, this.offset);
  }
  private commit() {
    requireThat(this.input, '没有正在录制的轮次');
    const { turnId, start } = this.input;
    requireThat(this.offset > start, '不能提交空录音');
    requireThat(this.offset - start >= minBytes, '录音不足 0.1 秒');
    this.input = undefined;
    const turn = { turnId, deadline: Date.now() + this.timeout };
    this.pending.add(turn);
    this.queue.push({ turn, audio: this.audio.subarray(start, this.offset) });
    if (this.auto) this.io.notify({ type: 'speech_stopped' });
    this.pump();
  }

  private pump() {
    if (!this.awaiting && this.queue.length) {
      const next = this.queue.shift()!;
      this.awaiting = next.turn;
      this.sent = false;
      this.io.submit(next.audio, () => {
        this.sent = true;
      });
    }
    if (this.closing && !this.pending.size && !this.finishing) {
      this.finishing = true;
      this.io.finish();
    }
    this.reset();
  }

  control(type: string) {
    requireThat(!this.closing, '会话正在结束');
    if (type === 'close') {
      this.closing = true;
      this.input = undefined;
      this.detector = undefined;
      return this.pump();
    }
    if (type === 'interrupt') {
      for (const turn of this.pending) {
        if (turn.interrupted) continue;
        turn.interrupted = true;
        this.io.notify({ type: 'interrupted', turnId: turn.turnId });
        break;
      }
      return;
    }
    if (type === 'start') {
      requireThat(!this.detector && !this.input, '已经开始收音');
      if (this.auto) {
        this.detector = new VoiceActivity(asrLimits.inputRate, {
          start: () => this.start(),
          audio: (data) => this.append(data),
          commit: () => this.commit(),
        });
      } else this.start();
    } else {
      requireThat(type === 'commit', '未知控制事件');
      if (!this.auto) return this.commit();
      requireThat(this.detector, '尚未开始收音');
      this.detector.finish();
      this.detector = undefined;
      this.io.notify({
        type: 'capture_stopped',
        waiting: [...this.pending].some((t) => !t.interrupted),
      });
    }
    this.reset();
  }

  pcm(data: Buffer) {
    requireThat(!this.closing, '会话正在结束');
    requireThat(data.length, '音频帧为空');
    requireThat(data.length % 2 === 0, 'PCM 音频须按双字节对齐');
    requireThat(data.length <= frameBytes, '音频帧超过 1 秒');
    if (this.auto) {
      requireThat(this.detector, '尚未开始收音');
      this.detector.feed(data);
    } else this.append(data);
    this.reset();
  }

  receive(msg: any) {
    const created = msg?.type === 'conversation.item.created';
    const id = created ? msg.item?.id : msg?.item_id;
    let known = this.items.get(id);
    if (known && !this.pending.has(known) && msg.type !== 'error') return;
    if (msg?.event_id !== undefined) {
      requireThat(
        typeof msg.event_id === 'string' && msg.event_id.length > 0 && msg.event_id.length <= 256,
        '百炼识别事件标识无效',
        502,
        'ASR_EVENT',
      );
      if (this.seen.has(msg.event_id)) return;
      requireThat(this.seen.size < 16384, '识别事件过多');
      this.seen.add(msg.event_id);
    }
    // 无标识的提交确认不放行下一次上送。只允许这一轮认领一个后续标识，
    // 直到终态再取排队音频。已知标识始终回到原轮，打断或迟到也不改绑。
    const waiting = this.awaiting;
    let serialResult = false;
    if (
      !known && waiting?.deferredId && !waiting.id &&
      [
        'conversation.item.input_audio_transcription.text',
        'conversation.item.input_audio_transcription.completed',
        'conversation.item.input_audio_transcription.failed',
      ].includes(msg.type)
    ) {
      if (typeof id === 'string' && id.trim() && id.length <= 256) {
        waiting.id = id;
        this.items.set(id, waiting);
        known = waiting;
      } else if (
        (id === undefined || id === null || id === '') &&
        waiting.anonymousItem && this.pending.size === this.queue.length + 1
      ) {
        // Manual 可能整轮不带 item_id。必须有确认和创建两道边界，
        // 且上游仅这一轮未终结。排队的还没发送，重复事件已按 event_id 拦截。
        requireThat(msg.event_id !== undefined, '百炼无标识识别结果缺少事件标识', 502, 'ASR_EVENT');
        serialResult = true;
        known = waiting;
      }
    }
    // 只在匹配的终态取一次用量，终稿异常也保留已知数字，不能用秒数推算。
    if (
      (msg.type === 'error' && (!known || this.pending.has(known))) ||
      (known &&
        [
          'conversation.item.input_audio_transcription.completed',
          'conversation.item.input_audio_transcription.failed',
        ].includes(msg.type))
    ) {
      const units = reportedTokens(readTokenUsage(msg));
      if (Object.keys(units).length || (msg.type.endsWith('.completed') && !known?.interrupted))
        this.units = sessionTokens(this.units, units);
    }
    const event = asrEvent(msg, serialResult);
    if (event.type === 'finished') {
      requireThat(this.finishing, '百炼提前结束了识别会话', 502, 'ASR_EVENT');
      return this.io.complete();
    }
    if (event.type === 'created') {
      // 创建通知可能不带标识，或先于提交确认。它本身不放行字幕、用量或下一轮。
      if (known) return;
      requireThat(waiting && this.sent, '百炼创建的识别项与本轮不匹配', 502, 'ASR_EVENT');
      if (id === undefined || id === null || id === '') {
        waiting.anonymousItem = true;
        return;
      }
      requireThat(
        typeof id === 'string' && id.trim() && id.length <= 256,
        '百炼创建的识别项标识无效',
        502,
        'ASR_EVENT',
      );
      requireThat(!waiting.id || waiting.id === id, '百炼创建的识别项与本轮不匹配', 502, 'ASR_EVENT');
      waiting.id = id;
      if (waiting.deferredId) this.items.set(id, waiting);
      return;
    }
    if (event.type === 'committed') {
      if (known) return;
      requireThat(waiting && this.sent, '百炼提交确认与当前轮次不匹配', 502, 'ASR_EVENT');
      if (event.id === undefined) {
        waiting.deferredId = true;
        if (waiting.id) this.items.set(waiting.id, waiting);
        return;
      }
      requireThat(!waiting.id || waiting.id === event.id, '百炼提交确认与当前轮次不匹配', 502, 'ASR_EVENT');
      this.items.set(event.id, waiting);
      this.awaiting = undefined;
      return this.pump();
    }
    if (event.type === 'failure')
      requireThat(
        msg.type !== 'error' && known?.interrupted,
        msg.type === 'error' ? '百炼拒绝了识别请求' : '百炼未能识别本轮录音',
        502,
        'ASR_EVENT',
      );
    const stage = event.type === 'partial' ? '临时稿' : '终稿';
    requireThat(
      known,
      this.awaiting && !this.awaiting.deferredId
        ? '百炼在提交确认前返回了' + stage
        : '百炼' + stage + '与已提交的轮次不匹配',
      502,
      'ASR_EVENT',
    );
    if (!known.interrupted && event.type !== 'failure') {
      this.io.notify({
        type: 'caption',
        direction: 'input',
        turnId: known.turnId,
        phase: event.type,
        text: event.text,
        update: 'replace',
      });
    }
    if (event.type === 'partial') return;
    this.pending.delete(known);
    if (this.awaiting === known) this.awaiting = undefined;
    if (!known.interrupted) {
      this.completed = true;
      this.io.notify({ type: 'done', turnId: known.turnId });
    }
    this.pump();
  }
}
