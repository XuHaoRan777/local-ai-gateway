import sharp from 'sharp';
import { detectionPrompt, normalize, requireThat, selectVoice, speechPlan } from '@gateway/ai-core';
import type { Model, Connection } from '@gateway/contracts';
import { voiceList } from '@gateway/contracts/catalog.ts';
import { alignmentOptions, synthesisOptions } from '@gateway/contracts/speech.ts';
import type { TranscriptionOptions } from '@gateway/contracts/transcription.ts';
import { checks, type Check, type TestCase } from '@gateway/contracts/capability-tests.ts';
import type { Transcription } from '@gateway/contracts/realtime.ts';
import { outputLimits } from '@gateway/contracts/image-output.ts';
import { detectionInput } from '@gateway/contracts/detection.ts';
import { prepareFrame } from '../chat/detection.ts';

export const prompts = {
  chat: '用一句话介绍春天。',
  chat_stream: '用两句话描写春天的清晨。',
  chat_tools: '请求 choose_slot，参数 slot 选 A 或 B。不要执行工具。',
  structured: '把“上海有两座桥”整理为 JSON，city 为城市，count 为桥的数量。',
  vision: '只回答图中方块的颜色，用英文单词。',
  vision_multi: '按图片顺序给出两个方块的颜色。只用两个英文单词，用逗号隔开。',
  vision_schema: '按输入顺序列出每张图方块的英文颜色，说明两图差异。输出 JSON。',
  image_generate: '白色背景上一只蓝色纸船。',
  transparent: '一只蓝色纸船，背景透明，主体不透明。',
  image_edit: '把图中的红色方块改成绿色，保持白色背景。',
} as const;
export const speechText = '早上好，今天阳光明媚。';
export const liveText = '请用一句简短的中文回答。';
const color = {
  type: 'object',
  properties: { color: { type: 'string' } },
  required: ['color'],
  additionalProperties: false,
};
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
export const tools = {
  tools: [
    {
      type: 'function',
      function: {
        name: 'choose_slot',
        strict: true,
        parameters: object({ slot: { type: 'string', enum: ['A', 'B'] } }),
      },
    },
  ],
  tool_choice: 'required',
};
export function structure(vision: boolean) {
  return {
    type: 'json_schema',
    json_schema: {
      name: vision ? 'compare_images' : 'city_count',
      strict: true,
      schema: object(
        vision
          ? {
              images: { type: 'array', minItems: 2, maxItems: 2, items: color },
              difference: { type: 'string' },
            }
          : { city: { type: 'string' }, count: { type: 'integer' } },
      ),
    },
  };
}

// 内存中的测试色块与图库无关。占位 ID 仅供核心按消息顺序查内存中的图片。
export const photoIds = [
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
];
async function makeSamples() {
  const images = await Promise.all(
    ['#ef2020', '#1552ed'].map((background) =>
      sharp({ create: { width: 80, height: 80, channels: 3, background } })
        .extend({ left: 40, right: 40, top: 20, bottom: 20, background: '#fff' })
        .png()
        .toBuffer(),
    ),
  );
  const { frame, photo } = await prepareFrame(images[0]);
  const prompt = detectionPrompt(
    detectionInput.parse({
      assetId: photoIds[0],
      source: 'vision_estimate',
      mode: 'target',
      target: '红色方块',
    }),
    frame,
  );
  return { images, frame, photo, prompt };
}
let fixture: ReturnType<typeof makeSamples> | undefined;
export const fixtures = () => (fixture ??= makeSamples());

export function imageInput(m: Model, id: Check, asset = photoIds[0]) {
  const edit = id === 'image_edit';
  const prompt = edit
    ? prompts.image_edit
    : id === 'transparent'
      ? prompts.transparent
      : prompts.image_generate;
  const input = normalize(m, { model: m.alias, prompt, referenceAssetIds: edit ? [asset] : [] });
  const output =
    id === 'transparent'
      ? outputLimits(m.template, 'generate').native.find((v) => v.background === 'transparent')
      : {};
  requireThat(output, '未配置透明背景映射', 422, 'UNAVAILABLE');
  return { input, output };
}

export function speechSample(m: Model, c: Connection, id: Check) {
  const stream = id === 'speech_stream';
  if (id === 'speech_alignment') {
    const option = voiceList(m, c.base).flatMap((v) => alignmentOptions(m, v) ?? [])[0];
    const rates = option?.formats.find((f) => f.format === 'wav')?.sampleRates;
    requireThat(rates?.length, '缺少字级时间轴对应音色', 422, 'UNAVAILABLE');
    return {
      input: speechText,
      voice: option.voice,
      sampleRate: rates.includes(24000) ? 24000 : rates[0],
      format: 'wav' as const,
      alignment: { granularity: 'character' as const },
    };
  }
  const voice = selectVoice(m, undefined, c.base);
  const { formats } = synthesisOptions(m, voice, stream);
  const format = formats.some((f) => f.format === 'wav') ? ('wav' as const) : ('mp3' as const);
  return { input: speechText, voice, format };
}
export function recordingOptions(m: Model, id: Check): TranscriptionOptions | undefined {
  if (id !== 'transcription_detailed') return;
  if (m.upstream === 'whisper-1') return { timestamps: 'segment' };
  if (m.upstream === 'gpt-4o-transcribe-diarize') return { diarization: true };
  return { language: 'zh' };
}
export function liveSample(m: Model, c: Connection, id: Check) {
  const transcription: Transcription | undefined =
    id === 'transcript_both'
      ? 'both'
      : id === 'transcript_input'
        ? 'input'
        : id === 'transcript_output'
          ? 'output'
          : undefined;
  const mode = id === 'realtime_auto' ? ('auto' as const) : ('manual' as const);
  if (id === 'realtime_asr') return { model: m.alias, mode };
  return {
    model: m.alias,
    mode,
    transcription,
    voice: selectVoice(m, undefined, c.base),
    instructions: liveText,
  };
}

export function describeSample(
  id: Check,
  m: Model,
  c: Connection,
  data: Awaited<ReturnType<typeof fixtures>>,
) {
  const purpose = checks[id][0];
  let conditions: string = checks[id][1];
  const sample: TestCase['sample'] = { text: '' };
  let notice = '只保留调用统计、诊断和内存摘要。';
  let estimatedCalls = '推理 1 次，无附属请求';
  const images = (count: number) =>
    data.images.slice(0, count).map((b) => 'data:image/png;base64,' + b.toString('base64'));
  if (purpose === 'image_generate' || purpose === 'image_edit') {
    const { input, output } = imageInput(m, id);
    const { count, aspectRatio, resolution, prompt } = input;
    conditions = [count + ' 张', aspectRatio, resolution, output.background, output.outputFormat]
      .filter(Boolean)
      .join(' · ');
    sample.text = prompt;
    if (id === 'image_edit') sample.images = images(1);
    sample.parameters = JSON.stringify({
      count,
      aspectRatio,
      resolution,
      output,
      fixed: m.template.fixed,
    });
    notice =
      '按工作台规则保留任务、提示词、参考图和成品。受理后即使停止或重启，排队项仍可能首次发送，轮询、匿名下载和收费也可能继续。';
    estimatedCalls =
      '提交 1 次，' +
      (m.template.poll ? '同站轮询次数未知，' : '') +
      '成品地址由上游返回，含重读的下载次数未知';
  } else if (purpose === 'image_detect') {
    sample.images = ['data:image/png;base64,' + data.photo.data];
    sample.text = data.prompt.messages[0].content as string;
    sample.parameters = JSON.stringify({
      target: '红色方块',
      mode: 'target',
      keypoints: [],
      format: data.prompt.response_format,
    });
    conditions = '单图 · 160 × 120 px · 视觉估算';
  } else if (
    purpose === 'vision' ||
    purpose === 'structured' ||
    purpose === 'chat_tools' ||
    purpose === 'chat_stream' ||
    purpose === 'chat'
  ) {
    sample.text = prompts[id as keyof typeof prompts];
    if (purpose === 'vision') sample.images = images(id === 'vision' ? 1 : 2);
    if (id === 'vision_schema' || id === 'structured')
      sample.parameters = JSON.stringify(structure(id === 'vision_schema'));
    if (id === 'chat_tools') {
      sample.parameters = JSON.stringify(tools);
      notice += '只检查请求，不执行工具。';
    }
    if (id === 'chat_stream') sample.parameters = 'stream = true';
  } else if (purpose.startsWith('speech')) {
    const { input, ...parameters } = speechSample(m, c, id);
    speechPlan(c, m, '', { input, ...parameters, model: m.alias }, id === 'speech_stream');
    sample.text = input;
    sample.parameters = JSON.stringify(parameters);
    conditions = [
      parameters.voice,
      parameters.format.toUpperCase(),
      parameters.sampleRate && parameters.sampleRate + ' Hz',
    ]
      .filter(Boolean)
      .join(' · ');
    if (m.protocol === 'Qwen TTS' && id === 'speech')
      estimatedCalls = '推理 1 次，按上游返回地址匿名下载 0–2 次（含重读）';
  } else if (purpose.startsWith('transcription')) {
    sample.text = '自行选择并试听有权发送的短录音，不自动合成。';
    const options = recordingOptions(m, id);
    sample.parameters = options ? JSON.stringify(options) : '基础文字';
    conditions = id === 'transcription_job' ? '任务协议 · 基础文字' : sample.parameters;
    notice += '不留文件名、录音或字幕，不创建可查询的公共任务。';
  } else {
    const { instructions, mode, voice, transcription } = liveSample(m, c, id);
    sample.text = instructions ?? '仅识别麦克风输入，无对话或合成。';
    const rounds = id === 'realtime_interrupt' ? '2 轮，第一轮提交后打断，第二轮完整回复' : '1 轮';
    conditions = [mode === 'auto' ? '自动断句' : '手动断句', rounds, voice, transcription]
      .filter(Boolean)
      .join(' · ');
    notice += '连接后另点收音才会使用麦克风。不留音频和字幕。';
    if (transcription && transcription !== 'output')
      notice += '同一会话启用百炼内置识别，可能另收费。';
    estimatedCalls = '连接 1 次，无重连';
  }
  return { conditions, sample, notice: notice + '厂商可能留存并收费。', estimatedCalls };
}
