import type { z } from 'zod';
import type { apiInputs, Job } from '../contracts/index.ts';
import type { ToolCall } from '../contracts/tools.ts';
import type { Totals } from '../contracts/billing.ts';
import type { CapabilityCatalog } from '../contracts/operations.ts';
import type { VoiceEntry } from '../contracts/voices.ts';

export type {
  CapabilityCatalog,
  ConversationCatalog,
  ConversationOperation,
  MultimodalCatalog,
  MultimodalOperation,
  Operation,
  OperationEntry,
  VerificationCatalog,
  VerificationEntry,
} from '../contracts/operations.ts';
export type { VoiceEntry };
export type { ResponseFormat, ObjectSchema, OutputSchema } from '../contracts/structured.ts';
export type DefaultCatalog = Omit<CapabilityCatalog, 'operations'>;
export type Usage = Totals & { month: string };
export type Options = { signal?: AbortSignal };
export type CallOptions = Options & { verify?: boolean };
export type ImageOptions = CallOptions & { idempotencyKey?: string };
export type ResponseInfo = { status: number; contentType: string; xRequestId?: string };
export type Result<T> = ResponseInfo & { data: T };

export type { ToolCall };
export type ChatToolsInput = z.input<typeof apiInputs.tools>;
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
type NoCalls = { tool_calls?: never; tool_call_id?: never; function_call?: never };
export type ChatInput = Omit<Plain, 'messages'> & {
  messages: (Plain['messages'][number] & NoCalls)[];
  stream?: false;
  tools?: never;
  tool_choice?: never;
};
export type ChatStreamInput = Omit<ChatInput, 'messages' | 'stream' | 'response_format'> & {
  messages: ((
    | { role: 'system' | 'assistant' | 'user'; content: string }
    | { role: 'user'; content: { type: 'text'; text: string }[] }
  ) &
    NoCalls)[];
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
type ImageFields = Omit<z.input<typeof apiInputs.image>, 'operation' | 'referenceAssetIds'>;
export type GenerateInput = ImageFields & { operation?: 'generate'; referenceAssetIds?: [] };
export type EditInput = ImageFields & { operation?: 'edit'; referenceAssetIds: string[] };
export type ImageJob = Job & {
  status: 'queued' | 'submitting' | 'running' | 'succeeded' | 'failed' | 'needs_review';
  params: { operation: 'generate' | 'edit'; count: number };
};
export type SpeechInput = z.input<typeof apiInputs.speech>;
export type StreamInput = SpeechInput & { format?: 'mp3' };
export type LiveInput = z.input<typeof apiInputs.realtime>;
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
