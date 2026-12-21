import { Controller, Post, Req, Res, HttpCode } from '@nestjs/common';
import { once } from 'node:events';
import { alias } from '@gateway/contracts';
import { requireThat } from '@gateway/ai-core';
import type { AudioMetadata } from '@gateway/contracts/speech.ts';
import type { FastifyReply } from 'fastify';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { speech, transcribe } from './speech.service.ts';

async function synthesize(req: GatewayRequest, reply: FastifyReply, stream: boolean) {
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
    const result = await speech(req.owner, req.id, req.body, {
      verify,
      targetRef: ref,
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
  async recognize(@Req() req: GatewayRequest) {
    return recognize(req);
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
    const aborter = new AbortController();
    const cancel = () => aborter.abort();
    reply.raw.once('close', cancel);
    try {
      return await recognize(req, { targetRef: ref, signal: aborter.signal });
    } finally {
      reply.raw.off('close', cancel);
    }
  }
}

async function recognize(req: GatewayRequest, test?: { targetRef: string; signal: AbortSignal }) {
  const verify = wantsVerification(req);
  requireThat(req.isMultipart(), '请使用 multipart 上传录音');
  let bytes: Buffer | undefined, model: string | undefined;
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      requireThat(part.fieldname === 'file' && !bytes, '只允许上传一份录音');
      bytes = await part.toBuffer();
      requireThat(!part.file.truncated, '录音超过 12 MiB', 413, 'TOO_LARGE');
    } else {
      requireThat(
        req.owner === 'studio' && part.fieldname === 'model' && !model && !part.valueTruncated,
        '不支持的录音参数',
      );
      model = alias.parse(part.value);
    }
  }
  requireThat(bytes && (req.owner !== 'studio' || model), '请提供录音并选择模型');
  return transcribe(req.owner, req.id, model, bytes, {
    ...test,
    cancelled:
      test || verify ? () => !!test?.signal.aborted || req.raw.socket.destroyed : undefined,
  });
}
