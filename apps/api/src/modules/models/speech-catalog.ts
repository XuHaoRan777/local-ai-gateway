import { voiceList } from '@gateway/contracts/catalog.ts';
import { synthesisOptions, type SpeechCatalog } from '@gateway/contracts/speech.ts';
import { operations, type ModelRow } from './operations.ts';
import { speechVerification } from './verification.ts';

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
