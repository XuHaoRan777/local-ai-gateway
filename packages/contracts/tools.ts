import { z } from 'zod';
import { toolLimits as limits } from './operations.ts';
import { schema, strictName } from './structured.ts';

const kind = z.literal('function');
const id = z
  .string()
  .max(limits.maxCallIdLength)
  .regex(/^[A-Za-z0-9_-]+$/);
const text = z
  .string()
  .max(limits.maxMessageLength)
  .refine((s) => !!s.trim());
const definition = z.strictObject({
  type: kind,
  function: z.strictObject({
    name: strictName,
    description: z.string().optional(),
    parameters: schema,
    strict: z.literal(true),
  }),
});
const toolCall = z.strictObject({
  id,
  type: kind,
  function: z.strictObject({
    name: strictName,
    arguments: z.string().max(limits.maxMessageLength),
  }),
});
export const toolCalls = z.array(toolCall).min(1).max(limits.maxToolCalls);
export type ToolCall = z.infer<typeof toolCall>;
export const toolFields = {
  tools: z.array(definition).min(1).max(limits.maxTools),
  tool_choice: z
    .union([
      z.enum(['auto', 'none', 'required']),
      z.strictObject({ type: kind, function: z.strictObject({ name: strictName }) }),
    ])
    .optional(),
  response_format: z.strictObject({ type: z.literal('text') }).optional(),
  messages: z
    .array(
      z.union([
        z.strictObject({ role: z.enum(['system', 'user', 'assistant']), content: text }),
        z.strictObject({
          role: z.literal('user'),
          content: z.array(z.strictObject({ type: z.literal('text'), text })).nonempty(),
        }),
        z.strictObject({
          role: z.literal('assistant'),
          content: z.union([text, z.literal(''), z.null()]),
          tool_calls: toolCalls,
        }),
        z.strictObject({ role: z.literal('tool'), tool_call_id: id, content: text }),
      ]),
    )
    .min(1)
    .max(limits.maxMessages),
};
