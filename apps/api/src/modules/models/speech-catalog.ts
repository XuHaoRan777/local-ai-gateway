import { voiceList } from '@gateway/contracts/catalog.ts';
import { synthesisOptions, type SpeechCatalog } from '@gateway/contracts/speech.ts';
import { operations, type ModelRow } from './operations.ts';
import { speechVerification } from './verification.ts';

export function speechCatalog(rows: ModelRow[], ops = operations(rows)): SpeechCatalog {
  const { alias, status } = ops.find((op) => op.operation === 'speech')!;
  const operation = 'speech';
  if (status !== 'callable' || !alias)
    return { operations: [{ operation, alias, status, voices: [] }], verification: [] };
  const { cfg, base } = rows.find((row) => row.cfg.alias === alias)!;
  const voices = voiceList(cfg, base).map((id) => synthesisOptions(cfg, id));
  const extended = voices.find((v) => v.languages.length);
  return {
    operations: [{ operation, alias, status, voices }],
    verification: extended?.formats.map(({ format }) => speechVerification(alias, format)) ?? [],
  };
}
