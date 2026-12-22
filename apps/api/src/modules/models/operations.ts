import { detectionLimits, type DetectionCatalog } from '@gateway/contracts/detection.ts';
import { outputLimits } from '@gateway/contracts/image-output.ts';
import type { ImageOperation } from '@gateway/contracts/operations.ts';
import type { Connection, Model } from '@gateway/contracts';
import { qwenFileMode } from '@gateway/contracts/qwen-file.ts';
import { testOnly } from '@api/common/http.ts';
import type { ResponseFormat } from '@gateway/contracts/structured.ts';
import { purposeOf, speechCapabilities, type Capability } from '@gateway/contracts/catalog.ts';
import { qwenAudio } from '@gateway/contracts/qwen-audio.ts';
import {
  chatLimits,
  streamLimits,
  toolLimits,
  type ConversationOperation,
  editLimits,
  realtimeLimits,
  speechLimits,
  transcriptionLimits,
  visionLimits,
  type MultimodalOperation,
  type Operation,
  type OperationEntry,
} from '@gateway/contracts/operations.ts';

export type ModelRow = {
  voiceBlocked?: boolean; cfg: Model; base: string; connected: boolean; auth?: Connection['auth']; keyed?: boolean;
};

export function fileAvailable(m: Model, c: Pick<Connection, 'base' | 'auth'>, keyed: boolean) {
  const mode = qwenFileMode(m, c, testOnly);
  return !mode || (mode === 'native' && keyed);
}
export const enabled = (m: Model, connected: boolean) => m.enabled && connected;
export const defaultField = (edit: boolean) => (edit ? 'editPrimary' : 'primary');
export const acceptsReferences = (m: Model) => m.template.refs.max > 0;

const kinds = {
  chat: 'text',
  vision: 'text',
  image_generate: 'image',
  image_edit: 'image',
  speech: 'speech',
  speech_stream: 'speech',
  transcription: 'transcription',
  realtime: 'realtime',
} as const satisfies Record<Operation, Capability>;

export function textCapabilities(m: Model) {
  const known =
    m.upstream === 'gpt-6.3-astra' &&
    (m.protocol === 'Chat Completions' || m.protocol === 'Responses');
  const responseFormats: ResponseFormat['type'][] = ['text'];
  if (known) responseFormats.push('json_object', 'json_schema');
  return {
    known,
    tools: known && m.protocol === 'Chat Completions',
    vision: known && m.vision,
    responseFormats,
  };
}

function describeOperation(
  rows: ModelRow[],
  operation: ConversationOperation['operation'],
  multimodal: boolean,
): OperationEntry | ConversationOperation {
  const adapted = multimodal || operation !== 'vision';
  const field = defaultField(operation === 'image_edit');
  const defaults = rows.filter(
    ({ cfg }) =>
      cfg[field] &&
      purposeOf(cfg) ===
        (operation === 'chat_stream' || operation === 'chat_tools' ? 'text' : kinds[operation]),
  );
  const hidden = { operation, adapted, providerSupport: null };
  if (!defaults.length) return { ...hidden, status: 'unconfigured' };
  // 与 readModel 一样，异常的多默认配置不能任选其一或暴露停用身份。
  if (defaults.length !== 1) return { ...hidden, status: 'unsupported' };
  const { cfg, connected } = defaults[0];
  if (!enabled(cfg, connected)) return { ...hidden, status: 'disabled' };

  if (defaults[0].voiceBlocked) return { ...hidden, status: 'unsupported' };

  // 只使用精确型号表。兼容协议、模板、助手开关均不能证明厂商支持。
  const known = qwenAudio(cfg.protocol)?.ids.includes(cfg.upstream);
  const visible = { alias: cfg.alias, adapted, providerSupport: known ? true : null };
  const callable = { ...visible, status: 'callable' } as const;
  switch (operation) {
    case 'chat_tools':
      return textCapabilities(cfg).tools
        ? { ...callable, operation, providerSupport: true, limits: toolLimits }
        : { ...visible, operation, status: 'unsupported', providerSupport: null };
    case 'chat_stream':
      return textCapabilities(cfg).known
        ? { ...callable, operation, providerSupport: true, limits: streamLimits }
        : { ...visible, operation, status: 'unsupported', providerSupport: null };
    case 'vision':
    case 'chat': {
      const text = textCapabilities(cfg);
      const providerSupport = multimodal && text.known ? true : null;
      const limits = { ...chatLimits, responseFormats: text.responseFormats };
      if (operation === 'vision')
        return multimodal && text.vision
          ? { ...callable, operation, providerSupport, limits: { ...limits, ...visionLimits } }
          : { ...visible, operation, providerSupport, status: 'unsupported' };
      return { ...callable, operation, providerSupport, limits: multimodal ? limits : chatLimits };
    }
    case 'image_generate':
      return { ...callable, operation };
    case 'image_edit':
      return acceptsReferences(cfg)
        ? { ...callable, operation, limits: editLimits }
        : { ...visible, operation, status: 'unsupported' };
    case 'speech':
    case 'speech_stream': {
      const limits = speechLimits(speechCapabilities(cfg), operation === 'speech_stream');
      // 旧千问没有适配公共 MP3 流，不能据此否定厂商的其他流式能力。
      return limits.formats.length
        ? { ...callable, operation, limits }
        : { ...visible, operation, status: 'unsupported', providerSupport: null };
    }
    case 'transcription': {
      const { base, auth = 'none', keyed } = defaults[0];
      if (!fileAvailable(cfg, { base, auth }, !!keyed)) return { ...hidden, status: 'unsupported' };
      return { ...callable, operation, limits: transcriptionLimits };
    }
    case 'realtime':
      return { ...callable, operation, limits: realtimeLimits };
  }
}

export function operations(rows: ModelRow[], multimodal?: false): OperationEntry[];
export function operations(rows: ModelRow[], multimodal: true): MultimodalOperation[];
export function operations(rows: ModelRow[], multimodal: 'conversation'): ConversationOperation[];
export function operations(rows: ModelRow[], multimodal: boolean | 'conversation' = false) {
  if (multimodal === 'conversation')
    return [
      ...operations(rows, true),
      describeOperation(rows, 'chat_stream', true),
      describeOperation(rows, 'chat_tools', true),
    ];
  return (Object.keys(kinds) as Operation[]).map((op) => describeOperation(rows, op, multimodal));
}

export function imageOperations(rows: ModelRow[], ops: ConversationOperation[]): ImageOperation[] {
  return ops.map(op => {
    if (op.status !== 'callable' || (op.operation !== 'image_edit' && op.operation !== 'image_generate'))
      return op;
    const { template } = rows.find(r => r.cfg.alias === op.alias)!.cfg;
    return op.operation === 'image_edit'
      ? { ...op, limits: { ...op.limits, output: outputLimits(template, 'edit') } }
      : { ...op, limits: { output: outputLimits(template, 'generate') } };
  });
}

// 仅在图文和严格结构同时开放时提供估算。识图声明不代表专业检测能力。
export function detectionOperations(ops: ConversationOperation[]): DetectionCatalog['operations'] {
  const vision = ops.find(op => op.operation === 'vision')!;
  const base = { operation: 'image_detect', adapted: true, providerSupport: null } as const;
  if (vision.status === 'callable' && vision.operation === 'vision' &&
      vision.limits.responseFormats.includes('json_schema'))
    return [...ops, { ...base, alias: vision.alias, status: 'callable', limits: detectionLimits }];
  return [...ops, {
    ...base, status: vision.status === 'callable' ? 'unsupported' : vision.status,
    ...(vision.alias ? { alias: vision.alias } : {}),
  }];
}
