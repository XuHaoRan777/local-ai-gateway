import {
  Controller,
  Get,
  Post,
  Delete,
  Req,
  Res,
  Param,
  Query,
  HttpCode,
  Headers,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import { isDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { describeFailure } from '@api/common/diagnostic.ts';
import { requireThat } from '@gateway/ai-core';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { create, getJob, studioJobs } from './jobs.ts';
import { findFile, removeResult, save } from './storage.ts';

async function submit(
  req: GatewayRequest, reply: FastifyReply, operation: 'generate' | 'edit', idem?: string,
) {
  const { jobId, request } = await create(req.owner, req.body, req.id, idem, operation, wantsVerification(req));
  if (request) reply.header('X-Original-Request-Id', request);
  return { jobId };
}

@Controller()
export class ImagesController {
  @Post(['studio/assets', 'v1/assets'])
  async upload(@Req() req: GatewayRequest) {
    requireThat(req.isMultipart(), '请使用 multipart 上传');
    const f = await req.file();
    requireThat(f, '请选择图片');
    const data = await f.toBuffer();
    requireThat(!f.file.truncated, '图片超过 12 MB', 413);
    return save(data, req.owner);
  }

  @Post(['studio/images/generations', 'v1/images/generations'])
  @HttpCode(202)
  generate(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('idempotency-key') idem?: string) {
    return submit(req, reply, 'generate', idem);
  }

  @Post('v1/images/edits')
  @HttpCode(202)
  edit(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('idempotency-key') idem?: string) {
    return submit(req, reply, 'edit', idem);
  }

  @Get(['studio/jobs/:id', 'v1/jobs/:id'])
  async job(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id') id: string, @Query('view') view: unknown) {
    const { job, request, diagnostic } = await getJob(id, req.owner, !req.admin && view === 'output');
    if (request) reply.header('X-Original-Request-Id', request);
    if (isDiagnostic(diagnostic)) describeFailure(reply, diagnostic);
    return job;
  }

  @Get('studio/jobs')
  list(@Query('offset') offset?: string) {
    return studioJobs(offset);
  }

  @Get([
    'studio/assets/:id/content',
    'v1/assets/:id/content',
    'studio/assets/:id/thumb',
    'v1/assets/:id/thumb',
  ])
  async file(
    @Req() req: GatewayRequest,
    @Res() reply: FastifyReply,
    @Param('id') id: string,
    @Query('download') download?: string,
  ) {
    const f = await findFile(z.uuid().parse(id), req.owner, req.url.split('?')[0].endsWith('/thumb'));
    if (download)
      reply.header(
        'Content-Disposition',
        'attachment; filename="' + id + '.' + f.mime.split('/')[1] + '"',
      );
    return reply.type(f.mime).send(createReadStream(f.path));
  }

  @Delete('studio/assets/:id')
  remove(@Param('id') id: string) {
    return removeResult(z.uuid().parse(id));
  }
}
