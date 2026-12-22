import { randomBytes } from 'node:crypto';
import { GatewayError } from './errors.ts';
import { binary, json, localOrigin, stream } from './http.ts';
import { chatBody, textStream } from './chat.ts';
import { connect } from './realtime.ts';
import type {
  AsrSession, AsrInput, AsrEvent, AsrCatalog,
  AlignedSpeech,
  AlignmentCatalog,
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
  TranscriptInput, TranscriptSession, TranscriptCatalog, TranscriptEvent,
  LiveEvent,
  LiveInput,
  LiveSession,
  Options,
  Send,
  SpeechInput,
  SpeechAlignedInput,
  SpeechCatalog,
  StreamInput,
  DetailedTranscription,
  TranscriptionCatalog,
  TranscriptionJobsCatalog,
  TranscriptionJobSummary,
  TranscriptionJob,
  TranscriptionOptions,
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

function detailedForm(file: File, options: TranscriptionOptions) {
  try {
    const value = JSON.stringify(options);
    if (!(file instanceof File) || !value) throw new GatewayError('invalid');
    const form = new FormData();
    form.set('file', file);
    form.set('options', value);
    return form;
  } catch {
    throw new GatewayError('invalid');
  }
}

// 固定实际发送的 JSON，避免变量、getter 或 toJSON 让调用进入另一种付费模式。
function synthesisBody(input: object, aligned = false) {
  try {
    const body = JSON.parse(JSON.stringify(input));
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        (aligned ? body.alignment?.granularity !== 'character' : 'alignment' in body))
      throw new GatewayError('invalid');
    return body;
  } catch {
    throw new GatewayError('invalid');
  }
}

const jobs = '/v1/audio/transcription-jobs';
const designs = '/v1/voice-designs';

function designPath(value: string) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value))
    throw new GatewayError('invalid');
  return designs + '/' + value;
}

function designBody(input: object, keys: string[]) {
  try {
    const value = JSON.parse(JSON.stringify(input));
    if (Object.keys(value).length !== keys.length || !keys.every(k => typeof value[k] === 'string'))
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
  const requests = new WeakMap<LiveSession | AsrSession, string | undefined>();
  const asrTickets = new WeakSet<AsrSession>();
  const issued = new WeakSet<LiveSession>();
  const transcriptTickets = new WeakSet<TranscriptSession>();
  async function issue<T extends LiveSession>(
    input: LiveInput | TranscriptInput, enhanced: boolean, tickets: WeakSet<T>, options?: EventOptions,
  ) {
    let body;
    try {
      body = JSON.parse(JSON.stringify(input));
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          (enhanced ? !['input','output','both'].includes(body.transcription) : 'transcription' in body))
        throw new GatewayError('invalid');
    } catch {
      throw new GatewayError('invalid');
    }
    const result = await json<T>(origin, '/v1/realtime/sessions', events(options), body);
    const session = result.data;
    if (
      session?.path !== '/v1/realtime' ||
      ('transcription' in session ? session.transcription : undefined) !== body.transcription ||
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
    tickets.add(Object.freeze(session));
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
      const value = designBody(body, ['id', 'prompt', 'previewText']);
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
      return binary(origin, designPath(id) + '/speech', read(options), designBody(body, ['input']));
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
    transcriptCatalog: (options?: Options) =>
      json<TranscriptCatalog>(origin, '/v1/models?view=realtime_transcripts', read(options)),
    transcriptionJobsCatalog: (options?: Options) =>
      json<TranscriptionJobsCatalog>(origin, '/v1/models?view=transcription_jobs', read(options)),
    createTranscriptionKey: () => randomBytes(32).toString('base64url'),
    submitTranscription: async (
      file: File, key: string, options?: TranscriptionOptions, callOptions?: CallOptions,
    ) => {
      if (!(file instanceof File)) throw new GatewayError('invalid');
      const body = options === undefined ? file : detailedForm(file, options);
      return json<TranscriptionJobSummary>(origin, jobs, call(callOptions), body, { key });
    },
    getTranscription: (key: string, options?: Options) =>
      json<TranscriptionJob>(origin, jobs, read(options), undefined, { key }),
    cancelTranscription: (key: string, options?: Options) =>
      json<TranscriptionJobSummary>(origin, jobs + '/cancel', read(options), undefined, { key, cancel: true }),
    transcriptionCatalog: (options?: Options) =>
      json<TranscriptionCatalog>(origin, '/v1/models?view=transcription', read(options)),
    transcribeDetailed: async (file: File, options: TranscriptionOptions, callOptions?: CallOptions) =>
      json<DetailedTranscription>(origin, '/v1/audio/transcriptions', call(callOptions),
        detailedForm(file, options)),
    speechCatalog: (options?: Options) =>
      json<SpeechCatalog>(origin, '/v1/models?view=speech', read(options)),
    alignmentCatalog: (options?: Options) =>
      json<AlignmentCatalog>(origin, '/v1/models?view=alignment', read(options)),
    speechAligned: async (body: SpeechAlignedInput, options?: CallOptions) =>
      json<AlignedSpeech>(origin, '/v1/audio/speech', call(options), synthesisBody(body, true)),
    speech: async (body: SpeechInput, options?: CallOptions) =>
      binary(origin, '/v1/audio/speech', call(options), synthesisBody(body)),
    speechStream: async (body: StreamInput, options?: CallOptions) =>
      stream(origin, synthesisBody(body), call(options)),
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
    ticket: (body: LiveInput, options?: EventOptions) =>
      issue<LiveSession>(body, false, issued, options),
    asrCatalog: (options?: Options) =>
      json<AsrCatalog>(origin, '/v1/models?view=realtime_asr', read(options)),
    async asrTicket(input: AsrInput = {}, options?: EventOptions) {
      const result = await json<AsrSession>(origin, '/v1/realtime/transcription-sessions', events(options), input);
      const s = result.data;
      if (s?.path !== '/v1/realtime/transcription' || s.inputRate !== 16000 ||
          s.format !== 'pcm_s16le' || s.channels !== 1 || s.expiresIn !== 30 ||
          typeof s.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(s.ticket) ||
          'outputRate' in s || 'transcription' in s) throw new GatewayError('protocol', result);
      requests.set(s, result.xRequestId);
      asrTickets.add(Object.freeze(s));
      return result;
    },
    async connectAsr(session: AsrSession, receive: (event: AsrEvent, send: Send) => void, options?: Options) {
      if (!asrTickets.delete(session)) throw new GatewayError('invalid', { originalRequestId: requests.get(session) });
      return connect(origin, session, receive, options?.signal, requests.get(session));
    },
    transcriptTicket: (body: TranscriptInput, options?: EventOptions) =>
      issue<TranscriptSession>(body, true, transcriptTickets, options),
    async connectTranscript(
      session: TranscriptSession,
      receive: (event: TranscriptEvent, send: Send) => void,
      options?: Options,
    ) {
      if (!transcriptTickets.has(session)) throw new GatewayError('invalid');
      return connect(origin, session, receive, options?.signal, requests.get(session));
    },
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
