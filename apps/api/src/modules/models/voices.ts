import type { Model } from '@gateway/contracts';
import { kindOf, specs, voiceList } from '@gateway/contracts/catalog.ts';
import { realtimeLimits, speechLimits } from '@gateway/contracts/operations.ts';
import { voiceCapabilities, type VoiceEntry } from '@gateway/contracts/voices.ts';
import { omniModels } from '@gateway/contracts/qwen-omni.ts';
import { ttsVoices } from '@gateway/contracts/qwen-tts.ts';
import { voiceTags } from './voice-tags.ts';

export function voiceEntries(model: Model, base: string): VoiceEntry[] {
  const kind = kindOf(model);
  if (kind !== 'speech' && kind !== 'realtime') return [];
  const { protocol, upstream, alias } = model;
  const names: Record<string, string> | undefined =
    protocol === 'Qwen TTS'
      ? ttsVoices(upstream, base)
      : protocol === 'Qwen Omni Realtime'
        ? omniModels.get(upstream)
        : undefined;
  return [...new Set(voiceList(model, base))].map((id): VoiceEntry => {
    const known = names && Object.hasOwn(names, id);
    const identity = {
      alias,
      id,
      name: known ? names[id] : id,
      ...(known ? voiceTags(kind, upstream, id) : { languages: [], styles: [] }),
    };
    if (kind === 'realtime') {
      return {
        ...identity,
        kind,
        limitsSource: 'model',
        limits: {
          realtime: realtimeLimits,
          inputRate: specs[protocol].inputRate!,
          outputRate: 24000,
        },
      };
    }
    const caps = voiceCapabilities(model, id);
    const stream = speechLimits(caps, true);
    return {
      ...identity,
      kind,
      limitsSource: known && upstream.startsWith('qwen-audio-') ? 'voice' : 'model',
      limits: {
        maxInputLength: caps.maxInputLength,
        speed: caps.speed,
        speech: speechLimits(caps, false),
        ...(stream.formats.length ? { speech_stream: stream } : {}),
      },
    };
  });
}
