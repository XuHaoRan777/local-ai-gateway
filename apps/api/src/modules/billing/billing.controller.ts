import { Controller, Get, Query } from '@nestjs/common';
import { report, ownUsage } from './reports.ts';

@Controller()
export class BillingController {
  @Get('v1/usage')
  usage(@Query() query: Record<string, unknown>) {
    return ownUsage(query);
  }

  @Get('studio/billing')
  report(@Query() query: Record<string, unknown>) {
    return report(query);
  }
}
