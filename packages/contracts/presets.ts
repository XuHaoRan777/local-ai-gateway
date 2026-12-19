import type { Template, Model, Connection } from './index.ts';
import { specs, kindOf, providers, type Vendor, type Protocol } from './catalog.ts';
export function protocolAuth(p: Protocol) {
  if (p.startsWith('Gemini')) return 'x-goog-api-key';
  if (p === 'Anthropic Messages') return 'x-api-key';
  return 'bearer';
}

// Older installations could select custom authentication independently of the model headers.
export function modelAuth(auth: Connection['auth'], m: Pick<Model, 'protocol' | 'template'>) {
  if (auth === 'custom' && !Object.values(m.template.headers).some((v) => v.includes('{{apiKey}}')))
    return protocolAuth(m.protocol);
  return auth;
}

export function isImage(m: Model) {
  return kindOf(m) === 'image';
}
const auto = { label: '自动', value: null };
export function preset(p: Protocol, vendor: Vendor = '自定义'): Template {
  const base: Template = {
    method: 'POST',
    route: p === 'Chat Completions' ? (providers[vendor].chat ?? specs[p].route) : specs[p].route,
    format: 'json',
    headers: {},
    fields: { prompt: 'prompt', model: 'model' },
    fixed: {},
    aspectRatio: [],
    resolution: [],
    min: 1,
    max: 1,
    defaultCount: 1,
    refs: { mode: 'none', max: 0, path: 'image' },
    images: ['data[].b64_json', 'data[].url'],
    usage: { total: 'usage.total_tokens', input: 'usage.input_tokens', output: 'usage.output_tokens' },
    error: 'error.message',
  };
  if (p === 'OpenAI')
    return {
      ...base,
      route: '/v1/images/generations',
      editRoute: '/v1/images/edits',
      fields: { ...base.fields, aspectRatio: 'size', count: 'n' },
      aspectRatio: [
        auto,
        { label: '1:1', value: '1024x1024' },
        { label: '3:2', value: '1536x1024' },
        { label: '2:3', value: '1024x1536' },
      ],
      max: 4,
      refs: { mode: 'multipart', max: 4, path: 'image[]' },
    };
  if (p === 'Gemini')
    return {
      ...base,
      route: '/v1beta/models/{{model}}:generateContent',
      fields: {
        prompt: 'contents[0].parts[0].text',
        aspectRatio: 'generationConfig.imageConfig.aspectRatio',
        resolution: 'generationConfig.imageConfig.imageSize',
      },
      fixed: { 'generationConfig.responseModalities': ['IMAGE'] },
      aspectRatio: [
        auto,
        ...['1:1', '3:4', '4:3', '9:16', '16:9'].map((value) => ({ label: value, value })),
      ],
      resolution: [auto, ...['1K', '2K', '4K'].map((value) => ({ label: value.toLowerCase(), value }))],
      refs: {
        mode: 'inline',
        max: 4,
        path: 'contents[0].parts[]',
        template: { inlineData: { mimeType: '{{mimeType}}', data: '{{base64}}' } },
      },
      images: ['candidates[].content.parts[].inlineData.data'],
      usage: {
        total: 'usageMetadata.totalTokenCount',
        input: 'usageMetadata.promptTokenCount',
        output: 'usageMetadata.candidatesTokenCount',
      },
    };
  if (p === 'Qwen Image')
    return {
      ...base,
      fields: { model: 'model', prompt: 'input.messages[0].content[0].text' },
      fixed: { 'input.messages[0].role': 'user' },
      refs: {
        mode: 'inline',
        max: 3,
        path: 'input.messages[0].content[]',
        template: { image: 'data:{{mimeType}};base64,{{base64}}' },
      },
      images: ['output.choices[].message.content[].image'],
      usage: { images: 'usage.image_count' },
    };
  if (p === 'Seedream')
    return {
      ...base,
      fields: { ...base.fields, resolution: 'size' },
      resolution: [auto, { label: '2k', value: '2K' }, { label: '4k', value: '4K' }],
      refs: { mode: 'inline', max: 4, path: 'image[]', template: 'data:{{mimeType}};base64,{{base64}}' },
    };
  return base;
}
