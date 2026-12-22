import { Controller, Post, Req } from '@nestjs/common';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { requireThat } from '@gateway/ai-core';
import { wantsDetails } from '@api/common/diagnostic.ts';
import { issueTicket } from './live.ts';

@Controller(['studio', 'v1'])
export class RealtimeController {
  @Post('realtime/sessions')
  session(@Req() req: GatewayRequest) {
    requireThat(
      !req.url.includes('?') && req.headers['x-studio-target'] === undefined,
      '不支持额外的领票参数',
    );
    return issueTicket(req.owner, req.id, req.body, wantsVerification(req), !req.admin && wantsDetails(req));
  }
}
