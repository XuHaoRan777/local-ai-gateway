import { classicTtsRoute } from './qwen-tts.ts';
import { omniRoute } from './qwen-omni.ts';
import { qwenAudio } from './qwen-audio.ts';

export const capabilitiesList = ['image', 'text', 'speech', 'realtime'] as const;
export type Capability = (typeof capabilitiesList)[number];
export const labels: Record<Capability, string> = {
  image: '图像',
  text: '文本',
  speech: '语音合成',
  realtime: '实时语音',
};
export const protocols = [
  'OpenAI',
  'Gemini',
  'Seedream',
  'Qwen Image',
  'configurable-http',
  'Chat Completions',
  'Responses',
  'Gemini Text',
  'Anthropic Messages',
  'OpenAI Speech',
  'Gemini TTS',
  'Qwen TTS',
  'MiniMax T2A',
  'OpenAI Realtime',
  'Gemini Live',
  'Qwen Omni Realtime',
] as const;
export type Protocol = (typeof protocols)[number];
const gemRoute = '/v1beta/models/{{model}}:generateContent';
const gemVoices = ['Kore', 'Puck', 'Aoede', 'Zephyr', 'Charon'];
type Spec = { kind: Capability; route: string; voices?: string[]; speed?: boolean; inputRate?: number };
export const specs: Record<Protocol, Spec> = {
  OpenAI: { kind: 'image', route: '/v1/images/generations' },
  Gemini: { kind: 'image', route: gemRoute },
  'Qwen Image': { kind: 'image', route: '/api/v1/services/aigc/multimodal-generation/generation' },
  Seedream: { kind: 'image', route: '/api/v3/images/generations' },
  'configurable-http': { kind: 'image', route: '' },
  'Chat Completions': { kind: 'text', route: '/v1/chat/completions' },
  Responses: { kind: 'text', route: '/v1/responses' },
  'Gemini Text': { kind: 'text', route: gemRoute },
  'Anthropic Messages': { kind: 'text', route: '/v1/messages' },
  'OpenAI Speech': {
    kind: 'speech',
    route: '/v1/audio/speech',
    voices: ['alloy', 'coral', 'echo', 'nova', 'shimmer'],
    speed: true,
  },
  'Gemini TTS': { kind: 'speech', route: gemRoute, voices: gemVoices },
  'Qwen TTS': {
    kind: 'speech',
    route: classicTtsRoute,
    voices: ['Cherry'],
  },
  'MiniMax T2A': { kind: 'speech', route: '/v1/t2a_v2', voices: ['male-qn-qingse'], speed: true },
  'OpenAI Realtime': {
    kind: 'realtime',
    route: '/v1/realtime',
    voices: ['marin', 'cedar', 'alloy', 'coral'],
    inputRate: 24000,
  },
  'Gemini Live': {
    kind: 'realtime',
    route: '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    voices: gemVoices,
    inputRate: 16000,
  },
  'Qwen Omni Realtime': {
    kind: 'realtime',
    route: omniRoute,
    voices: ['Tina'],
    inputRate: 16000,
  },
};
export const kindOf = (m: { protocol: Protocol }) => specs[m.protocol].kind;
type VoiceModel = { protocol: Protocol; upstream?: string; voices?: string[] };
export function voiceList(m: VoiceModel, base = '') {
  const audio = qwenAudio(m.protocol);
  if (audio && m.upstream) {
    const voices = audio.choices(m.upstream, base, m.voices);
    if (voices.length) return voices;
  }
  return m.voices?.length ? m.voices : (specs[m.protocol].voices ?? []);
}
export function describe(
  m: VoiceModel & {
    name: string;
    alias: string;
    primary: boolean;
    editPrimary?: boolean;
    vision: boolean;
  },
  base = '',
  studio = false,
) {
  const voices = voiceList(m, base);
  const audio = studio && qwenAudio(m.protocol);
  const { kind, speed, inputRate } = specs[m.protocol];
  return {
    name: m.name,
    alias: m.alias,
    primary: m.primary,
    ...(kind === 'image' ? { editPrimary: !!m.editPrimary } : {}),
    kind,
    vision: kind === 'text' && m.vision,
    voices,
    ...(audio ? { voiceLabels: audio.labels(voices) } : {}),
    speed: !!speed,
    inputRate,
    outputRate: inputRate ? 24000 : undefined,
  };
}
export type Entry = ReturnType<typeof describe>;
export const vendors = [
  'OpenAI',
  'Google Gemini',
  '阿里百炼',
  '火山方舟',
  'DeepSeek',
  '智谱 GLM',
  'MiniMax',
  'Anthropic',
  '自定义',
] as const;
export type Vendor = (typeof vendors)[number];
type VendorConfig = {
  base: string;
  auth: 'bearer' | 'x-goog-api-key' | 'x-api-key';
  protocols: readonly Protocol[];
  chat?: string;
};
export const providers: Record<Vendor, VendorConfig> = {
  OpenAI: {
    base: 'https://api.openai.com',
    auth: 'bearer',
    protocols: ['OpenAI', 'Responses', 'Chat Completions', 'OpenAI Speech', 'OpenAI Realtime'],
  },
  'Google Gemini': {
    base: 'https://generativelanguage.googleapis.com',
    auth: 'x-goog-api-key',
    protocols: ['Gemini', 'Gemini Text', 'Gemini TTS', 'Gemini Live'],
  },
  阿里百炼: {
    base: 'https://dashscope.aliyuncs.com',
    auth: 'bearer',
    protocols: ['Chat Completions', 'Qwen Image', 'Qwen TTS', 'Qwen Omni Realtime'],
    chat: '/compatible-mode/v1/chat/completions',
  },
  火山方舟: {
    base: 'https://ark.cn-beijing.volces.com',
    auth: 'bearer',
    protocols: ['Seedream', 'Chat Completions'],
    chat: '/api/v3/chat/completions',
  },
  '智谱 GLM': {
    base: 'https://open.bigmodel.cn',
    auth: 'bearer',
    protocols: ['Chat Completions'],
    chat: '/api/paas/v4/chat/completions',
  },
  DeepSeek: {
    base: 'https://api.deepseek.com',
    auth: 'bearer',
    protocols: ['Chat Completions'],
    chat: '/chat/completions',
  },
  MiniMax: { base: 'https://api.minimaxi.com', auth: 'bearer', protocols: ['MiniMax T2A'] },
  Anthropic: { base: 'https://api.anthropic.com', auth: 'x-api-key', protocols: ['Anthropic Messages'] },
  自定义: { base: '', auth: 'bearer', protocols },
};
