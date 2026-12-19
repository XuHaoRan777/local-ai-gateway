import { Body, Controller, Post, Delete, Param, HttpCode } from '@nestjs/common';
import { token, deleteToken } from './projects.service.ts';

@Controller('studio/tokens')
export class ProjectsController {
  @Post()
  @HttpCode(200)
  save(@Body() data: unknown) {
    return token(data);
  }

  @Delete(':id')
  delete(@Param('id') id: string) {
    return deleteToken(id);
  }
}
