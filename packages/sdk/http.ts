import { request, type IncomingMessage } from 'node:http';
import { fields, GatewayError, readDiagnostic, uniqueJSON } from './errors.ts';
import type { AudioMetadata, ImageOptions, ResponseInfo, Result } from './types.ts';

export type Origin = { url: string; authorization?: string };
export function localOrigin(baseUrl: string, token?: string): Origin {
  const match =
    typeof baseUrl === 'string' &&
    /^http:\/\/(127\.0\.0\.1|localhost)(?::([1-9]\d{0,4}))?\/?$/.exec(baseUrl);
  if (!match || Number(match[2]) > 65535) throw new GatewayError('invalid');
  // Pin localhost to the same IPv4 loopback as Compose, without DNS or proxy resolution.
  if (token !== undefined && (typeof token !== 'string' || !/^aigp_[\w-]{43}$/.test(token) ||
      Buffer.from(token.slice(5), 'base64url').toString('base64url') !== token.slice(5)))
    throw new GatewayError('invalid');
  return { url: 'http://127.0.0.1' + (match[2] ? ':' + match[2] : ''),
    authorization: token ? 'Bearer ' + token : undefined };
}

type Body = object | File;
const jsonType = 'application/json';
type Command = { key: string; cancel?: true } | 'POST' | 'DELETE';
type RequestOptions = ImageOptions & { errorDetails?: boolean };

function metadata(res: IncomingMessage, path: string, hasBody: boolean): ResponseInfo {
  const single = (key: string) => {
    const values = res.headersDistinct[key];
    return values?.length === 1 ? values[0] : undefined;
  };
  const flag = (key: string) => {
    const value = single(key);
    return value === 'true' ? true : value === 'false' ? false : undefined;
  };
  const status = res.statusCode!;
  const ok = status >= 200 && status < 300;
  const imageJob = path.startsWith('/v1/jobs/');
  const jobRead = imageJob || (!hasBody && path === '/v1/audio/transcription-jobs');
  const image = imageJob || path === '/v1/images/generations' || path === '/v1/images/edits';
  // 查询、取消本身失败和成功的流式响应都不能给出原调用的重试结论。
  const applicable = ok ? jobRead : hasBody && path !== '/v1/assets';
  const diagnostic = applicable && readDiagnostic({
    stage: single('x-failure-stage'),
    upstreamState: single('x-upstream-state'),
    retryable: flag('x-retryable'),
    duplicateChargeRisk: flag('x-duplicate-charge-risk'),
  });
  const originalRequestId = ok && image && single('x-original-request-id');
  return {
    status,
    contentType: res.headers['content-type']?.split(';')[0] ?? '',
    xRequestId: single('x-request-id'),
    ...(originalRequestId && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(originalRequestId)
      ? { originalRequestId } : {}),
    ...(diagnostic && !(ok && diagnostic.retryable) ? { diagnostic } : {}),
  };
}

async function open(origin: Origin, path: string, options: RequestOptions, body?: Body, command?: Command) {
  const job = typeof command === 'object' ? command : undefined;
  const { signal, idempotencyKey, verify } = options;
  if (signal?.aborted) throw new GatewayError('cancelled');
  const headers: Record<string, string> = {};
  if (origin.authorization && path.startsWith('/v1/')) headers.Authorization = origin.authorization;
  if (job) {
    const { key } = job;
    if (typeof key !== 'string' || key.length !== 43 || Buffer.from(key, 'base64url').toString('base64url') !== key)
      throw new GatewayError('invalid');
    headers['X-Transcription-Key'] = key;
  }
  if (idempotencyKey !== undefined) {
    if (typeof idempotencyKey !== 'string' || !/^[!-~]{1,128}$/.test(idempotencyKey))
      throw new GatewayError('invalid');
    headers['Idempotency-Key'] = idempotencyKey;
  }
  if (verify === true) headers['X-Verify-Capability'] = '1';
  if (options.errorDetails === true && (path === '/v1/realtime/sessions' ||
      path === '/v1/realtime/transcription-sessions' ||
      path === '/v1/chat/completions'))
    headers['X-Error-Details'] = '1';
  let payload: Buffer | undefined;
  try {
    if (body instanceof File || body instanceof FormData) {
      const form = body instanceof FormData ? body : new FormData();
      if (body instanceof File) form.set('file', body);
      const encoded = new Response(form);
      headers['Content-Type'] = encoded.headers.get('content-type')!;
      payload = Buffer.from(await encoded.arrayBuffer());
    } else if (body !== undefined) {
      headers['Content-Type'] = jsonType;
      payload = Buffer.from(JSON.stringify(body));
    }
  } catch {
    throw new GatewayError('invalid');
  }
  if (signal?.aborted) throw new GatewayError('cancelled');
  if (payload) headers['Content-Length'] = String(payload.length);
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    // One direct socket per request. No redirects, implicit retries or caller-supplied headers.
    const req = request(
      origin.url + path,
      { method: typeof command === 'string' ? command : payload || job?.cancel ? 'POST' : 'GET',
        headers, signal, agent: false },
      resolve,
    );
    req.on('error', () => reject(new GatewayError(signal?.aborted ? 'cancelled' : 'transport')));
    req.end(payload);
  });
  const info = metadata(res, path, body !== undefined);
  const { status } = info;
  if (status < 200 || status >= 300) {
    let data: unknown;
    try {
      if (info.contentType === jsonType)
        data = uniqueJSON((await collect(res, info, signal)).toString());
    } catch {
      // A missing or broken error body must not erase the actual HTTP status.
    } finally {
      res.destroy();
    }
    const error = fields(data);
    if (error.retryable !== undefined && info.diagnostic?.retryable !== error.retryable)
      delete info.diagnostic;
    throw new GatewayError(signal?.aborted ? 'cancelled' : 'http', { ...info, ...error });
  }
  return { res, info };
}

function expectType(res: IncomingMessage, info: ResponseInfo, allowed: string[]) {
  if (!allowed.includes(info.contentType)) {
    res.destroy();
    throw new GatewayError('protocol', info);
  }
}

async function* chunks(
  res: IncomingMessage,
  info: ResponseInfo,
  signal?: AbortSignal,
): AsyncGenerator<Buffer> {
  let received = false;
  try {
    for await (const chunk of res) {
      if (signal?.aborted) throw new GatewayError('cancelled', info);
      received = true;
      yield chunk;
    }
    if (signal?.aborted || !res.complete || !received) throw new GatewayError('stream', info);
  } catch {
    throw new GatewayError(signal?.aborted ? 'cancelled' : 'stream', info);
  } finally {
    res.destroy();
  }
}

async function collect(res: IncomingMessage, info: ResponseInfo, signal?: AbortSignal) {
  const parts: Buffer[] = [];
  for await (const part of chunks(res, info, signal)) parts.push(part);
  return Buffer.concat(parts);
}

export async function json<T>(
  origin: Origin,
  path: string,
  options: RequestOptions,
  body?: Body,
  command?: Command,
): Promise<Result<T>> {
  const { res, info } = await open(origin, path, options, body, command);
  expectType(res, info, [jsonType]);
  const bytes = await collect(res, info, options.signal);
  try {
    const job = typeof command === 'object';
    const design = path.startsWith('/v1/voice-designs/') && !command;
    const data = job || design ? uniqueJSON(bytes.toString()) : JSON.parse(bytes.toString());
    if (job && typeof data?.requestId === 'string') info.originalRequestId = data.requestId;
    if (design) {
      const diagnostic = readDiagnostic(data?.diagnostic);
      if (typeof data?.originalRequestId !== 'string' ||
          !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(data.originalRequestId) ||
          (data.diagnostic !== null && (!diagnostic || diagnostic.retryable))) throw new Error();
      info.originalRequestId = data.originalRequestId;
      if (diagnostic) info.diagnostic = diagnostic;
    }
    return { ...info, data };
  } catch {
    throw new GatewayError('protocol', info);
  }
}

function audioInfo(res: IncomingMessage, info: ResponseInfo, stream: boolean) {
  const h = res.headers;
  const format = h['x-audio-format'];
  const codec = h['x-audio-codec'];
  const sampleRate = Number(h['x-audio-sample-rate']);
  const channels = Number(h['x-audio-channels']);
  const source = h['x-audio-source'];
  const durationMs = Number(h['x-audio-duration-ms']);
  // 兼容老网关的 MP3/WAV。裸流没有容器，必须有完整的规格。
  if (!format && info.contentType !== 'application/octet-stream') return;
  if (
    ((format === 'pcm' &&
      info.contentType === 'application/octet-stream' &&
      channels === 1 &&
      codec === 'pcm_s16le' &&
      source === 'unwrapped') ||
      (format === 'mp3' &&
        info.contentType === 'audio/mpeg' &&
        codec === 'mp3' &&
        source === 'native') ||
      (format === 'wav' &&
        info.contentType === 'audio/wav' &&
        (source === 'native' || source === 'wrapped'))) &&
    typeof codec === 'string' &&
    Number.isSafeInteger(sampleRate) &&
    sampleRate > 0 &&
    Number.isSafeInteger(channels) &&
    channels > 0 &&
    (stream || (Number.isFinite(durationMs) && durationMs > 0))
  ) {
    const audio: AudioMetadata = {
      format,
      codec,
      sampleRate,
      channels,
      source,
      ...(stream ? {} : { durationMs }),
    };
    return audio;
  }
  res.destroy();
  throw new GatewayError('protocol', info);
}

export async function binary(
  origin: Origin,
  path: string,
  options: ImageOptions,
  body?: Body,
): Promise<Result<Buffer> & { audio?: AudioMetadata }> {
  const { res, info } = await open(origin, path, options, body);
  expectType(
    res,
    info,
    path.startsWith('/v1/voice-designs/') ? ['audio/wav'] : body
      ? 'format' in body && body.format === 'pcm'
        ? ['application/octet-stream']
        : ['audio/wav', 'audio/mpeg']
      : ['image/png', 'image/jpeg', 'image/webp'],
  );
  const audio = body ? audioInfo(res, info, false) : undefined;
  return {
    ...info,
    ...(audio ? { audio } : {}),
    data: await collect(res, info, options.signal),
  };
}

export async function stream(origin: Origin, body: Body, options: ImageOptions) {
  return openStream(
    origin,
    '/v1/audio/speech/stream',
    'format' in body && body.format === 'pcm' ? 'application/octet-stream' : 'audio/mpeg',
    body,
    options,
    (parts) => parts,
  );
}

export async function openStream<T>(
  origin: Origin,
  path: string,
  mime: string,
  body: Body,
  options: RequestOptions,
  decode: (
    parts: AsyncGenerator<Buffer>,
    info: ResponseInfo,
    signal: AbortSignal,
  ) => AsyncGenerator<T>,
) {
  const ctrl = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, ctrl.signal]) : ctrl.signal;
  const { res, info } = await open(origin, path,
    { signal, verify: options.verify, errorDetails: options.errorDetails }, body);
  expectType(res, info, [mime]);
  if (
    mime === 'text/event-stream' &&
    (info.status !== 200 || res.headers['content-range'] !== undefined)
  ) {
    res.destroy();
    throw new GatewayError('protocol', info);
  }
  const audio = mime === 'text/event-stream' ? undefined : audioInfo(res, info, true);
  const source = decode(chunks(res, info, signal), info, signal);
  const cancel = () => ctrl.abort();
  const data = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: () => source.next(),
    return(value?: undefined) {
      // Before the first next(), returning a generator skips its finally block entirely.
      cancel();
      return source.return(value);
    },
  };
  return { ...info, ...(audio ? { audio } : {}), data, cancel };
}
