import { pcm, realtimeLimits } from './operations.ts';

export const directions = ['input', 'output', 'both'] as const;
export type Transcription = (typeof directions)[number];
export type Caption = {
  type: 'caption';
  turnId: number;
  direction: 'input' | 'output';
  text: string;
} & ({ phase: 'partial'; update: 'replace' | 'append' } | { phase: 'final'; update: 'replace' });
export type CaptionControl =
  Caption | { type: 'turn_started' | 'done' | 'interrupted'; turnId: number };

export const transcriptNotice =
  '本人或双向转录会将语音交给百炼同一对话连接内的识别模型，可能额外收费。录音留存由百炼决定。仍会生成语音回复，打断也可能计费。';
export type RealtimeTarget = {
  operation: 'realtime_transcript' | 'realtime_asr';
  alias: string;
  targetRef: string;
  directions: typeof directions | readonly ['input'];
  notice: string;
};
export type TranscriptSample = {
  operation: 'realtime_transcript';
  conditions: { transcription: Transcription; mode: 'manual' | 'auto'; voice: string };
};
export type TranscriptCatalog = {
  operations: ({
    operation: 'realtime_transcript';
  } & (
    | { status: 'unconfigured' | 'unsupported' | 'disabled' }
    | {
        status: 'callable';
        alias: string;
        limits: Omit<typeof realtimeLimits, 'transcript'> & {
          directions: typeof directions;
          voices: readonly string[];
          inputRate: number;
          outputRate: number;
          maxFrameMs: number;
          minTurnMs: number;
          maxTurnMs: number;
          idleSeconds: number;
          sessionSeconds: number;
          replySeconds: number;
          inputRecognition: string;
          notice: string;
        };
      }
  ))[];
  verification: (
    | {
        operation: 'realtime_transcript';
        conditions: { transcription: Transcription };
        status: 'unverified' | 'stale';
      }
    | (TranscriptSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};

export const asrNotice =
  '录音发送至百炼实时识别，可能按音频时长收费，留存由百炼决定。提交后才可能出现临时稿。打断仅停止显示本轮，无法撤回已发送的录音或保证免单。';
export const asrLimits = {
  ...pcm,
  directions: ['input'],
  modes: realtimeLimits.modes,
  interrupt: 'local',
  inputRate: 16000,
  maxFrameMs: 1000,
  minTurnMs: 100,
  maxAudioSeconds: 60,
  idleSeconds: 90,
  sessionSeconds: 600,
  notice: asrNotice,
} as const;
export type AsrSample = {
  operation: 'realtime_asr';
  conditions: { mode: 'manual' | 'auto' };
};
export type AsrCatalog = {
  operations: ({
    operation: 'realtime_asr';
  } & (
    | { status: 'unconfigured' | 'unsupported' | 'disabled' }
    | { status: 'callable'; alias: string; limits: typeof asrLimits & { replySeconds: number } }
  ))[];
  verification: (AsrSample &
    (
      | { status: 'unverified' | 'stale' }
      | ({ checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
    ))[];
};
