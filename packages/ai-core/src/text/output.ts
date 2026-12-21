import type { ObjectSchema, OutputSchema } from '../../../contracts/structured.ts';

// 以十进制有效数字和小数点位置比较，避免 2.0000000000000001 舍入为 2。
// 只在 JSON.parse 已确认语法后读取数字原文，不按指数大小展开字符串。
function decimal(source: string) {
  const [mantissa, power] = source.replace(/^-/, '').split(/[eE]/);
  const point = mantissa.indexOf('.');
  const all = mantissa.replace('.', '');
  const first = all.search(/[1-9]/);
  if (first < 0) return { sign: 0, position: 0, digits: '' };
  let end = all.length;
  while (all[end - 1] === '0') end--;
  return {
    sign: source.startsWith('-') ? -1 : 1,
    position: (point < 0 ? all.length : point) - first + Number(power ?? 0),
    digits: all.slice(first, end),
  };
}

class OutputNumber {
  readonly value: ReturnType<typeof decimal>;
  readonly rounded: number;
  constructor(source: string) {
    this.value = decimal(source);
    this.rounded = Number(source);
  }
  compare(limit: number) {
    const a = this.value,
      b = decimal(String(limit));
    if (a.sign !== b.sign) return a.sign - b.sign;
    if (a.position !== b.position) return a.sign * (a.position - b.position);
    return a.digits === b.digits ? 0 : a.sign * (a.digits < b.digits ? -1 : 1);
  }
}

// 同一 items 可匹配多项，只为本次结果构造一次枚举集合。
type Enums = Map<OutputSchema, Set<unknown>>;
function allowed(
  enums: Enums,
  schema: Extract<OutputSchema, { enum?: unknown[] }>,
  value: unknown,
) {
  if (!schema.enum) return true;
  let choices = enums.get(schema);
  if (!choices) {
    choices = new Set<unknown>(schema.enum);
    enums.set(schema, choices);
  }
  if (value instanceof OutputNumber)
    return choices.has(value.rounded) && value.compare(value.rounded) === 0;
  return choices.has(value);
}

function matches(value: unknown, schema: OutputSchema, enums: Enums, shapeOnly = false): boolean {
  switch (schema.type) {
    case 'object':
      return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !(value instanceof OutputNumber) &&
        Object.keys(value).length === schema.required.length &&
        schema.required.every(
          (k) =>
            Object.hasOwn(value, k) &&
            matches((value as Record<string, unknown>)[k], schema.properties[k], enums, shapeOnly),
        )
      );
    case 'array':
      return (
        Array.isArray(value) &&
        (shapeOnly ||
          (value.length >= (schema.minItems ?? 0) &&
            value.length <= (schema.maxItems ?? Infinity))) &&
        value.every((v) => matches(v, schema.items, enums, shapeOnly))
      );
    case 'boolean':
    case 'string':
      return typeof value === schema.type && (shapeOnly || allowed(enums, schema, value));
    case 'integer':
    case 'number':
      return (
        value instanceof OutputNumber &&
        (schema.type === 'number' || value.value.position >= value.value.digits.length) &&
        (shapeOnly ||
          ((schema.minimum === undefined || value.compare(schema.minimum) >= 0) &&
            (schema.maximum === undefined || value.compare(schema.maximum) <= 0) &&
            allowed(enums, schema, value)))
      );
  }
}

// JSON.parse 对重名字段只留最后一个。合法 JSON 中每个字符串外的冒号对应一个属性。
function fieldCount(text: string) {
  let count = 0,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') count++;
  }
  return count;
}

export function parseUniqueObject(text: string, schema?: ObjectSchema) {
  let fields = 0;
  const value: unknown = JSON.parse(text, (_key, v, context?: { source?: string }) => {
    if (typeof v === 'number' && schema) return new OutputNumber(context!.source!);
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) fields += Object.keys(v).length;
    return v;
  });
  if (!value || typeof value !== 'object' || Array.isArray(value) || fieldCount(text) !== fields)
    return undefined;
  return value;
}

export function argumentProblem(text: string, schema: ObjectSchema) {
  let value;
  try {
    value = parseUniqueObject(text, schema);
  } catch {
    return '工具参数不是有效 JSON';
  }
  if (!value && text.trimStart().startsWith('{')) return '工具参数含重名属性';
  if (value && matches(value, schema, new Map())) return;
  return value && matches(value, schema, new Map(), true)
    ? '工具参数超出声明的边界或枚举范围'
    : '工具参数的字段或类型不符合声明';
}

export function matchesJson(text: string, schema?: ObjectSchema) {
  const value = parseUniqueObject(text, schema);
  return !!value && (!schema || matches(value, schema, new Map()));
}
