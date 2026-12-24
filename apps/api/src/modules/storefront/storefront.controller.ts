import type { Response } from 'express';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { PublicRoute } from 'src/guards/public-route.decorator';
import { RateLimit } from 'src/guards/rate-limit.guard';
import { AppRequest } from 'src/types/app-request.type';
import { BindReferralDto, UpdateAffiliateCodeDto } from './affiliate.dto';
import { AffiliateService } from './affiliate.service';
import {
  CustomerAuthGuard,
  CustomerRequest,
  CustomerTenantResolver,
} from './customer-auth.guard';
import {
  CartItemInputDto,
  CheckoutCartDto,
  CreateProductReviewDto,
  CreateTopupDto,
  ExchangeCodeDto,
  GoogleIdTokenDto,
  MergeCartDto,
  ModerateReviewDto,
  UpdateCustomerProfileDto,
} from './dto/storefront.dto';
import { MemberLevelService } from './member-level.service';
import { NetflixRenewalService } from './netflix-renewal.service';
import { StorefrontService } from './storefront.service';

@Controller('public')
@PublicRoute()
export class StorefrontPublicController {
  constructor(
    private readonly storefrontService: StorefrontService,
    private readonly memberLevelService: MemberLevelService,
    private readonly netflixRenewalService: NetflixRenewalService,
    private readonly affiliateService: AffiliateService,
    private readonly tenantResolver: CustomerTenantResolver,
  ) {}

  @Get('customer/auth/config')
  @Header('Cache-Control', 'no-store')
  async getAuthConfig(
    @Headers() headers: Record<string, any>,
    @Query('tenant') queryTenant?: string,
  ) {
    let tenantId: string | null = null;
    try {
      const mergedHeaders = queryTenant
        ? { ...headers, 'x-tenant-id': queryTenant }
        : headers;
      tenantId = await this.tenantResolver.resolveTenantId(mergedHeaders);
    } catch {
      tenantId = null;
    }
    return this.storefrontService.getAuthConfig(tenantId);
  }

  @Get('member-levels')
  async getPublicMemberLevels(@Headers() headers: Record<string, any>) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.memberLevelService.getPublicMemberLevels(tenantId);
  }

  @Get('customer/review-reward-config')
  async getReviewRewardConfig(@Headers() headers: Record<string, any>) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.storefrontService.getReviewRewardConfig(tenantId);
  }

  @Get('customer/auth/google')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async startGoogleOAuth(
    @Headers() headers: Record<string, any>,
    @Query('origin') origin: string,
    @Query('tenant') tenant: string,
    @Res() res: Response,
  ) {
    const mergedHeaders = tenant ? { ...headers, 'x-tenant-id': tenant } : headers;
    const tenantId = await this.tenantResolver.resolveTenantId(mergedHeaders);
    const url = await this.storefrontService.getGoogleOAuthStartUrl(tenantId, origin);
    return res.redirect(url);
  }

  @Get('customer/auth/google/callback')
  @RateLimit({ limit: 60, windowSeconds: 60 })
  async googleOAuthCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
  ) {
    const redirectUrl = await this.storefrontService.handleGoogleOAuthCallback(code, state);
    return res.redirect(redirectUrl);
  }

  @Post('customer/auth/google/token')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async loginWithGoogleIdToken(
    @Headers() headers: Record<string, any>,
    @Body() dto: GoogleIdTokenDto,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.storefrontService.loginWithGoogleIdToken(tenantId, dto.credential);
  }

  @Post('customer/auth/exchange')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async exchangeCode(
    @Headers() headers: Record<string, any>,
    @Body() dto: ExchangeCodeDto,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.storefrontService.exchangeOAuthCode(tenantId, dto.code);
  }

  @Get('customer/me')
  @UseGuards(CustomerAuthGuard)
  getMe(@Req() req: CustomerRequest) {
    return this.storefrontService.getCustomerProfile(req.customerTenantId!, req.customerUser!.sub);
  }

  @Patch('customer/me')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 8, windowSeconds: 900 })
  updateMe(@Req() req: CustomerRequest, @Body() dto: UpdateCustomerProfileDto) {
    return this.storefrontService.updateCustomerProfile(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto,
    );
  }

  @Get('customer/purchases')
  @UseGuards(CustomerAuthGuard)
  getPurchases(
    @Req() req: CustomerRequest,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.storefrontService.getCustomerPurchases(
      req.customerTenantId!,
      req.customerUser!.sub,
      {
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
    );
  }

  @Get('customer/wallet')
  @UseGuards(CustomerAuthGuard)
  getWallet(@Req() req: CustomerRequest) {
    return this.storefrontService.getWalletSummary(req.customerTenantId!, req.customerUser!.sub);
  }

  @Get('customer/points')
  @UseGuards(CustomerAuthGuard)
  getPoints(@Req() req: CustomerRequest) {
    return this.storefrontService.getCustomerPointsSummary(req.customerTenantId!, req.customerUser!.sub);
  }

  @Post('customer/wallet/topup')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 15, windowSeconds: 60 })
  createTopup(@Req() req: CustomerRequest, @Body() dto: CreateTopupDto) {
    return this.storefrontService.createWalletTopup(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto.amount,
    );
  }

  @Get('customer/cart')
  @UseGuards(CustomerAuthGuard)
  getCart(@Req() req: CustomerRequest) {
    return this.storefrontService.getCart(req.customerTenantId!, req.customerUser!.sub);
  }

  @Post('customer/cart/items')
  @UseGuards(CustomerAuthGuard)
  upsertCartItem(@Req() req: CustomerRequest, @Body() dto: CartItemInputDto) {
    return this.storefrontService.upsertCartItem(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto,
    );
  }

  @Post('customer/cart/merge')
  @UseGuards(CustomerAuthGuard)
  mergeCart(@Req() req: CustomerRequest, @Body() dto: MergeCartDto) {
    return this.storefrontService.mergeGuestCart(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto.items,
    );
  }

  @Delete('customer/cart/items/:itemId')
  @UseGuards(CustomerAuthGuard)
  removeCartItem(@Req() req: CustomerRequest, @Param('itemId') itemId: string) {
    return this.storefrontService.removeCartItem(
      req.customerTenantId!,
      req.customerUser!.sub,
      itemId,
    );
  }

  @Post('customer/cart/checkout')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 20, windowSeconds: 60 })
  checkoutCart(
    @Headers() headers: Record<string, any>,
    @Req() req: CustomerRequest,
    @Body() dto: CheckoutCartDto,
  ) {
    if (!dto.traffic_session_id && headers['x-traffic-session']) {
      dto.traffic_session_id = String(headers['x-traffic-session']);
    }
    if (!dto.referral_code && headers['x-referral-code']) {
      dto.referral_code = String(headers['x-referral-code']);
    }
    if (!dto.traffic_visitor_id && headers['x-traffic-visitor']) {
      dto.traffic_visitor_id = String(headers['x-traffic-visitor']);
    }
    return this.storefrontService.checkoutCart(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto,
    );
  }

  @Post('customer/orders/:orderNumber/cancel')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 20, windowSeconds: 60 })
  cancelPendingCartOrder(
    @Req() req: CustomerRequest,
    @Param('orderNumber') orderNumber: string,
  ) {
    return this.storefrontService.cancelPendingCartOrder(
      req.customerTenantId!,
      req.customerUser!.sub,
      orderNumber,
    );
  }

  @Post('customer/reviews')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 20, windowSeconds: 60 })
  createReview(@Req() req: CustomerRequest, @Body() dto: CreateProductReviewDto) {
    return this.storefrontService.createReview(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto,
    );
  }

  @Get('products/:productId/reviews')
  async getProductReviews(
    @Headers() headers: Record<string, any>,
    @Param('productId') productId: string,
    @Query('rating') rating?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    const parsedRating = rating ? Number(rating) : undefined;
    const parsedLimit = limit ? Math.min(50, Math.max(1, Number(limit) || 6)) : 50;
    const parsedOffset = offset ? Math.max(0, Number(offset) || 0) : 0;
    return this.storefrontService.getProductReviews(
      tenantId,
      productId,
      parsedRating,
      parsedLimit,
      parsedOffset,
    );
  }

  @Get('reviews/testimonials')
  async getTestimonials(
    @Headers() headers: Record<string, any>,
    @Query('limit') limit?: string,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    const parsedLimit = limit ? Math.min(12, Math.max(1, Number(limit))) : 6;
    return this.storefrontService.getRecentPublicTestimonials(tenantId, parsedLimit);
  }

  @Get('customer/netflix-renewable-orders')
  @UseGuards(CustomerAuthGuard)
  getCustomerNetflixRenewableOrders(
    @Req() req: CustomerRequest,
    @Query('variantId') variantId?: string,
  ) {
    return this.netflixRenewalService.getCustomerRenewableOrders(
      req.customerTenantId!,
      req.customerUser!.sub,
      variantId,
    );
  }

  @Get('voucher/:code/renewal-status')
  async getVoucherRenewalStatus(
    @Headers() headers: Record<string, any>,
    @Param('code') code: string,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.netflixRenewalService.getRenewalStatusByVoucherCode(tenantId, code);
  }

  @Post('customer/voucher/:code/renewal-retry')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 10, windowSeconds: 60 })
  retryCustomerVoucherRenewal(
    @Req() req: CustomerRequest,
    @Param('code') code: string,
  ) {
    return this.netflixRenewalService.retryRenewalJobByVoucher(
      req.customerTenantId!,
      code,
      req.customerUser!.sub,
    );
  }

  @Get('customer/affiliate/info/:code')
  async getPublicReferralInfo(
    @Headers() headers: Record<string, any>,
    @Param('code') code: string,
  ) {
    const tenantId = await this.tenantResolver.resolveTenantId(headers);
    return this.affiliateService.getPublicReferralInfo(tenantId, code);
  }

  @Get('customer/affiliate/summary')
  @UseGuards(CustomerAuthGuard)
  getAffiliateSummary(@Req() req: CustomerRequest) {
    return this.affiliateService.getCustomerAffiliateSummary(
      req.customerTenantId!,
      req.customerUser!.sub,
    );
  }

  @Post('customer/affiliate/bind')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 20, windowSeconds: 60 })
  bindAffiliateReferral(
    @Headers() headers: Record<string, any>,
    @Req() req: CustomerRequest,
    @Body() dto: BindReferralDto,
  ) {
    const visitorId = dto.visitor_id || (headers['x-traffic-visitor'] ? String(headers['x-traffic-visitor']) : null);
    return this.affiliateService.bindReferralForCustomer(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto.referral_code,
      visitorId,
    );
  }

  @Patch('customer/affiliate/code')
  @UseGuards(CustomerAuthGuard)
  @RateLimit({ limit: 10, windowSeconds: 60 })
  updateAffiliateCode(
    @Req() req: CustomerRequest,
    @Body() dto: UpdateAffiliateCodeDto,
  ) {
    return this.affiliateService.customizeReferralCode(
      req.customerTenantId!,
      req.customerUser!.sub,
      dto.referral_code,
    );
  }
}

@Controller('netflix-renewal')
export class NetflixRenewalAdminController {
  constructor(private readonly netflixRenewalService: NetflixRenewalService) {}

  @Get('jobs')
  @RequirePermissions('account.view')
  listJobs(
    @Req() req: AppRequest,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : 50;
    return this.netflixRenewalService.listAdminRenewalJobs(req.tenant_id!, status, parsedLimit);
  }

  @Post('jobs/:voucherCode/retry')
  @RequirePermissions('account.edit')
  retryJob(
    @Req() req: AppRequest,
    @Param('voucherCode') voucherCode: string,
  ) {
    return this.netflixRenewalService.retryRenewalJobByVoucher(req.tenant_id!, voucherCode);
  }
}

@Controller('storefront-reviews')
export class StorefrontAdminReviewController {
  constructor(private readonly storefrontService: StorefrontService) {}

  @Get()
  @RequirePermissions('product.view')
  listReviews(@Req() req: AppRequest) {
    return this.storefrontService.getAdminReviews(req.tenant_id!);
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  moderateReview(
    @Param('id') id: string,
    @Body() dto: ModerateReviewDto,
    @Req() req: AppRequest,
  ) {
    return this.storefrontService.moderateReview(req.tenant_id!, id, dto);
  }
}
