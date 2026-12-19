import { Controller, Post, Req, Res, HttpCode } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { speech } from './speech.service.ts';

@Controller(['studio', 'v1'])
export class SpeechController {
  @Post('audio/speech')
  @HttpCode(200)
  async synthesize(@Req() req: GatewayRequest, @Res() reply: FastifyReply) {
    const audio = await speech(req.owner, req.id, req.body);
    return reply.type(audio.mime).send(audio.bytes);
  }
}
