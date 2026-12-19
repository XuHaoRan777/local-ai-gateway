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
const models = new Map<string, Record<string, string>>([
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
export const qwenTtsModels = [...models.keys()];
const systemNames = new Map([...models.values()].flatMap((voices) => Object.entries(voices)));
const defaultPaths = new Set([
  '',
  '/api/v1',
  '/v1',
  '/v1/audio/speech',
  '/compatible-mode/v1',
  '/compatible-mode/v1/chat/completions',
  classicTtsRoute,
  audioTtsRoute,
]);

function hostname(raw: string) {
  return URL.canParse(raw) ? new URL(raw).hostname : '';
}

// 仅替换路径。保留中转站显式指定的非标准路径，不改写带账号、查询串等非法地址。
export function qwenEndpoint(upstream: string, raw: string) {
  const url = raw.trim();
  const id = upstream.trim();
  if (
    !models.has(id) ||
    !/^https?:\/\/[^/?#@\s\\]+(?:\/[^?#\s\\]*)?$/.test(url) ||
    !URL.canParse(url)
  )
    return raw;
  const { origin, pathname, hostname } = new URL(url);
  if (
    !hostname.endsWith('.maas.aliyuncs.com') &&
    !/^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(hostname) &&
    !defaultPaths.has(pathname.replace(/\/$/, ''))
  )
    return raw;
  return origin + (id.startsWith('qwen-audio-') ? audioTtsRoute : classicTtsRoute);
}

export function customQwenVoices(saved: readonly string[]) {
  return saved.filter((id) => !systemNames.has(id));
}

export function qwenVoiceChoices(upstream: string, url: string, saved: readonly string[] = []) {
  let voices = models.get(upstream.trim());
  if (!voices) return [...saved];
  const host = hostname(url.trim());
  if (
    voices === flashBeijing &&
    (host === 'dashscope-intl.aliyuncs.com' ||
      /\.(?:ap-southeast-1|eu-central-1)\.maas\.aliyuncs\.com$/.test(host))
  ) {
    voices = flashGlobal;
  }
  const ids = Object.keys(voices);
  const preferred = saved.filter((id) => Object.hasOwn(voices, id) || !systemNames.has(id));
  return [...new Set([...preferred, ...ids])];
}

export function qwenVoiceLabels(voices: readonly string[]) {
  // 切换默认音色会重排列表，自定义音色的显示序号要保持稳定。
  const custom = customQwenVoices(voices).sort();
  return voices.map((id) => systemNames.get(id) ?? '自定义音色 ' + (custom.indexOf(id) + 1));
}
