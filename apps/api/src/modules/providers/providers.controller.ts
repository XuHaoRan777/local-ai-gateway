import { Body, Controller, Get, Post, Delete, Param, HttpCode } from '@nestjs/common';
import { settings, saveConnection, testConnection, deleteConnection } from './providers.service.ts';

@Controller('studio')
export class ProvidersController {
  @Get('settings')
  settings() {
    return settings();
  }

  @Post('connections')
  @HttpCode(200)
  save(@Body() data: unknown) {
    return saveConnection(data);
  }

  @Post('connect')
  @HttpCode(200)
  test(@Body() data: unknown) {
    return testConnection(data);
  }

  @Delete('connections/:id')
  delete(@Param('id') id: string) {
    return deleteConnection(id);
  }
}
