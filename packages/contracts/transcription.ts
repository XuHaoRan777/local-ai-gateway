import { z } from 'zod';
import type { Model } from './index.ts';
import { transcriptionLimits } from './operations.ts';

const keywordLimits = { maxCount: 32, maxLength: 64, unit: 'codePoint' } as const;
const keyword = z
  .string()
  .refine(
    (v) =>
      v.trim() &&
      !/[<>\p{Cc}\p{Cs}\u2028\u2029]/u.test(v) &&
      Array.from(v).length <= keywordLimits.maxLength,
  );
const granularities = ['segment', 'word', 'both'] as const;
const languages = ['auto', 'zh', 'en'] as const;
export const transcriptionOptions = z
  .strictObject({
    language: z.enum(languages).optional(),
    keywords: z
      .array(keyword)
      .min(1)
      .max(keywordLimits.maxCount)
      .refine((list) => new Set(list).size === list.length)
      .optional(),
    punctuation: z.boolean().optional(),
    timestamps: z.enum(granularities).optional(),
    diarization: z.literal(true).optional(),
    subtitle: z.literal('srt').optional(),
  })
  .refine(
    (v) => Object.keys(v).length > 0 && !(v.timestamps === 'word' && (v.diarization || v.subtitle)),
  );

export type TranscriptionOptions = z.infer<typeof transcriptionOptions>;
export type AppliedTranscription = {
  language: (typeof languages)[number];
  languageField: 'language' | 'languages[]' | null;
  keywordCount: number;
  keywordField: 'keywords[]' | null;
  punctuation: 'prompt' | null;
  timestamps: (typeof granularities)[number] | null;
  diarization: boolean;
  subtitle: 'srt' | null;
};
export type TranscriptionSpan = { text: string; startMs: number; endMs: number };
export type DetailedTranscription = {
  text: string;
  outcome: 'recognized' | 'silence' | 'unrecognized';
  applied: AppliedTranscription;
  detectedLanguages?: string[];
  durationMs?: number;
  segments?: (TranscriptionSpan & { speaker?: string })[];
  words?: TranscriptionSpan[];
  subtitle?: string;
};

export type DetailedLimits = typeof transcriptionLimits & {
  languages: readonly AppliedTranscription['language'][];
  keywords: typeof keywordLimits | null;
  punctuation: { source: 'prompt'; languages: readonly ['zh', 'en'] } | null;
  timestamps: readonly NonNullable<AppliedTranscription['timestamps']>[];
  diarization: 'required' | 'unsupported';
  subtitles: readonly 'srt'[];
};

// 目录和提交共用相同的精确型号规则，别名和连接地址不参与能力判断。
export function detailedLimits(
  m: Pick<Model, 'protocol' | 'upstream'>,
): DetailedLimits | undefined {
  if (m.protocol !== 'OpenAI Transcription') return;
  const base = {
    ...transcriptionLimits,
    languages,
    keywords: null,
    punctuation: null,
    diarization: 'unsupported',
    subtitles: ['srt'],
  } as const;
  switch (m.upstream) {
    case 'gpt-transcribe':
      return {
        ...base,
        keywords: keywordLimits,
        punctuation: { source: 'prompt', languages: ['zh', 'en'] },
        timestamps: [],
        subtitles: [],
      };
    case 'whisper-1':
      return { ...base, timestamps: granularities };
    case 'gpt-4o-transcribe-diarize':
      return { ...base, languages: ['auto'], timestamps: ['segment'], diarization: 'required' };
  }
}

type Format = (typeof transcriptionLimits.formats)[number];
export type TranscriptionSample = {
  operation: 'transcription_detailed';
  conditions: { format: Format } & AppliedTranscription;
};
export type TranscriptionCatalog = {
  operations: ({
    operation: 'transcription_detailed';
    adapted: true;
  } & (
    | { status: 'callable'; alias: string; providerSupport: true; limits: DetailedLimits }
    | { status: 'unconfigured' | 'disabled' | 'unsupported'; alias?: string; providerSupport: null }
  ))[];
  verification: (
    | {
        operation: 'transcription_detailed';
        status: 'unverified' | 'stale';
        conditions: { format: Format };
      }
    | (TranscriptionSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};

export const transcriptionJobLimits = {
  maxBytes: 24_000_000,
  retentionSeconds: 600,
  maxUpstreamCalls: 1,
  cancel: 'local',
} as const;

export type TranscriptionJobSample = {
  operation: 'transcription_job';
  conditions: { format: Format } & (
    | { mode: 'basic' }
    | ({ mode: 'detailed' } & AppliedTranscription)
  );
};
export type TranscriptionJobsCatalog = {
  operations: ({
    operation: 'transcription_job';
    adapted: true;
  } & (
    | {
        status: 'callable';
        alias: string;
        providerSupport: true;
        limits: DetailedLimits & typeof transcriptionJobLimits & { timeoutSeconds: number };
      }
    | { status: 'unconfigured' | 'disabled' | 'unsupported'; alias?: string; providerSupport: null }
  ))[];
  verification: (
    | {
        operation: 'transcription_job';
        status: 'unverified' | 'stale';
        conditions: { format: Format; mode: 'basic' | 'detailed' };
      }
    | (TranscriptionJobSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};

export type TranscriptionJob = { requestId: string } & (
  | { status: 'running' }
  | { status: 'succeeded'; expiresAt: string; result: { text: string } | DetailedTranscription }
  | { status: 'failed'; expiresAt: string; error: { code: string; message: string } }
  | { status: 'cancelled'; expiresAt: string }
);
export type TranscriptionJobSummary = Pick<TranscriptionJob, 'requestId' | 'status'>;
