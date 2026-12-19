import { Controller, Post, Req } from '@nestjs/common';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { issueTicket } from './live.ts';

@Controller(['studio', 'v1'])
export class RealtimeController {
  @Post('realtime/sessions')
  session(@Req() req: GatewayRequest) {
    return issueTicket(req.owner, req.id, req.body);
  }
}
