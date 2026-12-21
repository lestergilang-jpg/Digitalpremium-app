import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/database/database.module';
import { CrmModule } from '../crm/crm.module';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { UtilityModule } from '../utility/utility.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import {
  CustomerAuthGuard,
  CustomerTenantResolver,
  OptionalCustomerAuthGuard,
} from './customer-auth.guard';
import {
  StorefrontAdminReviewController,
  StorefrontPublicController,
} from './storefront.controller';
import { StorefrontService } from './storefront.service';

@Module({
  imports: [DatabaseModule, UtilityModule, FlashSaleModule, CrmModule, WhatsappModule],
  controllers: [StorefrontPublicController, StorefrontAdminReviewController],
  providers: [
    StorefrontService,
    CustomerTenantResolver,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
  ],
  exports: [
    StorefrontService,
    CustomerTenantResolver,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
  ],
})
export class StorefrontModule {}
