import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { requireThat } from '@gateway/ai-core';
import { designId, designInput, designSpeech, studioDesignInput } from '@gateway/contracts/voice-designs.ts';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { synthesize } from '../speech/speech.controller.ts';
import { catalog, detail } from './targets.ts';
import { createDesign } from './create.ts';
import { deleteDesign, forSynthesis, refreshDesign } from './manage.ts';

function validate(req: GatewayRequest, body = false) {
  const ref = req.headers['x-studio-target'];
  requireThat(!req.url.includes('?') && (body || req.body === undefined) &&
    !['x-owner', 'x-project', 'x-project-id', 'x-source', 'x-verify-capability'].some(k => k in req.headers),
    '不支持额外参数');
  if (ref !== undefined) {
    requireThat(req.admin && req.method !== 'GET', '不支持工作台目标标识');
    requireThat(typeof ref === 'string' && ref && !ref.includes(',') &&
      req.raw.headersDistinct['x-studio-target']?.length === 1, '请重新确认目标', 409, 'UNAVAILABLE');
  }
  return ref;
}

function connected(req: GatewayRequest) {
  const socket = req.raw.socket;
  return () => requireThat(!socket.destroyed, '请求已断开', 499, 'CANCELLED');
}

@Controller(['v1/voice-designs', 'studio/voice-designs'])
export class VoiceDesignController {
  @Get()
  list(@Req() req: GatewayRequest) {
    validate(req);
    return catalog(req.owner);
  }

  @Get(':id')
  get(@Req() req: GatewayRequest, @Param('id') id: string) {
    validate(req);
    return detail(req.owner, designId.parse(id));
  }

  @Post()
  @HttpCode(200)
  create(@Req() req: GatewayRequest) {
    const ref = validate(req, true);
    if (req.admin) {
      const { model, ...input } = studioDesignInput.parse(req.body);
      return createDesign(req.owner, req.id, connected(req), input, model, ref);
    }
    return createDesign(req.owner, req.id, connected(req), designInput.parse(req.body), '');
  }

  @Post(':id/refresh')
  @HttpCode(200)
  refresh(@Req() req: GatewayRequest, @Param('id') id: string) {
    return refreshDesign(req.owner, designId.parse(id), connected(req), validate(req));
  }

  @Delete(':id')
  remove(@Req() req: GatewayRequest, @Param('id') id: string) {
    return deleteDesign(req.owner, designId.parse(id), connected(req), validate(req));
  }

  @Post(':id/speech')
  @HttpCode(200)
  async speech(@Req() req: GatewayRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const ref = validate(req, true);
    const { input } = designSpeech.parse(req.body);
    const design = await forSynthesis(req.owner, designId.parse(id), ref);
    const body = { input, format: 'wav', sampleRate: 24000,
      ...(req.admin ? { model: design.selection.m.alias } : {}) };
    return synthesize(req, reply, { body, design });
  }
}
