import { Body, Controller, Get, Headers, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { VcAuthGuard } from 'src/guards/vc-auth.guard';
import { ProcessRefundRequestDto } from '../public/dto/claim-refund-promo.dto';
import { VoucherService } from './voucher.service';

@Controller('voucher')
@UseGuards(VcAuthGuard)
export class VoucherController {
  constructor(private readonly voucherService: VoucherService) {}

  @Post('generate')
  @RequirePermissions('voucher.create')
  async generate(
    @Headers('x-tenant-id') tenantId: string,
    @Body() dto: any,
  ) {
    return this.voucherService.generateManualVoucher(tenantId, dto);
  }

  @Get()
  @RequirePermissions('voucher.view')
  async list(
    @Headers('x-tenant-id') tenantId: string,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('account_type') accountType?: string,
  ) {
    const offset = (page - 1) * limit;
    return this.voucherService.getVouchers(tenantId, { limit, offset, search, status, accountType });
  }

  @Get('statistics')
  @RequirePermissions('voucher.view')
  async statistics(@Headers('x-tenant-id') tenantId: string) {
    return this.voucherService.getStatistics(tenantId);
  }

  @Get('refund-requests')
  @RequirePermissions('voucher.view')
  async listRefundRequests(
    @Headers('x-tenant-id') tenantId: string,
    @Query('status') status?: string,
  ) {
    return this.voucherService.getRefundRequests(tenantId, status);
  }

  @Post('refund-requests/:id/approve')
  @RequirePermissions('voucher.edit')
  async approveRefundRequest(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') id: string,
    @Body() dto?: ProcessRefundRequestDto,
  ) {
    return this.voucherService.approveRefundRequest(tenantId, id, dto?.note);
  }

  @Post('refund-requests/:id/reject')
  @RequirePermissions('voucher.edit')
  async rejectRefundRequest(
    @Headers('x-tenant-id') tenantId: string,
    @Param('id') id: string,
    @Body() dto?: ProcessRefundRequestDto,
  ) {
    return this.voucherService.rejectRefundRequest(tenantId, id, dto?.note);
  }
}
