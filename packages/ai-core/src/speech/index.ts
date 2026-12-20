import type { Connection, Model, SpeechInput } from '../../../contracts/index.ts';
import { speechCapabilities, voiceList } from '../../../contracts/catalog.ts';
import { qwenTts } from '../../../contracts/qwen-audio.ts';
import { requestBase, requireThat } from '../providers/request.ts';

export function selectVoice(m: Model, voice?: string, base?: string) {
  const choices = voiceList(m, base);
  const chosen = voice ?? choices[0];
  requireThat(chosen && choices.includes(chosen), '此模型未配置所选音色', 422, 'VOICE');
  return chosen;
}
export const gemVoice = (voiceName: string) => ({
  voiceConfig: { prebuiltVoiceConfig: { voiceName } },
});
export function speechPlan(c: Connection, m: Model, key: string, v: SpeechInput, stream = false) {
  const req = requestBase(c, m, key),
    voice = selectVoice(m, v.voice, c.base),
    model = m.upstream,
    text = v.input;
  const caps = speechCapabilities(m);
  requireThat(
    [...text].length <= caps.maxInputLength,
    '当前型号最多合成 ' + caps.maxInputLength + ' 个字符',
    422,
    'INPUT_LENGTH',
  );
  requireThat(v.speed == null || caps.speed, '此型号不支持语速', 422, 'SPEED');
  requireThat(!stream || caps.streaming, '当前型号不支持流式合成', 422, 'STREAM');
  requireThat(
    !v.format || (caps.formats.includes(v.format) && (!stream || v.format === 'mp3')),
    '当前型号或合成方式不支持该音频格式',
    422,
    'FORMAT',
  );
  requireThat(
    (!v.sampleRate || caps.sampleRates.includes(v.sampleRate)) &&
      (v.volume == null || caps.volume) &&
      (!v.pitch || caps.pitch) &&
      (!v.instructions || caps.instructions),
    '当前型号不支持所选合成参数，请核对模型目录',
    422,
    'OPTIONS',
  );
  switch (m.protocol) {
    case 'OpenAI Speech':
      req.body = {
        model,
        input: text,
        voice,
        speed: v.speed,
        instructions: v.instructions,
        response_format: v.format ?? 'mp3',
      };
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
      if (caps.streaming) {
        Object.assign(req.body.input, {
          rate: v.speed,
          pitch: v.pitch,
          volume: v.volume,
          instruction: v.instructions,
          sample_rate: v.sampleRate,
          format: stream ? 'mp3' : v.format,
        });
        if (stream) req.headers['X-DashScope-SSE'] = 'enable';
      }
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
    const candidate = raw?.candidates?.[0];
    requireThat(
      !candidate?.finishReason || candidate.finishReason === 'STOP',
      '语音合成未完成，请检查文本或缩短后重试',
      502,
      'INCOMPLETE',
    );
    const parts = candidate?.content?.parts;
    const files = Array.isArray(parts) ? parts.filter((p) => p?.inlineData?.data) : [];
    const part = files[0]?.inlineData;
    requireThat(
      files.length === 1 &&
        typeof part?.data === 'string' &&
        /^audio\/(L16|pcm|wav|x-wav)(;|$)/i.test(part.mimeType),
      '未收到完整的 PCM 或 WAV 音频',
      502,
      'FORMAT',
    );
    if (/^audio\/(?:x-)?wav/i.test(part.mimeType)) return { kind: 'wav', data: part.data } as const;
    return {
      kind: 'pcm',
      data: part.data,
      rate: Number(/rate=(\d+)/.exec(part.mimeType)?.[1] ?? 24000),
    } as const;
  }
  if (m.protocol === 'Qwen TTS') {
    requireThat(
      !raw?.output?.finish_reason || raw.output.finish_reason === 'stop',
      '语音合成未完成',
      502,
      'INCOMPLETE',
    );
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

export function transcriptionPlan(c: Connection, m: Model, key: string) {
  requireThat(m.protocol === 'OpenAI Transcription', '非语音识别模型');
  const req = requestBase(c, m, key);
  req.format = 'multipart';
  req.body = { model: m.upstream, response_format: 'json' };
  return req;
}
