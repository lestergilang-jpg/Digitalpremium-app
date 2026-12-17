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
import { CreateProductWithVariantDto } from './dto/create-product-with-variant.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { GetAllProductQueryUrlDto } from './dto/get-all-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductService } from './product.service';

@Controller('product')
export class ProductController {
  constructor(
    private readonly productService: ProductService,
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
    @Query() query: GetAllProductQueryUrlDto,
    @Request() request: AppRequest,
  ) {
    this.assertReadAccess(request);
    const { pagination, filter }
      = this.paginationProvider.separateUrlParameter(query);
    return this.productService.findAll(request.tenant_id!, pagination, filter);
  }

  @Get('pooling-stats')
  @RequirePermissions('product.view')
  getPoolingStats(@Request() request: AppRequest) {
    return this.productService.getPoolingStats(request.tenant_id!);
  }

  @Get(':id')
  findById(@Param('id') id: string, @Request() request: AppRequest) {
    this.assertReadAccess(request);
    return this.productService.findOne(request.tenant_id!, id);
  }

  @Post()
  @RequirePermissions('product.create')
  create(
    @Body() createProductDto: CreateProductDto,
    @Request() request: AppRequest,
  ) {
    return this.productService.create(request.tenant_id!, createProductDto);
  }

  @Post('with-variant')
  @RequirePermissions('product.create')
  createWithVariant(
    @Body() createProductWithVariantDto: CreateProductWithVariantDto,
    @Request() request: AppRequest,
  ) {
    return this.productService.createWithVariant(
      request.tenant_id!,
      createProductWithVariantDto,
    );
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  @UsePipes(AtLeastOnePropertyPipe)
  update(
    @Param('id') productId: string,
    @Body() updateProductDto: UpdateProductDto,
    @Request() request: AppRequest,
  ) {
    return this.productService.update(
      request.tenant_id!,
      productId,
      updateProductDto,
    );
  }

  @Delete(':id')
  @RequirePermissions('product.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') productId: string, @Request() request: AppRequest) {
    return this.productService.remove(request.tenant_id!, productId);
  }
}
