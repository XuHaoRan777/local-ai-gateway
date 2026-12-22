import type { z } from 'zod';
import type { apiInputs, Model } from './index.ts';
import { isQwenAudio } from './catalog.ts';
import { plus31 } from './qwen-voices.ts';
import { voiceCapabilities } from './voices.ts';
import { speechLimits } from './operations.ts';

export type SynthesisInput = z.infer<typeof apiInputs.speech>;
export type AudioFormat = NonNullable<SynthesisInput['format']>;
export type AudioMetadata = {
  format: AudioFormat;
  codec: string;
  sampleRate: number;
  channels: number;
  source: 'native' | 'wrapped' | 'unwrapped';
  durationMs: number;
};

export function plusVoice(model: Model, voice: string) {
  return (
    model.protocol === 'Qwen TTS' &&
    model.upstream === 'qwen-audio-3.1-tts-plus' &&
    Object.hasOwn(plus31, voice)
  );
}

// 同一投影用于公共预检与只读目录，工作台和旧视图保留原限制。
export function synthesisOptions(model: Model, voice: string) {
  const extended = plusVoice(model, voice);
  const languages: ('zh' | 'en')[] = extended ? ['zh', 'en'] : [];
  const emotions: ('happy' | 'sad')[] = extended ? ['happy', 'sad'] : [];
  const caps = voiceCapabilities(model, voice);
  const { formats: existing, ...limits } = speechLimits(caps);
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
    model.protocol === 'OpenAI Speech' || model.protocol === 'MiniMax T2A'
      ? 'mp3'
      : isQwenAudio(model)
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
export type SpeechSample = {
  operation: 'speech';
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
    operation: 'speech';
    status: 'unconfigured' | 'disabled' | 'unsupported' | 'callable';
    alias?: string;
    voices: ReturnType<typeof synthesisOptions>[];
  }[];
  verification: (
    | {
        operation: 'speech';
        conditions: { format: AudioFormat | null };
        status: 'stale' | 'unverified';
      }
    | (SpeechSample & { checkedAt: string; source: 'mock' | 'upstream' } & (
          { status: 'verified' } | { status: 'failed'; code: string }
        ))
  )[];
};
