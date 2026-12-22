import { failureOf, wantsDetails } from '@api/common/diagnostic.ts';
import { once } from 'node:events';
import type { FastifyReply } from 'fastify';
import { Fault, readTextStream, readTokenUsage, requireThat, textPlan } from '@gateway/ai-core';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { acquire } from '@api/common/concurrency.ts';
import { streamChat } from '@api/common/http.ts';
import { maxJsonBytes } from '@api/common/provider-failure.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
import { resolveModel } from '../models/models.service.ts';
import { textCapabilities } from '../models/operations.ts';
import { parsePublicChat } from './chat.service.ts';

const frame = (event: object) => 'data: ' + JSON.stringify(event) + '\n\n';

export async function consumeTextStream(
  plan: Parameters<typeof streamChat>[0], timeout: number,
  progress: Parameters<typeof streamChat>[2], signal: AbortSignal,
  report: (raw: unknown) => void, write: (text: string) => Promise<void>,
  responses: boolean, key: string,
) {
  let truncated = false;
  await streamChat(plan, timeout, progress, signal, report, async (res) => {
    requireThat(
      res.statusCode === 200 && res.headers['content-range'] === undefined,
      '上游只返回了部分响应',
      502,
      'INCOMPLETE',
    );
    requireThat(
      res.headers['content-type']?.split(';')[0].trim().toLowerCase() ===
        'text/event-stream',
      '上游未返回事件流',
      502,
      'FORMAT',
    );
    const reason = await readTextStream(res, {
      responses,
      key,
      maxBytes: maxJsonBytes,
      write: (text) => {
        progress.meter.text(text);
        return write(text);
      },
      report,
    });
    requireThat(res.complete, '上游响应中断', 502, 'INCOMPLETE');
    truncated = reason === 'length';
  });
  return truncated;
}

export async function streamReply(req: GatewayRequest, reply: FastifyReply, verify: boolean) {
  const details = wantsDetails(req);
  const input = parsePublicChat(req.body);
  const { m, c, key, accept, credentialVersion, route } =
    await resolveModel(undefined, 'text', verify, undefined, 'chat_stream');
  requireThat(textCapabilities(m).known, '默认模型不支持文本流', 422, 'UNAVAILABLE');
  const plan = textPlan(c, m, key, input);
  const out = reply.raw;
  const ctrl = new AbortController();
  const cancel = () => {
    if (!out.writableEnded) ctrl.abort();
  };
  const cancelled = () => ctrl.signal.aborted || (!out.writableEnded && out.destroyed);
  const release = acquire(c);
  out.once('close', cancel);
  const usage: Record<string, number> = {};
  let truncated = false;
  try {
    await metered(
      {
        owner: req.owner,
        request: req.id,
        m,
        c,
        source: 'chat',
        purpose: 'chat_stream',
        credentialVersion,
        route,
        async beforeAccept() {
          requireThat(!cancelled(), '请求已取消', 499, 'CANCELLED');
        },
      },
      async (units, progress) => {
        const report = (raw: unknown) => {
          const clean = reportedTokens(readTokenUsage(raw));
          Object.assign(units, clean);
          if (clean.input !== undefined) usage.prompt_tokens = clean.input;
          if (clean.output !== undefined) usage.completion_tokens = clean.output;
          if (clean.total !== undefined) usage.total_tokens = clean.total;
        };
        const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(c.timeout * 1000)]);
        const write = async (text: string) => {
          signal.throwIfAborted();
          if (!out.headersSent) {
            reply.hijack();
            for (const [name, value] of Object.entries(reply.getHeaders()))
              if (value !== undefined) out.setHeader(name, value);
            out.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store',
            });
          }
          if (!out.write(frame({ type: 'delta', text }))) await once(out, 'drain', { signal });
        };
        try {
          requireThat(!cancelled(), '请求已取消', 499, 'CANCELLED');
          truncated = await consumeTextStream(plan, c.timeout, progress, signal, report, write,
            m.protocol === 'Responses', key);
          signal.throwIfAborted();
          requireThat(!cancelled(), '请求已取消', 499, 'CANCELLED');
          out.end(frame({ type: 'done', finish_reason: truncated ? 'length' : 'stop', usage }));
        } catch (err) {
          if (cancelled()) throw new Fault('请求已取消', 499, 'CANCELLED');
          if (err instanceof Fault) throw err;
          throw new Fault('上游文本流中断或超时，请核对调用记录', 502, 'TRANSPORT');
        }
      },
      () => {
        const record = accept?.({ operation: 'chat_stream', conditions: {} }, cancelled);
        return (code) => record?.(code ?? (truncated ? 'INCOMPLETE' : undefined));
      },
    );
  } catch (err) {
    if (!out.headersSent && !out.destroyed) throw err;
    if (out.writableEnded || out.destroyed) return;
    if (out.writableNeedDrain || !(err instanceof Fault)) {
      out.destroy();
      return;
    }
    out.end(
      frame({
        type: 'error',
        code: err.code,
        message: err.message,
        requestId: req.id,
        retryable: err.retryable,
        ...(details ? { diagnostic: failureOf(err, err) } : {}),
        usage,
      }),
    );
  } finally {
    out.off('close', cancel);
    release();
  }
}
