import { setTimeout as delay } from 'node:timers/promises';
import type { LookupFunction } from 'node:net';
import { lookup } from 'node:dns/promises';
import { access } from '../modules/projects/grants.ts';
import { request as https } from 'node:https';
import { request as http, type IncomingMessage } from 'node:http';
import { maxJsonBytes, providerFailure } from './provider-failure.ts';
import type { CallProgress } from './diagnostic.ts';
import ipaddr from 'ipaddr.js';
import limit from 'p-limit';
import { Fault, parseUniqueObject, requireThat, type RequestPlan } from '@gateway/ai-core';
export const testOnly = process.env.NODE_ENV === 'test';
export function target(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Fault('无效的目标地址');
  }
  requireThat(
    !u.username &&
      !u.password &&
      !u.hash &&
      (testOnly
        ? u.origin === 'http://mock:9090'
        : u.protocol === 'https:' &&
          !u.port &&
          !ipaddr.isValid(u.hostname.replace(/[[\]]/g, '')) &&
          !/^(localhost|.*\.local\.?)$/i.test(u.hostname)),
    '仅支持公网 HTTPS 域名和标准端口',
  );
  return u;
}
export const publicLookup: LookupFunction = (host, _opts, cb) => {
  lookup(host, { family: 4 })
    .then(({ address }) => {
      if (testOnly && host === 'mock') return cb(null, address, 4);
      if (ipaddr.parse(address).range() !== 'unicast' || address.startsWith('168.63.129.'))
        return cb(new Error('禁止内网'), '', 4);
      cb(null, address, 4);
    })
    .catch((e) => cb(e, '', 4));
};
const submitLimit = limit(5),
  pollLimit = limit(6),
  downloadLimit = limit(3);
const maxBytes = 12 * 1024 * 1024;
// Resolve and validate at the socket boundary. Never follow redirects or reuse pooled sockets.
const request = testOnly ? http : https;
const direct = { agent: false, family: 4, lookup: publicLookup } as const;

function transportFailure(deadline?: AbortSignal) {
  return new Fault(
    deadline?.aborted ? '上游音频请求超时，请核对调用记录' : '上游连接中断或超时，请核对记录',
    502,
    'TRANSPORT',
  );
}

function readBody(
  res: IncomingMessage, limit: number, audioDeadline?: AbortSignal,
  reportOnInterruption?: (body: unknown) => void,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('error', () => {
      // 转写可能已收到完整 JSON，但在最后一个 HTTP 分块前取消。只提取有效用量。
      if (reportOnInterruption && size > 0 && size <= limit) {
        try {
          const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
          reportOnInterruption(parseUniqueObject(text));
        } catch { /* 不从残缺或含歧义的正文推算用量。 */ }
      }
      reject(transportFailure(audioDeadline));
    });
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Fault('上游响应超过大小限制', 502, 'LIMIT'));
        res.destroy();
      } else chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// Document requests have no access to model credentials, client headers or cookies.
export function downloadDocument(raw: string, resource?: AbortSignal) {
  const url = target(raw);
  const types = ['text/html', 'text/plain', 'text/markdown', 'application/json'];
  if (resource)
    types.push('text/javascript', 'application/javascript', 'text/css', 'application/x-javascript');
  return downloadLimit(
    () =>
      new Promise<{ type: string; body: Buffer }>((resolve, reject) => {
        access();
        const signal = resource ?? AbortSignal.timeout(10000);
        const client = request(url, { ...direct, signal }, (res) => {
          const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? '';
          if (res.statusCode !== 200) {
            reject(new Fault('读取文档失败，请使用无需登录且不跳转的最终地址', 502, 'TRANSPORT'));
            res.destroy();
          } else if (!types.includes(type)) {
            reject(new Fault('仅支持 HTML、纯文本、Markdown 或 JSON 文档'));
            res.destroy();
          } else {
            resolve(
              readBody(res, (resource ? 4 : 1) * 1024 * 1024).then((body) => ({ type, body })),
            );
          }
        });
        client.on('error', () => reject(new Fault('文档无法访问或读取超时', 502, 'TRANSPORT')));
        client.end();
      }),
  );
}

export async function checkConnection(base: string) {
  const raw = await submitLimit(() => {
    access();
    return transfer(base, 10000, undefined, true);
  });
  return { status: Number(raw.toString()) };
}
type AudioTransfer = {
  strictRecording?: boolean;
  reportOnInterruption?: (body: unknown) => void;
  partial?: boolean;
  report?: (body: unknown) => void;
  signal?: AbortSignal;
  recording?: { bytes: Buffer; mime: string; ext: string };
  stream?: (response: IncomingMessage) => Promise<void>;
  framed?: boolean;
};
type ChatTransfer = {
  report: (body: unknown) => void;
  structured: boolean;
  signal?: AbortSignal;
  stream?: (response: IncomingMessage) => Promise<void>;
  partial?: boolean;
  strictEnvelope?: boolean;
};
async function transfer(
  raw: string,
  timeout: number,
  req?: RequestPlan,
  head = false,
  audio?: AudioTransfer,
  chat?: ChatTransfer,
  progress?: CallProgress,
  submittingJob = false,
  tracker: CallProgress | undefined = progress,
) {
  const u = target(raw),
    method = head ? 'HEAD' : (req?.method ?? 'GET'),
    headers = { ...req?.headers };
  const kind = !req ? 'downloads' : progress ? 'calls' : 'polls';
  if (tracker && kind !== 'calls') await tracker.meter.beforeRead(kind);
  const deadline = AbortSignal.timeout(timeout);
  const caller = audio?.signal ?? chat?.signal;
  const signal = caller ? AbortSignal.any([deadline, caller]) : deadline;
  requireThat(!signal.aborted, '请求已取消', 499, 'CANCELLED');
  let payload: Buffer | undefined;
  if (req) {
    // Like the original HTTP client, identify the client even with a minimal provider template.
    const supplied = new Set(Object.keys(headers).map((k) => k.toLowerCase()));
    if (!supplied.has('user-agent')) headers['user-agent'] = 'codexu-ai-gateway/1.0';
    if (!supplied.has('accept'))
      headers.accept = chat?.stream ? 'text/event-stream' : 'application/json, text/plain, */*';
    if (method === 'GET') {
      for (const [k, v] of Object.entries(req.body))
        u.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      requireThat(!req.files.length, 'GET 不支持文件');
    } else if (req.format === 'multipart') {
      const form = new FormData();
      if (audio?.recording) {
        const { bytes, mime, ext } = audio.recording;
        form.append('file', new Blob([Buffer.from(bytes)], { type: mime }), 'voice.' + ext);
      }
      for (const [k, v] of Object.entries(req.body)) {
        if (audio?.recording && k.endsWith('[]') && Array.isArray(v)) {
          for (const item of v) form.append(k, item);
        } else form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      for (const { key, photo } of req.files)
        form.append(
          key,
          new Blob([Buffer.from(photo.data, 'base64')], { type: photo.mime }),
          'ref.' + photo.mime.split('/')[1],
        );
      const wire = new Response(form);
      headers['content-type'] = wire.headers.get('content-type')!;
      payload = Buffer.from(await wire.arrayBuffer());
    } else {
      headers['content-type'] = 'application/json';
      payload = Buffer.from(JSON.stringify(req.body));
    }
  }
  if (payload) headers['content-length'] = String(payload.length);
  // 编码 multipart 期间可能已经取消，发出前再核对一次。
  requireThat(!caller?.aborted, '请求已取消', 499, 'CANCELLED');
  return new Promise<Buffer>((resolve, reject) => {
    const audioDeadline = audio ? deadline : undefined;
    const fail = () => reject(transportFailure(audioDeadline));
    const client = request(u, { ...direct, method, signal, headers }, (res) => {
      const code = res.statusCode ?? 500;
      if (head) {
        res.on('error', fail);
        resolve(Buffer.from(String(code)));
        res.destroy();
        return;
      }
      if (code < 200 || code >= 300) {
        if (progress && code >= 400 && code < 500 && code !== 408)
          progress.state = 'rejected';
        // Adopt the rejection now. An abort during the optional diagnostic read
        // must not replace an already received status with a transport failure.
        resolve(providerFailure(res, code, chat?.report ?? audio?.report));
        return;
      }
      const partial = code === 206 || res.headers['content-range'] !== undefined;
      if (chat?.structured) chat.partial = partial || (chat.strictEnvelope && code !== 200);
      if (audio?.strictRecording) audio.partial = partial || code !== 200;
      // No synthesis or audio download request asks for a byte range. A partial
      // response may still end on a valid MP3 frame boundary.
      if (audio && !audio.recording && (code === 206 || res.headers['content-range'])) {
        res.destroy();
        reject(new Fault('上游只返回了部分音频', 502, 'INCOMPLETE'));
        return;
      }
      // 有些厂商以 200 JSON 拒绝流式合成。只提取已知用量，绝不把正文当音频写出。
      if (
        audio?.stream &&
        res.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json'
      ) {
        resolve(
          readBody(res, maxJsonBytes, audioDeadline).then((body) => {
            let value;
            try {
              value = JSON.parse(body.toString());
            } catch {
              throw new Fault('合成响应格式错误', 502, 'FORMAT');
            }
            audio.report?.(value);
            if (value?.code || value?.error) {
              if (progress && value.status === 'rejected') progress.state = 'rejected';
              throw new Fault('合成请求被拒绝', 502, 'REJECTED');
            }
            throw new Fault('厂商未返回音频流', 502, 'FORMAT');
          }),
        );
        return;
      }
      const stream = chat?.stream ?? audio?.stream;
      if (stream) {
        resolve(
          stream(res)
            .then(() => {
              if (!partial && res.complete) progress?.received();
              return Buffer.alloc(0);
            })
            .catch((error) => {
              if (progress && error instanceof Fault && ['FORMAT', 'LIMIT'].includes(error.code))
                progress.stage = 'result';
              throw error;
            })
            .finally(() => res.destroy()),
        );
      } else if (audio && !req) {
        // A close-delimited response cannot establish the size of an unknown-length WAV.
        resolve(
          readBody(res, maxBytes, audioDeadline).then((body) => {
            audio.framed =
              code === 200 &&
              res.complete &&
              (Number(res.headers['content-length']) === body.length ||
                res.headers['transfer-encoding']?.toLowerCase() === 'chunked');
            return body;
          }),
        );
      } else {
        resolve(readBody(res, req ? maxJsonBytes : maxBytes, audioDeadline, audio?.reportOnInterruption)
          .then((bytes) => {
            if (res.complete && bytes.length && code !== 202 && code !== 204 &&
                !partial && !submittingJob && !chat?.partial && !audio?.partial)
              progress?.received();
            return bytes;
          }));
      }
    });
    client.on('error', fail);
    tracker?.count(kind);
    progress?.sent();
    client.end(payload);
  });
}
// 与整段共用受限的提交队列。排队取消后立即释放调用方，排到时 transfer 会在建连前复查。
export async function streamChat(
  req: RequestPlan,
  seconds: number,
  progress: CallProgress,
  signal: AbortSignal,
  report: (body: unknown) => void,
  stream: (response: IncomingMessage) => Promise<void>,
) {
  progress.meter.enterQueue();
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    signal.throwIfAborted();
    await Promise.race([
      aborted,
      submitLimit(() => {
        progress.meter.leaveQueue();
        return transfer(req.url, seconds * 1000, req, false, undefined, {
          structured: false,
          signal,
          report,
          stream,
        }, progress);
      }),
    ]);
  } finally {
    progress.meter.leaveQueue();
    signal.removeEventListener('abort', stop);
  }
}

// 排队时即响应取消。轮到已取消的任务时不调用 work，也不占用模型并发。
async function queued<T>(
  queue: typeof submitLimit,
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
  progress?: CallProgress,
) {
  progress?.meter.enterQueue();
  const start = () => {
    progress?.meter.leaveQueue();
    return work();
  };
  if (!signal) return queue(start);
  signal.throwIfAborted();
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => {
      // p-limit 仍保留排队回调。取消时即丢弃原闭包，避免积压录音和凭据。
      work = () => Promise.reject(signal.reason);
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([
      aborted,
      queue(() => {
        signal.removeEventListener('abort', cancel);
        signal.throwIfAborted();
        return start();
      }),
    ]);
  } finally {
    progress?.meter.leaveQueue();
    signal.removeEventListener('abort', cancel);
  }
}

async function retryRead<T>(fn: () => Promise<T>, signal?: AbortSignal) {
  try {
    return await fn();
  } catch (e) {
    if (signal?.aborted || !(e instanceof Fault) || e.code !== 'TRANSPORT') throw e;
    await delay(600, undefined, { signal });
    return fn();
  }
}
export function send(
  req: RequestPlan,
  seconds: number,
  progress: CallProgress,
  audio?: AudioTransfer,
  chat?: ChatTransfer,
  mode: 'result' | 'submit' | 'poll' = 'result',
) {
  const poll = mode === 'poll';
  return queued(
    poll ? pollLimit : submitLimit,
    audio?.signal,
    async () => {
      const read = () => transfer(req.url, seconds * 1000, req, false, audio, chat,
        poll ? undefined : progress, mode === 'submit', progress);
      const b = await (poll ? retryRead(read) : read());
      let body;
      try {
        const text = chat?.structured || audio?.strictRecording
          ? new TextDecoder('utf-8', { fatal: true }).decode(b)
          : b.toString();
        body = chat?.strictEnvelope || audio?.strictRecording ? parseUniqueObject(text) : JSON.parse(text);
      } catch {
        if (!chat?.partial && !audio?.partial)
          throw new Fault('上游未返回有效 JSON，请核对响应', 502, 'FORMAT');
      }
      if (chat?.partial || audio?.partial) {
        (chat?.report ?? audio?.report)?.(body);
        throw new Fault('上游只返回了部分响应', 502, 'INCOMPLETE');
      }
      // 只按原推理响应判定，与是否传入用量回调、是否请求输出报告无关。
      if (!poll) {
        const status = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : undefined;
        const receipt = body?.id != null && Object.keys(body).every((k) =>
          ['id', 'status', 'usage', 'created', 'model', 'object'].includes(k));
        const errorCode = body?.code && ![200, '200', '0', 'ok', 'success'].includes(body.code);
        const errors = Array.isArray(body?.errors) ? body.errors.length > 0 : !!body?.errors;
        if (receipt || body?.error || errorCode || errors || body?.success === false ||
            (audio && body?.base_resp?.status_code) ||
            ['failed', 'error', 'cancelled', 'canceled', 'partial', 'incomplete', 'queued', 'pending',
              'in_progress', 'rejected'].includes(status) || body?.completed === false) {
          progress.sent();
          if (status === 'rejected') progress.state = 'rejected';
        }
      }
      return body;
    },
    poll ? undefined : progress,
  );
}
export function download(raw: string, tracker?: CallProgress) {
  return downloadLimit(async () => {
    if (/^https?:\/\//i.test(raw)) return retryRead(() =>
      transfer(raw, 30000, undefined, false, undefined, undefined, undefined, false, tracker));
    const data = raw.replace(/^data:image\/(?:png|webp|jpeg);base64,/i, '');
    requireThat(
      data.length <= (maxBytes * 4) / 3 && /^[a-zA-Z0-9+/]+=*$/.test(data),
      '结果图片格式或大小不合法',
    );
    return Buffer.from(data, 'base64');
  });
}

export const synthesizeBinary = (req: RequestPlan, seconds: number, progress: CallProgress, audio: AudioTransfer) =>
  queued(submitLimit, audio.signal, () => transfer(req.url, seconds * 1000, req, false, audio, undefined, progress), progress);
export function downloadAudio(raw: string, signal?: AbortSignal, tracker?: CallProgress) {
  // Some DashScope examples use HTTP for OSS. Only attempt a TLS connection with the same host and path.
  const url = testOnly ? raw : raw.replace(/^http:\/\//i, 'https://');
  return queued(downloadLimit, signal, () =>
    retryRead(async () => {
      const audio: AudioTransfer = { signal };
      const bytes = await transfer(url, 30000, undefined, false, audio, undefined, undefined, false, tracker);
      return { bytes, framed: audio.framed === true };
    }, signal),
  );
}
