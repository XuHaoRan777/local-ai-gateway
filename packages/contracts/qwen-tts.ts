import {
  plus31,
  chinese31,
  english31,
  other31,
  international31,
  plus30,
  flash30,
  qwen3,
} from './qwen-voices.ts';

export const audioTtsRoute = '/api/v1/services/audio/tts/SpeechSynthesizer';
export const classicTtsRoute = '/api/v1/services/aigc/multimodal-generation/generation';

const flashGlobal = { ...plus31, ...english31, ...international31 };
const flashBeijing = { ...plus31, ...chinese31, ...english31, ...other31, ...international31 };
const classicVoices = { ...qwen3, Ebona: '诡婆婆' };
function classic(...ids: (keyof typeof classicVoices)[]) {
  return Object.fromEntries(ids.map((id) => [id, classicVoices[id]]));
}
const original = classic('Cherry', 'Serena', 'Ethan', 'Chelsie');
const dialects = { ...original, ...classic('Jada', 'Dylan', 'Sunny') };
const instruct = classic(
  'Cherry',
  'Serena',
  'Ethan',
  'Chelsie',
  'Momo',
  'Vivian',
  'Moon',
  'Maia',
  'Kai',
  'Nofish',
  'Bella',
  'Eldric Sage',
  'Mia',
  'Mochi',
  'Bellona',
  'Vincent',
  'Bunny',
  'Neil',
  'Elias',
  'Arthur',
  'Nini',
  'Ebona',
  'Seren',
  'Pip',
  'Stella',
);

// 只匹配已知的非实时型号。实时、音色设计、复刻和未识别的转发模型不套用相近型号。
export const ttsModels = new Map<string, Record<string, string>>([
  ['qwen-audio-3.1-tts-plus', plus31],
  ['qwen-audio-3.1-tts-flash', flashBeijing],
  ['qwen-audio-3.0-tts-plus', plus30],
  ['qwen-audio-3.0-tts-flash', flash30],
  ['qwen3-tts-flash', qwen3],
  ['qwen3-tts-flash-2025-11-27', classicVoices],
  [
    'qwen3-tts-flash-2025-09-18',
    classic(
      'Cherry',
      'Ethan',
      'Nofish',
      'Jennifer',
      'Ryan',
      'Katerina',
      'Elias',
      'Jada',
      'Dylan',
      'Li',
      'Marcus',
      'Roy',
      'Peter',
      'Sunny',
      'Eric',
      'Rocky',
      'Kiki',
    ),
  ],
  ['qwen3-tts-instruct-flash', instruct],
  ['qwen3-tts-instruct-flash-2026-01-26', instruct],
  ['qwen-tts', original],
  ['qwen-tts-2025-04-10', original],
  ['qwen-tts-latest', dialects],
  ['qwen-tts-2025-05-22', dialects],
]);

export function ttsVoices(upstream: string, url: string) {
  const voices = ttsModels.get(upstream);
  if (voices !== flashBeijing) return voices;
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return host === 'dashscope-intl.aliyuncs.com' ||
    /\.(?:ap-southeast-1|eu-central-1)\.maas\.aliyuncs\.com$/.test(host)
    ? flashGlobal
    : flashBeijing;
}
