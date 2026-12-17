import { Controller, Get, Query, Request } from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import { StatisticParams, StatisticService } from './statistic.service';

@Controller('statistic')
export class StatisticController {
  constructor(private readonly statisticService: StatisticService) {}

  @Get()
  @RequirePermissions('dashboard.view')
  getAllStatistic(
    @Request() request: AppRequest,
    @Query() query: StatisticParams,
  ) {
    return this.statisticService.getStatistic(request.tenant_id!, query);
  }
}
