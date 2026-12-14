import { Module } from '@nestjs/common';
import { ProductBundleController } from './product-bundle.controller';
import { ProductBundleService } from './product-bundle.service';

@Module({
  controllers: [ProductBundleController],
  providers: [ProductBundleService],
  exports: [ProductBundleService],
})
export class ProductBundleModule {}
