import type { Connection, Model } from '../../../contracts/index.ts';
import {
  detailedLimits,
  type AppliedTranscription,
  type TranscriptionOptions,
} from '../../../contracts/transcription.ts';
import { requireThat } from '../providers/request.ts';
import { transcriptionPlan } from './index.ts';

export function detailedPlan(c: Connection, m: Model, key: string, options: TranscriptionOptions) {
  const limits = detailedLimits(m);
  const { language = 'auto', keywords, punctuation, diarization, subtitle } = options;
  const timestamps = options.timestamps ?? (diarization || subtitle ? 'segment' : null);
  requireThat(
    limits &&
      limits.languages.includes(language) &&
      (!keywords || limits.keywords) &&
      (punctuation === undefined ||
        (punctuation && language !== 'auto' && limits.punctuation?.languages.includes(language))) &&
      (!timestamps || limits.timestamps.includes(timestamps)) &&
      !!diarization === (limits.diarization === 'required') &&
      (!subtitle || limits.subtitles.includes(subtitle)),
    '默认识别模型不支持这组选项，请查询转写目录',
    422,
    'UNAVAILABLE',
  );
  const req = transcriptionPlan(c, m, key);
  const body = req.body;
  const languageField = language === 'auto' ? null : limits.keywords ? 'languages[]' : 'language';
  if (languageField) body[languageField] = languageField === 'language' ? language : [language];
  if (keywords) body['keywords[]'] = keywords;
  if (punctuation)
    body.prompt =
      language === 'zh' ? '请使用自然的中文标点符号。' : 'Please use natural English punctuation.';
  if (diarization) {
    body.response_format = 'diarized_json';
    body.chunking_strategy = 'auto';
  } else if (timestamps) {
    body.response_format = 'verbose_json';
    body['timestamp_granularities[]'] = timestamps === 'both' ? ['segment', 'word'] : [timestamps];
  }
  const applied: AppliedTranscription = {
    language,
    languageField,
    keywordCount: keywords?.length ?? 0,
    keywordField: keywords ? 'keywords[]' : null,
    punctuation: punctuation ? 'prompt' : null,
    timestamps,
    diarization: !!diarization,
    subtitle: subtitle ?? null,
  };
  return { req, applied };
}
