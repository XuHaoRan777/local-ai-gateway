import { omniModels, omniRoute } from './qwen-omni.ts';
import { audioTtsRoute, classicTtsRoute, ttsModels, ttsVoices } from './qwen-tts.ts';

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
const ttsIds = new Set([...ttsModels.values()].flatMap((voices) => Object.keys(voices)));

// 只替换路径，保留中转站的显式非标准路径。非法地址交由原校验拒绝。
function withRoute(raw: string, route: string) {
  const url = raw.trim();
  if (!/^https?:\/\/[^/?#@\s\\]+(?:\/[^?#\s\\]*)?$/.test(url) || !URL.canParse(url)) return raw;
  const { origin, pathname, hostname } = new URL(url);
  const path = pathname.replace(/\/$/, '');
  if (
    !hostname.endsWith('.maas.aliyuncs.com') &&
    !/^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(hostname) &&
    !defaultPaths.has(path) &&
    !(route === omniRoute && (path === '/v1/realtime' || path === omniRoute))
  )
    return raw;
  return origin + route;
}

function catalog(kind: 'tts' | 'omni') {
  const realtime = kind === 'omni';
  const models = realtime ? omniModels : ttsModels;
  // 同一个 ID 在实时和合成模型上可能有不同的中文名。
  const names = new Map([...models.values()].flatMap((voices) => Object.entries(voices)));
  const spaced = [...names.keys()].filter((id) => id.includes(' '));
  // 旧实时配置误填的合成专用音色不能当作复刻音色发送。
  const isCustom = (id: string) => !names.has(id) && !(realtime && ttsIds.has(id));
  const custom = (saved: readonly string[]) => saved.filter(isCustom);

  function endpoint(upstream: string, raw: string) {
    const id = upstream.trim();
    if (!models.has(id)) return raw;
    const route = realtime
      ? omniRoute
      : id.startsWith('qwen-audio-')
        ? audioTtsRoute
        : classicTtsRoute;
    return withRoute(raw, route);
  }

  function choices(upstream: string, url: string, saved: readonly string[] = []) {
    const id = upstream.trim();
    const voices = realtime ? models.get(id) : ttsVoices(id, url);
    if (!voices) return [...saved];
    const preferred = saved.filter((key) => Object.hasOwn(voices, key) || isCustom(key));
    return [...new Set([...preferred, ...Object.keys(voices)])];
  }

  function labels(voices: readonly string[]) {
    // 切换默认音色会重排列表，自定义音色的显示序号要保持稳定。
    const customIds = voices.filter((id) => !names.has(id)).sort();
    return voices.map((id) => names.get(id) ?? '自定义音色 ' + (customIds.indexOf(id) + 1));
  }

  return { ids: [...models.keys()], endpoint, choices, labels, custom, spaced };
}

export const qwenTts = catalog('tts');
export const qwenOmni = catalog('omni');

export function qwenAudio(protocol: string) {
  if (protocol === 'Qwen TTS') return qwenTts;
  if (protocol === 'Qwen Omni Realtime') return qwenOmni;
}
