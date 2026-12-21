import { z } from 'zod';
import { editLimits, type ConversationCatalog } from './operations.ts';

export const detectionLimits = {
  formats: editLimits.formats,
  maxBytes: editLimits.maxBytes,
  maxPixels: editLimits.maxPixels,
  maxImages: 1,
  sources: ['vision_estimate'],
  modes: ['subject', 'target', 'multiple'],
  maxTargetLength: 256,
  maxKeypoints: 32,
  maxKeypointLength: 64,
  maxObjects: 32,
  crop: true,
  coordinateSystem: 'pixel',
  maxInputSide: 1600,
} as const;

const crop = z.strictObject({
  x: z.int().nonnegative(),
  y: z.int().nonnegative(),
  width: z.int().positive(),
  height: z.int().positive(),
});
const name = (size: number) =>
  z
    .string()
    // Zod 的 max 按码点计，公共契约限制 UTF-16 码元。
    .refine((value) => value.length <= size && !!value.trim());
const target = name(detectionLimits.maxTargetLength);
const fields = {
  assetId: z.uuid(),
  source: z.enum(['vision_estimate', 'detector']),
  keypoints: z
    .array(name(detectionLimits.maxKeypointLength))
    .min(1)
    .max(detectionLimits.maxKeypoints)
    .refine((names) => new Set(names).size === names.length)
    .optional(),
  crop: crop.optional(),
};
export const detectionInput = z.discriminatedUnion('mode', [
  z.strictObject({ ...fields, mode: z.literal('subject'), target: z.never().optional() }),
  z.strictObject({ ...fields, mode: z.literal('target'), target }),
  z.strictObject({ ...fields, mode: z.literal('multiple'), target: target.optional() }),
]);

export type DetectionInput = z.infer<typeof detectionInput>;
export type PixelBox = z.infer<typeof crop>;
export type Keypoint = { name: string; x: number; y: number };
export type DetectionFrame = {
  width: number;
  height: number;
  orientation: number;
  crop: PixelBox;
  inputWidth: number;
  inputHeight: number;
};
type Source = (typeof detectionLimits.sources)[number];
export type DetectionResult = DetectionFrame & {
  coordinateSystem: 'pixel';
  source: Source;
  objects: { id: string; label: string; bbox: PixelBox; keypoints: Keypoint[] }[];
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

type Operation = { operation: 'image_detect' };
export type DetectionOperation = Operation & { adapted: true; providerSupport: null } & (
    | { status: 'disabled' | 'unconfigured' | 'unsupported'; alias?: string; limits?: never }
    | { status: 'callable'; alias: string; limits: typeof detectionLimits }
  );
export type DetectionSample = Operation & {
  conditions: { source: Source; mode: DetectionInput['mode']; keypointCount: number };
};
export type DetectionCatalog = Omit<ConversationCatalog, 'operations' | 'verification'> & {
  operations: (ConversationCatalog['operations'][number] | DetectionOperation)[];
  verification: (
    | ConversationCatalog['verification'][number]
    | (Operation & { conditions: { source: Source }; status: 'unverified' | 'stale' })
    | (DetectionSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};
