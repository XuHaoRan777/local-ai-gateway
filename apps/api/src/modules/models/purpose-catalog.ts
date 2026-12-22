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
} from '@gateway/contracts/purposes.ts';
import type {
  ConversationOperation,
  OperationEntry,
  MultimodalOperation,
} from '@gateway/contracts/operations.ts';
import { detectionOperations, imageOperations, operations, type ModelRow } from './operations.ts';
import { assignment, type Bindings, type Overrides } from './purpose-routing.ts';
import {
  alignmentCatalog,
  speechCatalog,
  transcriptionCatalog,
  transcriptionJobsCatalog,
} from './speech-catalog.ts';
import { asrCatalog, transcriptCatalog } from './realtime-catalog.ts';
import { verification } from './verification.ts';

export type CatalogRow = ModelRow & { auth: Connection['auth']; timeout: number; shared: boolean };
export function selectedRows(
  rows: CatalogRow[],
  bindings: Bindings,
  p: Purpose,
  overrides?: Overrides,
) {
  const base = baseOf(p);
  const assigned = assignment(p, bindings, overrides);
  if (assigned !== undefined) return rows.filter((row) => row.cfg.alias === assigned);
  const field = base === 'image_edit' ? 'editPrimary' : 'primary';
  return rows.filter(({ cfg }) => cfg[field] && purposeOf(cfg) === defaultKinds[base]);
}

function project<T extends { status: string; alias?: string }>(
  entry: T,
  assigned: string | null | undefined,
  isolated = false,
): T {
  if ((!isolated && assigned === undefined) || entry.status === 'callable') return entry;
  const copy = { ...entry };
  delete copy.alias;
  if ('providerSupport' in copy) copy.providerSupport = null;
  if (assigned === null) copy.status = 'disabled';
  else if (assigned && copy.status === 'unconfigured') copy.status = 'unsupported';
  return copy;
}

export class PurposeViews {
  constructor(
    readonly rows: CatalogRow[],
    readonly bindings: Bindings,
    readonly overrides?: Overrides,
  ) {}

  private assigned = (p: Purpose) => assignment(p, this.bindings, this.overrides);

  // 只在当前用途的视图内改变角色。项目普通文本的选择不会改写全局识图的继承链。
  selected(p: Purpose) {
    const rows = selectedRows(this.rows, this.bindings, p, this.overrides);
    if (this.assigned(p) === undefined) return rows;
    const field = p === 'image_edit' ? 'editPrimary' : 'primary';
    return rows.map((row) => ({ ...row, cfg: { ...row.cfg, [field]: true } }));
  }

  defaults() {
    const selected = new Set<string>();
    let edit: string | undefined;
    for (const p of purposes) {
      if (isSpecial(p) || p === 'realtime_asr') continue;
      const entry = this.entry(p);
      if (entry.status !== 'callable') continue;
      if (p === 'image_edit') edit = entry.alias;
      else selected.add(entry.alias);
    }
    return this.rows.flatMap((row) => {
      const primary = selected.has(row.cfg.alias);
      const editPrimary = edit === row.cfg.alias;
      if (!primary && !editPrimary) return [];
      return [{ ...row, cfg: { ...row.cfg, primary, editPrimary } }];
    });
  }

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
    return original.map((originalEntry) => {
      const p = originalEntry.operation;
      const assigned = this.assigned(p);
      let entry = originalEntry;
      if (assigned !== undefined && (entry.adapted || this.overrides)) {
        const rows = this.selected(p);
        const ops =
          mode === 'conversation'
            ? operations(rows, mode)
            : mode
              ? operations(rows, true)
              : operations(rows);
        entry = ops.find((op) => op.operation === p)!;
      }
      if (
        entry.operation === 'chat' &&
        entry.status === 'callable' &&
        'responseFormats' in entry.limits &&
        (this.overrides || this.bindings.has('structured')) &&
        (this.selected('structured').length !== 1 ||
          this.selected('structured')[0].cfg.alias !== entry.alias)
      )
        return { ...entry, limits: { ...entry.limits, responseFormats: ['text'] as ['text'] } };
      if (!entry.adapted && !this.overrides) return entry;
      return project(entry, assigned, !!this.overrides);
    });
  }

  detection() {
    const ops = this.operations('conversation');
    const detected = detectionOperations(
      operations(this.selected('image_detect'), 'conversation'),
    ).at(-1)!;
    return [...ops, project(detected, this.assigned('image_detect'), !!this.overrides)];
  }

  speech() {
    return speechCatalog(this.rows, this.operations());
  }

  private single<T extends { status: string; alias?: string }, V>(
    p: Purpose,
    make: (rows: CatalogRow[]) => { operations: T[]; verification: V[] },
  ) {
    const result = make(this.selected(p));
    return {
      operations: [project(result.operations[0], this.assigned(p), !!this.overrides)],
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
  asr() {
    return this.single('realtime_asr', asrCatalog);
  }

  catalog(): PurposeCatalog {
    return { purposes: purposes.map((purpose) => this.entry(purpose)) };
  }

  entry(purpose: Purpose): PurposeEntry {
    const base = baseOf(purpose);
    const assigned = this.assigned(purpose);
    const source: PurposeEntry['source'] =
      assigned === undefined
        ? isSpecial(purpose)
          ? 'inherited'
          : 'default'
        : assigned === null
          ? 'off'
          : 'assigned';
    const local = this.overrides?.get(purpose);
    const projectMode = local === undefined ? 'inherit' : local === null ? 'off' : 'assign';
    const common = { purpose, base, source, ...(this.overrides ? ({ projectMode } as const) : {}) };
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
