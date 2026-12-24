import { forwardRef, Module } from '@nestjs/common';
import { DatabaseModule } from 'src/database/database.module';
import { AccountModule } from '../account/account.module';
import { CrmModule } from '../crm/crm.module';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { TrafficModule } from '../traffic/traffic.module';
import { UtilityModule } from '../utility/utility.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AffiliateAdminController } from './affiliate.controller';
import { AffiliateService } from './affiliate.service';
import {
  CustomerAuthGuard,
  CustomerTenantResolver,
  OptionalCustomerAuthGuard,
} from './customer-auth.guard';
import { MemberLevelAdminController } from './member-level.controller';
import { MemberLevelService } from './member-level.service';
import { NetflixRenewalService } from './netflix-renewal.service';
import {
  NetflixRenewalAdminController,
  StorefrontAdminReviewController,
  StorefrontPublicController,
} from './storefront.controller';
import { StorefrontService } from './storefront.service';

@Module({
  imports: [
    DatabaseModule,
    UtilityModule,
    FlashSaleModule,
    CrmModule,
    WhatsappModule,
    AccountModule,
    forwardRef(() => TrafficModule),
  ],
  controllers: [
    StorefrontPublicController,
    StorefrontAdminReviewController,
    MemberLevelAdminController,
    NetflixRenewalAdminController,
    AffiliateAdminController,
  ],
  providers: [
    StorefrontService,
    MemberLevelService,
    NetflixRenewalService,
    AffiliateService,
    CustomerTenantResolver,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
  ],
  exports: [
    StorefrontService,
    MemberLevelService,
    NetflixRenewalService,
    AffiliateService,
    CustomerTenantResolver,
    CustomerAuthGuard,
    OptionalCustomerAuthGuard,
  ],
})
export class StorefrontModule {}
