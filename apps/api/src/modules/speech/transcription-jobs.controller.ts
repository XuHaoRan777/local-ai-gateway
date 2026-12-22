import { access } from '../projects/grants.ts';
import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Fault, requireThat } from '@gateway/ai-core';
import type { CallDiagnostic } from '@gateway/contracts/diagnostic.ts';
import { describeFailure } from '@api/common/diagnostic.ts';
import type { Units } from '@gateway/contracts/billing.ts';
import { transcriptionJobLimits } from '@gateway/contracts/transcription.ts';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { acquire } from '@api/common/concurrency.ts';
import { hash } from '@api/database/db.ts';
import { beginCall, endCall, ProjectLimit, recordSharedBlock } from '../billing/billing.ts';
import { resolveModel } from '../models/models.service.ts';
import { readRecording } from './recording.ts';
import { planRecording } from './speech.service.ts';
import { recordingDigest, TranscriptionJobs } from './transcription-jobs.ts';

const route = 'audio/transcription-jobs';

function credential(req: GatewayRequest, upload = false) {
  const key = req.headers['x-transcription-key'];
  requireThat(
    typeof key === 'string' &&
      key.length === 43 &&
      Buffer.from(key, 'base64url').toString('base64url') === key,
    '请提供唯一且有效的 X-Transcription-Key',
  );
  requireThat(
    !req.url.includes('?') && req.headers['x-studio-target'] === undefined,
    '转写任务不支持查询参数或工作台目标',
  );
  if (!upload)
    requireThat(
      !req.headers['transfer-encoding'] && !Number(req.headers['content-length']),
      '查询和取消不接受正文',
    );
  return hash(req.owner + ":" + key);
}

type Input = Awaited<ReturnType<typeof readRecording>>['input'];

// 结算只绑定调用 ID，不持有用于受理前断线检查的原始 HTTP 请求。
function settlement({ id, progress }: Awaited<ReturnType<typeof beginCall>>, owner: string) {
  return (units: Units, code?: string, diagnostic?: CallDiagnostic) =>
    endCall(owner, id, { units, code, diagnostic, metrics: progress.meter.finish() });
}

async function prepare(
  request: string,
  input: Input,
  verify: boolean,
  disconnected: () => boolean,
) {
  const selection = await resolveModel(undefined, 'transcription', verify, undefined, 'transcription_job');
  const { m, c, credentialVersion, accept } = selection;
  const { run, applied } = planRecording(input, selection, true);
  const format = input.recording.ext;
  const release = acquire(c);
  try {
    const owner = access().owner;
    const call = await beginCall({
      owner,
      request,
      m,
      c,
      credentialVersion,
      route: selection.route,
      source: 'transcription',
      purpose: 'transcription_job',
      beforeAccept: async () => requireThat(!disconnected(), '提交已断开', 499, 'CANCELLED'),
    });
    const complete = accept?.({
      operation: 'transcription_job',
      conditions: applied ? { format, mode: 'detailed', ...applied } : { format, mode: 'basic' },
    });
    return {
      run,
      release,
      complete,
      progress: call.progress,
      settle: settlement(call, owner),
    };
  } catch (error) {
    release();
    throw error;
  }
}

@Controller('v1')
export class TranscriptionJobsController {
  private readonly jobs = new TranscriptionJobs();
  private uploading = 0;

  @Post(route)
  @HttpCode(202)
  async submit(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const key = credential(req, true);
    const verify = wantsVerification(req);
    const disconnected = () => reply.raw.destroyed || req.raw.socket.destroyed;
    // 不排队保留未读请求和凭据。仅限制上传窗口，不占任务或模型并发。
    if (this.uploading >= 8) throw new Fault('录音上传繁忙，请稍后再试', 429, 'BUSY', true);
    this.uploading++;
    const deadline = setTimeout(() => req.raw.destroy(), 30_000);
    let input: Input;
    try {
      ({ input } = await readRecording(req, transcriptionJobLimits.maxBytes));
    } finally {
      clearTimeout(deadline);
      this.uploading--;
    }
    access();
    const digest = recordingDigest(input.recording.bytes, input.options);
    try {
      return await this.jobs.submit(key, digest, req.id, () =>
        prepare(req.id, input, verify, disconnected),
      );
    } catch (error) {
      if (error instanceof ProjectLimit && error.request !== req.id)
        await recordSharedBlock(error, req.id);
      throw error;
    }
  }

  @Get(route)
  get(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.jobs.get(credential(req), (detail) => describeFailure(reply, detail));
  }

  @Post(route + '/cancel')
  @HttpCode(200)
  cancel(@Req() req: GatewayRequest) {
    return this.jobs.cancel(credential(req));
  }
}
