import { Controller, Post, Req, HttpCode } from '@nestjs/common';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import { assist, chat } from './chat.service.ts';

@Controller()
export class ChatController {
  @Post(['studio/chat/completions', 'v1/chat/completions'])
  @HttpCode(200)
  complete(@Req() req: GatewayRequest) {
    return chat(
      req.owner,
      req.id,
      req.body,
      wantsVerification(req) ? () => req.raw.socket.destroyed : undefined,
    );
  }

  @Post('studio/assist')
  @HttpCode(200)
  assist(@Req() req: GatewayRequest) {
    return assist(req.id, req.body);
  }
}
