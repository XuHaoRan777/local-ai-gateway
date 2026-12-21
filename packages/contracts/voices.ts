import type { Model } from './index.ts';
import { speechCapabilities } from './catalog.ts';
import type { realtimeLimits, speechLimits } from './operations.ts';

// 百炼 Qwen-Audio-TTS 音色表的特性支持列。仅对明确列出的型号与 ID 生效。
// https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list
export function voiceCapabilities(model: Model, id: string) {
  const caps = speechCapabilities(model);
  if (
    model.protocol === 'Qwen TTS' &&
    model.upstream === 'qwen-audio-3.0-tts-flash' &&
    ['loongmary', 'loongeva_v3.6', 'loongjohn'].includes(id)
  )
    caps.instructions = false;
  return caps;
}

type Voice = {
  alias: string;
  id: string;
  name: string;
  languages: string[];
  styles: string[];
  limitsSource: 'voice' | 'model';
};
type SpeechVoice = Voice & {
  kind: 'speech';
  limits: Pick<ReturnType<typeof speechCapabilities>, 'maxInputLength' | 'speed'> & {
    speech: ReturnType<typeof speechLimits>;
    speech_stream?: ReturnType<typeof speechLimits>;
  };
};
type LiveVoice = Voice & {
  kind: 'realtime';
  limits: { realtime: typeof realtimeLimits; inputRate: number; outputRate: number };
};
export type VoiceEntry = SpeechVoice | LiveVoice;
export type StudioVoice = (SpeechVoice & { targetRef: string }) | LiveVoice;
