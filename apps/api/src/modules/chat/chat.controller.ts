import { Controller, Post, Req, Res, HttpCode } from '@nestjs/common';
import { wantsVerification, type GatewayRequest } from '@api/common/access.guard.ts';
import type { FastifyReply } from 'fastify';
import { streamReply } from './stream.ts';
import { assist, chat } from './chat.service.ts';

@Controller()
export class ChatController {
  @Post(['studio/chat/completions', 'v1/chat/completions'])
  @HttpCode(200)
  async complete(@Req() req: GatewayRequest, @Res() reply: FastifyReply) {
    const verify = wantsVerification(req);
    if (req.owner === 'local' && (req.body as { stream?: unknown } | null)?.stream === true)
      return streamReply(req, reply, verify);
    const result = await chat(req.owner, req.id, req.body, verify, () => req.raw.socket.destroyed);
    return reply.send(result);
  }

  @Post('studio/assist')
  @HttpCode(200)
  assist(@Req() req: GatewayRequest) {
    return assist(req.id, req.body);
  }
}
