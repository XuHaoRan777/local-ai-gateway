import type { Transcription } from '@gateway/contracts/realtime.ts';
import { OmniCaptions, events, type LivePlan, type LiveEvent, requireThat } from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import { reportedTokens } from '../billing/billing.ts';
import { VoiceActivity } from './voice-activity.ts';

// Missing counters must not be paired across different completed turns.
export function sessionTokens(previous: Units | undefined, turn: Units): Units {
  const next = { ...turn };
  if (next.total == null && next.input != null && next.output != null)
    next.total = next.input + next.output;
  if (!previous) return next;
  const combined: Units = {};
  for (const key of ['input', 'output', 'total'] as const) {
    if (previous[key] != null && next[key] != null) combined[key] = previous[key] + next[key];
  }
  return combined;
}

type Transport = {
  upstream: (msg: unknown) => void;
  inputBytes?: (bytes: number) => void;
  beforeTurn?: () => void;
  automaticEnd?: () => void;
  notify: (msg: unknown) => void;
  play: (data: string) => void;
  reset: (ms?: number) => void;
};

export class LiveTurns {
  private state: 'ready' | 'record' | 'reply' = 'ready';
  private turnId = 0;
  readonly captions?: OmniCaptions;
  private bytes = 0;
  private played = false;
  private answered = false;

  get waitingForReply() {
    return this.state === 'reply';
  }

  get completedAudio() {
    return this.answered;
  }
  private detector?: VoiceActivity;
  private draining = false;
  private buffered: Buffer[] = [];
  private activityStarted = false;
  private completed?: Units;
  private last?: Units;
  private partial: Units = {};

  constructor(
    private readonly plan: LivePlan,
    private readonly auto: boolean,
    private readonly timeout: number,
    private readonly io: Transport,
    transcription?: Transcription,
  ) {
    if (transcription)
      this.captions = new OmniCaptions(transcription, {
        upstream: io.upstream,
        caption: io.notify,
        play: (data) => {
          io.play(data);
          this.played = true;
        },
        // 原始回复结束即可结算，所选终稿未齐则仍保持等待。
        settled: (usage) => {
          this.completed = sessionTokens(this.completed, reportedTokens(usage));
        },
        end: (interrupted) =>
          this.receive(interrupted ? { type: 'interrupted' } : { type: 'done', usage: {} }),
      });
  }

  private terminal(type: 'done' | 'interrupted') {
    this.io.notify(this.captions ? { type, turnId: this.turnId } : { type });
  }

  get units() {
    return this.last ? sessionTokens(this.completed, this.last) : this.completed;
  }

  private forward(type: Parameters<typeof events>[1], data?: Buffer) {
    if (this.captions && type === 'commit') return this.captions.commit(this.turnId);
    for (const event of events(this.plan, type, data?.toString('base64'))) this.io.upstream(event);
    if (type === 'audio' && data) this.io.inputBytes?.(data.length);
  }

  private interrupt() {
    // A just-finished response may still be queued in the browser. No upstream
    // cancellation is needed once its final event has already arrived.
    if (this.state === 'ready' || (this.auto && this.state === 'record')) return;
    requireThat(this.state === 'reply', '发言尚未提交');
    if (!this.draining && this.captions) this.draining = this.captions.interrupt();
    else if (!this.draining) {
      this.forward('interrupt');
      this.activityStarted = this.plan.gem;
      this.draining = true;
    }
    this.buffered = [];
    this.endInterrupted();
  }

  private endInterrupted() {
    this.partial = {};
    this.state = 'ready';
    this.io.reset();
    this.terminal('interrupted');
  }

  private start() {
    this.io.beforeTurn?.();
    if (this.auto && this.state === 'reply') this.interrupt();
    requireThat(this.state === 'ready', '请等待本轮结束');
    this.state = 'record';
    if (this.captions) this.io.notify({ type: 'turn_started', turnId: ++this.turnId });
    this.bytes = 0;
    this.io.reset(65000);
    if (!this.draining) this.beginInput();
    if (this.auto) this.io.notify({ type: 'speech_started' });
  }

  private beginInput() {
    if (!this.activityStarted) this.forward('start');
    this.activityStarted = false;
  }

  private audio(data: Buffer) {
    requireThat(this.state === 'record', '请先开始发言');
    this.bytes += data.length;
    requireThat(this.bytes <= this.plan.inputRate * 2 * 60, '发言太长');
    if (this.draining) this.buffered.push(data);
    else this.forward('audio', data);
  }

  private commit() {
    requireThat(this.state === 'record' && this.bytes >= this.plan.inputRate * 0.2, '发言过短');
    this.state = 'reply';
    this.played = false;
    this.completed = this.units;
    this.last = undefined;
    this.partial = {};
    this.io.reset(this.timeout);
    if (this.auto) this.io.notify({ type: 'speech_stopped' });
    // Allow capture immediately after an interrupt, but never pair the previous
    // response's terminal event or counters with a newly submitted utterance.
    if (!this.draining) this.forward('commit');
  }

  control(type: string) {
    if (type === 'interrupt') return this.interrupt();
    if (type === 'start') {
      if (!this.auto) return this.start();
      requireThat(!this.detector && this.state === 'ready', '已开始收音');
      this.detector = new VoiceActivity(this.plan.inputRate, {
        start: () => this.start(),
        audio: (data) => this.audio(data),
        commit: () => this.commit(),
      });
    } else {
      requireThat(type === 'commit', '未知控制事件');
      if (!this.auto) return this.commit();
      requireThat(this.detector, '尚未开始收音');
      // 手动停止触发的尾段提交不能证明自动断句生效。
      this.detector.finish();
      this.detector = undefined;
      this.io.notify({ type: 'capture_stopped', waiting: this.state === 'reply' });
    }
  }

  pcm(data: Buffer) {
    requireThat(
      Buffer.isBuffer(data) &&
        data.length % 2 === 0 &&
        data.length > 0 &&
        data.length <= this.plan.inputRate * 2,
      '音频格式错误',
    );
    if (!this.auto) return this.audio(data);
    requireThat(this.detector, '尚未开始收音');
    this.detector.feed(data);
    if (this.state === 'reply') this.io.automaticEnd?.();
  }

  receive(event: LiveEvent) {
    if (this.draining) {
      if (event.type === 'done' || (!this.plan.gem && event.type === 'interrupted')) {
        this.draining = false;
        if (this.state !== 'ready') {
          this.beginInput();
          const pcm = Buffer.concat(this.buffered);
          this.buffered = [];
          const frameSize = this.plan.inputRate * 2;
          for (let p = 0; p < pcm.length; p += frameSize)
            this.forward('audio', pcm.subarray(p, p + frameSize));
          if (this.state === 'reply') this.forward('commit');
        }
      }
      return;
    }
    if (event.type === 'usage') {
      const tokens = reportedTokens(event.usage);
      if (this.state === 'reply') Object.assign(this.partial, tokens);
      else if (this.last) Object.assign(this.last, tokens);
      return;
    }
    if (this.state !== 'reply') return;
    if (event.type === 'interrupted') {
      this.draining = this.plan.gem;
      this.endInterrupted();
    } else if (event.type === 'done') {
      this.answered ||= this.played;
      if (!this.captions) this.last = { ...this.partial, ...reportedTokens(event.usage) };
      this.state = 'ready';
      this.io.reset();
      this.terminal('done');
    } else if (event.type === 'audio') {
      this.io.play(event.data);
      this.played = true;
    } else if (event.type === 'transcript') this.io.notify(event);
  }
}
