import { Body, Controller, Get, Post, HttpCode } from '@nestjs/common';
import { settings, testConnection } from './providers.service.ts';

@Controller('studio')
export class ProvidersController {
  @Get('settings')
  settings() {
    return settings();
  }

  @Post('connect')
  @HttpCode(200)
  test(@Body() data: unknown) {
    return testConnection(data);
  }
}
