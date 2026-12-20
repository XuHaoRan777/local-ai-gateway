import type { Model } from '@gateway/contracts';
import { kindOf, speechCapabilities, type Capability } from '@gateway/contracts/catalog.ts';
import { qwenAudio } from '@gateway/contracts/qwen-audio.ts';
import {
  chatLimits,
  editLimits,
  realtimeLimits,
  speechLimits,
  transcriptionLimits,
  type Operation,
  type OperationEntry,
} from '@gateway/contracts/operations.ts';

export type ModelRow = { cfg: Model; base: string; connected: boolean };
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

function describeOperation(rows: ModelRow[], operation: Operation): OperationEntry {
  const adapted = operation !== 'vision';
  const field = defaultField(operation === 'image_edit');
  const defaults = rows.filter(({ cfg }) => cfg[field] && kindOf(cfg) === kinds[operation]);
  const hidden = { operation, adapted, providerSupport: null };
  if (!defaults.length) return { ...hidden, status: 'unconfigured' };
  // 与 readModel 一样，异常的多默认配置不能任选其一或暴露停用身份。
  if (defaults.length !== 1) return { ...hidden, status: 'unsupported' };
  const { cfg, connected } = defaults[0];
  if (!enabled(cfg, connected)) return { ...hidden, status: 'disabled' };

  // 只使用精确型号表。兼容协议、模板、助手开关均不能证明厂商支持。
  const known = qwenAudio(cfg.protocol)?.ids.includes(cfg.upstream);
  const visible = { alias: cfg.alias, adapted, providerSupport: known ? true : null };
  const callable = { ...visible, status: 'callable' } as const;
  switch (operation) {
    case 'vision':
      return { ...visible, operation, status: 'unsupported' };
    case 'chat':
      return { ...callable, operation, limits: chatLimits };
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
    case 'transcription':
      return { ...callable, operation, limits: transcriptionLimits };
    case 'realtime':
      return { ...callable, operation, limits: realtimeLimits };
  }
}

export function operations(rows: ModelRow[]) {
  return (Object.keys(kinds) as Operation[]).map((op) => describeOperation(rows, op));
}
