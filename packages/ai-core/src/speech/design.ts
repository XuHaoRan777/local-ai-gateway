import type { Model, Connection } from '../../../contracts/index.ts';
import type { VoiceDesignInput } from '../../../contracts/voice-designs.ts';
import { qwenTts } from '../../../contracts/qwen-audio.ts';
import { audioTtsRoute } from '../../../contracts/qwen-tts.ts';
import { requestBase, requireThat, type RequestPlan } from '../providers/request.ts';

const plus = 'qwen-audio-3.1-tts-plus';
export function designOrigin(m: Model, c: Connection, mock = false) {
  const t = m.template;
  if (m.protocol !== 'Qwen TTS' || m.upstream !== plus || c.auth !== 'bearer' ||
      t.method !== 'POST' || t.format !== 'json' || t.poll || Object.keys(t.headers).length) return;
  const url = qwenTts.endpoint(plus, requestBase(c, m, '').url);
  if (!url.endsWith(audioTtsRoute)) return;
  const origin = url.slice(0, -audioTtsRoute.length);
  if (mock ? origin === 'http://mock:9090' :
    /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cn-beijing\.maas\.aliyuncs\.com$/.test(origin))
    return origin;
}

type Action = { action: 'create_voice'; prefix: string; input: VoiceDesignInput } |
  { action: 'query_voice' | 'delete_voice'; voice: string };
export function designPlan(origin: string, key: string, op: Action): RequestPlan {
  const body = op.action === 'create_voice' ? {
    input: {
      action: op.action, target_model: plus, prefix: op.prefix,
      voice_prompt: op.input.prompt, preview_text: op.input.previewText,
      language_hints: [/\p{Script=Han}/u.test(op.input.previewText) ? 'zh' : 'en'],
    },
    parameters: { sample_rate: 24000, response_format: 'wav' },
  } : { input: { action: op.action, voice_id: op.voice } };
  return {
    url: origin + '/api/v1/services/audio/tts/customization',
    method: 'POST', headers: { Authorization: 'Bearer ' + key }, format: 'json',
    files: [], body: { model: 'voice-enrollment', ...body },
  };
}

function valid(condition: unknown): asserts condition {
  requireThat(condition, '无法核实厂商音色回执，请按原 ID 查询', 502, 'FORMAT');
}
function noFailure(value: any) {
  return !value.code && !value.error && !value.errors && value.success !== false && value.completed !== false;
}
function output(body: any) {
  valid(typeof body?.request_id === 'string' && body.request_id.trim() &&
    noFailure(body) && body.usage?.count === 1 &&
    body.output && typeof body.output === 'object' && !Array.isArray(body.output) && noFailure(body.output));
  return body.output;
}

// 先验明身份，再检查预览。损坏的音频不能抹掉清理依据。
export function createdVoice(body: unknown, prefix: string): string {
  const item = output(body);
  const { voice_id } = item;
  const start = plus + '-vd-' + prefix + '-';
  valid(typeof voice_id === 'string' && voice_id.startsWith(start));
  const suffix = voice_id.slice(start.length);
  // 北京 Plus 创建有时只在 ID 中回显型号。显式空值或错配不能走缺字段分支。
  if (Object.hasOwn(item, 'target_model'))
    valid(item.target_model === plus && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(suffix));
  else valid(/^[a-f0-9]{10}$/.test(prefix) && /^[a-fA-F0-9]{32}$/.test(suffix));
  return voice_id;
}
export function designPreview(body: unknown): string {
  const audio = output(body).preview_audio;
  valid(audio?.sample_rate === 24000 && audio.response_format === 'wav' && typeof audio.data === 'string');
  return audio.data;
}
export function checkedVoice(body: unknown, voice: string) {
  const item = output(body);
  valid(item.target_model === plus && item.voice_id === voice);
  switch (item.status) {
    case 'OK': return 'ready';
    case 'DEPLOYING': return 'pending';
    case 'UNDEPLOYED': return 'rejected';
    case 'EXPIRED': return 'unavailable';
    default: return 'unknown';
  }
}
export function confirmDeletion(body: unknown) {
  valid(Object.keys(output(body)).length === 0);
}
