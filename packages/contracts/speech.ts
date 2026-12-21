import type { z } from 'zod';
import type { apiInputs, Model } from './index.ts';
import { plus31 } from './qwen-voices.ts';
import { voiceCapabilities } from './voices.ts';
import { speechLimits } from './operations.ts';

export type SynthesisInput = z.infer<typeof apiInputs.speech>;
export type AlignedInput = z.infer<typeof apiInputs.speechAligned> & { format: 'wav' | 'pcm' };
export type AudioFormat = NonNullable<SynthesisInput['format']>;
export type AudioMetadata = {
  format: AudioFormat;
  codec: string;
  sampleRate: number;
  channels: number;
  source: 'native' | 'wrapped' | 'unwrapped';
  durationMs?: number;
};

export function plusVoice(model: Model, voice: string) {
  return (
    model.protocol === 'Qwen TTS' &&
    model.upstream === 'qwen-audio-3.1-tts-plus' &&
    Object.hasOwn(plus31, voice)
  );
}

// 同一投影用于公共预检与只读目录，工作台和旧视图保留原限制。
export function synthesisOptions(model: Model, voice: string, stream: boolean) {
  const extended = plusVoice(model, voice);
  const languages: ('zh' | 'en')[] = extended ? ['zh', 'en'] : [];
  const emotions: ('happy' | 'sad')[] = extended ? ['happy', 'sad'] : [];
  const caps = voiceCapabilities(model, voice);
  const { formats: existing, ...limits } = speechLimits(caps, stream);
  const gemini = model.protocol === 'Gemini TTS';
  const formats: {
    format: AudioFormat | null;
    sampleRates: number[];
    sampleRateRequired: boolean;
    source: AudioMetadata['source'][];
  }[] = existing.map((row) => ({
    ...row,
    sampleRateRequired: false,
    source: gemini ? ['native', 'wrapped'] : ['native'],
  }));
  if (extended)
    formats.push({
      format: 'pcm',
      sampleRates: caps.sampleRates,
      sampleRateRequired: true,
      source: ['unwrapped'],
    });
  const defaultFormat =
    stream || model.protocol === 'OpenAI Speech' || model.protocol === 'MiniMax T2A'
      ? 'mp3'
      : caps.streaming
        ? 'provider'
        : 'wav';
  return {
    voice,
    formats,
    ...limits,
    speed: caps.speed,
    maxInputLength: caps.maxInputLength,
    languages,
    emotions,
    defaults: {
      format: defaultFormat,
      sampleRate: model.protocol === 'MiniMax T2A' ? 32000 : 'provider',
      controls: 'provider',
    },
    units: {
      sampleRate: 'Hz',
      speed: 'ratio',
      pitch: 'ratio',
      volume: 'level',
      length: 'codePoint',
    },
    exclusive: extended ? [['emotion', 'instructions']] : [],
  } as const;
}
export type SpeechOperation = 'speech' | 'speech_stream';
export function alignmentOptions(model: Model, voice: string) {
  if (!plusVoice(model, voice)) return;
  const { formats, defaults, ...controls } = synthesisOptions(model, voice, false);
  return {
    ...controls,
    defaults: { controls: defaults.controls },
    source: 'provider',
    granularities: ['character'],
    formats: formats.flatMap(({ format, sampleRates, source }) =>
      format === 'wav' || format === 'pcm'
        ? [{ format, sampleRates, source, sampleRateRequired: true as const }]
        : [],
    ),
  } as const;
}
export type AlignmentSample = {
  operation: 'speech_alignment';
  conditions: Pick<AlignedInput, 'voice' | 'format' | 'sampleRate'> & AlignedInput['alignment'];
};
export type AlignmentCatalog = {
  operations: {
    operation: 'speech_alignment';
    status: SpeechCatalog['operations'][number]['status'];
    alias?: string;
    voices: NonNullable<ReturnType<typeof alignmentOptions>>[];
  }[];
  verification: (
    | {
        operation: 'speech_alignment';
        conditions: { format: AlignedInput['format'] };
        status: 'stale' | 'unverified';
      }
    | (AlignmentSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};
export type AlignedSpeech = {
  audio: {
    base64: string;
    codec: 'pcm_s16le';
    sampleRate: number;
    channels: 1;
  } & ({ format: 'wav'; source: 'native' } | { format: 'pcm'; source: 'unwrapped' });
  durationMs: number;
  alignment: {
    source: 'provider';
    granularity: 'character';
    characters: { text: string; startMs: number; endMs: number }[];
  };
};
export type SpeechSample = {
  operation: SpeechOperation;
  conditions: {
    format: AudioFormat | null;
    voice: string;
    sampleRate: number | null;
    language: 'zh' | 'en' | null;
    emotion: 'happy' | 'sad' | null;
    instructions: boolean;
  };
};
export type SpeechCatalog = {
  operations: {
    operation: SpeechOperation;
    status: 'unconfigured' | 'disabled' | 'unsupported' | 'callable';
    alias?: string;
    voices: ReturnType<typeof synthesisOptions>[];
  }[];
  verification: (
    | {
        operation: SpeechOperation;
        conditions: { format: AudioFormat | null };
        status: 'stale' | 'unverified';
      }
    | (SpeechSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};
