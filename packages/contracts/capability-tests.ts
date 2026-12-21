import type { Purpose, PurposeEntry } from './purposes.ts';
import type { CallDiagnostic } from './diagnostic.ts';
import type { Transcription } from './realtime.ts';

// 只供工作台使用。清单只引用服务端展示过的固定样本，不接受任意协议参数。
export const checks = {
  chat: ['chat', '普通生成'],
  chat_stream: ['chat_stream', '文本流'],
  structured: ['structured', '严格 JSON 结构'],
  chat_tools: ['chat_tools', '请求工具调用'],
  vision: ['vision', '单图理解'],
  vision_multi: ['vision', '多图顺序'],
  vision_schema: ['vision', '图文 JSON 结构'],
  image_detect: ['image_detect', '视觉估算定位'],
  image_generate: ['image_generate', '文生图'],
  image_edit: ['image_edit', '参考图编辑'],
  transparent: ['image_generate', '透明背景'],
  speech: ['speech', '整段合成与解码'],
  speech_stream: ['speech_stream', '流式合成'],
  speech_alignment: ['speech_alignment', '合成与字级时间轴'],
  transcription: ['transcription', '基础转写'],
  transcription_detailed: ['transcription_detailed', '增强转写'],
  transcription_job: ['transcription_job', '长录音协议'],
  realtime: ['realtime', '双向对话 · 手动断句'],
  realtime_auto: ['realtime', '双向对话 · 自动断句'],
  realtime_interrupt: ['realtime', '打断后继续'],
  transcript_input: ['realtime_transcript', '本人转录'],
  transcript_output: ['realtime_transcript', '模型转录'],
  transcript_both: ['realtime_transcript', '双向转录'],
  realtime_asr: ['realtime_asr', '独立实时识别'],
  segmentation: ['image_detect', '实例分割'],
  mask: ['image_edit', '遮罩编辑'],
  alignment: ['speech_alignment', '既有音频独立对齐'],
} as const satisfies Record<string, readonly [Purpose, string]>;
export type Check = keyof typeof checks;
export type Selection = 'purpose' | 'model';
export type RecordingSample = { format: 'wav' | 'mp3'; digest: string };
export type TestSummary = {
  status:
    | 'pending'
    | 'running'
    | 'ticket'
    | 'queued'
    | 'passed'
    | 'failed'
    | 'blocked'
    | 'cancelled'
    | 'incomplete'
    | 'unknown'
    | 'skipped';
  caseId: Check;
  selection: Selection;
  alias: string;
  conditions: string;
  source: 'mock' | 'upstream';
  checkedAt?: string;
  durationMs?: number;
  firstOutputMs?: number;
  calls: number | null;
  polls: number | null;
  downloads: number | null;
  requestId?: string;
  result?: string;
  code?: string;
  diagnostic?: CallDiagnostic;
};
export type TestCase = {
  caseId: Check;
  purpose: Purpose;
  selection: Selection;
  alias: string;
  upstream: string;
  source: PurposeEntry['source'] | 'model';
  conditions: string;
  status: 'ready' | 'blocked' | 'recording';
  reason: PurposeEntry['reason'] | 'unadapted' | 'sample';
  targetRef?: string;
  destination: string;
  sample: { text: string; images?: string[]; parameters?: string };
  notice: string;
  estimatedCalls: string;
  latest: (TestSummary | { status: 'unverified' | 'stale'; conditions: string })[];
};
export type TestCatalog = {
  cases: TestCase[];
  confirmationRef: string;
  source: 'mock' | 'upstream';
};
export type TestBatch = {
  batchId: string;
  maxCalls: number;
  reservedCalls: number;
  stopped: boolean;
  items: TestSummary[];
};
export type TestTicket = {
  ticket: string;
  path: string;
  inputRate: number;
  outputRate?: number;
  transcription?: Transcription;
};
export type TestExecution = TestBatch & { ticket?: TestTicket; output?: string };
