import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UsePipes,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AtLeastOnePropertyPipe } from 'src/pipes/at-least-one-property.pipe';
import { AppRequest } from 'src/types/app-request.type';
import { PaginationProvider } from '../utility/pagination.provider';
import { CreateProductVariantDto } from './dto/create-product-variant.dto';
import { GetAllProductVariantQueryUrlDto } from './dto/get-all-product-variant.dto';
import { UpdateProductVariantDto } from './dto/update-product-variant.dto';
import { ProductVariantService } from './product-variant.service';

@Controller('product-variant')
export class ProductVariantController {
  constructor(
    private readonly productVariantService: ProductVariantService,
    private readonly paginationProvider: PaginationProvider,
  ) {}

  private assertReadAccess(request: AppRequest): void {
    const user = request.user;
    if (user?.role === 'DASHBOARD_USER') {
      const perms = user.permissions || [];
      if (!perms.some(p => ['product.view', 'dashboard.view', 'voucher.view', 'transaction.view'].includes(p))) {
        throw new ForbiddenException('Insufficient permissions');
      }
    }
  }

  @Get()
  findAll(
    @Query() query: GetAllProductVariantQueryUrlDto,
    @Request() request: AppRequest,
  ) {
    this.assertReadAccess(request);
    const { pagination, filter }
      = this.paginationProvider.separateUrlParameter(query);
    return this.productVariantService.findAll(
      request.tenant_id!,
      pagination,
      filter,
    );
  }

  @Get(':id')
  findById(@Param('id') id: string, @Request() request: AppRequest) {
    this.assertReadAccess(request);
    return this.productVariantService.findOne(request.tenant_id!, id);
  }

  @Post()
  @RequirePermissions('product.create')
  create(
    @Body() createProductVariantDto: CreateProductVariantDto,
    @Request() request: AppRequest,
  ) {
    return this.productVariantService.create(
      request.tenant_id!,
      createProductVariantDto,
    );
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  @UsePipes(AtLeastOnePropertyPipe)
  update(
    @Param('id') productVariantId: string,
    @Body() updateProductVariantDto: UpdateProductVariantDto,
    @Request() request: AppRequest,
  ) {
    return this.productVariantService.update(
      request.tenant_id!,
      productVariantId,
      updateProductVariantDto,
    );
  }

  @Delete(':id')
  @RequirePermissions('product.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id') productVariantId: string,
    @Request() request: AppRequest,
  ) {
    return this.productVariantService.remove(
      request.tenant_id!,
      productVariantId,
    );
  }
}
