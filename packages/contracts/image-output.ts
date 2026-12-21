import { z } from 'zod';
import type { Job } from './index.ts';

const encoding = z.enum(['png', 'webp', 'jpeg']);
const native = z
  .strictObject({
    background: z.enum(['auto', 'transparent']).optional(),
    outputFormat: encoding.optional(),
  })
  .refine(
    (v) =>
      !!(v.background || v.outputFormat) &&
      !(v.background === 'transparent' && v.outputFormat === 'jpeg'),
  );

export const imageOutput = z
  .strictObject({
    background: z.enum(['auto', 'transparent', 'solid']).optional(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    outputFormat: encoding.optional(),
    preserveSize: z.boolean().optional(),
    preserveAlpha: z.boolean().optional(),
  })
  .refine(
    (v) =>
      (v.background === 'solid'
        ? !!v.color && (!v.outputFormat || v.outputFormat === 'png') && !v.preserveAlpha
        : !v.color) &&
      !(v.outputFormat === 'jpeg' && (v.background === 'transparent' || v.preserveAlpha)) &&
      !(v.preserveAlpha && v.preserveSize === false),
  );
export type ImageOutput = z.infer<typeof imageOutput>;
export type ImageReport = {
  index: number;
  assetId?: string;
  format?: z.infer<typeof encoding>;
  width?: number;
  height?: number;
  hasAlpha?: boolean;
  transparentRatio?: number;
  semiTransparentRatio?: number;
  source: 'native' | 'composite';
  violations: (
    | 'missing'
    | 'download'
    | 'invalid'
    | 'format'
    | 'transparency'
    | 'size'
    | 'alpha'
    | 'composition'
    | 'storage'
  )[];
};
export type OutputJob = Job & { output: ImageOutput | null; reports: ImageReport[] };

export function outputMapping(path: z.ZodString) {
  // 不允许动态数组下标，避免同一选择追加到不同对象。
  const field = path.refine((s) => !s.includes('[')).optional();
  const mapping = z
    .strictObject({
      background: field,
      outputFormat: field,
      combinations: z.array(native).min(1).max(10),
    })
    .refine(
      (m) =>
        !!m.background === m.combinations.some((c) => !!c.background) &&
        !!m.outputFormat === m.combinations.some((c) => !!c.outputFormat) &&
        new Set(m.combinations.map((c) => JSON.stringify(c))).size === m.combinations.length,
    );
  return z
    .strictObject({ generate: mapping.optional(), edit: mapping.optional() })
    .refine((v) => !!v.generate || !!v.edit);
}

type OutputTemplate = {
  output?: z.infer<ReturnType<typeof outputMapping>>;
  fixed: Record<string, unknown>;
  fields: Record<string, string | undefined>;
  refs: { max: number; path: string };
};
export function validOutputPaths(t: OutputTemplate) {
  if (!t.output) return true;
  const reserved = [
    ...Object.keys(t.fixed),
    ...Object.values(t.fields).filter((x): x is string => !!x),
  ];
  if (t.refs.max) reserved.push(t.refs.path);
  else if (t.output.edit) return false;
  for (const mapping of Object.values(t.output)) {
    if (!mapping) continue;
    const used = [...reserved];
    for (const path of [mapping.background, mapping.outputFormat]) {
      if (!path) continue;
      // 不能把已有数组当对象写入，但数组所在对象仍可接受其他同级字段。
      if (
        used.some((key) => {
          const reservedPath = key.split('[', 1)[0];
          return (
            path === reservedPath ||
            path.startsWith(reservedPath + '.') ||
            reservedPath.startsWith(path + '.')
          );
        })
      )
        return false;
      used.push(path);
    }
  }
  return true;
}

export function outputLimits(t: OutputTemplate, operation: 'generate' | 'edit') {
  const mapping = t.output?.[operation];
  const combinations = mapping?.combinations ?? [];
  const transparent = combinations.filter((c) => c.background === 'transparent');
  const solid =
    transparent.find((c) => c.outputFormat === 'png') ??
    transparent.find((c) => !c.outputFormat) ??
    transparent[0];
  return {
    native: combinations,
    local: {
      report: true,
      preserveSize: operation === 'edit',
      preserveAlpha: operation === 'edit',
      solid: solid ? { from: solid, outputFormat: 'png' as const } : null,
    },
  };
}
