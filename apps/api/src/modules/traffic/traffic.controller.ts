import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  Request,
  UseGuards,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { PublicRoute } from 'src/guards/public-route.decorator';
import { RateLimit } from 'src/guards/rate-limit.guard';
import { AppRequest } from 'src/types/app-request.type';
import { StatisticParams } from '../statistic/statistic-date-range.util';
import {
  CustomerRequest,
  CustomerTenantResolver,
  OptionalCustomerAuthGuard,
} from '../storefront/customer-auth.guard';
import { CollectTrafficEventDto } from './traffic.dto';
import { TrafficService } from './traffic.service';

@Controller('public/traffic')
@PublicRoute()
export class TrafficPublicController {
  constructor(
    private readonly trafficService: TrafficService,
    private readonly tenantResolver: CustomerTenantResolver,
  ) {}

  @Post('collect')
  @UseGuards(OptionalCustomerAuthGuard)
  @RateLimit({ limit: 90, windowSeconds: 60, skipGlobal: true })
  async collect(
    @Headers() headers: Record<string, any>,
    @Body() dto: CollectTrafficEventDto,
    @Req() req: CustomerRequest,
  ) {
    let tenantId: string;
    try {
      tenantId = await this.tenantResolver.resolveTenantId(headers);
    } catch {
      return { tracked: false, reason: 'unknown_tenant' };
    }

    return this.trafficService.collectEvent(tenantId, dto, {
      userAgent: headers['user-agent'] || null,
      host: headers['x-forwarded-host'] || headers.host || null,
      countryCode: headers['cf-ipcountry'] || null,
      customerAccountId: req.customerUser?.sub || null,
    });
  }
}

@Controller('statistic/traffic')
export class TrafficStatisticController {
  constructor(private readonly trafficService: TrafficService) {}

  @Get()
  @RequirePermissions('dashboard.view')
  getTrafficStatistic(
    @Request() request: AppRequest,
    @Query() query: StatisticParams,
  ) {
    return this.trafficService.getTrafficAnalytics(request.tenant_id!, query);
  }
}
