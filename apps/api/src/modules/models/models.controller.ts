import { Body, Controller, Get, Post, Put, Delete, Param, Req, HttpCode } from '@nestjs/common';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { preview, saveModel, listModels, deleteModel } from './models.service.ts';

@Controller()
export class ModelsController {
  @Get(['studio/models', 'v1/models'])
  list(@Req() req: GatewayRequest) {
    return listModels(req.scopes, req.admin);
  }

  @Post('studio/preview')
  @HttpCode(200)
  preview(@Body() data: unknown) {
    return preview(data);
  }

  @Post('studio/models')
  @HttpCode(200)
  create(@Body() data: unknown) {
    return saveModel(data, false);
  }

  @Put('studio/models')
  update(@Body() data: unknown) {
    return saveModel(data, true);
  }

  @Delete('studio/models/:alias')
  delete(@Param('alias') alias: string) {
    return deleteModel(alias);
  }
}
