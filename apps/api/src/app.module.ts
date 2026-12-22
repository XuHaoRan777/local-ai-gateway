import { All, Controller, Get, Module, Req } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Fault } from '@gateway/ai-core';
import { ProjectsController } from './modules/projects/controller.ts';
import { AccessGuard, type GatewayRequest } from './common/access.guard.ts';
import { one } from './database/db.ts';
import { ProvidersController } from './modules/providers/providers.controller.ts';
import { ModelsController } from './modules/models/models.controller.ts';
import { ImagesController } from './modules/images/images.controller.ts';
import { ChatController } from './modules/chat/chat.controller.ts';
import { TranscriptionJobsController } from './modules/speech/transcription-jobs.controller.ts';
import { VoiceDesignController } from './modules/voice-designs/controller.ts';
import { SpeechController, TranscriptionTestController } from './modules/speech/speech.controller.ts';
import { RealtimeController } from './modules/realtime/realtime.controller.ts';
import { BillingController } from './modules/billing/billing.controller.ts';
import { CapabilityTestsController } from './modules/capability-tests/controller.ts';

@Controller()
class AppController {
  @Get('health')
  health() {
    return one('select true as ok');
  }

  // 保留未匹配接口的鉴权顺序和原有错误格式。
  @All(['v1/*', 'studio/*'])
  missing(@Req() req: GatewayRequest) {
    if (req.method === 'DELETE' && req.url.startsWith('/studio/connections/'))
      throw new Fault('未知类型');
    throw new Fault('接口不存在', 404, 'NOT_FOUND');
  }
}

@Module({
  controllers: [
    ProjectsController,
    ProvidersController,
    ModelsController,
    ImagesController,
    ChatController,
    SpeechController,
    VoiceDesignController,
    TranscriptionJobsController,
    TranscriptionTestController,
    RealtimeController,
    BillingController,
    CapabilityTestsController,
    AppController,
  ],
  providers: [{ provide: APP_GUARD, useClass: AccessGuard }],
})
export class AppModule {}
