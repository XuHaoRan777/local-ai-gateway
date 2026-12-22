import { Controller, Get, Query, Req } from '@nestjs/common';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { report, ownUsage } from './reports.ts';

@Controller()
export class BillingController {
  @Get('v1/usage')
  usage(@Req() req: GatewayRequest, @Query() query: Record<string, unknown>) {
    return ownUsage(req.owner, query);
  }

  @Get('studio/billing')
  report(@Query() query: Record<string, unknown>) {
    return report(query);
  }
}
