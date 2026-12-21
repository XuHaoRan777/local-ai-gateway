import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Query,
  Req,
  HttpCode,
} from '@nestjs/common';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { listModels, listVoices, deleteModel } from './models.service.ts';
import { modelSetup } from './model-setup.ts';
import { savePurpose } from './purpose-settings.ts';
import { readDocument } from './document.ts';

@Controller()
export class ModelsController {
  @Post('studio/image-models/document')
  @HttpCode(200)
  document(@Body() data: unknown) {
    return readDocument(data);
  }

  @Post('studio/image-models/preview')
  @HttpCode(200)
  previewImage(@Body() data: unknown) {
    return modelSetup(data, 'preview', true);
  }

  @Post('studio/image-models')
  @HttpCode(200)
  createImage(@Body() data: unknown) {
    return modelSetup(data, 'create', true);
  }

  @Put('studio/image-models')
  updateImage(@Body() data: unknown) {
    return modelSetup(data, 'edit', true);
  }

  @Put('studio/purpose-defaults')
  savePurpose(@Body() data: unknown) {
    return savePurpose(data);
  }

  @Get(['studio/models', 'v1/models'])
  list(@Req() req: GatewayRequest, @Query('view') view: unknown) {
    // Fastify 将重复的查询键解析为数组。
    return listModels(
      req.admin,
      view === 'purposes' ||
        view === 'capabilities' ||
        view === 'verification' ||
        view === 'multimodal' ||
        view === 'conversation' ||
        view === 'images' ||
        view === 'detection' ||
        view === 'alignment' ||
        view === 'transcription' ||
        view === 'transcription_jobs' ||
        view === 'realtime_transcripts' ||
        view === 'realtime_asr' ||
        view === 'speech'
        ? view
        : undefined,
    );
  }

  @Get(['studio/voices', 'v1/voices'])
  voices(@Req() req: GatewayRequest) {
    return listVoices(req.admin);
  }

  @Post('studio/preview')
  @HttpCode(200)
  preview(@Body() data: unknown) {
    return modelSetup(data, 'preview');
  }

  @Post('studio/models')
  @HttpCode(200)
  create(@Body() data: unknown) {
    return modelSetup(data, 'create');
  }

  @Put('studio/models')
  update(@Body() data: unknown) {
    return modelSetup(data, 'edit');
  }

  @Delete('studio/models/:alias')
  delete(@Param('alias') alias: string) {
    return deleteModel(alias);
  }
}
