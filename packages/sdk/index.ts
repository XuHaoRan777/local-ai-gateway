import { GatewayError } from './errors.ts';
import { binary, json, localOrigin } from './http.ts';
import { chatBody, textStream } from './chat.ts';
import { connect } from './realtime.ts';
import type {
  CallOptions,
  EventOptions,
  CapabilityCatalog,
  PurposeCatalog,
  ChatInput,
  ChatResult,
  ChatStreamInput,
  ChatToolsInput,
  ChatToolsResult,
  ConversationCatalog,
  DefaultCatalog,
  DetectionCatalog,
  DetectionInput,
  DetectionResult,
  MultimodalCatalog,
  EditInput,
  GenerateInput,
  ImageJob,
  ImageOutputJob,
  ImagesCatalog,
  ImageOptions,
  LiveEvent,
  LiveInput,
  LiveSession,
  Options,
  Send,
  SpeechInput,
  SpeechCatalog,
  Usage,
  UsageMetrics,
  VerificationCatalog,
  VoiceDesign, VoiceDesignInput, VoiceDesignCreated, VoiceDesignSpeech, VoiceDesignCatalog, VoiceDesignDetail,
  VoiceEntry,
} from './types.ts';

export type * from './types.ts';
export { GatewayError, type ErrorDetails, type ErrorKind } from './errors.ts';

function id(value: string) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value))
    throw new GatewayError('invalid');
  return value;
}

const read = ({ signal }: Options = {}) => ({ signal });
const call = ({ signal, verify }: CallOptions = {}) => ({ signal, verify });
const events = ({ signal, verify, errorDetails }: EventOptions = {}) => ({ signal, verify, errorDetails });

const designs = '/v1/voice-designs';

function designPath(value: string) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value))
    throw new GatewayError('invalid');
  return designs + '/' + value;
}

// 响应格式必须按发送时的请求判断，调用方可能在等待期间继续编辑同一对象。
function voiceBody(input: object, keys?: string[]) {
  try {
    const value = JSON.parse(JSON.stringify(input));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    if (keys && (Object.keys(value).length !== keys.length || !keys.every(k => typeof value[k] === 'string')))
      throw new Error();
    return value;
  } catch {
    throw new GatewayError('invalid');
  }
}

export function createGateway(baseUrl: string, options?: { projectToken: string }) {
  const projectToken = options?.projectToken;
  if (options !== undefined && typeof projectToken !== 'string') throw new GatewayError('invalid');
  const origin = localOrigin(baseUrl, projectToken);
  const requests = new WeakMap<LiveSession, string | undefined>();
  const issued = new WeakSet<LiveSession>();
  async function ticket(body: LiveInput, options?: EventOptions) {
    const result = await json<LiveSession>(origin, '/v1/realtime/sessions', events(options), body);
    const session = result.data;
    if (
      session?.path !== '/v1/realtime' ||
      Object.keys(session).length !== 7 || session.expiresIn !== 30 ||
      typeof session.ticket !== 'string' ||
      !/^[a-f0-9]{64}$/.test(session.ticket) ||
      session.channels !== 1 ||
      session.format !== 'pcm_s16le' ||
      !Number.isSafeInteger(session.inputRate) ||
      session.inputRate <= 0 ||
      !Number.isSafeInteger(session.outputRate) ||
      session.outputRate <= 0
    ) {
      throw new GatewayError('protocol', {
        status: result.status,
        xRequestId: result.xRequestId,
      });
    }
    issued.add(Object.freeze(session));
    requests.set(session, result.xRequestId);
    return result;
  }

  return {
    health: (options?: Options) => json<{ ok: true }>(origin, '/health', read(options)),
    models: (options?: Options) => json<DefaultCatalog>(origin, '/v1/models', read(options)),
    purposes: (options?: Options) =>
      json<PurposeCatalog>(origin, '/v1/models?view=purposes', read(options)),
    capabilities: (options?: Options) =>
      json<CapabilityCatalog>(origin, '/v1/models?view=capabilities', read(options)),
    verification: (options?: Options) =>
      json<VerificationCatalog>(origin, '/v1/models?view=verification', read(options)),
    multimodal: (options?: Options) =>
      json<MultimodalCatalog>(origin, '/v1/models?view=multimodal', read(options)),
    conversation: (options?: Options) =>
      json<ConversationCatalog>(origin, '/v1/models?view=conversation', read(options)),
    detection: (options?: Options) =>
      json<DetectionCatalog>(origin, '/v1/models?view=detection', read(options)),
    detect: (body: DetectionInput, options?: CallOptions) =>
      json<DetectionResult>(origin, '/v1/images/detections', call(options), body),
    images: (options?: Options) =>
      json<ImagesCatalog>(origin, '/v1/models?view=images', read(options)),
    voices: (options?: Options) =>
      json<{ voices: VoiceEntry[] }>(origin, '/v1/voices', read(options)),
    voiceDesigns: (options?: Options) =>
      json<VoiceDesignCatalog>(origin, designs, read(options)),
    async createVoiceDesign(body: VoiceDesignInput, options?: Options) {
      const value = voiceBody(body, ['id', 'prompt', 'previewText']);
      designPath(value.id);
      return json<VoiceDesignCreated>(origin, designs, read(options), value);
    },
    async voiceDesign(id: string, options?: Options) {
      return json<VoiceDesignDetail>(origin, designPath(id), read(options));
    },
    async refreshVoiceDesign(id: string, options?: Options) {
      return json<VoiceDesign>(origin, designPath(id) + '/refresh', read(options), undefined, 'POST');
    },
    async deleteVoiceDesign(id: string, options?: Options) {
      return json<VoiceDesign>(origin, designPath(id), read(options), undefined, 'DELETE');
    },
    async designSpeech(id: string, body: VoiceDesignSpeech, options?: Options) {
      return binary(origin, designPath(id) + '/speech', read(options), voiceBody(body, ['input']));
    },
    usage: (options?: Options) => json<Usage>(origin, '/v1/usage', read(options)),
    usageMetrics: (options?: Options) => json<UsageMetrics>(origin, '/v1/usage?view=metrics', read(options)),
    chat: async (body: ChatInput, options?: CallOptions) =>
      json<ChatResult>(origin, '/v1/chat/completions', call(options), chatBody(body, 'chat')),
    chatTools: async (body: ChatToolsInput, options?: CallOptions) =>
      json<ChatToolsResult>(origin, '/v1/chat/completions', call(options), chatBody(body, 'tools')),
    chatStream: (body: ChatStreamInput, options?: EventOptions) =>
      textStream(origin, body, events(options)),
    transcribe: async (file: File, options?: CallOptions) => {
      if (!(file instanceof File)) throw new GatewayError('invalid');
      return json<{ text: string }>(origin, '/v1/audio/transcriptions', call(options), file);
    },
    speechCatalog: (options?: Options) =>
      json<SpeechCatalog>(origin, '/v1/models?view=speech', read(options)),
    speech: async (body: SpeechInput, options?: CallOptions) =>
      binary(origin, '/v1/audio/speech', call(options), voiceBody(body)),
    upload: (file: File, options?: Options) =>
      json<{ assetId: string; mime: string }>(origin, '/v1/assets', read(options), file),
    generate: (body: GenerateInput, options: ImageOptions = {}) =>
      json<{ jobId: string }>(origin, '/v1/images/generations', options, body),
    edit: (body: EditInput, options: ImageOptions = {}) =>
      json<{ jobId: string }>(origin, '/v1/images/edits', options, body),
    async job(jobId: string, options?: Options) {
      return json<ImageJob>(origin, '/v1/jobs/' + id(jobId), read(options));
    },
    async output(jobId: string, options?: Options) {
      return json<ImageOutputJob>(origin, '/v1/jobs/' + id(jobId) + '?view=output', read(options));
    },
    async content(assetId: string, options?: Options) {
      return binary(origin, '/v1/assets/' + id(assetId) + '/content', read(options));
    },
    async thumb(assetId: string, options?: Options) {
      return binary(origin, '/v1/assets/' + id(assetId) + '/thumb', read(options));
    },
    ticket,
    async connect(
      session: LiveSession,
      receive: (event: LiveEvent, send: Send) => void,
      options?: Options,
    ) {
      if (!issued.has(session)) throw new GatewayError('invalid');
      return connect(origin, session, receive, options?.signal, requests.get(session));
    },
  };
}
