import { Body, Controller, Get, Patch, Query, Req } from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import { UpdateAffiliateConfigDto } from './affiliate.dto';
import { AffiliateService } from './affiliate.service';

@Controller('affiliate')
export class AffiliateAdminController {
  constructor(private readonly affiliateService: AffiliateService) {}

  @Get('overview')
  @RequirePermissions('product.view')
  getOverview(
    @Req() req: AppRequest,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.affiliateService.getAdminAffiliateOverview(req.tenant_id!, {
      search,
      status,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Patch('config')
  @RequirePermissions('product.edit')
  updateConfig(
    @Req() req: AppRequest,
    @Body() dto: UpdateAffiliateConfigDto,
  ) {
    return this.affiliateService.updateAffiliateConfig(req.tenant_id!, dto);
  }
}
