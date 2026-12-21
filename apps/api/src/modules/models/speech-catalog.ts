import { voiceList } from '@gateway/contracts/catalog.ts';
import {
  alignmentOptions,
  synthesisOptions,
  type AlignmentCatalog,
  type SpeechCatalog,
} from '@gateway/contracts/speech.ts';
import { operations, type ModelRow } from './operations.ts';
import { alignmentVerification, speechVerification, detailedVerification } from './verification.ts';
import { detailedLimits, type TranscriptionCatalog } from '@gateway/contracts/transcription.ts';

export function transcriptionCatalog(rows: ModelRow[]): TranscriptionCatalog {
  const { alias, status } = operations(rows).find((op) => op.operation === 'transcription')!;
  const base = { operation: 'transcription_detailed', adapted: true } as const;
  const cfg = alias && rows.find((row) => row.cfg.alias === alias)?.cfg;
  const limits = cfg && detailedLimits(cfg);
  if (status !== 'callable' || !alias || !limits)
    return {
      operations: [{ ...base, providerSupport: null, ...(alias ? { alias } : {}),
        status: status === 'callable' ? 'unsupported' : status }],
      verification: [],
    };
  return {
    operations: [{ ...base, alias, status, providerSupport: true, limits }],
    verification: limits.formats.map((format) => detailedVerification(alias, format)),
  };
}

export function alignmentCatalog(rows: ModelRow[]): AlignmentCatalog {
  const { alias, status } = operations(rows).find((op) => op.operation === 'speech')!;
  const operation = 'speech_alignment';
  if (status !== 'callable' || !alias)
    return { operations: [{ operation, status, alias, voices: [] }], verification: [] };
  const { cfg, base } = rows.find((row) => row.cfg.alias === alias)!;
  const voices = voiceList(cfg, base).flatMap((id) => alignmentOptions(cfg, id) ?? []);
  return {
    operations: [{ operation, status: voices.length ? status : 'unsupported', alias, voices }],
    verification:
      voices[0]?.formats.map(({ format }) => alignmentVerification(alias, format)) ?? [],
  };
}

export function speechCatalog(rows: ModelRow[]): SpeechCatalog {
  const entries: SpeechCatalog['operations'] = [];
  const verification: SpeechCatalog['verification'] = [];
  for (const { operation, alias, status } of operations(rows)) {
    if (operation !== 'speech' && operation !== 'speech_stream') continue;
    if (status !== 'callable' || !alias) {
      entries.push({ operation, alias, status, voices: [] });
      continue;
    }
    const { cfg, base } = rows.find((row) => row.cfg.alias === alias)!;
    const voices = voiceList(cfg, base).map((id) =>
      synthesisOptions(cfg, id, operation === 'speech_stream'),
    );
    entries.push({ operation, alias, status, voices });
    const extended = voices.find((v) => v.languages.length);
    if (extended)
      for (const { format } of extended.formats)
        verification.push(speechVerification(alias, operation, format));
  }
  return { operations: entries, verification };
}
