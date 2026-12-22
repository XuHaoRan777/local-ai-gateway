import type { ImagesCatalog, ImageOperation } from './operations.ts';
import type { DetectionCatalog } from './detection.ts';
import type { AlignmentCatalog, SpeechCatalog } from './speech.ts';
import type { TranscriptionCatalog, TranscriptionJobsCatalog } from './transcription.ts';
import type { AsrCatalog, TranscriptCatalog } from './realtime.ts';

export const defaultKinds = {
  chat: 'text',
  image_generate: 'image',
  image_edit: 'image',
  speech: 'speech',
  transcription: 'transcription',
  realtime: 'realtime',
  realtime_asr: 'realtime_asr',
} as const;
export type BasePurpose = keyof typeof defaultKinds;
export const follows = {
  vision: 'chat',
  structured: 'chat',
  chat_stream: 'chat',
  chat_tools: 'chat',
  image_detect: 'chat',
  speech_stream: 'speech',
  speech_alignment: 'speech',
  transcription_detailed: 'transcription',
  transcription_job: 'transcription',
  realtime_transcript: 'realtime',
} as const satisfies Record<string, BasePurpose>;
export type SpecialPurpose = keyof typeof follows;
export type Purpose = BasePurpose | SpecialPurpose;
export const specials = Object.keys(follows) as SpecialPurpose[];
export const isSpecial = (p: string): p is SpecialPurpose => Object.hasOwn(follows, p);
export const baseOf = (p: Purpose): BasePurpose => (isSpecial(p) ? follows[p] : p);
export const purposes = (Object.keys(defaultKinds) as BasePurpose[]).flatMap((base) => [
  base,
  ...specials.filter((p) => follows[p] === base),
]);

type Catalog = DetectionCatalog | TranscriptionCatalog | TranscriptionJobsCatalog | AsrCatalog;
type Limits =
  | Extract<ImageOperation | Catalog['operations'][number], { status: 'callable' }>['limits']
  | Omit<
      Extract<TranscriptCatalog['operations'][number], { status: 'callable' }>['limits'],
      'inputRecognition' | 'voices'
    >;
type Sample = (
  Catalog | ImagesCatalog | AlignmentCatalog | SpeechCatalog | TranscriptCatalog
)['verification'][number];
type Voices =
  | SpeechCatalog['operations'][number]['voices']
  | AlignmentCatalog['operations'][number]['voices']
  | readonly string[];

export type ProjectMode = 'inherit' | 'assign' | 'off';
export type PurposeEntry = {
  purpose: Purpose;
  base: BasePurpose;
  source: 'default' | 'inherited' | 'assigned' | 'off';
  projectMode?: ProjectMode;
} & (
  | {
      status: 'callable';
      reason: 'selected';
      alias: string;
      limits?: Limits;
      voices?: Voices;
      verification: Sample[];
    }
  | {
      status: 'unconfigured' | 'disabled' | 'unsupported';
      reason:
        'missing' | 'off' | 'model_disabled' | 'connection_disabled' | 'conflict' | 'unsupported';
    }
);
export type PurposeCatalog = { purposes: PurposeEntry[] };
export type PurposeDefault = PurposeEntry & {
  configuredAlias: string | null;
  candidates: string[];
  revision: string;
};
export type ProjectPurpose = Pick<PurposeDefault,
  'purpose' | 'base' | 'source' | 'status' | 'reason' | 'configuredAlias' | 'candidates' | 'revision'
> & { projectMode: ProjectMode; alias?: string };
export type ProjectPurposeEdit = Pick<ProjectPurpose, 'purpose' | 'revision'> & (
  | { mode: 'inherit' | 'off' }
  | { mode: 'assign'; alias: string }
);
