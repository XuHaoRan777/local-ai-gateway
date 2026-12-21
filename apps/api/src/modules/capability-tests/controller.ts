import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Fault, requireThat } from '@gateway/ai-core';
import type { TestExecution } from '@gateway/contracts/capability-tests.ts';
import { baseOf, defaultKinds, isSpecial } from '@gateway/contracts/purposes.ts';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { resolveModel } from '../models/models.service.ts';
import { withConfiguration } from '../models/verification.ts';
import { save } from '../images/storage.ts';
import { create } from '../images/jobs.ts';
import { issueTestTicket } from '../realtime/live.ts';
import { createBatch, getBatch, preview, type Attempt } from './batch.ts';
import { runText } from './text.ts';
import { runFile, runSpeech } from './audio.ts';
import { fixtures, imageInput, liveSample } from './samples.ts';

function validate(req: GatewayRequest, action: 'create' | 'execute' | 'read' = 'read') {
  requireThat(
    req.admin &&
      req.owner === 'studio' &&
      !req.url.includes('?') &&
      ![
        'x-verify-capability',
        'x-transcription-key',
        'idempotency-key',
        'x-owner',
        'x-project',
        'x-source',
        'x-result',
      ].some((h) => h in req.headers),
    '不允许覆盖归属、验证意图或测试参数',
  );
  if (action !== 'execute') requireThat(!('x-studio-target' in req.headers), '多余的目标标识');
  if (action === 'read') requireThat(req.body === undefined && !req.isMultipart(), '不接受请求体');
}

async function execute(
  test: Attempt,
  req: GatewayRequest,
): Promise<Pick<TestExecution, 'ticket' | 'output'>> {
  const { caseId, selection, alias, purpose, recording } = test.choice;
  requireThat(!!recording === req.isMultipart(), '请核对上传样本');
  if (!recording && req.body !== undefined) z.strictObject({}).parse(req.body);
  test.check();
  const kind = defaultKinds[baseOf(purpose)];
  const image = kind === 'image';
  const model = await resolveModel(
    selection === 'model' || image ? alias : undefined,
    kind,
    false,
    undefined,
    selection === 'purpose' && isSpecial(purpose) ? purpose : undefined,
  );
  test.check();
  requireThat(model.m.alias === alias, '目标已变化，请重新确认', 409, 'UNAVAILABLE');
  if (kind === 'text') return { output: await runText(test, model) };
  if (kind === 'transcription') return { output: await runFile(test, model, req) };
  if (kind === 'speech') {
    await runSpeech(test, model);
    return {};
  }
  if (image) {
    const edit = purpose === 'image_edit';
    const asset = edit ? await save((await fixtures()).images[0], 'studio') : undefined;
    test.check();
    const { input, output } = imageInput(model.m, caseId, asset?.assetId);
    const { count, operation, referenceAssetIds, resolution, aspectRatio, prompt } = input;
    await create(
      'studio',
      { count, operation, referenceAssetIds, resolution, aspectRatio, prompt, output },
      req.id,
      undefined,
      edit ? 'edit' : 'generate',
      false,
      test,
    );
    return {};
  }
  return withConfiguration(() => ({
    ticket: issueTestTicket(test, model, liveSample(model.m, model.c, caseId)),
  }));
}

@Controller('studio/capability-tests')
export class CapabilityTestsController {
  @Get()
  list(@Req() req: GatewayRequest) {
    validate(req);
    return preview();
  }
  @Post()
  create(@Req() req: GatewayRequest) {
    validate(req, 'create');
    return createBatch(req.body);
  }
  @Get(':batchId')
  read(@Req() req: GatewayRequest, @Param('batchId') id: string) {
    validate(req);
    return getBatch(id).view;
  }
  @Delete(':batchId')
  stop(@Req() req: GatewayRequest, @Param('batchId') id: string) {
    validate(req);
    return getBatch(id).stop();
  }
  @Post(':batchId/items/:index')
  @HttpCode(200)
  async run(
    @Req() req: GatewayRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('batchId') id: string,
    @Param('index') index: string,
  ): Promise<TestExecution> {
    validate(req, 'execute');
    requireThat(/^(0|[1-9][0-9]?)$/.test(index), '测试项序号无效');
    const batch = getBatch(id);
    const test = batch.start(Number(index), req.headers['x-studio-target'], req.id);
    const disconnect = () => {
      if (!reply.raw.writableEnded) batch.stop();
    };
    reply.raw.once('close', disconnect);
    if (reply.raw.destroyed) disconnect();
    try {
      const current = await execute(test, req);
      return { ...batch.view, ...(test.signal.aborted ? {} : current) };
    } catch (error) {
      test.fail(error instanceof z.ZodError ? new Fault('测试参数错误') : error);
      if (!test.summary.requestId) throw error;
      return batch.view;
    }
  }
}
