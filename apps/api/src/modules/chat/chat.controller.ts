import { Controller, Post, Req, HttpCode } from '@nestjs/common';
import { Requires, type GatewayRequest } from '@api/common/access.guard.ts';
import { assist, chat } from './chat.service.ts';

@Controller()
@Requires('text')
export class ChatController {
  @Post(['studio/chat/completions', 'v1/chat/completions'])
  @HttpCode(200)
  complete(@Req() req: GatewayRequest) {
    return chat(req.owner, req.id, req.body);
  }

  @Post('studio/assist')
  @HttpCode(200)
  assist(@Req() req: GatewayRequest) {
    return assist(req.id, req.body);
  }
}
