import type { ImageOutput, outputLimits } from './image-output.ts';
import type { Cap } from './index.ts';
import type { ResponseFormat } from './structured.ts';
import type { Entry, speechCapabilities } from './catalog.ts';

export const chatLimits = {
  maxMessages: 64,
  maxMessageLength: 48000,
  maxTotalLength: 96000,
  maxOutputTokens: 16384,
  contextTokens: null as number | null,
};

export const uploadBytes = 12 * 1024 * 1024;
export const editLimits = {
  formats: ['png', 'jpeg', 'webp'],
  maxBytes: uploadBytes,
  maxPixels: 32000000,
  maxTotalBytes: 24 * 1024 * 1024,
};
export const transcriptionLimits = { formats: ['mp3', 'wav'] as const, maxBytes: uploadBytes };
export const pcm = { format: 'pcm_s16le', channels: 1 } as const;
export const realtimeLimits = {
  ...pcm,
  modes: ['manual', 'auto'],
  interrupt: true,
  transcript: 'output',
} as const;

export const volume = { min: 0, max: 100 };
export const pitch = { min: 0.5, max: 2 };
export const maxInstructionsLength = 4096;

// null 是省略 format 的独立分支。现有型号未确认额外的采样率禁配。
export function speechLimits(caps: ReturnType<typeof speechCapabilities>, stream: boolean) {
  const explicit = caps.formats.filter((format) => !stream || format === 'mp3');
  const available = (!stream || caps.streaming) && explicit.length > 0;
  return {
    formats: available
      ? [null, ...explicit].map((format) => ({ format, sampleRates: caps.sampleRates }))
      : [],
    ...(caps.volume ? { volume } : {}),
    ...(caps.pitch ? { pitch } : {}),
    ...(caps.instructions ? { maxInstructionsLength } : {}),
  };
}

type Limits = {
  chat: typeof chatLimits;
  image_generate: undefined;
  image_edit: typeof editLimits;
  speech: ReturnType<typeof speechLimits>;
  speech_stream: ReturnType<typeof speechLimits>;
  transcription: typeof transcriptionLimits;
  realtime: typeof realtimeLimits;
};
export type Operation = keyof Limits | 'vision';
export const visionLimits = { ...editLimits, maxImages: 4 };
type TextFormat = ResponseFormat['type'];
type TextFormats = { responseFormats: TextFormat[] };
type MultimodalLimits = Limits & {
  chat: typeof chatLimits & TextFormats;
  vision: typeof chatLimits & typeof visionLimits & TextFormats;
};
export type OperationEntry = EntryFor<Limits>;
export type MultimodalOperation = EntryFor<MultimodalLimits>;
export const streamLimits = {
  ...chatLimits, responseFormats: ['text'], images: false, tools: false,
} as const;
export const toolLimits = {
  ...chatLimits, maxTools: 16, maxToolCalls: 16, maxToolBytes: 65536, maxCallIdLength: 128,
  choices: ['auto', 'none', 'required', 'function'], textWithCalls: true,
  responseFormats: ['text'], images: false, stream: false,
} as const;
type ConversationLimits = MultimodalLimits & {
  chat_stream: typeof streamLimits;
  chat_tools: typeof toolLimits;
};
export type ConversationOperation = EntryFor<ConversationLimits>;
type EntryFor<L> = {
  operation: Operation | keyof L;
  adapted: boolean;
} & (
  | {
      status: 'unconfigured' | 'disabled' | 'unsupported';
      providerSupport: null;
      alias?: never;
      limits?: never;
    }
  | ({ alias: string; providerSupport: boolean | null } & (
      | { status: 'unsupported'; limits?: never }
      | ({ status: 'callable' } & {
          [K in keyof L]: { operation: K } & (L[K] extends undefined
            ? { limits?: never }
            : { limits: L[K] });
        }[keyof L])
    ))
);
export type CapabilityCatalog = {
  catalog: Omit<Entry, 'voiceLabels'>[];
  models: Cap[];
  operations: OperationEntry[];
};

type AudioFormat = 'mp3' | 'wav';
type SpeechGroup = { format: AudioFormat | null };
type Conditions = {
  chat: Record<string, never>;
  image_generate: { count: number; referenceCount: number };
  image_edit: { count: number; referenceCount: number };
  speech: SpeechGroup & { voice: string; sampleRate: number | null };
  speech_stream: { format: 'mp3' | null; voice: string; sampleRate: number | null };
  transcription: { format: AudioFormat };
  realtime: { mode: 'manual' | 'auto'; voice: string };
};
export type VerificationSample = {
  [K in keyof Conditions]: { operation: K; conditions: Conditions[K] };
}[keyof Conditions];
export type VerificationEntry =
  | ({
      status: 'stale' | 'unverified';
    } & (
      | { operation: 'chat'; conditions: Record<string, never> }
      | { operation: 'speech'; conditions: SpeechGroup }
      | { operation: 'speech_stream'; conditions: { format: 'mp3' | null } }
      | { operation: 'transcription'; conditions: Conditions['transcription'] }
      | {
          operation: 'image_generate' | 'image_edit' | 'realtime';
          conditions: Record<string, never>;
        }
    ))
  | (VerificationSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
        { status: 'verified' } | { status: 'failed'; code: string }
      ));
export type TranscriptionCheck = Extract<VerificationEntry, { operation: 'transcription' }> & {
  alias: string;
  targetRef: string;
};
export type VerificationCatalog = CapabilityCatalog & { verification: VerificationEntry[] };

export type TextSample =
  | { operation: 'chat'; conditions: { format: TextFormat } }
  | { operation: 'vision'; conditions: { format: TextFormat; imageCount: number } };
type TextVerification =
  | { operation: 'chat' | 'vision'; conditions: { format: TextFormat }; status: 'stale' | 'unverified' }
  | (TextSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
        { status: 'verified' } | { status: 'failed'; code: string }
      ));
export type MultimodalCatalog = Omit<CapabilityCatalog, 'operations'> & {
  operations: MultimodalOperation[];
  verification: (TextVerification | Exclude<VerificationEntry, { operation: 'chat' }>)[];
};
export type ConversationSample = { operation: 'chat_stream' | 'chat_tools'; conditions: Record<string, never> };
export type ConversationCatalog = Omit<CapabilityCatalog, 'operations'> & {
  operations: ConversationOperation[];
  verification: (
    | MultimodalCatalog['verification'][number]
    | (ConversationSample &
        (
          | { status: 'unverified' | 'stale' }
          | ({ checkedAt: string; source: 'mock' | 'upstream' } & (
              { status: 'verified' } | { status: 'failed'; code: string }
            ))
        ))
  )[];
};

type OutputLimits = { output: ReturnType<typeof outputLimits> };
export type ImageOperation = EntryFor<Omit<ConversationLimits, 'image_generate' | 'image_edit'> & {
  image_generate: OutputLimits;
  image_edit: typeof editLimits & OutputLimits;
}>;
export type OutputSample = {
  operation: 'image_generate' | 'image_edit';
  conditions: { output: ImageOutput; count: number; referenceCount: number };
};
export type ImagesCatalog = Omit<ConversationCatalog, 'operations' | 'verification'> & {
  operations: ImageOperation[];
  verification: (
    | ConversationCatalog['verification'][number]
    | { operation: OutputSample['operation']; conditions: { output: null }; status: 'unverified' | 'stale' }
    | (OutputSample & { checkedAt: string; source: 'mock' | 'upstream' } &
        ({ status: 'verified' } | { status: 'failed'; code: string }))
  )[];
};
