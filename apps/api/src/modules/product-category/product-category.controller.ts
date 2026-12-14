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
import { AssignProductsCategoryDto } from './dto/assign-products-category.dto';
import {
  CreateProductCategoryDto,
  ReorderProductCategoriesDto,
  UpdateProductCategoryDto,
} from './dto/product-category.dto';
import { ProductCategoryService } from './product-category.service';

@Controller('product-category')
export class ProductCategoryController {
  constructor(
    private readonly productCategoryService: ProductCategoryService,
  ) {}

  private resolveTenantId(request: AppRequest, headerTenantId?: string): string {
    return request.tenant_id || headerTenantId || '';
  }

  @Get()
  @RequirePermissions('product.view')
  findAll(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId?: string,
  ) {
    return this.productCategoryService.findAll(
      this.resolveTenantId(request, headerTenantId),
    );
  }

  @Post()
  @RequirePermissions('product.create')
  create(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Body() dto: CreateProductCategoryDto,
  ) {
    return this.productCategoryService.create(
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
    @Body() dto: UpdateProductCategoryDto,
  ) {
    return this.productCategoryService.update(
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
    return this.productCategoryService.remove(
      this.resolveTenantId(request, headerTenantId),
      id,
    );
  }

  @Put('reorder')
  @RequirePermissions('product.edit')
  reorder(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Body() dto: ReorderProductCategoriesDto,
  ) {
    return this.productCategoryService.reorder(
      this.resolveTenantId(request, headerTenantId),
      dto.ordered_ids,
    );
  }

  @Put(':id/products')
  @RequirePermissions('product.edit')
  assignProducts(
    @Request() request: AppRequest,
    @Headers('x-tenant-id') headerTenantId: string | undefined,
    @Param('id') id: string,
    @Body() dto: AssignProductsCategoryDto,
  ) {
    return this.productCategoryService.assignProducts(
      this.resolveTenantId(request, headerTenantId),
      id,
      dto.product_ids,
    );
  }
}
