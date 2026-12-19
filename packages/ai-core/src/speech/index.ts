import type { Connection, Model, SpeechInput } from '../../../contracts/index.ts';
import { specs, voiceList } from '../../../contracts/catalog.ts';
import { qwenTts } from '../../../contracts/qwen-audio.ts';
import { requestBase, requireThat } from '../providers/request.ts';

export function selectVoice(m: Model, voice?: string, base?: string) {
  const choices = voiceList(m, base);
  const chosen = voice ?? choices[0];
  requireThat(chosen && choices.includes(chosen), '此模型未配置所选音色', 422, 'VOICE');
  return chosen;
}
export const gemVoice = (voiceName: string) => ({ voiceConfig: { prebuiltVoiceConfig: { voiceName } } });
export function speechPlan(c: Connection, m: Model, key: string, v: SpeechInput) {
  const req = requestBase(c, m, key),
    voice = selectVoice(m, v.voice, c.base),
    model = m.upstream,
    text = v.input;
  requireThat(!v.speed || specs[m.protocol].speed, '此协议不支持语速', 422, 'SPEED');
  switch (m.protocol) {
    case 'OpenAI Speech':
      req.body = { model, input: text, voice, speed: v.speed, response_format: 'mp3' };
      break;
    case 'Gemini TTS':
      req.body = {
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: gemVoice(voice) },
      };
      break;
    case 'Qwen TTS':
      req.url = qwenTts.endpoint(model, req.url);
      req.body = { model, input: { text, voice } };
      break;
    case 'MiniMax T2A':
      req.body = {
        model,
        text,
        stream: false,
        output_format: 'hex',
        voice_setting: { voice_id: voice, speed: v.speed ?? 1 },
        audio_setting: { format: 'mp3', sample_rate: 32000, bitrate: 128000 },
      };
      break;
    default:
      requireThat(false, '非语音合成模型');
  }
  return req;
}
export function audioSource(m: Model, raw: any) {
  if (m.protocol === 'Gemini TTS') {
    const part = raw?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data)?.inlineData;
    requireThat(
      typeof part?.data === 'string' && /^audio\/(L16|pcm)/i.test(part.mimeType),
      '未收到 PCM 音频',
      502,
      'FORMAT',
    );
    return {
      kind: 'pcm',
      data: part.data,
      rate: Number(/rate=(\d+)/.exec(part.mimeType)?.[1] ?? 24000),
    } as const;
  }
  if (m.protocol === 'Qwen TTS') {
    const url = raw?.output?.audio?.url;
    requireThat(
      typeof url === 'string' && /^https?:\/\//.test(url),
      '未收到音频下载地址',
      502,
      'FORMAT',
    );
    return { kind: 'url', data: url } as const;
  }
  const data = raw?.data?.audio;
  requireThat(
    !raw?.base_resp?.status_code &&
      typeof data === 'string' &&
      data.length % 2 === 0 &&
      /^[0-9a-f]+$/i.test(data),
    '合成失败，请检查模型和音色',
    502,
    'FORMAT',
  );
  return { kind: 'hex', data } as const;
}
