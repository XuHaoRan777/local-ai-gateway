import type { Connection, Model } from './index.ts';

export const qwenFileProtocol = 'Qwen Audio ASR';
export const qwenFileModel = 'qwen-audio-3.1-asr-flash';
export const qwenFileRoute = '/api/v1/services/aigc/multimodal-generation/generation';

// 旧配置只有 OpenAI Transcription 可选。仅在原目标已经精确匹配时换用原生报文，绝不改址。
export function qwenFileMode(
  m: Pick<Model, 'protocol' | 'upstream' | 'template'>,
  c: Pick<Connection, 'base' | 'auth'>,
  mock = false,
) {
  const workspace = mock
    ? c.base === 'http://mock:9090'
    : /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(c.base);
  const match = workspace && m.upstream === qwenFileModel && m.template.route === qwenFileRoute;
  if (m.protocol !== qwenFileProtocol && !(match && m.protocol === 'OpenAI Transcription')) return;
  return match && c.auth === 'bearer' && !Object.keys(m.template.headers).length &&
    m.template.method === 'POST' && m.template.format === 'json' && !m.template.poll
    ? 'native' : 'invalid';
}
