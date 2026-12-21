import type { realtimeLimits } from './operations.ts';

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
  operation: 'realtime_transcript';
  alias: string;
  targetRef: string;
  directions: typeof directions;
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
