import { Controller, Post, Req } from '@nestjs/common';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { requireThat } from '@gateway/ai-core';
import { wantsDetails } from '@api/common/diagnostic.ts';
import { issueAsrTicket, issueTicket } from './live.ts';

@Controller(['studio', 'v1'])
export class RealtimeController {
  @Post('realtime/transcription-sessions')
  recognition(@Req() req: GatewayRequest) {
    const ref = req.headers['x-studio-target'];
    requireThat(
      !req.url.includes('?') &&
        (req.admin
          ? typeof ref === 'string' && req.headers['x-verify-capability'] === undefined
          : ref === undefined && req.headers['x-studio'] === undefined),
      '请核对识别目标与调用空间',
    );
    return issueAsrTicket(
      req.owner,
      req.id,
      req.body,
      wantsVerification(req),
      ref as string | undefined,
      !req.admin && wantsDetails(req),
    );
  }

  @Post('realtime/sessions')
  session(@Req() req: GatewayRequest) {
    const ref = req.headers['x-studio-target'];
    requireThat(
      !req.url.includes('?') && (ref === undefined || (req.admin && typeof ref === 'string')),
      '不支持额外的领票参数',
    );
    if (req.body && typeof req.body === 'object' && 'transcription' in req.body)
      requireThat(
        req.admin
          ? req.headers['x-verify-capability'] === undefined
          : req.headers['x-studio'] === undefined,
        '不能覆盖调用空间或验证意图',
      );
    return issueTicket(req.owner, req.id, req.body, wantsVerification(req), ref, !req.admin && wantsDetails(req));
  }
}
