import { z } from 'zod';

export type ObjectSchema = {
  type: 'object';
  properties: Record<string, OutputSchema>;
  required: string[];
  additionalProperties: false;
};
export type OutputSchema =
  | ObjectSchema
  | { type: 'array'; items: OutputSchema; minItems?: number; maxItems?: number }
  | { type: 'string'; enum?: string[] }
  | { type: 'boolean'; enum?: boolean[] }
  | { type: 'number' | 'integer'; enum?: number[]; minimum?: number; maximum?: number };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scalar(type: string, value: unknown) {
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return Number.isFinite(value);
  return typeof value === type;
}

function between(n: number, min?: number, max?: number) {
  return (min === undefined || n >= min) && (max === undefined || n <= max);
}

// 先限制递归，再序列化。只解释白名单，不把请求交给可编译代码或加载引用的校验器。
function schemaProblem(root: unknown) {
  let count = 0;
  const invalid = 'Schema 必须声明有效的单一类型及对应约束';
  const extra = 'Schema 含不支持的关键字';
  function visit(node: unknown, depth: number): string | undefined {
    if (depth > 8) return 'Schema 最多 8 层';
    if (!record(node)) return invalid;
    const { type } = node;
    const only = (...keys: string[]) =>
      Object.keys(node).every((k) => k === 'type' || keys.includes(k));
    if (type === 'object') {
      if (!only('properties', 'required', 'additionalProperties')) return extra;
      const { properties, required, additionalProperties } = node;
      if (!record(properties) || additionalProperties !== false || !Array.isArray(required))
        return '对象须有 properties、required 和 additionalProperties:false';
      const keys = Object.keys(properties);
      count += keys.length;
      if (count > 100) return 'Schema 合计最多 100 个属性';
      if (
        required.length !== keys.length ||
        new Set(required).size !== keys.length ||
        !required.every((k) => typeof k === 'string' && Object.hasOwn(properties, k))
      )
        return 'required 须恰好列出全部属性且不重复';
      for (const key of keys) {
        const problem = visit(properties[key], depth + 1);
        if (problem) return problem;
      }
      return;
    }
    if (type === 'array') {
      if (!only('items', 'minItems', 'maxItems')) return extra;
      const { minItems: min = 0, maxItems: max = min } = node;
      if (
        typeof min !== 'number' ||
        typeof max !== 'number' ||
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        min > max
      )
        return '数组界限须为非负整数且下限不大于上限';
      return visit(node.items, depth + 1);
    }
    const numeric = type === 'integer' || type === 'number';
    if (!numeric && type !== 'string' && type !== 'boolean') return invalid;
    if (!only('enum', ...(numeric ? ['minimum', 'maximum'] : []))) return extra;
    const { minimum, maximum, enum: values } = node;
    if (
      (minimum !== undefined && !scalar(type, minimum)) ||
      (maximum !== undefined && !scalar(type, maximum)) ||
      (typeof minimum === 'number' && typeof maximum === 'number' && minimum > maximum)
    )
      return '数值界限须与类型一致且下限不大于上限';
    if (values !== undefined) {
      if (
        !Array.isArray(values) ||
        !values.length ||
        !values.every((v) => scalar(type, v)) ||
        new Set(values).size !== values.length
      )
        return 'enum 须为同类型、非空且不重复的数组';
      if (
        numeric &&
        !values.some((v) =>
          between(v, minimum as number | undefined, maximum as number | undefined),
        )
      )
        return 'enum 与数值界限没有交集';
    }
  }
  if (!record(root) || root.type !== 'object') return 'Schema 根须为 object';
  const problem = visit(root, 1);
  if (problem) return problem;
  if (new TextEncoder().encode(JSON.stringify(root)).length > 32768)
    return 'Schema 紧凑序列化后最多 32 KiB';
}

export const strictName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const schema = z.custom<ObjectSchema>().superRefine((value, ctx) => {
  const message = schemaProblem(value);
  if (message) ctx.addIssue({ code: 'custom', message });
});
export const responseFormat = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text') }),
  z.strictObject({ type: z.literal('json_object') }),
  z.strictObject({
    type: z.literal('json_schema'),
    json_schema: z.strictObject({
      name: strictName,
      strict: z.literal(true),
      schema,
    }),
  }),
]);
export type ResponseFormat = z.infer<typeof responseFormat>;
