import type { RawBodyRequest } from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Ip,
  HttpCode,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEVICE_SESSION_REPOSITORY, TENANT_REPOSITORY } from 'src/constants/database.const';
import { DeviceSession } from 'src/database/models/device-session.model';
import { Tenant } from 'src/database/models/tenant.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { PublicRoute } from 'src/guards/public-route.decorator';
import { RateLimit } from 'src/guards/rate-limit.guard';
import { IAccessTokenPayload } from 'src/types/access-token.type';
import { AccountService } from '../account/account.service';
import { SocketGateway } from '../socket/socket.gateway';
import { TokenProvider } from '../utility/token.provider';
import { CustomerRequest, OptionalCustomerAuthGuard } from '../storefront/customer-auth.guard';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { CreateBundlePaymentDto } from './dto/create-bundle-payment.dto';
import { ClaimRefundPromoDto, RevealRefundPromoDto } from './dto/claim-refund-promo.dto';
import { RedeemVoucherDto } from './dto/redeem-voucher.dto';
import { RegisterTenantDto } from './dto/register-tenant.dto';
import { PublicService } from './public.service';

@Controller('public')
@PublicRoute()
export class PublicController {
  private tenantCache = new Map<string, { exists: boolean; expiresAt: number }>();
  private domainCache = new Map<string, { tenantId: string | null; expiresAt: number }>();
  private static readonly CACHE_TTL_MS = 60_000;

  constructor(
    private readonly publicService: PublicService,
    private readonly socketGateway: SocketGateway,
    private readonly accountService: AccountService,
    private readonly postgresProvider: PostgresProvider,
    private readonly configService: ConfigService,
    private readonly tokenProvider: TokenProvider,
    @Inject(TENANT_REPOSITORY) private readonly tenantRepository: typeof Tenant,
    @Inject(DEVICE_SESSION_REPOSITORY) private readonly deviceSessionRepository: typeof DeviceSession,
  ) {}

  private async verifyTenantExists(tenantId: string): Promise<boolean> {
    if (!tenantId || !/^[\w-]+$/.test(tenantId)) {
      return false;
    }

    const now = Date.now();
    const cached = this.tenantCache.get(tenantId);
    if (cached && cached.expiresAt > now) {
      return cached.exists;
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);
      const matched = await this.tenantRepository.findOne({
        where: { id: tenantId },
        attributes: ['id'],
        transaction,
      });
      await transaction.commit();
      const exists = Boolean(matched);
      if (this.tenantCache.size > 2000) this.tenantCache.clear();
      this.tenantCache.set(tenantId, {
        exists,
        expiresAt: now + PublicController.CACHE_TTL_MS,
      });
      return exists;
    }
    catch {
      await transaction.rollback();
      return false;
    }
  }

  private async resolveTenantFromDomain(cleanHost: string): Promise<string | null> {
    const now = Date.now();
    const cached = this.domainCache.get(cleanHost);
    if (cached && cached.expiresAt > now) {
      return cached.tenantId;
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);
      const matchedTenant = await this.tenantRepository.findOne({
        where: { custom_domain: cleanHost },
        attributes: ['id'],
        transaction,
      });
      if (matchedTenant) {
        await transaction.commit();
        if (this.domainCache.size > 2000) this.domainCache.clear();
        this.domainCache.set(cleanHost, {
          tenantId: matchedTenant.id,
          expiresAt: now + PublicController.CACHE_TTL_MS,
        });
        return matchedTenant.id;
      }

      const parts = cleanHost.split('.');
      if (parts.length >= 2) {
        const subdomain = parts[0];
        if (subdomain && subdomain !== 'www' && subdomain !== 'api' && /^[\w-]+$/.test(subdomain)) {
          const matchedSubdomain = await this.tenantRepository.findOne({
            where: { id: subdomain },
            attributes: ['id'],
            transaction,
          });
          if (matchedSubdomain) {
            await transaction.commit();
            if (this.domainCache.size > 2000) this.domainCache.clear();
            this.domainCache.set(cleanHost, {
              tenantId: matchedSubdomain.id,
              expiresAt: now + PublicController.CACHE_TTL_MS,
            });
            return matchedSubdomain.id;
          }
        }
      }
      await transaction.commit();
      if (this.domainCache.size > 2000) this.domainCache.clear();
      this.domainCache.set(cleanHost, {
        tenantId: null,
        expiresAt: now + PublicController.CACHE_TTL_MS,
      });
      return null;
    }
    catch {
      await transaction.rollback();
      return null;
    }
  }

  private async verifyBearerOrVcAuth(
    headers: Record<string, any>,
    expectedTenantId?: string,
  ): Promise<IAccessTokenPayload> {
    const authHeader = headers?.authorization as string;
    if (!authHeader) {
      throw new UnauthorizedException('Authorization header is missing');
    }
    const [scheme, token] = authHeader.split(' ');
    if ((scheme !== 'VC' && scheme !== 'Bearer') || !token) {
      throw new UnauthorizedException('Invalid Authorization header format');
    }

    const secret = this.configService.get<string>('token.secret');
    if (!secret) {
      throw new UnauthorizedException('Missing secret');
    }

    let payload: IAccessTokenPayload;
    try {
      payload = await this.tokenProvider.verifyJwt<IAccessTokenPayload>(secret, token);
    }
    catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (
      expectedTenantId &&
      payload.role !== 'ADMIN' &&
      payload.tenant_id !== expectedTenantId
    ) {
      throw new UnauthorizedException('Tenant mismatch');
    }

    if (payload.role !== 'ADMIN' && payload.session_id) {
      const tx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema('master', tx);
        const session = await this.deviceSessionRepository.findOne({
          where: { id: payload.session_id },
          attributes: ['id', 'is_revoked'],
          transaction: tx,
        });
        await tx.commit();
        if (!session || session.is_revoked) {
          throw new UnauthorizedException('Session is revoked or invalid');
        }
      }
      catch (err) {
        try {
          await tx.rollback();
        }
        catch {
          // ignore
        }
        if (err instanceof UnauthorizedException) throw err;
        throw new UnauthorizedException('Failed to validate session');
      }
    }

    return payload;
  }

  private async getTenantId(host: string, xTenantId?: string, xForwardedHost?: string): Promise<string> {
    const effectiveHost = (xForwardedHost || host || '').split(':')[0].toLowerCase();

    // 1. Prioritas: header x-tenant-id — WAJIB divalidasi ada di master.tenant
    if (xTenantId) {
      const normalizedTenantId = xTenantId.trim().toLowerCase();
      const exists = await this.verifyTenantExists(normalizedTenantId);
      if (!exists) {
        throw new BadRequestException('Tenant ID tidak ditemukan atau tidak valid');
      }

      // Jika request membawa x-forwarded-host/host milik tenant lain, tolak jika berbeda
      if (effectiveHost && effectiveHost !== 'localhost' && effectiveHost !== '127.0.0.1') {
        const hostTenant = await this.resolveTenantFromDomain(effectiveHost);
        if (hostTenant && hostTenant !== normalizedTenantId) {
          throw new BadRequestException('Tenant ID tidak sesuai dengan domain');
        }
      }

      return normalizedTenantId;
    }

    if (!effectiveHost) {
      throw new BadRequestException('Missing host or x-tenant-id header');
    }

    if (effectiveHost === 'localhost' || effectiveHost === '127.0.0.1') {
      return 'master';
    }

    // 2. Resolusi dari custom_domain atau subdomain terdaftar di master.tenant
    const resolved = await this.resolveTenantFromDomain(effectiveHost);
    if (resolved) {
      return resolved;
    }

    throw new BadRequestException('Tenant ID tidak ditemukan untuk domain/host ini');
  }

  @Get('product')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  @Header('Pragma', 'no-cache')
  async getProducts(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getProducts(tenantId);
  }

  @Get('product-categories')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  @Header('Pragma', 'no-cache')
  async getProductCategories(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getProductCategories(tenantId);
  }

  @Get('bundle')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  @Header('Pragma', 'no-cache')
  async getBundles(
    @Headers() headers: any,
    @Query('product_id') productId?: string,
    @Query('slug') slug?: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getBundles(tenantId, { productId, slug });
  }

  @Get('flash-sale/active')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  @Header('Pragma', 'no-cache')
  async getActiveFlashSale(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getActiveFlashSale(tenantId);
  }

  @Get('recent-purchases')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  @Header('Pragma', 'no-cache')
  async getRecentPurchases(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getRecentPurchases(tenantId);
  }

  @Post('bundle/payment/create')
  @UseGuards(OptionalCustomerAuthGuard)
  @RateLimit({ limit: 15, windowSeconds: 60 })
  async createBundlePayment(
    @Headers() headers: any,
    @Body() dto: CreateBundlePaymentDto,
    @Req() req: CustomerRequest,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    if (!dto.traffic_session_id && headers['x-traffic-session']) {
      dto.traffic_session_id = String(headers['x-traffic-session']);
    }
    if (!dto.referral_code && headers['x-referral-code']) {
      dto.referral_code = String(headers['x-referral-code']);
    }
    if (!dto.traffic_visitor_id && headers['x-traffic-visitor']) {
      dto.traffic_visitor_id = String(headers['x-traffic-visitor']);
    }
    return this.publicService.createBundlePayment(tenantId, dto, req.customerUser?.sub);
  }

  @Get('settings')
  async getSettings(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getSettings(tenantId);
  }

  @Get('session/:platform/:identifier')
  @RateLimit({ limit: 60, windowSeconds: 60 })
  async getSession(
    @Headers() headers: any,
    @Param('platform') platform: string,
    @Param('identifier') identifier: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    await this.verifyBearerOrVcAuth(headers, tenantId);
    return this.publicService.getSession(tenantId, platform, identifier);
  }

  @Post('payment/create')
  @UseGuards(OptionalCustomerAuthGuard)
  @RateLimit({ limit: 15, windowSeconds: 60 })
  async createPayment(
    @Headers() headers: any,
    @Body() dto: CreatePaymentDto,
    @Req() req: CustomerRequest,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    if (!dto.traffic_session_id && headers['x-traffic-session']) {
      dto.traffic_session_id = String(headers['x-traffic-session']);
    }
    if (!dto.referral_code && headers['x-referral-code']) {
      dto.referral_code = String(headers['x-referral-code']);
    }
    if (!dto.traffic_visitor_id && headers['x-traffic-visitor']) {
      dto.traffic_visitor_id = String(headers['x-traffic-visitor']);
    }
    return this.publicService.createPayment(tenantId, dto, req.customerUser?.sub);
  }

  @Post('payment/notify')
  @HttpCode(200)
  @RateLimit({ limit: 300, windowSeconds: 60, skipGlobal: true })
  handleNotify(
    @Req() req: RawBodyRequest<ExpressRequest>,
    @Headers() headers: Record<string, any>,
    @Body() body: any,
  ) {
    // For DOKU notifications, extract tenantId from order.invoice_number
    // Format: VC-TENANTID-TIMESTAMP or SUB-TENANTID-TIMESTAMP
    const orderId = body?.order?.invoice_number || body?.order_id || '';
    const parts = String(orderId).split('-');

    if (parts.length < 2 || !parts[1]) {
      throw new BadRequestException('Invalid order_id format');
    }

    const tenantId = parts[1].toLowerCase();
    const webhookContext = {
      headers,
      rawBody: req.rawBody ? req.rawBody.toString('utf8') : undefined,
      requestTargetPath: req.originalUrl,
    };

    if (parts[0] === 'SUB') {
      return this.publicService.handleSubscriptionPaymentNotify(tenantId, body, webhookContext);
    }

    return this.publicService.handlePaymentNotify(tenantId, body, webhookContext);
  }

  @Post('webhook/doku/payout')
  @RateLimit({ limit: 300, windowSeconds: 60, skipGlobal: true })
  handlePayoutNotify(
    @Req() req: RawBodyRequest<ExpressRequest>,
    @Body() body: any,
    @Headers('client-id') clientId: string,
    @Headers('signature') signature: string,
    @Headers('request-id') requestId: string,
    @Headers('request-timestamp') timestamp: string,
  ) {
    const externalId = body?.transaction?.external_id || body?.payouts?.[0]?.external_id || body?.external_id || '';
    const parts = String(externalId).split('-');

    if (parts.length < 3 || parts[0] !== 'WD') {
      throw new BadRequestException('Invalid external_id format');
    }

    const tenantId = parts[1].toLowerCase();
    const withdrawalRequestId = parts.slice(2).join('-');

    return this.publicService.handlePayoutNotify(tenantId, withdrawalRequestId, body, {
      clientId,
      signature,
      requestId,
      timestamp,
      rawBody: req.rawBody ? req.rawBody.toString('utf8') : undefined,
      requestTargetPath: req.originalUrl,
    });
  }

  @Get('payment/status/:order_id')
  async checkPaymentStatus(
    @Headers() headers: any,
    @Param('order_id') orderId: string,
  ) {
    let tenantId = '';

    // 1. Try to extract from orderId (VC-TENANT-TIMESTAMP)
    const parts = orderId.split('-');
    if (parts.length >= 2 && parts[1]) {
      tenantId = parts[1].toLowerCase();
      const exists = await this.verifyTenantExists(tenantId);
      if (!exists) {
        throw new BadRequestException('Pesanan atau tenant tidak valid');
      }
    }
    else {
      // 2. Fallback to headers
      const host = headers.host || '';
      const xTenantId = headers['x-tenant-id'];
      tenantId = await this.getTenantId(host, xTenantId);
    }

    return this.publicService.checkPaymentStatus(tenantId, orderId);
  }

  @Get('voucher/stock')
  async getStockStatus(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getStockStatus(tenantId);
  }

  @Get('voucher/:code')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async getVoucher(
    @Headers() headers: any,
    @Param('code') code: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getVoucher(tenantId, code);
  }

  @Get('refund-calculator/:code')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async calculateRefundByVoucher(
    @Headers() headers: any,
    @Param('code') code: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.calculateRefundByVoucher(tenantId, code);
  }

  @Post('refund-calculator/:code/claim-promo')
  @RateLimit({ limit: 10, windowSeconds: 60 })
  async claimRefundAsPromo(
    @Headers() headers: any,
    @Param('code') code: string,
    @Body() dto: ClaimRefundPromoDto,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.claimRefundAsPromo(tenantId, code, dto);
  }

  @Post('refund-calculator/:code/reveal-promo')
  @RateLimit({ limit: 15, windowSeconds: 60 })
  async revealRefundPromo(
    @Headers() headers: any,
    @Param('code') code: string,
    @Body() dto: RevealRefundPromoDto,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.revealRefundPromo(tenantId, code, dto);
  }

  @Post('voucher/redeem')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async redeemVoucher(
    @Headers() headers: any,
    @Body() dto: RedeemVoucherDto,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.redeemVoucher(tenantId, dto);
  }

  @Get('email-access/:token')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async getEmailAccess(
    @Headers() headers: any,
    @Param('token') token: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getEmailAccess(tenantId, token);
  }

  @Get('email-access/:token/netflix-token')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async getNetflixTokenForBuyer(
    @Headers() headers: any,
    @Param('token') token: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getNetflixTokenForBuyer(tenantId, token);
  }

  @Post('convert-netflix-cookies')
  async convertNetflixCookies(
    @Body('cookies') cookies: any,
    @Headers('x-forwarded-for') xForwardedFor: string,
    @Headers('x-real-ip') xRealIp: string,
    @Ip() ip: string,
  ) {
    const clientIp = xForwardedFor?.split(',')[0].trim() || xRealIp || ip || 'unknown';
    return this.publicService.convertNetflixCookies(cookies, clientIp);
  }


  @Get('tutorial')
  async getTutorials(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getTutorials(tenantId);
  }

  @Get('tutorial/:slug')
  async getTutorialBySlug(
    @Headers() headers: any,
    @Param('slug') slug: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getTutorialBySlug(tenantId, slug);
  }

  @Get('article')
  async getArticles(@Headers() headers: any) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getArticles(tenantId);
  }

  @Get('article/:slug')
  async getArticleBySlug(
    @Headers() headers: any,
    @Param('slug') slug: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    return this.publicService.getArticleBySlug(tenantId, slug);
  }

  @Get('purchases')
  @RateLimit({ limit: 15, windowSeconds: 60 })
  async getPurchases(
    @Headers() headers: any,
    @Query('identifier') identifier: string,
  ) {
    if (!identifier) {
      throw new BadRequestException('Email atau nomor WhatsApp wajib diisi');
    }
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    
    return this.publicService.getPurchasesByIdentifier(tenantId, identifier);
  }

  @Post('tenant/register')
  @RateLimit({ limit: 5, windowSeconds: 60 })
  async registerTenant(@Body() data: RegisterTenantDto) {
    return await this.publicService.registerTenant(data);
  }

  @Post('auth/forgot-password')
  @RateLimit({ limit: 5, windowSeconds: 60 })
  async forgotPassword(@Body('email') email: string) {
    return await this.publicService.forgotPassword(email);
  }

  @Post('auth/reset-password')
  @RateLimit({ limit: 10, windowSeconds: 60 })
  async resetPassword(@Body() data: any) {
    return await this.publicService.resetPassword(data.token, data.password);
  }

  @Post('reload/confirm-topup')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async confirmTopup(
    @Headers() headers: any,
    @Body('account_id') accountId: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    await this.verifyBearerOrVcAuth(headers, tenantId);
    if (!accountId)
      throw new BadRequestException('account_id is required');

    // Jika sedang ada sesi Reload via HTTP aktif, langsung eksekusi pembayaran via HTTP
    if (this.accountService.hasActiveHttpReload(tenantId, accountId)) {
      return this.accountService.confirmHttpReload(tenantId, accountId);
    }

    // Emit event ke bot yang sedang menunggu konfirmasi top-up
    const eventName = `${accountId}:NETFLIX_TOPUP_CONFIRM`;
    this.socketGateway.sendEvent(eventName, { accountId, tenantId });

    // Bersihkan dari in-memory store
    this.accountService.clearPendingTopup(tenantId, accountId);

    return { message: 'Top-up confirmed, bot will proceed.' };
  }

  @Post('reload/cancel-topup')
  @RateLimit({ limit: 30, windowSeconds: 60 })
  async cancelTopup(
    @Headers() headers: any,
    @Body('account_id') accountId: string,
  ) {
    const host = headers.host || '';
    const xTenantId = headers['x-tenant-id'];
    const xForwardedHost = headers['x-forwarded-host'];
    const tenantId = await this.getTenantId(host, xTenantId, xForwardedHost);
    await this.verifyBearerOrVcAuth(headers, tenantId);
    if (!accountId)
      throw new BadRequestException('account_id is required');

    // Jika sedang ada sesi Reload via HTTP aktif, batalkan sesi HTTP-nya
    if (this.accountService.hasActiveHttpReload(tenantId, accountId)) {
      return this.accountService.cancelHttpReload(tenantId, accountId);
    }

    // Emit event pembatalan ke bot
    const eventName = `${accountId}:NETFLIX_TOPUP_CANCEL`;
    this.socketGateway.sendEvent(eventName, { accountId, tenantId });

    // Bersihkan dari in-memory store
    this.accountService.clearPendingTopup(tenantId, accountId);

    return { message: 'Reload cancelled, bot will stop.' };
  }

  @Post('short-url')
  @RateLimit({ limit: 20, windowSeconds: 60 })
  async createShortUrl(
    @Headers() headers: any,
    @Body('target_url') targetUrl: string,
  ) {
    await this.verifyBearerOrVcAuth(headers);
    if (!targetUrl) throw new BadRequestException('target_url is required');
    return this.publicService.createShortUrl(targetUrl);
  }

  @Get('short-url/:code')
  async getShortUrl(
    @Param('code') code: string,
  ) {
    return this.publicService.getShortUrl(code);
  }

  @Get('task-status/:taskId')
  async checkTaskStatus(
    @Param('taskId') taskId: string,
  ) {
    return this.publicService.checkTaskStatus(taskId);
  }
}
