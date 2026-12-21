import { purposeOf, voiceList } from '@gateway/contracts/catalog.ts';
import type { Connection } from '@gateway/contracts';
import {
  baseOf,
  defaultKinds,
  isSpecial,
  purposes,
  type Purpose,
  type PurposeCatalog,
  type PurposeEntry,
  type SpecialPurpose,
} from '@gateway/contracts/purposes.ts';
import type {
  ConversationOperation,
  OperationEntry,
  MultimodalOperation,
} from '@gateway/contracts/operations.ts';
import { detectionOperations, imageOperations, operations, type ModelRow } from './operations.ts';
import type { Bindings } from './purpose-routing.ts';
import {
  alignmentCatalog,
  speechCatalog,
  transcriptionCatalog,
  transcriptionJobsCatalog,
} from './speech-catalog.ts';
import { asrCatalog, transcriptCatalog } from './realtime-catalog.ts';
import { verification } from './verification.ts';

export type CatalogRow = ModelRow & { auth: Connection['auth']; timeout: number; shared: boolean };
export function selectedRows(rows: CatalogRow[], bindings: Bindings, p: Purpose) {
  const base = baseOf(p);
  const assigned = isSpecial(p) ? bindings.get(p) : undefined;
  if (assigned !== undefined) return rows.filter((row) => row.cfg.alias === assigned);
  const field = base === 'image_edit' ? 'editPrimary' : 'primary';
  return rows.filter(({ cfg }) => cfg[field] && purposeOf(cfg) === defaultKinds[base]);
}

// 专用项只在当前操作的局部视图中取代默认项，原模型和基础目录始终保留真实标记。
function effective(rows: CatalogRow[], bindings: Bindings, p: Purpose) {
  const selected = selectedRows(rows, bindings, p);
  if (!isSpecial(p) || !bindings.has(p)) return selected;
  return selected.map((row) => ({ ...row, cfg: { ...row.cfg, primary: true } }));
}

function project<T extends { status: string; alias?: string }>(
  entry: T,
  assigned: string | null | undefined,
): T {
  if (assigned === undefined || entry.status === 'callable') return entry;
  const copy = { ...entry };
  delete copy.alias;
  if ('providerSupport' in copy) copy.providerSupport = null;
  if (assigned === null) copy.status = 'disabled';
  else if (copy.status === 'unconfigured') copy.status = 'unsupported';
  return copy;
}

export class PurposeViews {
  constructor(
    readonly rows: CatalogRow[],
    readonly bindings: Bindings,
  ) {}

  private selected = (p: Purpose) => effective(this.rows, this.bindings, p);

  operations(mode?: false): OperationEntry[];
  operations(mode: true): MultimodalOperation[];
  operations(mode: 'conversation'): ConversationOperation[];
  operations(mode: boolean | 'conversation' = false) {
    const original =
      mode === 'conversation'
        ? operations(this.rows, mode)
        : mode
          ? operations(this.rows, true)
          : operations(this.rows);
    return original.map((entry) => {
      const p = entry.operation;
      if (
        p === 'chat' &&
        entry.status === 'callable' &&
        'responseFormats' in entry.limits &&
        this.bindings.has('structured') &&
        this.bindings.get('structured') !== entry.alias
      )
        return { ...entry, limits: { ...entry.limits, responseFormats: ['text'] as ['text'] } };
      if (!isSpecial(p) || !entry.adapted || !this.bindings.has(p)) return entry;
      const op = operations(this.selected(p), 'conversation').find((o) => o.operation === p)!;
      return project(op, this.bindings.get(p));
    });
  }

  detection() {
    const ops = this.operations('conversation');
    const detected = detectionOperations(
      operations(this.selected('image_detect'), 'conversation'),
    ).at(-1)!;
    return [...ops, project(detected, this.bindings.get('image_detect'))];
  }

  speech() {
    return speechCatalog(this.rows, this.operations());
  }

  private single<T extends { status: string; alias?: string }, V>(
    p: SpecialPurpose,
    make: (rows: CatalogRow[]) => { operations: T[]; verification: V[] },
  ) {
    const result = make(this.selected(p));
    return {
      operations: [project(result.operations[0], this.bindings.get(p))],
      verification: result.verification,
    };
  }

  alignment() {
    return this.single('speech_alignment', alignmentCatalog);
  }
  detailed() {
    return this.single('transcription_detailed', transcriptionCatalog);
  }
  jobs() {
    return this.single('transcription_job', transcriptionJobsCatalog);
  }
  transcripts() {
    return this.single('realtime_transcript', transcriptCatalog);
  }

  catalog(): PurposeCatalog {
    return { purposes: purposes.map((purpose) => this.entry(purpose)) };
  }

  entry(purpose: Purpose): PurposeEntry {
    const base = baseOf(purpose);
    const assigned = isSpecial(purpose) ? this.bindings.get(purpose) : undefined;
    const source: PurposeEntry['source'] = !isSpecial(purpose)
      ? 'default'
      : assigned === undefined
        ? 'inherited'
        : assigned === null
          ? 'off'
          : 'assigned';
    const common = { purpose, base, source };
    const unsupported = { ...common, status: 'unsupported', reason: 'unsupported' } as const;
    if (source === 'off') return { ...common, status: 'disabled', reason: 'off' };
    const rows = this.selected(purpose);
    if (!rows.length)
      return assigned ? unsupported : { ...common, status: 'unconfigured', reason: 'missing' };
    if (rows.length !== 1) return { ...common, status: 'unsupported', reason: 'conflict' };
    const { cfg, connected, base: url } = rows[0];
    if (purposeOf(cfg) !== defaultKinds[base]) return unsupported;
    if (!cfg.enabled || !connected)
      return {
        ...common,
        status: 'disabled',
        reason: !cfg.enabled ? 'model_disabled' : 'connection_disabled',
      };
    const selected = {
      ...common,
      status: 'callable',
      reason: 'selected',
      alias: cfg.alias,
    } as const;
    if (purpose === 'realtime_transcript') {
      const {
        operations: [op],
        verification,
      } = this.transcripts();
      if (op.status !== 'callable') return unsupported;
      // 公共用途目录不展开厂商识别型号。
      const { voices, ...rest } = op.limits;
      const limits = { ...rest, inputRecognition: undefined };
      return { ...selected, limits, voices, verification };
    }
    if (
      purpose === 'transcription_detailed' ||
      purpose === 'transcription_job' ||
      purpose === 'realtime_asr'
    ) {
      const {
        operations: [op],
        verification,
      } =
        purpose === 'realtime_asr'
          ? asrCatalog(rows)
          : purpose === 'transcription_job'
            ? this.jobs()
            : this.detailed();
      return op.status === 'callable'
        ? { ...selected, limits: op.limits, verification }
        : unsupported;
    }
    if (purpose === 'speech_alignment') {
      const {
        operations: [op],
        verification,
      } = this.alignment();
      return op.status === 'callable'
        ? { ...selected, voices: op.voices, verification }
        : unsupported;
    }
    const ops = operations(rows, 'conversation');
    if (purpose === 'image_detect') {
      const detection = detectionOperations(ops).find((o) => o.operation === 'image_detect')!;
      return detection.status === 'callable'
        ? {
            ...selected,
            limits: detection.limits,
            verification: verification([detection], true, 'detection'),
          }
        : unsupported;
    }
    const operation = purpose === 'structured' ? 'chat' : purpose;
    const op = ops.find((o) => o.operation === operation);
    if (!op || op.status !== 'callable') return unsupported;
    if (op.operation === 'chat') {
      const responseFormats = op.limits.responseFormats.filter(
        (f) => (f === 'text') === (purpose === 'chat'),
      );
      if (!responseFormats.length) return unsupported;
      const limits = { ...op.limits, responseFormats };
      return { ...selected, limits, verification: verification([{ ...op, limits }], true) };
    }
    const samples = verification([op], true, true);
    if (purpose === 'speech' || purpose === 'speech_stream') {
      const speech = speechCatalog(rows);
      return {
        ...selected,
        limits: op.limits,
        voices: speech.operations.find((o) => o.operation === purpose)!.voices,
        verification: [...samples, ...speech.verification.filter((s) => s.operation === purpose)],
      };
    }
    return {
      ...selected,
      limits: imageOperations(rows, [op])[0].limits,
      ...(purpose === 'realtime' ? { voices: voiceList(cfg, url) } : {}),
      verification: samples,
    };
  }
}
