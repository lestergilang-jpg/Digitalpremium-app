import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AppConfig } from './configs/app.config';
import { DatabaseConfig } from './configs/database.config';
import { DokuConfig } from './configs/doku.config';
import { MailConfig } from './configs/mail.config';
import { MidtransConfig } from './configs/midtrans.config';
import { RedisConfig } from './configs/redis.config';
import { TokenConfig } from './configs/token.config';
import { VoucherConfig } from './configs/voucher.config';
import { DatabaseModule } from './database/database.module';
import { RateLimitGuard } from './guards/rate-limit.guard';
import { VcAuthGuard } from './guards/vc-auth.guard';
import { AccountProfileModule } from './modules/account-profile/account-profile.module';
import { AccountUserModule } from './modules/account-user/account-user.module';
import { AccountModule } from './modules/account/account.module';
import { ArticleModule } from './modules/article/article.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { BankAccountModule } from './modules/bank-account/bank-account.module';
import { CronModule } from './modules/cron/cron.module';
import { CrmModule } from './modules/crm/crm.module';
import { DashboardUserModule } from './modules/dashboard-user/dashboard-user.module';
import { EmailForwardModule } from './modules/email-forward/email-forward.module';
import { EmailMessageModule } from './modules/email-message/email-message.module';
import { EmailSubjectModule } from './modules/email-subject/email-subject.module';
import { EmailModule } from './modules/email/email.module';
import { LabelModule } from './modules/label/label.module';
import { AppLoggerModule } from './modules/logger/logger.module';
import { ManualBookCategoryModule } from './modules/manual-book-category/manual-book-category.module';
import { ManualBookModule } from './modules/manual-book/manual-book.module';
import { PermissionModule } from './modules/permission/permission.module';
import { PlatformProductModule } from './modules/platform-product/platform-product.module';
import { ProductVariantModule } from './modules/product-variant/product-variant.module';
import { ProductModule } from './modules/product/product.module';
import { ProductCategoryModule } from './modules/product-category/product-category.module';
import { ProductBundleModule } from './modules/product-bundle/product-bundle.module';
import { FlashSaleModule } from './modules/flash-sale/flash-sale.module';
import { PromoModule } from './modules/promo/promo.module';
import { PublicModule } from './modules/public/public.module';
import { RedisModule } from './modules/redis/redis.module';
import { RoleModule } from './modules/role/role.module';
import { SettingModule } from './modules/setting/setting.module';
import { ShiftModule } from './modules/shift/shift.module';
import { ShopModule } from './modules/shop/shop.module';
import { SocketModule } from './modules/socket/socket.module';
import { StatisticModule } from './modules/statistic/statistic.module';
import { StorefrontModule } from './modules/storefront/storefront.module';
import { TaskQueueModule } from './modules/task-queue/task-queue.module';
import { TenantModule } from './modules/tenant/tenant.module';
import { TrafficModule } from './modules/traffic/traffic.module';
import { TransactionModule } from './modules/transaction/transaction.module';
import { TutorialModule } from './modules/tutorial/tutorial.module';
import { UtilityModule } from './modules/utility/utility.module';
import { VoucherModule } from './modules/voucher/voucher.module';
import { WeeklyOffModule } from './modules/weekly-off/weekly-off.module';
import { WhatsappModule } from './modules/whatsapp/whatsapp.module';
import { WithdrawalModule } from './modules/withdrawal/withdrawal.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
      load: [
        AppConfig,
        TokenConfig,
        RedisConfig,
        DatabaseConfig,
        VoucherConfig,
        MidtransConfig,
        DokuConfig,
        MailConfig,
      ],
    }),
    DatabaseModule,
    UtilityModule,
    AppLoggerModule,
    RedisModule,
    CacheModule.register({
      isGlobal: true,
      ttl: 10000,
    }),
    ScheduleModule.forRoot(),
    CronModule,
    CrmModule,
    TenantModule,
    TaskQueueModule,
    SocketModule,
    EmailModule,
    ProductModule,
    ProductCategoryModule,
    ProductBundleModule,
    FlashSaleModule,
    ProductVariantModule,
    PlatformProductModule,
    AccountModule,
    AccountProfileModule,
    AccountUserModule,
    TransactionModule,
    StatisticModule,
    TrafficModule,
    EmailForwardModule,
    PublicModule,
    StorefrontModule,
    VoucherModule,
    SettingModule,
    EmailMessageModule,
    EmailSubjectModule,
    TutorialModule,
    ArticleModule,
    PromoModule,
    WithdrawalModule,
    BankAccountModule,
    RoleModule,
    PermissionModule,
    DashboardUserModule,
    LabelModule,
    ShiftModule,
    WeeklyOffModule,
    AttendanceModule,
    ManualBookCategoryModule,
    ManualBookModule,
    ShopModule,
    WhatsappModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: VcAuthGuard },
    AppService,
  ],
})
export class AppModule {}
