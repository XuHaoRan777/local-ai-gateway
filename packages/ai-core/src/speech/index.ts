import type { Connection, Model } from '../../../contracts/index.ts';
import { voiceCapabilities } from '../../../contracts/voices.ts';
import { voiceList } from '../../../contracts/catalog.ts';
import { alignmentOptions, synthesisOptions, type AlignedInput, type SynthesisInput } from '../../../contracts/speech.ts';
import { qwenFileMode } from '../../../contracts/qwen-file.ts';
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
export function speechPlan(
  c: Connection,
  m: Model,
  key: string,
  v: (SynthesisInput | AlignedInput) & { model: string },
  stream = false,
) {
  const req = requestBase(c, m, key),
    voice = selectVoice(m, v.voice, c.base),
    model = m.upstream,
    text = v.input;
  const caps = voiceCapabilities(m, voice);
  requireThat(
    [...text].length <= caps.maxInputLength,
    '当前型号最多合成 ' + caps.maxInputLength + ' 个字符',
    422,
    'INPUT_LENGTH',
  );
  requireThat(v.speed == null || caps.speed, '此型号不支持语速', 422, 'SPEED');
  requireThat(!stream || caps.streaming, '当前型号不支持流式合成', 422, 'STREAM');
  const aligned = 'alignment' in v;
  if (aligned) requireThat(!stream && v.alignment?.granularity === 'character' && v.voice && v.format && v.sampleRate,
    '字级时间轴需要整段合成、音色、格式与采样率');
  const limits = aligned ? alignmentOptions(m, voice) : synthesisOptions(m, voice, stream);
  requireThat(limits, '此型号或音色不支持字级时间轴', 422, 'UNAVAILABLE');
  requireThat(
    !(v.emotion && v.instructions) && (v.format !== 'pcm' || !!v.sampleRate),
    '合成参数冲突',
  );
  requireThat(
    (!v.language || limits.languages.includes(v.language)) &&
      (!v.emotion || limits.emotions.includes(v.emotion)),
    '此音色不支持该语言或情绪提示',
    422,
    'OPTIONS',
  );
  const choice = limits.formats.find(({ format }) => format === (v.format ?? null));
  requireThat(choice, '当前型号或合成方式不支持该音频格式', 422, 'FORMAT');
  requireThat(
    (v.sampleRate == null || choice.sampleRates.includes(v.sampleRate)) &&
      (v.volume == null || limits.volume) &&
      (v.pitch == null || limits.pitch) &&
      (!v.instructions || limits.maxInstructionsLength),
    v.instructions && !limits.maxInstructionsLength
      ? '当前型号或音色不支持朗读指令'
      : '当前型号不支持所选合成参数，请核对音色目录',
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
          instruction: v.emotion
            ? v.emotion === 'happy'
              ? '请用开心的语气朗读。'
              : '请用悲伤的语气朗读。'
            : v.instructions,
          ...(v.language ? { language_hints: [v.language] } : {}),
          ...(aligned ? { word_timestamp_enabled: true } : {}),
          sample_rate: v.sampleRate,
          format: v.format === 'pcm' ? 'wav' : stream ? 'mp3' : v.format,
        });
        if (stream || aligned) req.headers['X-DashScope-SSE'] = 'enable';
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
// Gemini TTS returns signed little-endian PCM16 mono (24 kHz by default).
// Never silently reinterpret conflicting format parameters as that layout.
function geminiPcmRate(mime: string) {
  const params = new Map<string, string>();
  for (const field of mime.toLowerCase().split(';').slice(1)) {
    const match = /^\s*(\w+)\s*=\s*([\w-]+)\s*$/.exec(field);
    requireThat(match && !params.has(match[1]), '无效的 PCM 参数', 502, 'FORMAT');
    params.set(match[1], match[2]);
  }
  const rate = params.get('rate') ?? '24000';
  const supported: Record<string, string> = { codec: 'pcm', channels: '1', bits: '16', rate };
  requireThat(
    /^\d+$/.test(rate) && [...params].every(([key, value]) => supported[key] === value),
    '不支持的 PCM 格式',
    502,
    'FORMAT',
  );
  return Number(rate);
}
export function audioSource(m: Model, raw: any) {
  if (m.protocol === 'Gemini TTS') {
    const candidate = raw?.candidates?.[0];
    requireThat(
      candidate?.finishReason === 'STOP',
      '语音合成未完成，请检查文本或缩短后重试',
      502,
      'INCOMPLETE',
    );
    const parts = candidate?.content?.parts;
    const files = Array.isArray(parts) ? parts.filter((p) => p?.inlineData) : [];
    const part = files[0]?.inlineData;
    requireThat(
      files.length === 1 &&
        typeof part?.data === 'string' &&
        typeof part.mimeType === 'string' &&
        /^audio\/(L16|pcm|wav|x-wav)(;|$)/i.test(part.mimeType),
      '未收到完整的 PCM 或 WAV 音频',
      502,
      'FORMAT',
    );
    if (/^audio\/(?:x-)?wav/i.test(part.mimeType)) return { kind: 'wav', data: part.data } as const;
    return {
      kind: 'pcm',
      data: part.data,
      rate: geminiPcmRate(part.mimeType),
    } as const;
  }
  if (m.protocol === 'Qwen TTS') {
    requireThat(raw?.output?.finish_reason === 'stop', '语音合成未完成', 502, 'INCOMPLETE');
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
  requireThat(raw.data.status === 2, '语音合成未完成', 502, 'INCOMPLETE');
  return { kind: 'hex', data } as const;
}

export function transcriptionPlan(
  c: Connection,
  m: Model,
  key: string,
  options: { mock?: boolean; audio?: { ext: 'mp3' | 'wav'; base64: string } } = {},
) {
  const mode = qwenFileMode(m, c, options.mock);
  requireThat(mode !== 'invalid', '百炼文件转写须使用指定型号、北京或新加坡业务空间、标准路径和 Bearer 认证，不附带额外请求头');
  if (mode === 'native') {
    const req = requestBase(c, m, key);
    const format = options.audio?.ext ?? 'wav';
    const mime = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const data = 'data:' + mime + ';base64,' + (options.audio?.base64 ?? '[录音内容]');
    req.headers['X-DashScope-SSE'] = 'disable';
    req.body = {
      model: m.upstream,
      input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }] },
      parameters: { format },
    };
    return req;
  }
  requireThat(m.protocol === 'OpenAI Transcription', '非语音识别模型');
  const req = requestBase(c, m, key);
  req.format = 'multipart';
  req.body = { model: m.upstream, response_format: 'json' };
  return req;
}
