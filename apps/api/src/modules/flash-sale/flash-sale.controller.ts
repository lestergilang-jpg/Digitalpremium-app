import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Request,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import {
  CreateFlashSaleDto,
  ToggleFlashSaleDto,
  UpdateFlashSaleDto,
} from './dto/flash-sale.dto';
import { FlashSaleService } from './flash-sale.service';

@Controller('flash-sale')
export class FlashSaleController {
  constructor(private readonly flashSaleService: FlashSaleService) {}

  private resolveTenantId(request: AppRequest, headerTenantId?: string): string {
    return request.tenant_id || headerTenantId || '';
  }

  @Get()
  @RequirePermissions('product.view')
  findAll(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId?: string,
  ) {
    return this.flashSaleService.findAll(
      this.resolveTenantId(request, headerTenantId),
    );
  }

  @Post()
  @RequirePermissions('product.create')
  create(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Body() dto: CreateFlashSaleDto,
  ) {
    return this.flashSaleService.create(
      this.resolveTenantId(request, headerTenantId),
      dto,
    );
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  update(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
    @Body() dto: UpdateFlashSaleDto,
  ) {
    return this.flashSaleService.update(
      this.resolveTenantId(request, headerTenantId),
      id,
      dto,
    );
  }

  @Patch(':id/toggle')
  @RequirePermissions('product.edit')
  toggle(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
    @Body() dto: ToggleFlashSaleDto,
  ) {
    return this.flashSaleService.toggle(
      this.resolveTenantId(request, headerTenantId),
      id,
      dto.is_active,
    );
  }

  @Delete(':id')
  @RequirePermissions('product.delete')
  remove(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
  ) {
    return this.flashSaleService.remove(
      this.resolveTenantId(request, headerTenantId),
      id,
    );
  }
}
