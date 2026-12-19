import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common';
import type { GatewayRequest } from '@api/common/access.guard.ts';
import { report, saveRate, saveBudget, reconcile, ownUsage, adjustments } from './reports.ts';

@Controller()
export class BillingController {
  @Get('v1/usage')
  usage(@Req() req: GatewayRequest) {
    return ownUsage(req.owner);
  }

  @Get('studio/billing')
  report(@Query() query: unknown) {
    return report(query);
  }

  @Get('studio/billing/adjustments')
  adjustments(@Query() query: unknown) {
    return adjustments(query);
  }

  @Put('studio/billing/price')
  price(@Body() data: unknown) {
    return saveRate(data);
  }

  @Put('studio/billing/budget')
  budget(@Body() data: unknown) {
    return saveBudget(data);
  }

  @Put('studio/billing/cost')
  cost(@Body() data: unknown) {
    return reconcile(data);
  }
}
