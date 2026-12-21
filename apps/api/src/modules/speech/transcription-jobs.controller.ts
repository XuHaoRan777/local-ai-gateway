import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import limit from 'p-limit';
import type { FastifyReply } from 'fastify';
import { requireThat } from '@gateway/ai-core';
import type { Units } from '@gateway/contracts/billing.ts';
import { transcriptionJobLimits } from '@gateway/contracts/transcription.ts';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { acquire } from '@api/common/concurrency.ts';
import { hash } from '@api/database/db.ts';
import { beginCall, endCall } from '../billing/billing.ts';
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
  return hash(key);
}

type Input = Awaited<ReturnType<typeof readRecording>>['input'];

// 结算只绑定调用 ID，不持有用于受理前断线检查的原始 HTTP 请求。
function settlement(id: string) {
  return (units: Units, code?: string) => endCall('local', id, { units, code });
}

async function prepare(
  request: string,
  input: Input,
  verify: boolean,
  disconnected: () => boolean,
) {
  const selection = await resolveModel(undefined, 'transcription', verify);
  const { m, c, credentialVersion, accept } = selection;
  const { run, applied } = planRecording(input, selection, true);
  const format = input.recording.ext;
  const release = acquire(c);
  try {
    const id = await beginCall({
      owner: 'local',
      request,
      m,
      c,
      credentialVersion,
      source: 'transcription',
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
      settle: settlement(id),
    };
  } catch (error) {
    release();
    throw error;
  }
}

@Controller('v1')
export class TranscriptionJobsController {
  private readonly jobs = new TranscriptionJobs();
  // 任务名额在静态校验之后才占用。独立限制同时读入内存的表单，排队不占模型名额。
  private readonly uploads = limit(4);

  @Post(route)
  @HttpCode(202)
  async submit(@Req() req: GatewayRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const key = credential(req, true);
    const verify = wantsVerification(req);
    const disconnected = () => reply.raw.destroyed || req.raw.socket.destroyed;
    return this.uploads(async () => {
      requireThat(!disconnected(), '提交已断开', 499, 'CANCELLED');
      const { input } = await readRecording(req, transcriptionJobLimits.maxBytes);
      const digest = recordingDigest(input.recording.bytes, input.options);
      return this.jobs.submit(key, digest, req.id, () =>
        prepare(req.id, input, verify, disconnected),
      );
    });
  }

  @Get(route)
  get(@Req() req: GatewayRequest) {
    return this.jobs.get(credential(req));
  }

  @Post(route + '/cancel')
  @HttpCode(200)
  cancel(@Req() req: GatewayRequest) {
    return this.jobs.cancel(credential(req));
  }
}
