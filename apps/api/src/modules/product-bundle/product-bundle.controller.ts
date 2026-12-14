import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Request,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import {
  CreateProductBundleDto,
  ReorderProductBundlesDto,
  UpdateProductBundleDto,
} from './dto/product-bundle.dto';
import { ProductBundleService } from './product-bundle.service';

@Controller('product-bundle')
export class ProductBundleController {
  constructor(private readonly productBundleService: ProductBundleService) {}

  private resolveTenantId(request: AppRequest, headerTenantId?: string): string {
    return request.tenant_id || headerTenantId || '';
  }

  @Get()
  @RequirePermissions('product.view')
  findAll(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId?: string,
  ) {
    return this.productBundleService.findAll(
      this.resolveTenantId(request, headerTenantId),
    );
  }

  @Post()
  @RequirePermissions('product.create')
  create(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Body() dto: CreateProductBundleDto,
  ) {
    return this.productBundleService.create(
      this.resolveTenantId(request, headerTenantId),
      dto,
    );
  }

  @Put('reorder')
  @RequirePermissions('product.edit')
  reorder(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Body() dto: ReorderProductBundlesDto,
  ) {
    return this.productBundleService.reorder(
      this.resolveTenantId(request, headerTenantId),
      dto.ordered_ids,
    );
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  update(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
    @Body() dto: UpdateProductBundleDto,
  ) {
    return this.productBundleService.update(
      this.resolveTenantId(request, headerTenantId),
      id,
      dto,
    );
  }

  @Delete(':id')
  @RequirePermissions('product.delete')
  remove(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
  ) {
    return this.productBundleService.remove(
      this.resolveTenantId(request, headerTenantId),
      id,
    );
  }
}
