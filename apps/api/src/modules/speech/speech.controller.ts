import { Controller, Post, Req, Res, HttpCode } from '@nestjs/common';
import { once } from 'node:events';
import { requireThat } from '@gateway/ai-core';
import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import type { FastifyReply } from 'fastify';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { speech, transcribe } from './speech.service.ts';
import { readRecording } from './recording.ts';

export async function synthesize(
  req: GatewayRequest, reply: FastifyReply, stream: boolean,
  designed?: { body: object; design: NonNullable<Parameters<typeof speech>[3]>['design'] },
) {
  const verify = wantsVerification(req);
  requireThat(req.admin || req.headers['x-studio-target'] === undefined, '不支持工作台试听标识');
  const ref = req.admin && !stream ? req.headers['x-studio-target'] : undefined;
  if (ref !== undefined)
    requireThat(
      typeof ref === 'string' && ref && !ref.includes(','),
      '请刷新音色目录并重新确认发送目标',
      409,
      'UNAVAILABLE',
    );
  const out = reply.raw;
  const aborter = new AbortController();
  const cancel = () => aborter.abort();
  out.once('close', cancel);
  if (out.destroyed || req.raw.socket.destroyed) cancel();
  const describe = (meta: AudioMetadata) => {
    reply
      .header('X-Audio-Format', meta.format)
      .header('X-Audio-Codec', meta.codec)
      .header('X-Audio-Sample-Rate', meta.sampleRate)
      .header('X-Audio-Channels', meta.channels)
      .header('X-Audio-Source', meta.source);
    if (meta.durationMs !== undefined) reply.header('X-Audio-Duration-Ms', meta.durationMs);
  };
  const write = async (chunk: Buffer, meta: AudioMetadata) => {
    aborter.signal.throwIfAborted();
    if (!out.headersSent) {
      describe(meta);
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders()))
        if (value !== undefined) out.setHeader(name, value);
      out.writeHead(200, {
        'Content-Type': meta.format === 'pcm' ? 'application/octet-stream' : 'audio/mpeg',
      });
    }
    if (!out.write(chunk)) await once(out, 'drain', { signal: aborter.signal });
  };
  try {
    const result = await speech(req.owner, req.id, designed?.body ?? req.body, {
      design: designed?.design,
      verify,
      targetRef: designed ? undefined : ref,
      signal: aborter.signal,
      write: stream ? write : undefined,
    });
    if (result) {
      if ('alignment' in result) return reply.type('application/json').send(result);
      describe(result.metadata);
      return reply.type(result.mime).send(result.bytes);
    }
    out.end();
  } catch (e) {
    // After the first audio bytes a JSON error would corrupt the recording.
    if (out.headersSent || out.destroyed) out.destroy();
    else throw e;
  } finally {
    out.off('close', cancel);
  }
}

@Controller(['studio', 'v1'])
export class SpeechController {
  @Post('audio/speech')
  @HttpCode(200)
  async synthesize(@Req() req: GatewayRequest, @Res() reply: FastifyReply) {
    return synthesize(req, reply, false);
  }

  @Post('audio/speech/stream')
  @HttpCode(200)
  stream(@Req() req: GatewayRequest, @Res() reply: FastifyReply) {
    return synthesize(req, reply, true);
  }

  @Post('audio/transcriptions')
  @HttpCode(200)
  async recognize(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    return recognize(req, reply);
  }
}

@Controller('studio')
export class TranscriptionTestController {
  @Post('audio/transcriptions/test')
  @HttpCode(200)
  async test(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const ref = req.headers['x-studio-target'];
    requireThat(
      typeof ref === 'string' && ref && !ref.includes(','),
      '请刷新设置并重新确认发送目标',
      409,
      'UNAVAILABLE',
    );
    return recognize(req, reply, ref);
  }
}

async function recognize(req: GatewayRequest, reply: FastifyReply, targetRef?: string) {
  const verify = wantsVerification(req) || !!targetRef;
  const aborter = new AbortController();
  const cancel = () => aborter.abort();
  reply.raw.once('close', cancel);
  if (reply.raw.destroyed || req.raw.socket.destroyed) cancel();
  try {
    const { model, input } = await readRecording(req);
    return await transcribe(req.owner, req.id, model, input, {
      verify, targetRef,
      // 隔离项目在提交前统一检查断连。基础转写受理后断连只阻止更新验证样本。
      signal: input.options || targetRef ? aborter.signal : undefined,
      cancelled: () => aborter.signal.aborted,
    });
  } finally {
    reply.raw.off('close', cancel);
  }
}
