// Node.js 24+，仅供项目后端使用。单独复制此文件即可运行。
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

type Kind = 'image' | 'text' | 'speech' | 'realtime';
type Model = { alias: string; name: string; primary: boolean };
type Catalog = {
  catalog: (Model & {
    kind: Kind;
    vision: boolean;
    voices: string[];
    speed: boolean;
    inputRate?: number;
    outputRate?: number;
  })[];
  models: (Model & {
    aspectRatio: string[];
    resolution: string[];
    min: number;
    max: number;
    defaultCount: number;
    maxReferences: number;
    defaults: { count: number; aspectRatio?: string; resolution?: string };
  })[];
};
type Usage = {
  month: string;
  owner: string;
  project: string;
  enabled: boolean;
  // 十进制整数文本，null 表示未上报。reported 为有总 Token 的调用数。
  inputTokens: string | null;
  outputTokens: string | null;
  tokens: string | null;
  reported: number;
  calls: number;
  success: number;
  failed: number;
  active: number;
  blocked: number;
};
type ImageInput = {
  model?: string;
  prompt: string;
  originalPrompt?: string;
  operation?: 'generate' | 'edit';
  referenceAssetIds?: string[];
  aspectRatio?: string;
  resolution?: string;
  count?: number;
};
type Submission = { idempotencyKey?: string };
const jobStates = [
  'queued',
  'submitting',
  'running',
  'succeeded',
  'failed',
  'needs_review',
] as const;
type Job = {
  jobId: string;
  name: string;
  params: ImageInput & {
    model: string;
    referenceAssetIds: string[];
    count: number;
    operation: 'generate' | 'edit';
  };
  status: (typeof jobStates)[number];
  error: string | null;
  results: string[];
  usage: Record<string, number>;
  created: string;
  elapsed: number;
};
type ChatInput = {
  model?: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  temperature?: number;
  max_tokens?: number;
  stream?: false;
};
type Reply = {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: {
    index: number;
    message: { role: 'assistant'; content: string };
    finish_reason: 'length' | 'stop';
  }[];
  usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};
type Voice = { model?: string; voice?: string };
type LiveEvent =
  | { type: 'ready'; inputRate: number; outputRate: number }
  | { type: 'transcript'; data: string }
  | { type: 'done' | 'interrupted' | 'close' }
  | { type: 'error'; code?: string; message: string };
type Live = Voice & {
  onEvent: (event: LiveEvent, socket: WebSocket) => void;
  onAudio: (pcm: ArrayBuffer) => void;
};

type Context = { model?: string; idempotencyKey?: string; jobId?: string };
type Details = Context & { status?: number; requestId?: string; retryable?: boolean };
type Fault = { code: string; message: string; requestId: string; retryable: boolean };

export class GatewayError extends Error {
  code: string;
  declare status?: number;
  declare requestId?: string;
  declare retryable?: boolean;
  declare model?: string;
  declare idempotencyKey?: string;
  declare jobId?: string;

  constructor(code: string, message: string, details: Details = {}) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
    Object.assign(this, details);
  }
}

async function binary(res: Response) {
  const mime = res.headers.get('content-type');
  if (!mime) throw new Error('缺少 Content-Type');
  return { mime, bytes: new Uint8Array(await res.arrayBuffer()) };
}

// 解析和必要字段检查都在 request 内执行，损坏的成功响应也要保留恢复信息。
function json<T>(valid: (value: T) => boolean) {
  return async (res: Response) => {
    const value = (await res.json()) as T;
    if (!value || !valid(value)) throw new Error('网关响应格式错误');
    return value;
  };
}

type Options = { token: string; baseURL?: string; timeoutMs?: number };
const local = 'http://127.0.0.1:8787';

export function createGateway({ timeoutMs = 120_000, ...options }: Options) {
  return client({ ...options, timeoutMs });
}

function client({ token, baseURL = local, timeoutMs }: Options) {
  if (!token?.trim())
    throw new GatewayError('UNAUTHORIZED', '请从工作台「设置 → 项目接入」获取项目令牌');
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(baseURL))
    throw new GatewayError('INVALID', '请提供本机网关根地址');
  if (
    timeoutMs !== undefined &&
    (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)
  )
    throw new GatewayError('INVALID', 'timeoutMs 应为有效的正整数毫秒数');
  const base = baseURL.replace(/\/$/, '');
  const deadline = () => (timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs));
  const timeout = (context: Context) =>
    new GatewayError('TIMEOUT', '网关请求或任务等待超时', context);

  async function request<T>(
    path: string,
    options: { body?: object; context?: Context; signal?: AbortSignal },
    read: (res: Response) => Promise<T>,
  ): Promise<T> {
    const { body, context = {}, signal = deadline() } = options;
    const headers = new Headers();
    let requestId: string | undefined;
    try {
      headers.set('Authorization', 'Bearer ' + token);
      if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
      if (body && context.idempotencyKey !== undefined)
        headers.set('Idempotency-Key', context.idempotencyKey);
      const res = await fetch(base + '/v1/' + path, {
        method: body ? 'POST' : 'GET',
        body: body instanceof FormData ? body : JSON.stringify(body),
        signal,
        headers,
        redirect: 'error',
      });
      requestId = res.headers.get('x-request-id') ?? undefined;
      if (!res.ok) {
        const fault = (await res.json().catch(() => null)) as Fault | null;
        if (signal?.aborted) throw timeout(context);
        throw new GatewayError(fault?.code ?? 'HTTP', fault?.message ?? '网关拒绝请求', {
          ...context,
          status: res.status,
          requestId: fault?.requestId ?? requestId,
          retryable: fault?.retryable,
        });
      }
      return await read(res);
    } catch (e) {
      if (e instanceof GatewayError) throw e;
      if (signal?.aborted) throw timeout(context);
      // 不传播底层异常、请求头、响应正文或握手参数。
      throw new GatewayError('NETWORK', '网关连接或响应读取失败', { ...context, requestId });
    }
  }

  function models(signal?: AbortSignal) {
    return request(
      'models',
      { signal },
      json<Catalog>(
        (value) =>
          Array.isArray(value.models) &&
          Array.isArray(value.catalog) &&
          value.catalog.every(
            (entry) =>
              typeof entry.alias === 'string' &&
              !!entry.alias &&
              typeof entry.kind === 'string' &&
              typeof entry.primary === 'boolean',
          ),
      ),
    );
  }

  async function select(kind: Kind, model?: string, signal?: AbortSignal) {
    if (model !== undefined) return model;
    const { catalog } = await models(signal);
    const candidates = catalog.filter((entry) => entry.kind === kind);
    if (!candidates.length)
      throw new GatewayError('NO_MODEL', kind + ' 无可用模型，请检查授权及模型和连接是否启用');
    const defaults = candidates.filter((entry) => entry.primary);
    if (defaults.length === 1) return defaults[0].alias;
    if (candidates.length === 1) return candidates[0].alias;
    throw new GatewayError(
      'MODEL_REQUIRED',
      kind + ' 请指定模型别名，可选 ' + candidates.map((entry) => entry.alias).join('、'),
    );
  }

  async function submit(input: ImageInput, options: Submission = {}, signal = deadline()) {
    const model = await select('image', input.model, signal);
    const context = { model, idempotencyKey: options.idempotencyKey ?? randomUUID() };
    const { jobId } = await request(
      'images/generations',
      {
        body: { ...input, model },
        context,
        signal,
      },
      json<{ jobId: string }>((v) => typeof v.jobId === 'string' && !!v.jobId),
    );
    return { jobId, ...context };
  }

  function query(context: Context & { jobId: string }, signal?: AbortSignal) {
    return request(
      'jobs/' + encodeURIComponent(context.jobId),
      { context, signal },
      json<Job>(
        (job) =>
          job.jobId.toLowerCase() === context.jobId.toLowerCase() &&
          jobStates.includes(job.status) &&
          Array.isArray(job.results),
      ),
    );
  }

  return {
    models: () => models(),
    usage: () =>
      request(
        'usage',
        {},
        json<Usage>(
          (v) =>
            typeof v.owner === 'string' &&
            Number.isInteger(v.reported) &&
            [v.tokens, v.inputTokens, v.outputTokens].every(
              (n) => n === null || (typeof n === 'string' && /^\d+$/.test(n)),
            ),
        ),
      ),
    images: {
      upload(file: Blob) {
        const body = new FormData();
        body.append('file', file, 'reference');
        return request(
          'assets',
          { body },
          json<{ assetId: string; mime: string }>((v) => !!v.assetId && !!v.mime),
        );
      },
      async submit(input: ImageInput, options?: Submission) {
        const { jobId } = await submit(input, options);
        return { jobId };
      },
      getJob: (jobId: string) => query({ jobId }),
      async generate(input: ImageInput, options?: Submission) {
        // 整次等待共享一个截止时间，慢响应不能逐次延长轮询。
        const signal = deadline();
        const context = await submit(input, options, signal);
        for (;;) {
          const job = await query(context, signal);
          if (['succeeded', 'failed', 'needs_review'].includes(job.status)) return job;
          try {
            await wait(750, undefined, { signal });
          } catch {
            throw timeout(context);
          }
        }
      },
      download(assetId: string, { thumbnail = false } = {}) {
        const path = 'assets/' + encodeURIComponent(assetId) + (thumbnail ? '/thumb' : '/content');
        return request(path, {}, binary);
      },
    },
    chat: {
      async send(input: ChatInput) {
        const model = await select('text', input.model);
        const reply = await request(
          'chat/completions',
          { body: { ...input, model }, context: { model } },
          json<Reply>((v) => typeof v.choices?.[0]?.message?.content === 'string'),
        );
        return { ...reply, text: reply.choices[0].message.content };
      },
    },
    speech: {
      async create(input: Voice & { input: string; speed?: number }) {
        const model = await select('speech', input.model);
        return request('audio/speech', { body: { ...input, model }, context: { model } }, binary);
      },
    },
    realtime: {
      async connect({ model: alias, voice, onEvent, onAudio }: Live) {
        const model = await select('realtime', alias);
        const session = await request(
          'realtime/sessions',
          {
            body: { model, voice },
            context: { model },
          },
          json<{ ticket: string; path: string }>((v) => v.path === '/v1/realtime' && !!v.ticket),
        );
        let socket: WebSocket;
        try {
          socket = new WebSocket(base.replace(/^http/i, 'ws') + session.path, [
            'gateway.v1',
            'ticket.' + session.ticket,
          ]);
        } catch {
          throw new GatewayError('NETWORK', '无法建立实时连接', { model });
        }
        socket.binaryType = 'arraybuffer';
        socket.onmessage = (e) =>
          typeof e.data === 'string' ? onEvent(JSON.parse(e.data), socket) : onAudio(e.data);
        socket.onerror = () => onEvent({ type: 'error', message: '实时连接失败' }, socket);
        socket.onclose = () => onEvent({ type: 'close' }, socket);
        return socket; // 等待 ready 后才能发送音频。
      },
    },
  };
}

// 保留原有调用签名与 fetch 的原生等待策略，旧入口不额外设置截止时间。
export function gateway(token: string, base = local) {
  const ai = client({ token, baseURL: base });
  return {
    models: ai.models,
    usage: ai.usage,
    async text(model: string, prompt: string) {
      return (await ai.chat.send({ model, messages: [{ role: 'user', content: prompt }] })).text;
    },
    speech: (model: string, input: string, voice?: string) =>
      ai.speech.create({ model, input, voice }),
    live(
      model: string,
      onEvent: (
        event: {
          type: string;
          data?: string;
          message?: string;
          code?: string;
          inputRate?: number;
          outputRate?: number;
        },
        socket: WebSocket,
      ) => void,
      onAudio: Live['onAudio'],
      voice?: string,
    ) {
      return ai.realtime.connect({ model, onEvent, onAudio, voice });
    },
  };
}
