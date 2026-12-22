import type { CaptionControl, Transcription } from '../contracts/realtime.ts';
import type { z } from 'zod';
import type { apiInputs, Job } from '../contracts/index.ts';
import type { ToolCall } from '../contracts/tools.ts';
import type { Totals, MetricTotals } from '../contracts/billing.ts';
import type { CallDiagnostic } from '../contracts/diagnostic.ts';
import type { CapabilityCatalog } from '../contracts/operations.ts';
import type { VoiceEntry } from '../contracts/voices.ts';

export type {
  CapabilityCatalog,
  ImagesCatalog,
  ImageOperation,
  ConversationCatalog,
  ConversationOperation,
  MultimodalCatalog,
  MultimodalOperation,
  Operation,
  OperationEntry,
  VerificationCatalog,
  VerificationEntry,
} from '../contracts/operations.ts';
export type { VoiceEntry, CallDiagnostic };
export type {
  VoiceDesign, VoiceDesignInput, VoiceDesignCreated, VoiceDesignSpeech, VoiceDesignCatalog, VoiceDesignDetail,
  VoiceDesignTarget,
} from '../contracts/voice-designs.ts';
export type { ProjectLimitCode } from '../contracts/projects.ts';
export type { PurposeCatalog, PurposeEntry, Purpose, BasePurpose, SpecialPurpose, ProjectMode } from '../contracts/purposes.ts';
export type {
  TranscriptionJob, TranscriptionJobSummary, TranscriptionJobSample, TranscriptionJobsCatalog,
  TranscriptionCatalog, TranscriptionOptions, TranscriptionSample, TranscriptionSpan,
  AppliedTranscription, DetailedLimits, DetailedTranscription,
} from '../contracts/transcription.ts';
export type {
  AlignmentCatalog, AlignmentSample, AlignedSpeech, SpeechCatalog, SpeechSample, AudioMetadata, AudioFormat,
} from '../contracts/speech.ts';
export type {
  DetectionCatalog, DetectionOperation, DetectionSample, DetectionInput, DetectionResult,
  DetectionFrame, PixelBox, Keypoint,
} from '../contracts/detection.ts';
export type { ResponseFormat, ObjectSchema, OutputSchema } from '../contracts/structured.ts';
export type DefaultCatalog = Omit<CapabilityCatalog, 'operations'>;
export type UsageMetrics = MetricTotals & { month: string };
export type Usage = Totals & { month: string };
export type Options = { signal?: AbortSignal };
export type CallOptions = Options & { verify?: boolean };
export type EventOptions = CallOptions & { errorDetails?: boolean };
export type ImageOptions = CallOptions & { idempotencyKey?: string };
export type ResponseInfo = {
  status: number;
  contentType: string;
  xRequestId?: string;
  originalRequestId?: string;
  diagnostic?: CallDiagnostic;
};
export type Result<T> = ResponseInfo & { data: T };

export type { ToolCall };
type ToolBody = z.input<typeof apiInputs.tools>;
type ToolMessage = ToolBody['messages'][number];
type NoTools = { tools?: never; tool_choice?: never };
type NoCalls = {
  functions?: never;
  tool_calls?: never;
  tool_call_id?: never;
  function_call?: never;
};
type ToolTurn = NoTools &
  (
    | (Extract<ToolMessage, { tool_calls: ToolCall[] }> & Omit<NoCalls, 'tool_calls'>)
    | (Extract<ToolMessage, { role: 'tool' }> & Omit<NoCalls, 'tool_call_id'>)
    | (Exclude<ToolMessage, { tool_calls: ToolCall[] } | { role: 'tool' }> & NoCalls)
  );
export type ChatToolsInput = Omit<ToolBody, 'messages'> & NoCalls & { messages: ToolTurn[] };
export type ToolDefinition = ChatToolsInput['tools'][number];
export type ToolChoice = NonNullable<ChatToolsInput['tool_choice']>;
export type ChatToolsResult = Omit<ChatResult, 'choices'> & {
  choices: ({
    index: 0;
  } & (
    | { finish_reason: 'stop'; message: { role: 'assistant'; content: string } }
    | {
        finish_reason: 'tool_calls';
        message: { role: 'assistant'; content: string | null; tool_calls: ToolCall[] };
      }
  ))[];
};
type Plain = z.input<typeof apiInputs.text>;
export type ChatInput = Omit<Plain, 'messages'> &
  NoCalls & {
    messages: (Plain['messages'][number] & NoCalls & NoTools)[];
    stream?: false;
    tools?: never;
    tool_choice?: never;
  };
export type ChatStreamInput = Omit<ChatInput, 'messages' | 'stream' | 'response_format'> & {
  messages: ((
    | { role: 'system' | 'assistant' | 'user'; content: string }
    | { role: 'user'; content: { type: 'text'; text: string }[] }
  ) &
    NoCalls &
    NoTools)[];
  stream?: never;
  response_format?: { type: 'text' };
};
export type ChatStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; finish_reason: 'stop' | 'length'; usage: ChatResult['usage'] };
export type ChatResult = {
  id: string;
  model: string;
  created: number;
  object: 'chat.completion';
  choices: {
    index: number;
    message: { role: 'assistant'; content: string };
    finish_reason: 'stop' | 'length';
  }[];
  usage: Partial<Record<'prompt_tokens' | 'completion_tokens' | 'total_tokens', number>>;
};
export type { ImageReport, ImageOutput } from '../contracts/image-output.ts';
export type ImageOutputJob = ImageJob & import('../contracts/image-output.ts').OutputJob;
type ImageFields = Omit<z.input<typeof apiInputs.image>, 'operation' | 'referenceAssetIds'>;
export type GenerateInput = Omit<ImageFields, 'output'> & {
  output?: NonNullable<ImageFields['output']> & { preserveSize?: never; preserveAlpha?: never }; operation?: 'generate'; referenceAssetIds?: [] };
export type EditInput = ImageFields & { operation?: 'edit'; referenceAssetIds: string[] };
export type ImageJob = Job & {
  status: 'queued' | 'submitting' | 'running' | 'succeeded' | 'failed' | 'needs_review';
  params: { operation: 'generate' | 'edit'; count: number };
};
type SynthesisBody = z.input<typeof apiInputs.speech>;
type ControlChoice = { emotion?: never } | { instructions?: never };
export type SpeechAlignedInput = z.input<typeof apiInputs.speechAligned> & { format: 'wav' | 'pcm' } & ControlChoice;
export type SpeechInput = Omit<SynthesisBody,'format'> & { alignment?: never } & (
  | { format?: 'mp3' | 'wav' }
  | { format: 'pcm'; sampleRate: number }
) & ControlChoice;
export type StreamInput = SpeechInput & { format?: 'mp3' | 'pcm' };
export type { Caption, CaptionControl, Transcription, TranscriptCatalog } from '../contracts/realtime.ts';
export type { AsrCatalog } from '../contracts/realtime.ts';
export type AsrInput = Pick<LiveInput, 'mode'>;
export type AsrSession = Omit<LiveSession, 'outputRate' | 'path' | 'inputRate'> & {
  readonly path: '/v1/realtime/transcription';
  readonly inputRate: 16000;
};
export type AsrEvent =
  | Exclude<TranscriptEvent, { type: 'audio' | 'ready' | 'caption' }>
  | { type: 'ready'; inputRate: 16000 }
  | (Extract<CaptionControl, { type: 'caption' }> & { direction: 'input'; update: 'replace' });
export type LiveInput = Omit<z.input<typeof apiInputs.realtime>, 'transcription'>;
export type TranscriptInput = LiveInput & { transcription: Transcription };
export type TranscriptSession = LiveSession & { readonly transcription: Transcription };
export type TranscriptEvent =
  | Exclude<LiveEvent, { type: 'ready' | 'transcript' | 'done' | 'interrupted' | 'speech_started' | 'speech_stopped' }>
  | { type: 'ready'; inputRate: number; outputRate: number; transcription: Transcription }
  | { type: 'speech_started' | 'speech_stopped' }
  | CaptionControl;
export type LiveSession = Readonly<{
  ticket: string;
  path: '/v1/realtime';
  format: 'pcm_s16le';
  channels: 1;
  expiresIn: 30;
  inputRate: number;
  outputRate: number;
}>;
export type LiveEvent =
  | { type: 'ready'; inputRate: number; outputRate: number }
  | { type: 'audio'; data: Uint8Array }
  | { type: 'transcript'; data: string }
  | { type: 'speech_started' | 'speech_stopped' | 'done' | 'interrupted' }
  | { type: 'capture_stopped'; waiting: boolean };
export type Send = (frame: 'start' | 'commit' | 'interrupt' | 'close' | Uint8Array) => void;
