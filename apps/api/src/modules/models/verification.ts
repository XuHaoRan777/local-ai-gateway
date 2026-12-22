import { context, projectOwner, type Grant } from '../projects/grants.ts';
import { isSpecial, specials, type Purpose, type SpecialPurpose } from '@gateway/contracts/purposes.ts';
import { changeModel, type Bindings, type RouteSnapshot } from './purpose-routing.ts';
import { expireTests } from './test-history.ts';
import type { AsrCatalog, AsrSample, TranscriptCatalog, TranscriptSample, Transcription } from '@gateway/contracts/realtime.ts';
import type { AlignmentCatalog, AlignmentSample, AudioFormat, SpeechCatalog, SpeechOperation, SpeechSample } from '@gateway/contracts/speech.ts';
import type { DetectionCatalog, DetectionSample, DetectionOperation } from '@gateway/contracts/detection.ts';
import { randomUUID } from 'node:crypto';
import type { TranscriptionSample, TranscriptionCatalog, TranscriptionJobSample, TranscriptionJobsCatalog } from '@gateway/contracts/transcription.ts';
import { requireThat } from '@gateway/ai-core';
import limit from 'p-limit';
import {
  transcriptionLimits,
  type TranscriptionCheck,
  type ImagesCatalog,
  type OutputSample,
  type ConversationCatalog,
  type ConversationSample,
  type ConversationOperation,
  type MultimodalCatalog,
  type MultimodalOperation,
  type TextSample,
  type OperationEntry,
  type VerificationEntry,
  type VerificationSample,
} from '@gateway/contracts/operations.ts';
import { testOnly } from '@api/common/http.ts';

// 配置提交和失效一起对验证视图及选模可见。锁不跨上游请求、轮询或会话。
export const withConfiguration = limit(1);
type CatalogEntry =
  | AsrCatalog['verification'][number]
  | TranscriptCatalog['verification'][number]
  | TranscriptionJobsCatalog['verification'][number]
  | TranscriptionCatalog['verification'][number]
  | AlignmentCatalog['verification'][number]
  | SpeechCatalog['verification'][number]
  | DetectionCatalog['verification'][number]
  | VerificationEntry
  | ImagesCatalog['verification'][number];
type Result = { order: number; entry: CatalogEntry };
type Groups = Map<string, Result | undefined>;
const spaces = new Map<string, Map<string, Groups>>();
const independent = new WeakSet<Groups>();
function scopes() {
  // 工作台试转写已有独立的 studio 组。公开样本另按稳定项目归属分区。
  const owner = projectOwner() ?? 'local';
  const groups = spaces.get(owner) ?? new Map<string, Groups>();
  spaces.set(owner, groups);
  return groups;
}
type Scope = 'primary' | 'editPrimary' | 'studio' | SpecialPurpose;
const allScopes: Scope[] = ['primary', 'editPrimary', 'studio', ...specials];
const scopeKey = (alias: string, scope: Scope) => scope + ':' + alias;

// 只在配置锁内签发和核对。每个已展示的目标持有一个随机值，配置提交后废弃。
const targets = new Map<string, { id: string; sessions: WeakMap<Grant, string> }>();
export function studioTarget(alias: string) {
  const target = targets.get(alias) ?? { id: randomUUID(), sessions: new WeakMap<Grant, string>() };
  targets.set(alias, target);
  const grant = context.getStore()?.grant;
  if (grant?.owner !== 'studio') return target.id;
  const ref = target.sessions.get(grant) ?? randomUUID();
  target.sessions.set(grant, ref);
  return ref;
}

export function currentTarget(alias: string, ref: string) {
  return targets.has(alias) && studioTarget(alias) === ref;
}

export function checkStudioTarget(alias: string | undefined, ref: unknown) {
  requireThat(
    alias && typeof ref === 'string' && currentTarget(alias, ref),
    '发送目标已失效，请刷新设置并重新确认',
    409,
    'UNAVAILABLE',
  );
}
const group = (op: string, format?: string | null) => op + ':' + (format ?? '');
function sampleGroup(op: string, conditions: CatalogEntry['conditions']) {
  if (op === 'realtime_asr' && 'mode' in conditions) return group(op, conditions.mode);
  if (op === 'realtime_transcript' && 'transcription' in conditions) return group(op, conditions.transcription);
  if (op === 'transcription_job' && 'mode' in conditions && 'format' in conditions)
    return group(op + ':' + conditions.mode, conditions.format);
  if ('emotion' in conditions) return group(op + ':extended', conditions.format);
  if ('source' in conditions) return group(op, conditions.source);
  if ('output' in conditions) return group(op, 'output');
  return group(op, 'format' in conditions ? conditions.format : null);
}
let sequence = 0;

export function forget(alias: string) {
  changeModel(alias);
  expireTests(alias, undefined, undefined, true);
  targets.delete(alias);
  for (const space of spaces.values()) for (const scope of allScopes) {
    const key = scopeKey(alias, scope);
    space.get(key)?.clear();
    space.delete(key);
  }
}

export function invalidate(alias: string, role?: 'primary' | 'editPrimary' | SpecialPurpose, bindings?: Bindings) {
  if (!role) changeModel(alias);
  expireTests(alias, role, bindings);
  if (!role || role === 'primary') targets.delete(alias);
  for (const space of spaces.values()) for (const scope of allScopes) {
    // 仅切换基础默认时，显式绑定在相同模型上的专项保持原有结论。
    const inherited = isSpecial(scope) && !bindings?.has(scope);
    if (role && role !== scope && !(role === 'primary' && (scope === 'studio' || inherited))) continue;
    const key = scopeKey(alias, scope);
    const previous = space.get(key);
    if (previous && !(role && independent.has(previous))) expire(space, key, previous);
  }
}

// 旧请求只持有旧 Map，切回原目标也不能回填。项目改绑不触碰工作台和其他用途。
function expire(space: Map<string, Groups>, key: string, previous: Groups) {
  space.set(key, new Map(Array.from(previous.keys(), (id) => [id, undefined])));
  previous.clear();
}
export function invalidateProject(owner: string, purpose: Purpose, alias: string) {
  const space = spaces.get(owner);
  const key = scopeKey(alias, isSpecial(purpose) ? purpose : purpose === 'image_edit' ? 'editPrimary' : 'primary');
  const previous = space?.get(key);
  if (space && previous) expire(space, key, previous);
}

// 选模时绑定配置，受理后分配顺序，确定终态才覆盖结果。无结论无需占位。
export function capture(alias: string, edit = false, purpose?: SpecialPurpose, route?: RouteSnapshot) {
  return captureScope(alias, purpose ?? (edit ? 'editPrimary' : 'primary'), route);
}

export function captureStudio(alias: string) {
  return captureScope(alias, 'studio');
}

function captureScope(alias: string, scope: Scope, route?: RouteSnapshot) {
  const key = scopeKey(alias, scope);
  const space = scopes();
  const groups = space.get(key) ?? new Map<string, Result | undefined>();
  if (route?.projectMode === 'assign') independent.add(groups);
  space.set(key, groups);
  return (
    sample:
      | Exclude<VerificationSample, { operation: 'chat' }>
      | TextSample
      | ConversationSample
      | OutputSample
      | DetectionSample
      | AsrSample
      | TranscriptSample
      | TranscriptionJobSample
      | TranscriptionSample
      | AlignmentSample
      | SpeechSample,
    cancelled?: () => boolean,
  ) => {
    const order = ++sequence;
    const id = sampleGroup(sample.operation, sample.conditions);
    return (code?: string) => {
      if (cancelled?.() || space.get(key) !== groups || (groups.get(id)?.order ?? 0) >= order)
        return;
      const entry: CatalogEntry = {
        ...sample,
        source: testOnly ? 'mock' : 'upstream',
        checkedAt: new Date().toISOString(),
        ...(code ? ({ status: 'failed', code } as const) : ({ status: 'verified' } as const)),
      };
      groups.set(id, { order, entry });
    };
  };
}

export function asrVerification(
  alias: string, mode: 'manual' | 'auto',
): AsrCatalog['verification'][number] {
  const operation = 'realtime_asr';
  const groups = scopes().get(scopeKey(alias, 'primary'));
  const id = group(operation, mode);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation) return sample;
  return { operation, conditions: { mode }, status: groups?.has(id) ? 'stale' : 'unverified' };
}

export function transcriptVerification(
  alias: string, transcription: Transcription,
): TranscriptCatalog['verification'][number] {
  const operation = 'realtime_transcript';
  const groups = scopes().get(scopeKey(alias, operation));
  const id = group(operation, transcription);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation) return sample;
  return { operation, conditions: { transcription }, status: groups?.has(id) ? 'stale' : 'unverified' };
}

export function jobVerification(
  alias: string,
  format: TranscriptionJobSample['conditions']['format'],
  mode: TranscriptionJobSample['conditions']['mode'],
): TranscriptionJobsCatalog['verification'][number] {
  const operation = 'transcription_job';
  const groups = scopes().get(scopeKey(alias, operation));
  const conditions = { format, mode };
  const id = sampleGroup(operation, conditions);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation) return sample;
  return { operation, conditions, status: groups?.has(id) ? 'stale' : 'unverified' };
}

export function detailedVerification(
  alias: string,
  format: TranscriptionSample['conditions']['format'],
): TranscriptionCatalog['verification'][number] {
  const operation = 'transcription_detailed';
  const groups = scopes().get(scopeKey(alias, operation));
  const id = group(operation, format);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation) return sample;
  return { operation, conditions: { format }, status: groups?.has(id) ? 'stale' : 'unverified' };
}

export function alignmentVerification(
  alias: string,
  format: AlignmentSample['conditions']['format'],
): AlignmentCatalog['verification'][number] {
  const operation = 'speech_alignment';
  const groups = scopes().get(scopeKey(alias, operation));
  const id = group(operation, format);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation) return sample;
  return { operation, conditions: { format }, status: groups?.has(id) ? 'stale' : 'unverified' };
}

export function speechVerification(
  alias: string,
  operation: SpeechOperation,
  format: AudioFormat | null,
): SpeechCatalog['verification'][number] {
  const groups = scopes().get(scopeKey(alias, operation === 'speech_stream' ? operation : 'primary'));
  const id = group(operation + ':extended', format);
  const sample = groups?.get(id)?.entry;
  if (sample?.operation === operation && 'language' in sample.conditions)
    return { ...sample, operation, conditions: sample.conditions };
  return { operation, conditions: { format }, status: groups?.has(id) ? 'stale' : 'unverified' };
}

function transcriptionEntries(groups?: Groups) {
  return transcriptionLimits.formats.map((format) => {
    const id = group('transcription', format);
    const entry = groups?.get(id)?.entry;
    return entry?.operation === 'transcription'
      ? entry
      : ({
          operation: 'transcription',
          conditions: { format },
          status: groups?.has(id) ? 'stale' : 'unverified',
        } as const);
  });
}

export function transcriptionChecks(alias: string): TranscriptionCheck[] {
  const targetRef = studioTarget(alias);
  return transcriptionEntries(scopes().get(scopeKey(alias, 'studio'))).map((sample) => ({
    alias,
    targetRef,
    ...sample,
  }));
}

export function verification(
  operations: DetectionCatalog['operations'], multimodal: true, images: 'detection',
): DetectionCatalog['verification'];
export function verification(
  operations: ConversationOperation[], multimodal: true, images: true,
): ImagesCatalog['verification'];
export function verification(operations: OperationEntry[]): VerificationEntry[];
export function verification(
  operations: MultimodalOperation[],
  multimodal: true,
): MultimodalCatalog['verification'];
export function verification(
  operations: ConversationOperation[],
  multimodal: true,
): ConversationCatalog['verification'];
export function verification(
  operations: (OperationEntry | ConversationOperation | DetectionOperation)[],
  multimodal = false,
  images: boolean | 'detection' = false,
) {
  const entries: CatalogEntry[] = [];
  for (const op of operations) {
    if (op.status !== 'callable') continue;
    const { operation, alias } = op;
    const groups = scopes().get(
      scopeKey(alias, isSpecial(operation) ? operation : operation === 'image_edit' ? 'editPrimary' : 'primary'),
    );
    const add = (empty: Extract<CatalogEntry, { status: 'unverified' | 'stale' }>) => {
      const id = sampleGroup(operation, empty.conditions);
      const selected = operation === 'chat' && 'format' in empty.conditions && empty.conditions.format !== 'text'
        ? scopes().get(scopeKey(alias, 'structured')) : groups;
      entries.push(
        selected?.get(id)?.entry ?? {
          ...empty,
          status: selected?.has(id) ? 'stale' : 'unverified',
        },
      );
    };
    if (operation === 'image_detect') {
      for (const source of op.limits.sources)
        add({ operation, status: 'unverified', conditions: { source } });
    } else if (operation === 'speech' || operation === 'speech_stream') {
      for (const { format } of op.limits.formats) {
        if (operation === 'speech')
          add({ operation, status: 'unverified', conditions: { format } });
        else if (format !== 'wav') add({ operation, status: 'unverified', conditions: { format } });
      }
    } else if (operation === 'transcription') {
      entries.push(...transcriptionEntries(groups));
    } else if (operation === 'vision' || operation === 'chat') {
      // 两个视图共享同一个普通文本样本，仅旧视图隐藏格式。
      const id = group(operation, 'text');
      const sample = groups?.get(id)?.entry;
      const status = groups?.has(id) ? 'stale' : 'unverified';
      if (operation === 'chat' && !multimodal) {
        entries.push(
          sample?.operation === 'chat'
            ? { ...sample, operation, conditions: {} }
            : { operation, conditions: {}, status },
        );
      } else if ('responseFormats' in op.limits) {
        for (const format of op.limits.responseFormats)
          add({ operation, status: 'unverified', conditions: { format } });
      }
    } else {
      if (operation === 'image_generate' || operation === 'image_edit') {
        add({ operation, status: 'unverified', conditions: {} });
        if (images === true) add({ operation, status: 'unverified', conditions: { output: null } });
      } else add({ operation, status: 'unverified', conditions: {} });
    }
  }
  return entries;
}
