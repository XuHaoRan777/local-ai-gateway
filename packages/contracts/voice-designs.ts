import { z } from 'zod';
import { alias, speechInput } from './index.ts';
import type { CallDiagnostic } from './diagnostic.ts';

export const designLimits = {
  prompt: { min: 1, max: 500 },
  previewText: { min: 15, max: 200 },
  maxInputLength: 4000,
  format: 'wav',
  sampleRate: 24000,
} as const;

const text = ({ min, max }: { min: number; max: number }) =>
  z.string().max(max * 2).refine(s => {
    const size = [...s].length;
    return s.trim().length > 0 && size >= min && size <= max && !/\p{Surrogate}/u.test(s);
  });
export const designId = z.uuidv4().toLowerCase();
export const designInput = z.strictObject({
  id: designId,
  prompt: text(designLimits.prompt),
  previewText: text(designLimits.previewText),
});
export const studioDesignInput = designInput.extend({ model: alias });
export const designSpeech = speechInput.pick({ input: true });

export type VoiceDesignInput = z.infer<typeof designInput>;
export type VoiceDesignSpeech = z.infer<typeof designSpeech>;
export type VoiceDesign = {
  id: string;
  alias: string;
  createdAt: string;
  checkedAt: string | null;
  status: 'creating' | 'pending' | 'ready' | 'rejected' | 'unavailable' | 'failed' | 'unknown' | 'deleted';
  available: boolean;
  remoteDeletion: 'not_requested' | 'not_sent' | 'pending' | 'deleted' | 'failed' | 'unknown';
};
export type VoiceDesignDetail = VoiceDesign & {
  originalRequestId: string;
  diagnostic: CallDiagnostic | null;
};
export type VoiceDesignTarget = { alias: string; limits: typeof designLimits };
export type VoiceDesignCatalog = { targets: VoiceDesignTarget[]; designs: VoiceDesign[] };
export type VoiceDesignCreated = {
  design: VoiceDesign;
  preview: { base64: string; format: 'wav'; sampleRate: 24000 };
};
export type StudioDesign = VoiceDesign & { targetRef?: string };
export type StudioDesignCatalog = {
  targets: (VoiceDesignTarget & { targetRef: string })[];
  designs: StudioDesign[];
};
