import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'node:crypto';
import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import {
  PRODUCT_BUNDLE_ITEM_REPOSITORY,
  PRODUCT_BUNDLE_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
  TENANT_REPOSITORY,
  TENANT_SETTING_REPOSITORY,
  TRANSACTION_ITEM_REPOSITORY,
  TRANSACTION_REPOSITORY,
  VOUCHER_REPOSITORY,
} from 'src/constants/database.const';
import { ProductBundleItem } from 'src/database/models/product-bundle-item.model';
import { ProductBundle } from 'src/database/models/product-bundle.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { TenantSetting } from 'src/database/models/tenant-setting.model';
import { Tenant } from 'src/database/models/tenant.model';
import { TransactionItem } from 'src/database/models/transaction-item.model';
import { Transaction } from 'src/database/models/transaction.model';
import { Voucher } from 'src/database/models/voucher.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  ensureTenantDdlOnce,
  listActiveTenantSchemas,
} from 'src/database/tenant-schema-ensure.util';
import { CrmSyncService } from '../crm/crm-sync.service';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { AppLoggerService } from '../logger/logger.service';
import {
  allocateBundleVoucherPrices,
  BundleItemPricingInput,
  calculateBundlePricing,
  computeBundleStock,
} from '../product-bundle/bundle-pricing.util';
import { TrafficService } from '../traffic/traffic.service';
import { MailService } from '../utility/mail.service';
import { queryVariantStockMap } from '../utility/stock-query.util';
import { TokenProvider } from '../utility/token.provider';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { getCustomerJwtSecret } from './customer-auth.guard';
import {
  calculateReviewRewardAmount,
  calculateReviewRewardOptions,
  normalizeRewardOption,
  parseReviewRewardConfig,
  ReviewRewardConfig,
  RewardDurationOption,
} from './review-reward.util';
import { AffiliateNotifyPayload, AffiliateService } from './affiliate.service';
import { computeMemberLevelDiscount, EvaluatedCustomerLevel } from './member-level.util';
import { MemberLevelService } from './member-level.service';
import { requestDokuCheckoutUrl } from './doku-checkout.helper';
import {
  CartItemInputDto,
  CheckoutCartDto,
  CreateProductReviewDto,
  ModerateReviewDto,
  UpdateCustomerProfileDto,
} from './dto/storefront.dto';
import { STOREFRONT_DDL_STATEMENTS } from './storefront-schema.sql';

interface GoogleVerifiedUser {
  sub: string;
  email: string;
  name: string;
  picture?: string | null;
}

export interface PointHoldSlice {
  lotId: string;
  amount: number;
}

@Injectable()
export class StorefrontService implements OnModuleInit {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly configService: ConfigService,
    private readonly tokenProvider: TokenProvider,
    private readonly flashSaleService: FlashSaleService,
    private readonly crmSyncService: CrmSyncService,
    private readonly whatsappService: WhatsappService,
    private readonly memberLevelService: MemberLevelService,
    private readonly mailService: MailService,
    @Inject(forwardRef(() => TrafficService))
    private readonly trafficService: TrafficService,
    @Inject(forwardRef(() => AffiliateService))
    private readonly affiliateService: AffiliateService,
    private readonly logger: AppLoggerService,
    @Inject(VOUCHER_REPOSITORY) private readonly voucherRepository: typeof Voucher,
    @Inject(PRODUCT_VARIANT_REPOSITORY) private readonly productVariantRepository: typeof ProductVariant,
    @Inject(PRODUCT_BUNDLE_REPOSITORY) private readonly productBundleRepository: typeof ProductBundle,
    @Inject(PRODUCT_BUNDLE_ITEM_REPOSITORY) private readonly productBundleItemRepository: typeof ProductBundleItem,
    @Inject(TRANSACTION_REPOSITORY) private readonly transactionRepository: typeof Transaction,
    @Inject(TRANSACTION_ITEM_REPOSITORY) private readonly transactionItemRepository: typeof TransactionItem,
    @Inject(TENANT_SETTING_REPOSITORY) private readonly tenantSettingRepository: typeof TenantSetting,
    @Inject(TENANT_REPOSITORY) private readonly tenantRepository: typeof Tenant,
  ) {}

  private assertSafeTenantId(tenantId: string): void {
    if (!tenantId || !/^[a-z0-9_]+$/i.test(tenantId)) {
      throw new BadRequestException('Tenant ID tidak valid');
    }
  }

  async onModuleInit(): Promise<void> {
    try {
      const schemas = await listActiveTenantSchemas(this.postgresProvider);
      for (const schema of schemas) {
        try {
          await this.ensureStorefrontSchema(schema);
        } catch (err: any) {
          this.logger.warn(
            `[StorefrontInit][${schema}] Skip schema ensure: ${err?.message || err}`,
          );
        }
      }
    } catch {
      // Non-fatal during fresh bootstrap before DB ready
    }
  }

  async ensureStorefrontSchema(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<void> {
    this.assertSafeTenantId(tenantId);
    await ensureTenantDdlOnce({
      postgresProvider: this.postgresProvider,
      tenantId,
      scope: 'storefront',
      ddlSql: STOREFRONT_DDL_STATEMENTS(tenantId),
      tx,
    });
  }

  private normalizeWhatsapp(raw?: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 16) {
      throw new BadRequestException('Nomor WhatsApp tidak valid (9-16 digit)');
    }
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    if (digits.startsWith('62')) return digits;
    if (digits.startsWith('8')) return `62${digits}`;
    return digits;
  }

  private buildPhoneVariants(normalizedWa: string): string[] {
    const digits = String(normalizedWa || '').replace(/\D/g, '');
    if (!digits) return [];
    const variants = new Set<string>([digits, `+${digits}`]);
    if (digits.startsWith('62')) {
      const localNoZero = digits.slice(2);
      variants.add(`0${localNoZero}`);
      variants.add(localNoZero);
    } else if (digits.startsWith('0')) {
      const localNoZero = digits.slice(1);
      variants.add(`62${localNoZero}`);
      variants.add(`+62${localNoZero}`);
      variants.add(localNoZero);
    }
    return Array.from(variants);
  }

  private async syncGuestVouchersByEmail(
    tx: SequelizeTransaction,
    customerId: string,
    email: string,
  ): Promise<number> {
    if (!email) return 0;
    const syncedRows = (await this.postgresProvider.rawQuery(
      `
        UPDATE voucher
        SET customer_account_id = :customerId
        WHERE customer_account_id IS NULL
          AND payment_status = 'PAID'
          AND LOWER(buyer_email) = LOWER(:email)
        RETURNING id
      `,
      {
        replacements: { customerId, email },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    return Array.isArray(syncedRows) ? syncedRows.length : 0;
  }

  private async syncGuestVouchersByPhone(
    tx: SequelizeTransaction,
    customerId: string,
    normalizedWa?: string | null,
  ): Promise<number> {
    if (!normalizedWa) return 0;
    const variants = this.buildPhoneVariants(normalizedWa);
    if (variants.length === 0) return 0;

    const syncedRows = (await this.postgresProvider.rawQuery(
      `
        UPDATE voucher
        SET customer_account_id = :customerId
        WHERE customer_account_id IS NULL
          AND payment_status = 'PAID'
          AND status = 'USED'
          AND buyer_whatsapp IN (:variants)
        RETURNING id
      `,
      {
        replacements: { customerId, variants },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    return Array.isArray(syncedRows) ? syncedRows.length : 0;
  }

  private assertAllowedDisplayName(name: string): string {
    const cleaned = name.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2 || !/[a-zA-Z0-9\u00C0-\u024F]/.test(cleaned)) {
      throw new BadRequestException('Nama tampilan minimal 2 karakter huruf atau angka');
    }
    const lower = cleaned.toLowerCase();
    const forbiddenWords = [
      'admin',
      'administrator',
      'customer service',
      'official',
      'moderator',
      'owner',
      'staff',
      'support',
      'sistem',
      'system',
    ];
    if (
      lower === 'cs' ||
      /^cs[\s._-]|[\s._-]cs$/.test(lower) ||
      forbiddenWords.some((word) => new RegExp(`(^|\\b)${word}(\\b|$)`, 'i').test(lower))
    ) {
      throw new BadRequestException(
        'Nama tampilan tidak boleh menggunakan kata resmi seperti Admin, CS, Owner, atau Support.',
      );
    }
    return cleaned;
  }

  private maskDisplayName(name: string): string {
    const clean = (name || 'Pelanggan').trim();
    if (clean.length <= 2) return `${clean[0] || '*'}*`;
    return clean
      .split(/\s+/)
      .map((w) => (w.length <= 2 ? `${w[0]}*` : `${w.slice(0, 2)}${'*'.repeat(Math.min(4, w.length - 2))}`))
      .join(' ');
  }

  async getTenantBaseUrl(tenantId: string): Promise<string> {
    let tenant: Tenant | null = null;
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', tx);
      tenant = await this.tenantRepository.findByPk(tenantId, { transaction: tx });
      await tx.commit();
    } catch {
      await tx.rollback();
    }

    if (tenant?.custom_domain) {
      return `https://${tenant.custom_domain.toLowerCase()}`;
    }

    let frontendBaseUrl = this.configService.get<string>('FRONTEND_URL') || 'localhost:3001';
    if (!frontendBaseUrl.startsWith('http')) {
      frontendBaseUrl = `https://${frontendBaseUrl}`;
    }
    try {
      const url = new URL(frontendBaseUrl);
      if (!url.hostname.startsWith(`${tenantId}.`)) {
        url.hostname = `${tenantId}.${url.hostname}`;
      }
      return url.toString().replace(/\/$/, '');
    } catch {
      const cleanBase = frontendBaseUrl.replace(/^https?:\/\//, '');
      return `https://${tenantId}.${cleanBase}`;
    }
  }

  private async getSiteName(tenantId: string, tx?: SequelizeTransaction): Promise<string> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM "${tenantId}"."tenant_setting" WHERE key = 'SITE_NAME' LIMIT 1`,
        { type: QueryTypes.SELECT, ...(tx ? { transaction: tx } : {}) },
      )) as unknown as any[];
      return rows?.[0]?.value || 'Digital Premium';
    } catch {
      return 'Digital Premium';
    }
  }

  async getReviewRewardConfig(tenantId: string, tx?: SequelizeTransaction): Promise<ReviewRewardConfig> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM "${tenantId}"."tenant_setting" WHERE key = 'STOREFRONT_REVIEW_REWARD_CONFIG' LIMIT 1`,
        { type: QueryTypes.SELECT, ...(tx ? { transaction: tx } : {}) },
      )) as unknown as any[];
      return parseReviewRewardConfig(rows?.[0]?.value || null);
    } catch {
      return parseReviewRewardConfig(null);
    }
  }

  async getTopupBonusConfig(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<{
    enabled: boolean;
    bonus_percent: number;
    min_topup_amount: number;
    max_bonus_points: number | null;
  }> {
    const defaults = {
      enabled: true,
      bonus_percent: 20,
      min_topup_amount: 10000,
      max_bonus_points: 50000 as number | null,
    };
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM "${tenantId}"."tenant_setting" WHERE key = 'STOREFRONT_TOPUP_BONUS_CONFIG' LIMIT 1`,
        { type: QueryTypes.SELECT, ...(tx ? { transaction: tx } : {}) },
      )) as unknown as any[];
      const raw = rows?.[0]?.value;
      if (!raw) return defaults;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const rawMax = parsed?.max_bonus_points;
      const maxBonus =
        rawMax === null || rawMax === '' || rawMax === undefined
          ? rawMax === undefined
            ? defaults.max_bonus_points
            : null
          : Number(rawMax) > 0
            ? Math.round(Number(rawMax))
            : null;
      return {
        enabled: parsed?.enabled === undefined ? defaults.enabled : Boolean(parsed.enabled),
        bonus_percent: Math.min(200, Math.max(0, Number(parsed?.bonus_percent ?? defaults.bonus_percent))),
        min_topup_amount: Math.max(10000, Math.round(Number(parsed?.min_topup_amount ?? defaults.min_topup_amount))),
        max_bonus_points: maxBonus,
      };
    } catch {
      return defaults;
    }
  }

  private computeFirstTopupBonusPoints(
    amount: number,
    config: { enabled: boolean; bonus_percent: number; min_topup_amount: number; max_bonus_points: number | null },
  ): number {
    if (!config.enabled || config.bonus_percent <= 0 || amount < config.min_topup_amount) {
      return 0;
    }
    const rawBonus = Math.floor((amount * config.bonus_percent) / 100);
    if (config.max_bonus_points && config.max_bonus_points > 0) {
      return Math.min(rawBonus, config.max_bonus_points);
    }
    return rawBonus;
  }

  private async isCustomerEligibleForFirstTopupBonusInTx(
    tx: SequelizeTransaction,
    customerId: string,
    excludeTopupId?: string,
  ): Promise<boolean> {
    const paidTopupRows = (await this.postgresProvider.rawQuery(
      `
        SELECT 1 FROM wallet_topup
        WHERE customer_account_id = :customerId
          AND status = 'PAID'
          ${excludeTopupId ? 'AND id <> :excludeTopupId' : ''}
        LIMIT 1
      `,
      {
        replacements: excludeTopupId ? { customerId, excludeTopupId } : { customerId },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];
    if (paidTopupRows?.[0]) return false;

    const bonusLotRows = (await this.postgresProvider.rawQuery(
      `
        SELECT 1 FROM point_lot
        WHERE source_type = 'FIRST_TOPUP_BONUS'
          AND source_reference_id = :customerId
        LIMIT 1
      `,
      {
        replacements: { customerId },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];
    return !bonusLotRows?.[0];
  }

  private getCleanCommentCharLength(comment?: string | null): number {
    if (!comment) return 0;
    return comment.replace(/\s+/g, ' ').trim().length;
  }

  private evaluateVoucherRewardEligibility(params: {
    config: ReviewRewardConfig;
    paidAmount: number;
    paymentStatus: string;
    voucherStatus: string;
    voucherCreatedAt: Date | string;
    rewardGrantedAt?: Date | string | null;
    isFirstRewardedReview: boolean;
    todayGrantedCount: number;
  }) {
    const {
      config,
      paidAmount,
      paymentStatus,
      voucherStatus,
      voucherCreatedAt,
      rewardGrantedAt,
      isFirstRewardedReview,
      todayGrantedCount,
    } = params;

    const { baseReward, firstReviewBonus, totalReward } = calculateReviewRewardAmount(
      paidAmount,
      config,
      isFirstRewardedReview,
    );

    if (!config.enabled) {
      return { eligible: false, reason: 'DISABLED', baseReward: 0, firstReviewBonus: 0, totalReward: 0 };
    }
    if (rewardGrantedAt) {
      return { eligible: false, reason: 'ALREADY_GRANTED', baseReward: 0, firstReviewBonus: 0, totalReward: 0 };
    }
    if (paymentStatus !== 'PAID') {
      return { eligible: false, reason: 'UNPAID', baseReward: 0, firstReviewBonus: 0, totalReward: 0 };
    }
    if (paidAmount <= 0 || baseReward <= 0) {
      return { eligible: false, reason: 'FREE_ORDER', baseReward: 0, firstReviewBonus: 0, totalReward: 0 };
    }
    if (config.require_used_status && voucherStatus !== 'USED') {
      return { eligible: false, reason: 'REDEEM_REQUIRED', baseReward, firstReviewBonus, totalReward };
    }
    if (config.eligible_after_iso) {
      const cutoff = new Date(config.eligible_after_iso);
      const orderDate = new Date(voucherCreatedAt);
      if (!Number.isNaN(cutoff.getTime()) && !Number.isNaN(orderDate.getTime()) && orderDate < cutoff) {
        return { eligible: false, reason: 'BEFORE_PROMO_PERIOD', baseReward: 0, firstReviewBonus: 0, totalReward: 0 };
      }
    }
    if (todayGrantedCount >= config.daily_reward_limit) {
      return { eligible: false, reason: 'DAILY_LIMIT', baseReward, firstReviewBonus, totalReward };
    }

    return { eligible: true, reason: null, baseReward, firstReviewBonus, totalReward };
  }

  // ─── GOOGLE AUTH ────────────────────────────────────────────────────────────

  async getMemberPopupConfig(
    tenantId?: string | null,
    tx?: SequelizeTransaction,
  ): Promise<{
    enabled: boolean;
    delay_ms: number;
    cooldown_hours: number;
    title: string;
    subtitle: string;
    cta_label: string;
    dismiss_label: string;
  }> {
    const defaults = {
      enabled: true,
      delay_ms: 500,
      cooldown_hours: 0,
      title: 'Masuk Member, Checkout Lebih Murah!',
      subtitle: 'Cukup 1 klik pakai Google untuk buka semua diskon:',
      cta_label: 'Masuk Google & Dapat Diskon',
      dismiss_label: 'Gamau diskon, saya mau order sebagai tamu aja',
    };
    if (!tenantId) return defaults;
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM "${tenantId}"."tenant_setting" WHERE key = 'STOREFRONT_MEMBER_POPUP_CONFIG' LIMIT 1`,
        { type: QueryTypes.SELECT, ...(tx ? { transaction: tx } : {}) },
      )) as unknown as any[];
      const raw = rows?.[0]?.value;
      if (!raw) return defaults;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return {
        enabled: parsed?.enabled === undefined ? defaults.enabled : Boolean(parsed.enabled),
        delay_ms: Math.min(10000, Math.max(0, Math.round(Number(parsed?.delay_ms ?? defaults.delay_ms)))),
        cooldown_hours: Math.min(720, Math.max(0, Math.round(Number(parsed?.cooldown_hours ?? defaults.cooldown_hours)))),
        title: String(parsed?.title || '').trim() || defaults.title,
        subtitle: String(parsed?.subtitle || '').trim() || defaults.subtitle,
        cta_label: String(parsed?.cta_label || '').trim() || defaults.cta_label,
        dismiss_label: String(parsed?.dismiss_label || '').trim() || defaults.dismiss_label,
      };
    } catch {
      return defaults;
    }
  }

  async getAuthConfig(tenantId?: string | null) {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
    const hasSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
    const memberPopup = await this.getMemberPopupConfig(tenantId);

    let topupBonusEnabled = true;
    let topupBonusPercent = 20;
    let topupMaxBonusPoints: number | null = 50000;
    let maxMemberDiscountPercent = 2;
    let reviewBonusEnabled = true;
    let firstReviewBonus = 500;

    if (tenantId) {
      const [topupBonus, reviewReward] = await Promise.all([
        this.getTopupBonusConfig(tenantId),
        this.getReviewRewardConfig(tenantId),
      ]);
      topupBonusEnabled = topupBonus.enabled;
      topupBonusPercent = topupBonus.bonus_percent;
      topupMaxBonusPoints = topupBonus.max_bonus_points;
      reviewBonusEnabled = reviewReward.enabled;
      firstReviewBonus = reviewReward.first_review_bonus;

      try {
        const levelRows = (await this.postgresProvider.rawQuery(
          `SELECT COALESCE(MAX(discount_percent), 0) AS max_discount FROM "${tenantId}"."member_level" WHERE is_active = TRUE`,
          { type: QueryTypes.SELECT },
        )) as unknown as any[];
        const dbMax = Number(levelRows?.[0]?.max_discount ?? 0);
        if (Number.isFinite(dbMax) && dbMax > 0) {
          maxMemberDiscountPercent = dbMax;
        }
      } catch {
        // fallback if member_level table not yet created
      }
    }

    return {
      google_enabled: Boolean(clientId),
      google_client_id: clientId,
      oauth_redirect_enabled: Boolean(clientId && hasSecret),
      member_popup: memberPopup,
      member_benefits: {
        topup_bonus_enabled: topupBonusEnabled,
        topup_bonus_percent: topupBonusPercent,
        topup_max_bonus_points: topupMaxBonusPoints,
        max_member_discount_percent: maxMemberDiscountPercent,
        review_bonus_enabled: reviewBonusEnabled,
        first_review_bonus: firstReviewBonus,
      },
    };
  }

  private getGoogleRedirectUri(): string {
    const customUri = process.env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
    if (customUri) return customUri;
    const appUrl = (this.configService.get<string>('app.url') || process.env.APP_URL || 'http://localhost:4000').replace(/\/$/, '');
    return `${appUrl}/public/customer/auth/google/callback`;
  }

  private async validateRedirectOrigin(tenantId: string, rawOrigin?: string): Promise<string> {
    const fallback = await this.getTenantBaseUrl(tenantId);
    if (!rawOrigin) return fallback;

    let parsed: URL;
    try {
      parsed = new URL(rawOrigin);
    } catch {
      return fallback;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback;
    }

    const host = parsed.hostname.toLowerCase();
    const frontendHost = (this.configService.get<string>('FRONTEND_URL') || 'digitalpremium.id')
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      .split(':')[0]
      .toLowerCase();

    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === frontendHost ||
      host.endsWith(`.${frontendHost}`)
    ) {
      return parsed.origin;
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', tx);
      const tenant = await this.tenantRepository.findByPk(tenantId, { transaction: tx });
      await tx.commit();
      if (tenant?.custom_domain && tenant.custom_domain.toLowerCase() === host) {
        return parsed.origin;
      }
    } catch {
      await tx.rollback();
    }

    return fallback;
  }

  private signHmacState(payload: Record<string, any>): string {
    const secret = getCustomerJwtSecret(this.configService);
    const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
    return `${data}.${sig}`;
  }

  private verifyHmacState(state: string): any {
    const [data, sig] = String(state || '').split('.');
    if (!data || !sig) {
      throw new BadRequestException('State OAuth tidak valid');
    }
    const secret = getCustomerJwtSecret(this.configService);
    const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('Signature state OAuth tidak valid');
    }
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > Number(parsed.exp)) {
      throw new UnauthorizedException('Sesi login Google sudah kedaluwarsa, silakan coba lagi');
    }
    return parsed;
  }

  async getGoogleOAuthStartUrl(tenantId: string, origin?: string): Promise<string> {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        'Login Google belum dikonfigurasi (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diisi di .env)',
      );
    }

    const safeOrigin = await this.validateRedirectOrigin(tenantId, origin);
    const state = this.signHmacState({
      tenantId,
      origin: safeOrigin,
      nonce: crypto.randomBytes(8).toString('hex'),
      exp: Date.now() + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: this.getGoogleRedirectUri(),
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async handleGoogleOAuthCallback(code: string, state: string): Promise<string> {
    const parsedState = this.verifyHmacState(state);
    const tenantId = String(parsedState.tenantId || '').toLowerCase();
    const origin = String(parsedState.origin || '');
    this.assertSafeTenantId(tenantId);

    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException('Konfigurasi Google OAuth belum lengkap');
    }

    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: this.getGoogleRedirectUri(),
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15000),
    });

    const tokenJson: any = await tokenResp.json();
    if (!tokenResp.ok || !tokenJson?.id_token) {
      throw new UnauthorizedException('Gagal menukar kode otorisasi Google');
    }

    const googleUser = await this.verifyGoogleIdToken(tokenJson.id_token);
    const customer = await this.upsertGoogleCustomer(tenantId, googleUser);

    const exchangeCode = this.signHmacState({
      sub: customer.id,
      tenantId,
      token_type: 'CUSTOMER_EXCHANGE',
      exp: Date.now() + 90 * 1000,
    });

    return `${origin}/auth/callback?code=${encodeURIComponent(exchangeCode)}`;
  }

  private async verifyGoogleIdToken(idToken: string): Promise<GoogleVerifiedUser> {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      throw new ServiceUnavailableException('GOOGLE_CLIENT_ID belum dikonfigurasi di .env');
    }

    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(10000) },
    );

    if (!resp.ok) {
      throw new UnauthorizedException('Token Google tidak valid atau kedaluwarsa');
    }

    const info: any = await resp.json();
    if (info.aud !== clientId) {
      throw new UnauthorizedException('Audience Google Client ID tidak cocok');
    }
    if (info.email_verified !== 'true' && info.email_verified !== true) {
      throw new UnauthorizedException('Email Google belum terverifikasi');
    }
    if (!info.sub || !info.email) {
      throw new UnauthorizedException('Profil Google tidak lengkap');
    }

    return {
      sub: String(info.sub),
      email: String(info.email).toLowerCase(),
      name: String(info.name || info.given_name || info.email.split('@')[0] || 'Pelanggan'),
      picture: info.picture ? String(info.picture) : null,
    };
  }

  private async signCustomerJwt(tenantId: string, customer: any): Promise<string> {
    return this.tokenProvider.signJwt(getCustomerJwtSecret(this.configService), {
      sub: customer.id,
      email: customer.email,
      full_name: customer.full_name,
      tenant_id: tenantId,
      token_type: 'CUSTOMER',
    });
  }

  private async upsertGoogleCustomer(tenantId: string, googleUser: GoogleVerifiedUser) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const existingRows = (await this.postgresProvider.rawQuery(
        `
          SELECT * FROM customer_account
          WHERE google_sub = :sub OR LOWER(email) = LOWER(:email)
          LIMIT 1
          FOR UPDATE
        `,
        {
          replacements: { sub: googleUser.sub, email: googleUser.email },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      let customerRow = existingRows?.[0] || null;

      // Link crm_customer_id jika ada email cocok di CRM (whatsapp tetap menunggu input/konfirmasi user sendiri)
      let crmCustomerId: number | null = customerRow?.crm_customer_id ?? null;
      const existingWhatsapp: string | null = customerRow?.whatsapp ?? null;

      if (!crmCustomerId) {
        try {
          const crmRows = (await this.postgresProvider.rawQuery(
            `SELECT id FROM customer WHERE LOWER(email) = LOWER(:email) LIMIT 1`,
            {
              replacements: { email: googleUser.email },
              type: QueryTypes.SELECT,
              transaction: tx,
            },
          )) as unknown as any[];
          if (crmRows?.[0]) {
            crmCustomerId = Number(crmRows[0].id);
          }
        } catch {
          // CRM table mungkin belum ada di tenant lama
        }
      }

      if (customerRow) {
        const updatedRows = (await this.postgresProvider.rawQuery(
          `
            UPDATE customer_account
            SET google_sub = :sub,
                email = :email,
                full_name = CASE WHEN full_name = '-' OR full_name = '' THEN :fullName ELSE full_name END,
                avatar_url = COALESCE(:avatarUrl, avatar_url),
                crm_customer_id = COALESCE(crm_customer_id, :crmCustomerId),
                whatsapp = COALESCE(whatsapp, :whatsapp),
                last_login_at = NOW(),
                updated_at = NOW()
            WHERE id = :id
            RETURNING *
          `,
          {
            replacements: {
              id: customerRow.id,
              sub: googleUser.sub,
              email: googleUser.email,
              fullName: googleUser.name,
              avatarUrl: googleUser.picture,
              crmCustomerId,
              whatsapp: existingWhatsapp,
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        customerRow = updatedRows?.[0] || customerRow;
      } else {
        const insertedRows = (await this.postgresProvider.rawQuery(
          `
            INSERT INTO customer_account (
              google_sub, email, full_name, avatar_url, whatsapp, crm_customer_id, last_login_at
            )
            VALUES (:sub, :email, :fullName, :avatarUrl, :whatsapp, :crmCustomerId, NOW())
            RETURNING *
          `,
          {
            replacements: {
              sub: googleUser.sub,
              email: googleUser.email,
              fullName: googleUser.name,
              avatarUrl: googleUser.picture,
              whatsapp: existingWhatsapp,
              crmCustomerId,
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        customerRow = insertedRows?.[0];
      }

      // Sinkronkan voucher lama milik email terverifikasi Google ini terlebih dahulu.
      // Jika sudah tersinkron via email Google, tidak perlu & dilarang sinkron via No. HP.
      const emailSyncedCount = await this.syncGuestVouchersByEmail(
        tx,
        String(customerRow.id),
        googleUser.email,
      );
      const hasSyncedViaEmail = Boolean(customerRow.synced_via_email) || emailSyncedCount > 0;

      if (hasSyncedViaEmail && !customerRow.synced_via_email) {
        const markRows = (await this.postgresProvider.rawQuery(
          `UPDATE customer_account SET synced_via_email = TRUE, updated_at = NOW() WHERE id = :id RETURNING *`,
          { replacements: { id: customerRow.id }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        if (markRows?.[0]) customerRow = markRows[0];
      }

      if (!hasSyncedViaEmail && customerRow?.whatsapp) {
        const phoneSyncedCount = await this.syncGuestVouchersByPhone(
          tx,
          String(customerRow.id),
          String(customerRow.whatsapp),
        );
        if (phoneSyncedCount > 0 && !customerRow.whatsapp_locked) {
          const lockRows = (await this.postgresProvider.rawQuery(
            `UPDATE customer_account SET whatsapp_locked = TRUE, updated_at = NOW() WHERE id = :id RETURNING *`,
            { replacements: { id: customerRow.id }, type: QueryTypes.SELECT, transaction: tx },
          )) as unknown as any[];
          if (lockRows?.[0]) customerRow = lockRows[0];
        }
      }

      const [pointOverview, memberLevel] = await Promise.all([
        this.getPointOverviewInTx(tx, String(customerRow.id)),
        this.memberLevelService.resolveCustomerMemberLevelInTx(tx, tenantId, String(customerRow.id)),
      ]);
      await tx.commit();
      return {
        ...this.formatCustomerProfile(rowOrCustomer(customerRow), pointOverview),
        member_level: memberLevel,
      };
      function rowOrCustomer(r: any) { return r; }
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async loginWithGoogleIdToken(tenantId: string, credential: string) {
    const googleUser = await this.verifyGoogleIdToken(credential);
    const customer = await this.upsertGoogleCustomer(tenantId, googleUser);
    const accessToken = await this.signCustomerJwt(tenantId, customer);
    return {
      access_token: accessToken,
      customer,
    };
  }

  async exchangeOAuthCode(tenantId: string, code: string) {
    const parsed = this.verifyHmacState(code);
    if (parsed.token_type !== 'CUSTOMER_EXCHANGE' || parsed.tenantId !== tenantId || !parsed.sub) {
      throw new UnauthorizedException('Kode login tidak valid');
    }

    const customer = await this.getCustomerProfile(tenantId, String(parsed.sub));
    const accessToken = await this.signCustomerJwt(tenantId, customer);
    return {
      access_token: accessToken,
      customer,
    };
  }

  private formatCustomerProfile(
    row: any,
    pointOverview?: {
      active_points: number;
      expiring_soon_points: number;
      nearest_expires_at: string | null;
    },
  ) {
    return {
      id: String(row.id),
      email: String(row.email),
      full_name: String(row.full_name || '-'),
      avatar_url: row.avatar_url || null,
      whatsapp: row.whatsapp || null,
      whatsapp_locked: Boolean(row.whatsapp_locked),
      synced_via_email: Boolean(row.synced_via_email),
      wallet_balance: Number(row.wallet_balance || 0),
      points_balance: Number(pointOverview?.active_points || 0),
      expiring_soon_points: Number(pointOverview?.expiring_soon_points || 0),
      nearest_points_expires_at: pointOverview?.nearest_expires_at || null,
      status: String(row.status || 'ACTIVE'),
      last_login_at: row.last_login_at || null,
      created_at: row.created_at || null,
    };
  }

  private async getPointOverviewInTx(
    tx: SequelizeTransaction,
    customerId: string,
  ): Promise<{
    active_points: number;
    expiring_soon_points: number;
    nearest_expires_at: string | null;
  }> {
    const rows = (await this.postgresProvider.rawQuery(
      `
        SELECT
          COALESCE(SUM(amount_remaining), 0)::bigint AS active_points,
          COALESCE(
            SUM(amount_remaining) FILTER (
              WHERE expires_at IS NOT NULL AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '48 hours'
            ),
            0
          )::bigint AS expiring_soon_points,
          MIN(expires_at) FILTER (WHERE expires_at IS NOT NULL AND expires_at > NOW()) AS nearest_expires_at
        FROM point_lot
        WHERE customer_account_id = :customerId
          AND status = 'ACTIVE'
          AND amount_remaining > 0
          AND (expires_at IS NULL OR expires_at > NOW())
      `,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    const row = rows?.[0];
    return {
      active_points: Number(row?.active_points || 0),
      expiring_soon_points: Number(row?.expiring_soon_points || 0),
      nearest_expires_at: row?.nearest_expires_at ? new Date(row.nearest_expires_at).toISOString() : null,
    };
  }

  // ─── PROFILE & PURCHASES ────────────────────────────────────────────────────

  async getCustomerProfile(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);
      await this.expirePointLotsInTx(tx, customerId);

      const rows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE id = :id LIMIT 1`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const row = rows?.[0];
      if (!row) {
        throw new NotFoundException('Akun pelanggan tidak ditemukan');
      }

      const [statsRows, pointOverview, rewardConfig, memberLevel] = await Promise.all([
        this.postgresProvider.rawQuery(
          `
            SELECT
              COUNT(*) FILTER (WHERE payment_status = 'PAID')::int AS paid_orders_count,
              COUNT(*) FILTER (
                WHERE payment_status = 'PAID'
                  AND id NOT IN (SELECT voucher_id FROM product_review WHERE customer_account_id = :id)
              )::int AS pending_reviews_count
            FROM voucher
            WHERE customer_account_id = :id
          `,
          { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
        this.getPointOverviewInTx(tx, customerId),
        this.getReviewRewardConfig(tenantId, tx),
        this.memberLevelService.resolveCustomerMemberLevelInTx(tx, tenantId, customerId),
      ]);

      await tx.commit();
      return {
        ...this.formatCustomerProfile(row, pointOverview),
        max_points_discount_percent: rewardConfig.max_points_discount_percent,
        min_order_for_points: rewardConfig.min_order_for_points,
        member_level: memberLevel,
        paid_orders_count: Number(statsRows?.[0]?.paid_orders_count || 0),
        pending_reviews_count: Number(statsRows?.[0]?.pending_reviews_count || 0),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async updateCustomerProfile(tenantId: string, customerId: string, dto: UpdateCustomerProfileDto) {
    const normalizedWa =
      dto.whatsapp !== undefined && dto.whatsapp.trim() !== ''
        ? this.normalizeWhatsapp(dto.whatsapp)
        : undefined;
    const cleanName =
      dto.full_name !== undefined ? this.assertAllowedDisplayName(dto.full_name) : undefined;

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const currentRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE id = :id LIMIT 1 FOR UPDATE`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const current = currentRows?.[0];
      if (!current) throw new NotFoundException('Akun pelanggan tidak ditemukan');

      const existingWa = current.whatsapp ? String(current.whatsapp) : null;
      const existingLocked = Boolean(current.whatsapp_locked);
      const isChangingWa = Boolean(normalizedWa && existingWa && normalizedWa !== existingWa);

      if (isChangingWa && existingLocked) {
        throw new BadRequestException(
          'Nomor WhatsApp sudah terkunci untuk keamanan akun. Hubungi admin jika perlu mengganti nomor.',
        );
      }

      let resolvedCrmCustomerId: number | null | undefined = undefined;
      if (normalizedWa) {
        const waOwnerRows = (await this.postgresProvider.rawQuery(
          `SELECT id FROM customer_account WHERE whatsapp = :wa AND id <> :id LIMIT 1`,
          { replacements: { wa: normalizedWa, id: customerId }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        if (waOwnerRows?.[0]) {
          throw new BadRequestException('Nomor WhatsApp ini sudah ditautkan ke akun Google lain.');
        }

        if (!existingWa || isChangingWa) {
          resolvedCrmCustomerId = null;
          try {
            const crmRows = (await this.postgresProvider.rawQuery(
              `SELECT id FROM customer WHERE wa_e164 = :wa LIMIT 1`,
              { replacements: { wa: normalizedWa }, type: QueryTypes.SELECT, transaction: tx },
            )) as unknown as any[];
            if (crmRows?.[0]) resolvedCrmCustomerId = Number(crmRows[0].id);
          } catch {
            // ignore
          }
        }
      }

      const emailSyncedCount = await this.syncGuestVouchersByEmail(
        tx,
        customerId,
        String(current.email),
      );
      const hasSyncedViaEmail = Boolean(current.synced_via_email) || emailSyncedCount > 0;

      const finalWa = normalizedWa ?? existingWa;
      const phoneSyncedCount =
        !hasSyncedViaEmail && finalWa
          ? await this.syncGuestVouchersByPhone(tx, customerId, finalWa)
          : 0;
      const syncedOrdersCount = emailSyncedCount + phoneSyncedCount;
      const nextLocked = Boolean(existingLocked || isChangingWa || phoneSyncedCount > 0);

      const crmUpdateSql =
        resolvedCrmCustomerId !== undefined ? ', crm_customer_id = :crmCustomerId' : '';

      const rows = (await this.postgresProvider.rawQuery(
        `
          UPDATE customer_account
          SET full_name = COALESCE(:fullName, full_name),
              whatsapp = COALESCE(:whatsapp, whatsapp),
              whatsapp_locked = :whatsappLocked,
              synced_via_email = :syncedViaEmail
              ${crmUpdateSql},
              updated_at = NOW()
          WHERE id = :id
          RETURNING *
        `,
        {
          replacements: {
            id: customerId,
            fullName: cleanName || null,
            whatsapp: normalizedWa ?? null,
            whatsappLocked: nextLocked,
            syncedViaEmail: hasSyncedViaEmail,
            ...(resolvedCrmCustomerId !== undefined ? { crmCustomerId: resolvedCrmCustomerId } : {}),
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      return {
        ...this.formatCustomerProfile(rows[0]),
        synced_orders_count: syncedOrdersCount,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async getCustomerPurchases(
    tenantId: string,
    customerId: string,
    pagination?: { limit?: number; offset?: number },
  ) {
    const safeLimit = Math.min(50, Math.max(1, Number(pagination?.limit || 20)));
    const safeOffset = Math.max(0, Number(pagination?.offset || 0));

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const custRows = (await this.postgresProvider.rawQuery(
        `SELECT email, whatsapp, synced_via_email, whatsapp_locked FROM customer_account WHERE id = :customerId LIMIT 1`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const cust = custRows?.[0];
      if (safeOffset === 0) {
        await this.expireStalePendingCartOrders(tenantId, tx, customerId);
        if (cust?.email) {
          const emailSynced = await this.syncGuestVouchersByEmail(tx, customerId, String(cust.email));
          const hasEmailSync = Boolean(cust.synced_via_email) || emailSynced > 0;
          if (hasEmailSync && !cust.synced_via_email) {
            await this.postgresProvider.rawQuery(
              `UPDATE customer_account SET synced_via_email = TRUE WHERE id = :customerId`,
              { replacements: { customerId }, transaction: tx },
            );
          } else if (!hasEmailSync && cust.whatsapp) {
            const phoneSynced = await this.syncGuestVouchersByPhone(tx, customerId, String(cust.whatsapp));
            if (phoneSynced > 0 && !cust.whatsapp_locked) {
              await this.postgresProvider.rawQuery(
                `UPDATE customer_account SET whatsapp_locked = TRUE WHERE id = :customerId`,
                { replacements: { customerId }, transaction: tx },
              );
            }
          }
        }
      }

      const countRows = (await this.postgresProvider.rawQuery(
        `SELECT COUNT(*)::int AS total FROM voucher WHERE customer_account_id = :customerId`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const total = Number(countRows?.[0]?.total || 0);

      const baseRewardConfig = await this.getReviewRewardConfig(tenantId, tx);
      const memberLevelForReward = await this.memberLevelService.resolveCustomerMemberLevelInTx(tx, tenantId, customerId);
      const reviewBonusPct = Math.max(0, Number(memberLevelForReward.current_level?.review_bonus_percent || 0));
      const rewardConfig: ReviewRewardConfig =
        reviewBonusPct > 0
          ? {
              ...baseRewardConfig,
              multiplier: Number(baseRewardConfig.multiplier || 1) * (1 + reviewBonusPct / 100),
            }
          : baseRewardConfig;
      const rewardStatsRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COUNT(*) FILTER (WHERE reward_granted_at IS NOT NULL)::int AS total_rewarded,
            COUNT(*) FILTER (WHERE reward_granted_at >= DATE_TRUNC('day', NOW()))::int AS today_rewarded
          FROM product_review
          WHERE customer_account_id = :customerId
        `,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const hasPriorRewardedReview = Number(rewardStatsRows?.[0]?.total_rewarded || 0) > 0;
      const todayGrantedCount = Number(rewardStatsRows?.[0]?.today_rewarded || 0);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            v.id,
            v.payment_id,
            v.transaction_id,
            v.buyer_name,
            v.buyer_email,
            v.buyer_whatsapp,
            v.status,
            v.payment_status,
            v.payment_method,
            v.allocated_price,
            v.discount_amount,
            v.member_discount_amount,
            v.expired_at,
            v.created_at,
            v.storefront_order_id,
            v.renewal_mode,
            so.order_number AS storefront_order_number,
            so.payment_status AS storefront_payment_status,
            so.payment_url AS storefront_payment_url,
            so.wallet_amount_used AS storefront_wallet_used,
            pv.id AS product_variant_id,
            pv.name AS variant_name,
            pv.price AS variant_price,
            pv.duration AS variant_duration,
            p.id AS product_id,
            p.name AS product_name,
            p.slug AS product_slug,
            au.expired_at AS account_user_expired_at,
            ap.name AS assigned_profile_name,
            e_acc.email AS assigned_account_email,
            nrj.status AS renewal_job_status,
            nrj.current_step AS renewal_job_step,
            nrj.error_message AS renewal_job_error,
            nrj.pin_removed AS renewal_pin_removed,
            nrj.pin_restored AS renewal_pin_restored,
            EXISTS (
              SELECT 1
              FROM voucher v_next
              WHERE v_next.renewal_source_voucher_id = v.id
                AND v_next.renewal_mode = 'RENEW_TRANSFER'
                AND v_next.payment_status = 'PAID'
            ) AS already_renewed,
            pr.id AS review_id,
            pr.rating AS review_rating,
            pr.comment AS review_comment,
            pr.quick_tags AS review_quick_tags,
            pr.is_anonymous AS review_is_anonymous,
            pr.admin_reply AS review_admin_reply,
            pr.reward_amount AS review_reward_amount,
            pr.reward_granted_at AS review_reward_granted_at,
            pr.reward_duration_choice AS review_reward_duration_choice,
            pr.reward_expires_at AS review_reward_expires_at,
            pr.created_at AS review_created_at,
            pr.updated_at AS review_updated_at
          FROM voucher v
          LEFT JOIN storefront_order so ON so.id = v.storefront_order_id
          LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
          LEFT JOIN product p ON p.id = pv.product_id
          LEFT JOIN transaction_item ti ON ti.id = v.transaction_item_id
          LEFT JOIN account_user au ON au.id = ti.account_user_id
          LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
          LEFT JOIN account a_acc ON a_acc.id = ap.account_id
          LEFT JOIN email e_acc ON e_acc.id = a_acc.email_id
          LEFT JOIN netflix_renewal_job nrj ON UPPER(nrj.voucher_id) = UPPER(v.id)
          LEFT JOIN product_review pr ON pr.voucher_id = v.id
          WHERE v.customer_account_id = :customerId
          ORDER BY v.created_at DESC
          LIMIT :limit OFFSET :offset
        `,
        {
          replacements: { customerId, limit: safeLimit, offset: safeOffset },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();

      const items = rows.map((r) => {
        const paidAmount = Number(
          r.allocated_price ??
            Math.max(
              0,
              Number(r.variant_price || 0) -
                Number(r.discount_amount || 0) -
                Number(r.member_discount_amount || 0),
            ),
        );
        const rewardEval = this.evaluateVoucherRewardEligibility({
          config: rewardConfig,
          paidAmount,
          paymentStatus: r.payment_status,
          voucherStatus: r.status,
          voucherCreatedAt: r.created_at,
          rewardGrantedAt: r.review_reward_granted_at,
          isFirstRewardedReview: !hasPriorRewardedReview,
          todayGrantedCount,
        });

        const rewardOptions =
          rewardEval.eligible || rewardEval.reason === 'REDEEM_REQUIRED' || rewardEval.reason === 'DAILY_LIMIT'
            ? calculateReviewRewardOptions(paidAmount, rewardConfig, !hasPriorRewardedReview)
            : null;

        return {
          id: r.id,
          payment_id: r.payment_id,
          transaction_id: r.transaction_id,
          status: r.status,
          payment_status: r.payment_status,
          payment_method: r.payment_method || 'GATEWAY',
          price: paidAmount,
          discount_amount: Number(r.discount_amount || 0),
          expired_at: r.expired_at,
          created_at: r.created_at,
          storefront_order_id: r.storefront_order_id || null,
          storefront_order_number: r.storefront_order_number || null,
          storefront_payment_status: r.storefront_payment_status || null,
          storefront_payment_url: r.storefront_payment_url || null,
          storefront_wallet_used: Number(r.storefront_wallet_used || 0),
          renewal_mode: r.renewal_mode || 'NEW',
          renewal_job: r.renewal_job_status
            ? {
                status: r.renewal_job_status,
                current_step: r.renewal_job_step,
                error_message: r.renewal_job_error || null,
                pin_removed: Boolean(r.renewal_pin_removed),
                pin_restored: Boolean(r.renewal_pin_restored),
              }
            : null,
          assigned_account: r.assigned_account_email
            ? {
                email: r.assigned_account_email,
                profile_name: r.assigned_profile_name || '-',
                expired_at: r.account_user_expired_at || null,
              }
            : null,
          already_renewed: Boolean(r.already_renewed),
          can_renew: Boolean(
            r.status === 'USED' &&
              r.payment_status === 'PAID' &&
              /netflix/i.test(String(r.product_name || '')) &&
              (() => {
                const v = String(r.variant_name || '').trim().toLowerCase();
                if (!v || v.includes('sharing') || v.includes('harian') || v.includes('daily')) {
                  return false;
                }
                return (
                  v.includes('mingguan') ||
                  v.includes('bulanan') ||
                  v.includes('weekly') ||
                  v.includes('monthly')
                );
              })() &&
              !r.already_renewed &&
              r.account_user_expired_at &&
              new Date(r.account_user_expired_at).getTime() > Date.now(),
          ),
          product: r.product_id
            ? { id: r.product_id, name: r.product_name, slug: r.product_slug }
            : null,
          variant: r.product_variant_id
            ? { id: r.product_variant_id, name: r.variant_name }
            : null,
          can_review: r.payment_status === 'PAID' && Boolean(r.product_id),
          estimated_review_reward: rewardOptions ? rewardOptions.max_total : 0,
          review_reward_base: rewardEval.baseReward,
          review_reward_first_bonus: rewardEval.firstReviewBonus,
          reward_options: rewardOptions,
          review_reward_eligible: rewardEval.eligible,
          review_reward_reason: rewardEval.reason,
          min_comment_length: rewardConfig.min_comment_length,
          review: r.review_id
            ? {
                id: r.review_id,
                rating: Number(r.review_rating),
                comment: r.review_comment,
                quick_tags: Array.isArray(r.review_quick_tags) ? r.review_quick_tags : [],
                is_anonymous: Boolean(r.review_is_anonymous),
                admin_reply: r.review_admin_reply,
                reward_amount: Number(r.review_reward_amount || 0),
                reward_granted_at: r.review_reward_granted_at || null,
                reward_duration_choice: r.review_reward_duration_choice || null,
                reward_expires_at: r.review_reward_expires_at || null,
                created_at: r.review_created_at,
                updated_at: r.review_updated_at,
              }
            : null,
        };
      });

      return {
        items,
        total,
        has_more: safeOffset + items.length < total,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  // ─── WALLET & TOPUP ─────────────────────────────────────────────────────────

  async creditWalletInTx(
    tx: SequelizeTransaction,
    params: {
      customerId: string;
      amount: number;
      type: 'TOPUP' | 'REFUND' | 'REVERSAL' | 'REVIEW_REWARD' | 'ADMIN_ADJUSTMENT';
      referenceType: string;
      referenceId: string;
      idempotencyKey: string;
      description: string;
    },
  ): Promise<{ balanceAfter: number; skipped?: boolean }> {
    const cleanAmount = Math.round(Number(params.amount || 0));
    if (cleanAmount <= 0) {
      throw new BadRequestException('Nominal kredit saldo harus lebih dari 0');
    }

    const dup = (await this.postgresProvider.rawQuery(
      `SELECT balance_after FROM wallet_ledger WHERE idempotency_key = :key LIMIT 1`,
      { replacements: { key: params.idempotencyKey }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    if (dup?.[0]) {
      return { balanceAfter: Number(dup[0].balance_after), skipped: true };
    }

    const lockedRows = (await this.postgresProvider.rawQuery(
      `SELECT wallet_balance FROM customer_account WHERE id = :id FOR UPDATE`,
      { replacements: { id: params.customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    if (!lockedRows?.[0]) {
      throw new NotFoundException('Akun dompet pelanggan tidak ditemukan');
    }

    const balanceBefore = Number(lockedRows[0].wallet_balance || 0);
    const balanceAfter = balanceBefore + cleanAmount;

    await this.postgresProvider.rawQuery(
      `UPDATE customer_account SET wallet_balance = :balanceAfter, updated_at = NOW() WHERE id = :id`,
      { replacements: { id: params.customerId, balanceAfter }, transaction: tx },
    );

    await this.postgresProvider.rawQuery(
      `
        INSERT INTO wallet_ledger (
          customer_account_id, type, direction, amount, balance_before, balance_after,
          reference_type, reference_id, idempotency_key, description
        )
        VALUES (:customerId, :type, 'CREDIT', :amount, :balanceBefore, :balanceAfter,
                :referenceType, :referenceId, :idempotencyKey, :description)
      `,
      {
        replacements: {
          customerId: params.customerId,
          type: params.type,
          amount: cleanAmount,
          balanceBefore,
          balanceAfter,
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          idempotencyKey: params.idempotencyKey,
          description: params.description,
        },
        transaction: tx,
      },
    );

    return { balanceAfter };
  }

  async debitWalletInTx(
    tx: SequelizeTransaction,
    params: {
      customerId: string;
      amount: number;
      type: 'PURCHASE' | 'SPLIT_HOLD' | 'ADMIN_ADJUSTMENT';
      referenceType: string;
      referenceId: string;
      idempotencyKey: string;
      description: string;
    },
  ): Promise<{ balanceAfter: number }> {
    const cleanAmount = Math.round(Number(params.amount || 0));
    if (cleanAmount <= 0) {
      throw new BadRequestException('Nominal debit saldo tidak valid');
    }

    const lockedRows = (await this.postgresProvider.rawQuery(
      `SELECT wallet_balance FROM customer_account WHERE id = :id FOR UPDATE`,
      { replacements: { id: params.customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    if (!lockedRows?.[0]) {
      throw new NotFoundException('Akun dompet pelanggan tidak ditemukan');
    }

    const balanceBefore = Number(lockedRows[0].wallet_balance || 0);
    if (balanceBefore < cleanAmount) {
      throw new BadRequestException(
        `Saldo dompet tidak mencukupi (Saldo: Rp ${balanceBefore.toLocaleString('id-ID')}, Tagihan: Rp ${cleanAmount.toLocaleString('id-ID')})`,
      );
    }
    const balanceAfter = balanceBefore - cleanAmount;

    await this.postgresProvider.rawQuery(
      `UPDATE customer_account SET wallet_balance = :balanceAfter, updated_at = NOW() WHERE id = :id`,
      { replacements: { id: params.customerId, balanceAfter }, transaction: tx },
    );

    await this.postgresProvider.rawQuery(
      `
        INSERT INTO wallet_ledger (
          customer_account_id, type, direction, amount, balance_before, balance_after,
          reference_type, reference_id, idempotency_key, description
        )
        VALUES (:customerId, :type, 'DEBIT', :amount, :balanceBefore, :balanceAfter,
                :referenceType, :referenceId, :idempotencyKey, :description)
      `,
      {
        replacements: {
          customerId: params.customerId,
          type: params.type,
          amount: cleanAmount,
          balanceBefore,
          balanceAfter,
          referenceType: params.referenceType,
          referenceId: params.referenceId,
          idempotencyKey: params.idempotencyKey,
          description: params.description,
        },
        transaction: tx,
      },
    );

    return { balanceAfter };
  }

  async getWalletSummary(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const accRows = (await this.postgresProvider.rawQuery(
        `SELECT wallet_balance FROM customer_account WHERE id = :id LIMIT 1`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (!accRows?.[0]) throw new NotFoundException('Akun tidak ditemukan');

      const ledger = (await this.postgresProvider.rawQuery(
        `
          SELECT id, type, direction, amount, balance_before, balance_after, reference_type, reference_id, description, created_at
          FROM wallet_ledger
          WHERE customer_account_id = :id
          ORDER BY created_at DESC
          LIMIT 50
        `,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const topups = (await this.postgresProvider.rawQuery(
        `
          SELECT id, payment_id, amount, status, payment_url, paid_at, expired_at, created_at
          FROM wallet_topup
          WHERE customer_account_id = :id
          ORDER BY created_at DESC
          LIMIT 20
        `,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const bonusConfig = await this.getTopupBonusConfig(tenantId, tx);
      const bonusEligible = await this.isCustomerEligibleForFirstTopupBonusInTx(tx, customerId);

      await tx.commit();
      return {
        balance: Number(accRows[0].wallet_balance || 0),
        first_topup_bonus: {
          enabled: bonusConfig.enabled,
          eligible: bonusConfig.enabled && bonusEligible,
          already_claimed: !bonusEligible,
          bonus_percent: bonusConfig.bonus_percent,
          min_topup_amount: bonusConfig.min_topup_amount,
          max_bonus_points: bonusConfig.max_bonus_points,
        },
        ledger: ledger.map((l) => ({
          ...l,
          amount: Number(l.amount),
          balance_before: Number(l.balance_before),
          balance_after: Number(l.balance_after),
        })),
        topups: topups.map((t) => ({
          ...t,
          amount: Number(t.amount),
        })),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  // ─── POINTS ENGINE (FEFO LOT & LEDGER) ─────────────────────────────────────

  async expirePointLotsInTx(tx: SequelizeTransaction, customerId?: string): Promise<number> {
    const customerFilter = customerId ? 'AND customer_account_id = :customerId' : '';
    const expiredLots = (await this.postgresProvider.rawQuery(
      `
        SELECT id, customer_account_id, amount_remaining
        FROM point_lot
        WHERE status = 'ACTIVE'
          AND amount_remaining > 0
          AND expires_at IS NOT NULL
          AND expires_at <= NOW()
          ${customerFilter}
        FOR UPDATE SKIP LOCKED
      `,
      {
        replacements: { ...(customerId ? { customerId } : {}) },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    if (!expiredLots || expiredLots.length === 0) return 0;

    const customerIds = Array.from(new Set(expiredLots.map((l) => String(l.customer_account_id))));
    for (const cid of customerIds) {
      await this.postgresProvider.rawQuery(
        `SELECT id FROM customer_account WHERE id = :cid FOR UPDATE`,
        { replacements: { cid }, type: QueryTypes.SELECT, transaction: tx },
      );
      const ov = await this.getPointOverviewInTx(tx, cid);
      const custLots = expiredLots.filter((l) => String(l.customer_account_id) === cid);
      const sumExpiring = custLots.reduce((s, l) => s + Number(l.amount_remaining || 0), 0);
      let runningBal = ov.active_points + sumExpiring;

      for (const lot of custLots) {
        const amt = Number(lot.amount_remaining || 0);
        if (amt <= 0) continue;
        const nextBal = Math.max(0, runningBal - amt);
        await this.postgresProvider.rawQuery(
          `UPDATE point_lot SET status = 'EXPIRED', amount_remaining = 0, updated_at = NOW() WHERE id = :lotId`,
          { replacements: { lotId: lot.id }, transaction: tx },
        );
        await this.postgresProvider.rawQuery(
          `
            INSERT INTO point_ledger (
              customer_account_id, point_lot_id, type, direction, amount,
              balance_before, balance_after, reference_type, reference_id,
              idempotency_key, description
            )
            VALUES (
              :customerId, :lotId, 'EXPIRE', 'DEBIT', :amount,
              :balanceBefore, :balanceAfter, 'POINT_LOT', :lotIdText,
              :idemKey, :desc
            )
            ON CONFLICT (idempotency_key) DO NOTHING
          `,
          {
            replacements: {
              customerId: cid,
              lotId: lot.id,
              amount: amt,
              balanceBefore: runningBal,
              balanceAfter: nextBal,
              lotIdText: String(lot.id),
              idemKey: `expire-lot:${lot.id}`,
              desc: `Poin kadaluarsa (${amt.toLocaleString('id-ID')} Poin)`,
            },
            transaction: tx,
          },
        );
        runningBal = nextBal;
      }
    }

    return expiredLots.length;
  }

  async creditPointLotInTx(
    tx: SequelizeTransaction,
    params: {
      customerId: string;
      sourceType: string;
      sourceReferenceId?: string | null;
      multiplierChoice: RewardDurationOption;
      amount: number;
      durationDays: number | null;
      ledgerType: string;
      referenceType: string;
      referenceId: string;
      idempotencyKey: string;
      description: string;
    },
  ): Promise<{ skipped: boolean; lotId: string | null; expiresAt: string | null; balanceAfter: number }> {
    const {
      customerId,
      sourceType,
      sourceReferenceId,
      multiplierChoice,
      amount,
      durationDays,
      ledgerType,
      referenceType,
      referenceId,
      idempotencyKey,
      description,
    } = params;

    await this.postgresProvider.rawQuery(
      `SELECT id FROM customer_account WHERE id = :customerId FOR UPDATE`,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    );

    const existingLedger = (await this.postgresProvider.rawQuery(
      `SELECT id, point_lot_id FROM point_ledger WHERE idempotency_key = :idempotencyKey LIMIT 1`,
      { replacements: { idempotencyKey }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    if (existingLedger?.[0] || amount <= 0) {
      const ov = await this.getPointOverviewInTx(tx, customerId);
      return {
        skipped: true,
        lotId: existingLedger?.[0]?.point_lot_id || null,
        expiresAt: null,
        balanceAfter: ov.active_points,
      };
    }

    if (sourceReferenceId) {
      const existingLot = (await this.postgresProvider.rawQuery(
        `SELECT id, expires_at FROM point_lot WHERE source_type = :sourceType AND source_reference_id = :sourceReferenceId LIMIT 1`,
        {
          replacements: { sourceType, sourceReferenceId },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];
      if (existingLot?.[0]) {
        const ov = await this.getPointOverviewInTx(tx, customerId);
        return {
          skipped: true,
          lotId: String(existingLot[0].id),
          expiresAt: existingLot[0].expires_at ? new Date(existingLot[0].expires_at).toISOString() : null,
          balanceAfter: ov.active_points,
        };
      }
    }

    const ovBefore = await this.getPointOverviewInTx(tx, customerId);
    const balanceBefore = ovBefore.active_points;
    const balanceAfter = balanceBefore + amount;
    const expiresAtDate = durationDays ? new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000) : null;

    const insertedLot = (await this.postgresProvider.rawQuery(
      `
        INSERT INTO point_lot (
          customer_account_id, source_type, source_reference_id, multiplier_choice,
          amount_initial, amount_remaining, status, expires_at
        )
        VALUES (
          :customerId, :sourceType, :sourceReferenceId, :multiplierChoice,
          :amount, :amount, 'ACTIVE', :expiresAt
        )
        RETURNING id, expires_at
      `,
      {
        replacements: {
          customerId,
          sourceType,
          sourceReferenceId: sourceReferenceId || null,
          multiplierChoice,
          amount,
          expiresAt: expiresAtDate,
        },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    const lotId = String(insertedLot[0].id);
    const expiresAtIso = insertedLot[0].expires_at
      ? new Date(insertedLot[0].expires_at).toISOString()
      : null;

    await this.postgresProvider.rawQuery(
      `
        INSERT INTO point_ledger (
          customer_account_id, point_lot_id, type, direction, amount,
          balance_before, balance_after, reference_type, reference_id,
          idempotency_key, description
        )
        VALUES (
          :customerId, :lotId, :ledgerType, 'CREDIT', :amount,
          :balanceBefore, :balanceAfter, :referenceType, :referenceId,
          :idempotencyKey, :description
        )
      `,
      {
        replacements: {
          customerId,
          lotId,
          ledgerType,
          amount,
          balanceBefore,
          balanceAfter,
          referenceType,
          referenceId,
          idempotencyKey,
          description,
        },
        transaction: tx,
      },
    );

    return { skipped: false, lotId, expiresAt: expiresAtIso, balanceAfter };
  }

  async debitPointsFefoInTx(
    tx: SequelizeTransaction,
    params: {
      customerId: string;
      maxAllowedPoints: number;
      referenceType: string;
      referenceId: string;
      idempotencyPrefix: string;
      description: string;
    },
  ): Promise<{ pointsUsed: number; holdSnapshot: PointHoldSlice[]; balanceAfter: number }> {
    const {
      customerId,
      maxAllowedPoints,
      referenceType,
      referenceId,
      idempotencyPrefix,
      description,
    } = params;

    await this.postgresProvider.rawQuery(
      `SELECT id FROM customer_account WHERE id = :customerId FOR UPDATE`,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    );
    await this.expirePointLotsInTx(tx, customerId);

    const lots = (await this.postgresProvider.rawQuery(
      `
        SELECT id, amount_remaining, expires_at
        FROM point_lot
        WHERE customer_account_id = :customerId
          AND status = 'ACTIVE'
          AND amount_remaining > 0
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY expires_at ASC NULLS LAST, created_at ASC
        FOR UPDATE
      `,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    const totalAvailable = lots.reduce((s, l) => s + Number(l.amount_remaining || 0), 0);
    const targetDebit = Math.min(totalAvailable, Math.max(0, Math.floor(maxAllowedPoints)));
    if (targetDebit <= 0) {
      return { pointsUsed: 0, holdSnapshot: [], balanceAfter: totalAvailable };
    }

    let remainingNeeded = targetDebit;
    let runningBalance = totalAvailable;
    const holdSnapshot: PointHoldSlice[] = [];

    for (const lot of lots) {
      if (remainingNeeded <= 0) break;
      const lotRem = Number(lot.amount_remaining || 0);
      if (lotRem <= 0) continue;

      const take = Math.min(lotRem, remainingNeeded);
      const nextLotRem = lotRem - take;
      const nextLotStatus = nextLotRem === 0 ? 'DEPLETED' : 'ACTIVE';
      const nextBal = Math.max(0, runningBalance - take);

      await this.postgresProvider.rawQuery(
        `
          UPDATE point_lot
          SET amount_remaining = :nextLotRem,
              status = :nextLotStatus,
              updated_at = NOW()
          WHERE id = :lotId
        `,
        {
          replacements: { nextLotRem, nextLotStatus, lotId: lot.id },
          transaction: tx,
        },
      );

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO point_ledger (
            customer_account_id, point_lot_id, type, direction, amount,
            balance_before, balance_after, reference_type, reference_id,
            idempotency_key, description
          )
          VALUES (
            :customerId, :lotId, 'REDEEM', 'DEBIT', :amount,
            :balanceBefore, :balanceAfter, :referenceType, :referenceId,
            :idemKey, :description
          )
          ON CONFLICT (idempotency_key) DO NOTHING
        `,
        {
          replacements: {
            customerId,
            lotId: lot.id,
            amount: take,
            balanceBefore: runningBalance,
            balanceAfter: nextBal,
            referenceType,
            referenceId,
            idemKey: `${idempotencyPrefix}:${lot.id}`,
            description,
          },
          transaction: tx,
        },
      );

      holdSnapshot.push({ lotId: String(lot.id), amount: take });
      runningBalance = nextBal;
      remainingNeeded -= take;
    }

    return {
      pointsUsed: targetDebit - remainingNeeded,
      holdSnapshot,
      balanceAfter: runningBalance,
    };
  }

  async refundPointsHoldInTx(
    tx: SequelizeTransaction,
    params: {
      customerId: string;
      holdSnapshot: any;
      referenceType: string;
      referenceId: string;
      idempotencyPrefix: string;
      description: string;
    },
  ): Promise<number> {
    const {
      customerId,
      holdSnapshot,
      referenceType,
      referenceId,
      idempotencyPrefix,
      description,
    } = params;

    let slices: PointHoldSlice[] = [];
    if (Array.isArray(holdSnapshot)) {
      slices = holdSnapshot;
    } else if (typeof holdSnapshot === 'string') {
      try {
        const parsed = JSON.parse(holdSnapshot);
        if (Array.isArray(parsed)) slices = parsed;
      } catch {
        slices = [];
      }
    }

    const validSlices = slices.filter((s) => s && s.lotId && Number(s.amount) > 0);
    if (validSlices.length === 0) return 0;

    await this.postgresProvider.rawQuery(
      `SELECT id FROM customer_account WHERE id = :customerId FOR UPDATE`,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    );

    const ovBefore = await this.getPointOverviewInTx(tx, customerId);
    let runningBalance = ovBefore.active_points;
    let totalRefunded = 0;

    for (const slice of validSlices) {
      const lotId = String(slice.lotId);
      const take = Math.max(0, Math.round(Number(slice.amount)));
      if (!lotId || take <= 0) continue;

      const idemKey = `${idempotencyPrefix}:${lotId}`;
      const existingLedger = (await this.postgresProvider.rawQuery(
        `SELECT id FROM point_ledger WHERE idempotency_key = :idemKey LIMIT 1`,
        { replacements: { idemKey }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (existingLedger?.[0]) continue;

      const lotRows = (await this.postgresProvider.rawQuery(
        `SELECT id, amount_remaining, expires_at FROM point_lot WHERE id = :lotId AND customer_account_id = :customerId LIMIT 1 FOR UPDATE`,
        { replacements: { lotId, customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const lot = lotRows?.[0];
      if (!lot) continue;

      // Jangan menghidupkan kembali lot poin yang masa aktifnya memang sudah lewat
      if (lot.expires_at && new Date(lot.expires_at) <= new Date()) {
        await this.postgresProvider.rawQuery(
          `UPDATE point_lot SET status = 'EXPIRED', amount_remaining = 0, updated_at = NOW() WHERE id = :lotId`,
          { replacements: { lotId }, transaction: tx },
        );
        continue;
      }

      const nextBal = runningBalance + take;
      await this.postgresProvider.rawQuery(
        `
          UPDATE point_lot
          SET amount_remaining = amount_remaining + :take,
              status = 'ACTIVE',
              updated_at = NOW()
          WHERE id = :lotId
        `,
        { replacements: { take, lotId }, transaction: tx },
      );

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO point_ledger (
            customer_account_id, point_lot_id, type, direction, amount,
            balance_before, balance_after, reference_type, reference_id,
            idempotency_key, description
          )
          VALUES (
            :customerId, :lotId, 'REFUND', 'CREDIT', :take,
            :balanceBefore, :balanceAfter, :referenceType, :referenceId,
            :idemKey, :description
          )
        `,
        {
          replacements: {
            customerId,
            lotId,
            take,
            balanceBefore: runningBalance,
            balanceAfter: nextBal,
            referenceType,
            referenceId,
            idemKey,
            description,
          },
          transaction: tx,
        },
      );

      runningBalance = nextBal;
      totalRefunded += take;
    }

    return totalRefunded;
  }

  async getCustomerPointsSummary(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);
      await this.expirePointLotsInTx(tx, customerId);

      const [overview, rewardConfig, lots, ledger] = await Promise.all([
        this.getPointOverviewInTx(tx, customerId),
        this.getReviewRewardConfig(tenantId, tx),
        this.postgresProvider.rawQuery(
          `
            SELECT id, source_type, source_reference_id, multiplier_choice, amount_initial, amount_remaining, status, expires_at, created_at
            FROM point_lot
            WHERE customer_account_id = :id
              AND status = 'ACTIVE'
              AND amount_remaining > 0
              AND (expires_at IS NULL OR expires_at > NOW())
            ORDER BY expires_at ASC NULLS LAST, created_at ASC
          `,
          { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
        this.postgresProvider.rawQuery(
          `
            SELECT id, point_lot_id, type, direction, amount, balance_before, balance_after, reference_type, reference_id, description, created_at
            FROM point_ledger
            WHERE customer_account_id = :id
            ORDER BY created_at DESC
            LIMIT 50
          `,
          { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
      ]);

      await tx.commit();
      return {
        active_points: overview.active_points,
        expiring_soon_points: overview.expiring_soon_points,
        nearest_expires_at: overview.nearest_expires_at,
        max_points_discount_percent: rewardConfig.max_points_discount_percent,
        min_order_for_points: rewardConfig.min_order_for_points,
        active_lots: lots.map((l) => ({
          ...l,
          amount_initial: Number(l.amount_initial),
          amount_remaining: Number(l.amount_remaining),
        })),
        ledger: ledger.map((l) => ({
          ...l,
          amount: Number(l.amount),
          balance_before: Number(l.balance_before),
          balance_after: Number(l.balance_after),
        })),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async createWalletTopup(tenantId: string, customerId: string, amount: number) {
    const cleanAmount = Math.round(Number(amount || 0));
    if (cleanAmount < 10000 || cleanAmount > 10000000) {
      throw new BadRequestException('Nominal top up harus antara Rp 10.000 hingga Rp 10.000.000');
    }

    const paymentId = `TOPUP-${tenantId.toUpperCase()}-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const expiredAt = new Date(Date.now() + 60 * 60 * 1000);

    const tx = await this.postgresProvider.transaction();
    let customer: any = null;
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE id = :id LIMIT 1`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      customer = rows?.[0];
      if (!customer) throw new NotFoundException('Akun pelanggan tidak ditemukan');

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO wallet_topup (customer_account_id, payment_id, amount, status, payment_method, expired_at)
          VALUES (:customerId, :paymentId, :amount, 'PENDING', 'DOKU', :expiredAt)
        `,
        {
          replacements: { customerId, paymentId, amount: cleanAmount, expiredAt },
          transaction: tx,
        },
      );
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }

    let paymentUrl = '';
    try {
      const tenantBaseUrl = await this.getTenantBaseUrl(tenantId);
      const callbackUrl = `${tenantBaseUrl}/success?order_id=${encodeURIComponent(paymentId)}`;
      const dokuRes = await requestDokuCheckoutUrl(
        this.configService,
        {
          order: {
            invoice_number: paymentId,
            amount: cleanAmount,
            currency: 'IDR',
            callback_url: callbackUrl,
            auto_redirect: true,
          },
          customer: {
            name: customer.full_name || 'Pelanggan',
            email: customer.email,
          },
        },
        60,
      );
      paymentUrl = dokuRes.payment_url;

      const updateTx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, updateTx);
        await this.postgresProvider.rawQuery(
          `UPDATE wallet_topup SET payment_url = :paymentUrl, updated_at = NOW() WHERE payment_id = :paymentId`,
          { replacements: { paymentUrl, paymentId }, transaction: updateTx },
        );
        await updateTx.commit();
      } catch {
        await updateTx.rollback();
      }
    } catch (err) {
      const failTx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, failTx);
        await this.postgresProvider.rawQuery(
          `UPDATE wallet_topup SET status = 'FAILED', updated_at = NOW() WHERE payment_id = :paymentId AND status = 'PENDING'`,
          { replacements: { paymentId }, transaction: failTx },
        );
        await failTx.commit();
      } catch {
        await failTx.rollback();
      }
      throw err;
    }

    return {
      order_id: paymentId,
      payment_url: paymentUrl,
      amount: cleanAmount,
      expired_at: expiredAt,
    };
  }

  async processWalletTopupNotify(
    tenantId: string,
    orderId: string,
    transactionStatus: string,
    tx: SequelizeTransaction,
  ): Promise<boolean> {
    await this.ensureStorefrontSchema(tenantId, tx);

    const rows = (await this.postgresProvider.rawQuery(
      `SELECT * FROM wallet_topup WHERE payment_id = :orderId FOR UPDATE`,
      { replacements: { orderId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    const topup = rows?.[0];
    if (!topup) return false;

    const isPaid = transactionStatus === 'SUCCESS';
    const isFailed = transactionStatus === 'FAILED' || transactionStatus === 'EXPIRED';

    if (isPaid && topup.status !== 'PAID') {
      const customerAccountId = String(topup.customer_account_id);
      await this.postgresProvider.rawQuery(
        `SELECT id FROM customer_account WHERE id = :customerId FOR UPDATE`,
        { replacements: { customerId: customerAccountId }, type: QueryTypes.SELECT, transaction: tx },
      );

      await this.postgresProvider.rawQuery(
        `UPDATE wallet_topup SET status = 'PAID', paid_at = NOW(), updated_at = NOW() WHERE id = :id`,
        { replacements: { id: topup.id }, transaction: tx },
      );

      await this.creditWalletInTx(tx, {
        customerId: customerAccountId,
        amount: Number(topup.amount),
        type: 'TOPUP',
        referenceType: 'TOPUP',
        referenceId: orderId,
        idempotencyKey: `topup:${orderId}`,
        description: `Top Up Saldo via DOKU (${orderId})`,
      });

      const topupBonusCfg = await this.getTopupBonusConfig(tenantId, tx);
      const bonusPoints = this.computeFirstTopupBonusPoints(Number(topup.amount), topupBonusCfg);
      if (bonusPoints > 0) {
        const eligible = await this.isCustomerEligibleForFirstTopupBonusInTx(
          tx,
          customerAccountId,
          String(topup.id),
        );
        if (eligible) {
          await this.creditPointLotInTx(tx, {
            customerId: customerAccountId,
            sourceType: 'FIRST_TOPUP_BONUS',
            sourceReferenceId: customerAccountId,
            multiplierChoice: 'LIFETIME',
            amount: bonusPoints,
            durationDays: null,
            ledgerType: 'EARN_TOPUP_BONUS',
            referenceType: 'TOPUP',
            referenceId: orderId,
            idempotencyKey: `first-topup-bonus:${customerAccountId}`,
            description: `Bonus Top Up Pertama +${topupBonusCfg.bonus_percent}% (Poin Lifetime) via ${orderId}`,
          });
        }
      }
    } else if (isFailed && topup.status !== 'PAID') {
      await this.postgresProvider.rawQuery(
        `UPDATE wallet_topup SET status = 'FAILED', updated_at = NOW() WHERE id = :id`,
        { replacements: { id: topup.id }, transaction: tx },
      );
    }

    return true;
  }

  async getTopupStatus(tenantId: string, orderId: string, tx: SequelizeTransaction) {
    await this.ensureStorefrontSchema(tenantId, tx);
    const rows = (await this.postgresProvider.rawQuery(
      `SELECT payment_id, amount, status, paid_at FROM wallet_topup WHERE payment_id = :orderId LIMIT 1`,
      { replacements: { orderId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    if (!rows?.[0]) return null;
    const bonusRows = (await this.postgresProvider.rawQuery(
      `SELECT amount FROM point_ledger WHERE type = 'EARN_TOPUP_BONUS' AND reference_id = :orderId LIMIT 1`,
      { replacements: { orderId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    return {
      order_id: rows[0].payment_id,
      payment_status: rows[0].status,
      amount: Number(rows[0].amount),
      bonus_points_granted: Number(bonusRows?.[0]?.amount || 0),
      paid_at: rows[0].paid_at || null,
      is_topup: true,
    };
  }

  // ─── CART & MULTI-ITEM CHECKOUT ─────────────────────────────────────────────

  async getCart(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const cartRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM cart_item WHERE customer_account_id = :customerId ORDER BY created_at ASC`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      if (cartRows.length === 0) {
        await tx.commit();
        return { items: [], total_amount: 0, total_items: 0 };
      }

      const { itemMap: flashSaleMap } = await this.flashSaleService.getActiveFlashSaleMap(tenantId, tx);
      const variants = await this.productVariantRepository.findAll({
        include: [{ model: Product, as: 'product' }],
        transaction: tx,
      });
      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        tx,
        variants.map((v) => String(v.id)),
      );
      const variantMap = new Map(variants.map((v) => [String(v.id), v]));

      const bundles = await this.productBundleRepository.findAll({
        include: [{ model: ProductBundleItem, as: 'items' }],
        transaction: tx,
      });
      const bundleMap = new Map(bundles.map((b) => [String(b.id), b]));

      const resolvedItems: any[] = [];
      let totalAmount = 0;
      let totalQty = 0;

      for (const row of cartRows) {
        const qty = Number(row.quantity || 1);
        if (row.item_type === 'VARIANT' && row.product_variant_id) {
          const v = variantMap.get(String(row.product_variant_id));
          if (!v) continue;
          const stock = stockMap.get(String(v.id)) ?? 0;
          const basePrice = Math.max(0, Number(v.price || 0));
          const flash = flashSaleMap.get(`VARIANT:${v.id}`) || null;
          const unitPrice = flash ? Number(flash.flash_price) : basePrice;
          const subtotal = unitPrice * qty;
          totalAmount += subtotal;
          totalQty += qty;
          resolvedItems.push({
            id: row.id,
            item_type: 'VARIANT',
            product_variant_id: String(v.id),
            product_id: String((v as any).product_id || ''),
            product_name: (v as any).product?.name || 'Produk',
            product_slug: (v as any).product?.slug || '',
            variant_name: v.name,
            quantity: qty,
            unit_price: unitPrice,
            normal_price: basePrice,
            is_flash_sale: Boolean(flash),
            available_stock: stock,
            in_stock: stock >= qty,
            subtotal,
          });
        } else if (row.item_type === 'BUNDLE' && row.product_bundle_id) {
          const b = bundleMap.get(String(row.product_bundle_id));
          if (!b || !b.is_active) continue;
          const bItems = ((b as any).items || []) as ProductBundleItem[];
          const pricingInputs: BundleItemPricingInput[] = bItems.map((bi) => ({
            product_variant_id: String(bi.product_variant_id),
            unit_price: Number(variantMap.get(String(bi.product_variant_id))?.price || 0),
            quantity: Number(bi.quantity || 1),
            available_stock: stockMap.get(String(bi.product_variant_id)) ?? 0,
          }));
          const stock = computeBundleStock(pricingInputs);
          const pricing = calculateBundlePricing(pricingInputs, Number((b as any).bundle_price || 0));
          const flash = flashSaleMap.get(`BUNDLE:${b.id}`) || null;
          const unitPrice = flash ? Number(flash.flash_price) : pricing.bundle_price;
          const subtotal = unitPrice * qty;
          totalAmount += subtotal;
          totalQty += qty;
          resolvedItems.push({
            id: row.id,
            item_type: 'BUNDLE',
            product_bundle_id: String(b.id),
            product_name: b.name,
            variant_name: `${bItems.length} Produk Bundle`,
            quantity: qty,
            unit_price: unitPrice,
            normal_price: pricing.normal_price,
            is_flash_sale: Boolean(flash),
            available_stock: stock,
            in_stock: stock >= qty,
            subtotal,
          });
        }
      }

      await tx.commit();
      return {
        items: resolvedItems,
        total_amount: totalAmount,
        total_items: totalQty,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async upsertCartItem(tenantId: string, customerId: string, dto: CartItemInputDto) {
    if (dto.item_type === 'VARIANT' && !dto.product_variant_id) {
      throw new BadRequestException('product_variant_id wajib diisi');
    }
    if (dto.item_type === 'BUNDLE' && !dto.product_bundle_id) {
      throw new BadRequestException('product_bundle_id wajib diisi');
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const varId = dto.item_type === 'VARIANT' ? Number(dto.product_variant_id) : null;
      const bunId = dto.item_type === 'BUNDLE' ? dto.product_bundle_id : null;

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO cart_item (customer_account_id, item_type, product_variant_id, product_bundle_id, quantity)
          VALUES (:customerId, :itemType, :varId, :bunId, :qty)
          ON CONFLICT (
            customer_account_id,
            item_type,
            COALESCE(product_variant_id, -1),
            COALESCE(product_bundle_id, '00000000-0000-0000-0000-000000000000'::uuid)
          )
          DO UPDATE SET quantity = LEAST(20, EXCLUDED.quantity), updated_at = NOW()
        `,
        {
          replacements: {
            customerId,
            itemType: dto.item_type,
            varId,
            bunId,
            qty: dto.quantity,
          },
          transaction: tx,
        },
      );

      await tx.commit();
      return this.getCart(tenantId, customerId);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async mergeGuestCart(tenantId: string, customerId: string, items: CartItemInputDto[]) {
    if (!Array.isArray(items) || items.length === 0) {
      return this.getCart(tenantId, customerId);
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      for (const dto of items.slice(0, 20)) {
        if (dto.item_type === 'VARIANT' && !dto.product_variant_id) continue;
        if (dto.item_type === 'BUNDLE' && !dto.product_bundle_id) continue;
        const varId = dto.item_type === 'VARIANT' ? Number(dto.product_variant_id) : null;
        const bunId = dto.item_type === 'BUNDLE' ? dto.product_bundle_id : null;
        const qty = Math.min(20, Math.max(1, Number(dto.quantity || 1)));

        await this.postgresProvider.rawQuery(
          `
            INSERT INTO cart_item (customer_account_id, item_type, product_variant_id, product_bundle_id, quantity)
            VALUES (:customerId, :itemType, :varId, :bunId, :qty)
            ON CONFLICT (
              customer_account_id,
              item_type,
              COALESCE(product_variant_id, -1),
              COALESCE(product_bundle_id, '00000000-0000-0000-0000-000000000000'::uuid)
            )
            DO UPDATE SET quantity = LEAST(20, cart_item.quantity + EXCLUDED.quantity), updated_at = NOW()
          `,
          {
            replacements: { customerId, itemType: dto.item_type, varId, bunId, qty },
            transaction: tx,
          },
        );
      }

      await tx.commit();
      return this.getCart(tenantId, customerId);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async removeCartItem(tenantId: string, customerId: string, itemId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      await this.postgresProvider.rawQuery(
        `DELETE FROM cart_item WHERE id = :itemId AND customer_account_id = :customerId`,
        { replacements: { itemId, customerId }, transaction: tx },
      );

      await tx.commit();
      return this.getCart(tenantId, customerId);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async checkoutCart(tenantId: string, customerId: string, dto: CheckoutCartDto) {
    const orderNumber = `CART-${tenantId.toUpperCase()}-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const tx = await this.postgresProvider.transaction();
    const createdVoucherIds: string[] = [];
    const emailJobs: Array<{ voucherCode: string; productName: string; expiredAt: Date }> = [];
    const flashSaleIncrements: Array<{ flashSaleItemId: string; qty: number }> = [];
    let siteName = 'Digital Premium';
    let resolvedName = '';
    let resolvedEmail = '';
    let resolvedWa = '';
    let totalAmount = 0;
    let memberDiscountAmount = 0;
    let appliedMemberLevelId: string | null = null;
    let appliedMemberLevelName: string | null = null;
    let pointsUsed = 0;
    let pointsHoldSnapshot: PointHoldSlice[] = [];
    let payableAfterPoints = 0;
    let walletUsed = 0;
    let gatewayDue = 0;
    let storefrontOrderId = '';
    let affiliateNotifyPayload: AffiliateNotifyPayload | null = null;

    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);
      await this.postgresProvider.rawQuery(
        `SELECT pg_advisory_xact_lock(hashtext(:stockLock))`,
        { replacements: { stockLock: `${tenantId}:stock` }, transaction: tx },
      );
      siteName = await this.getSiteName(tenantId, tx);

      const cartRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM cart_item WHERE customer_account_id = :customerId ORDER BY created_at ASC`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const selectedRows = dto.cart_item_ids?.length
        ? cartRows.filter((r) => dto.cart_item_ids!.includes(String(r.id)))
        : cartRows;

      if (selectedRows.length === 0) {
        throw new BadRequestException('Keranjang belanja masih kosong');
      }

      const variants = await this.productVariantRepository.findAll({
        include: [{ model: Product, as: 'product' }],
        transaction: tx,
      });
      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        tx,
        variants.map((v) => String(v.id)),
      );
      const variantMap = new Map(variants.map((v) => [String(v.id), v]));

      const bundles = await this.productBundleRepository.findAll({
        include: [{ model: ProductBundleItem, as: 'items' }],
        transaction: tx,
      });
      const bundleMap = new Map(bundles.map((b) => [String(b.id), b]));

      // Agregasi kebutuhan stok per variant agar tidak over-commit saat ada item berulang/bundle
      const neededVariantQty = new Map<string, number>();
      const preparedLineItems: Array<{
        kind: 'VARIANT' | 'BUNDLE';
        variant?: ProductVariant;
        bundle?: ProductBundle;
        bundleItems?: ProductBundleItem[];
        unitPrice: number;
        qty: number;
        flashSaleItemId?: string | null;
        displayName: string;
      }> = [];

      for (const row of selectedRows) {
        const qty = Number(row.quantity || 1);
        if (row.item_type === 'VARIANT' && row.product_variant_id) {
          const v = variantMap.get(String(row.product_variant_id));
          if (!v) throw new NotFoundException('Salah satu varian produk di keranjang tidak ditemukan');
          const curNeed = (neededVariantQty.get(String(v.id)) || 0) + qty;
          const stock = stockMap.get(String(v.id)) ?? 0;
          if (curNeed > stock) {
            throw new ServiceUnavailableException(
              `Stok ${(v as any).product?.name || ''} ${v.name} tidak cukup (tersisa ${stock})`,
            );
          }
          neededVariantQty.set(String(v.id), curNeed);

          const basePrice = Math.max(0, Number(v.price || 0));
          const flash = await this.flashSaleService.resolveCheckoutFlashSaleItem(
            'VARIANT',
            v.id,
            basePrice,
            tx,
            { availableStock: stock },
          );
          const unitPrice = flash ? flash.flashPrice : basePrice;
          totalAmount += unitPrice * qty;
          preparedLineItems.push({
            kind: 'VARIANT',
            variant: v,
            unitPrice,
            qty,
            flashSaleItemId: flash?.flashSaleItemId || null,
            displayName: `${(v as any).product?.name || 'Produk'} - ${v.name}`,
          });
        } else if (row.item_type === 'BUNDLE' && row.product_bundle_id) {
          const b = bundleMap.get(String(row.product_bundle_id));
          if (!b || !b.is_active) throw new NotFoundException('Paket bundle di keranjang sudah tidak aktif');
          const bItems = ((b as any).items || []) as ProductBundleItem[];
          for (const bi of bItems) {
            const need = (neededVariantQty.get(String(bi.product_variant_id)) || 0) + Number(bi.quantity) * qty;
            const stock = stockMap.get(String(bi.product_variant_id)) ?? 0;
            if (need > stock) {
              throw new ServiceUnavailableException(`Stok salah satu produk pada bundle "${b.name}" tidak mencukupi`);
            }
            neededVariantQty.set(String(bi.product_variant_id), need);
          }
          const pricingInputs: BundleItemPricingInput[] = bItems.map((bi) => ({
            product_variant_id: String(bi.product_variant_id),
            unit_price: Number(variantMap.get(String(bi.product_variant_id))?.price || 0),
            quantity: Number(bi.quantity || 1),
            available_stock: stockMap.get(String(bi.product_variant_id)) ?? 0,
          }));
          const pricing = calculateBundlePricing(pricingInputs, Number((b as any).bundle_price || 0));
          const flash = await this.flashSaleService.resolveCheckoutFlashSaleItem(
            'BUNDLE',
            b.id,
            pricing.bundle_price,
            tx,
            { availableStock: computeBundleStock(pricingInputs) },
          );
          const unitPrice = flash ? flash.flashPrice : pricing.bundle_price;
          totalAmount += unitPrice * qty;
          preparedLineItems.push({
            kind: 'BUNDLE',
            bundle: b,
            bundleItems: bItems,
            unitPrice,
            qty,
            flashSaleItemId: flash?.flashSaleItemId || null,
            displayName: `Bundle: ${b.name}`,
          });
        }
      }

      if (preparedLineItems.length === 0) {
        throw new BadRequestException('Tidak ada item valid di keranjang');
      }

      // Resolusi & kunci profil customer sebagai sumber kebenaran
      const resolvedCustomer = await this.resolveCustomerForCheckoutInTx(tx, customerId, {
        name: dto.buyer_name,
        email: dto.buyer_email,
        whatsapp: dto.buyer_whatsapp,
      });
      const currentBalance = resolvedCustomer.walletBalance;
      resolvedName = resolvedCustomer.name;
      resolvedEmail = resolvedCustomer.email;
      resolvedWa = resolvedCustomer.whatsapp;

      const evaluatedMemberLevel = await this.memberLevelService.resolveCustomerMemberLevelInTx(
        tx,
        tenantId,
        customerId,
      );
      const allowStackFlash = Boolean(evaluatedMemberLevel.current_level?.allow_stack_flash_sale);
      const levelEligibleSubtotal = preparedLineItems.reduce((sum, item) => {
        if (item.flashSaleItemId && !allowStackFlash) return sum;
        return sum + item.unitPrice * item.qty;
      }, 0);
      const memberDiscountRes = computeMemberLevelDiscount({
        subtotal: levelEligibleSubtotal,
        hasFlashSale: false,
        level: evaluatedMemberLevel.current_level,
      });
      memberDiscountAmount = memberDiscountRes.discountAmount;
      appliedMemberLevelId = memberDiscountRes.appliedLevelId;
      appliedMemberLevelName = memberDiscountRes.appliedLevelName;
      const totalAfterMemberLevel = Math.max(0, totalAmount - memberDiscountAmount);

      const rewardConfig = await this.getReviewRewardConfig(tenantId, tx);
      if (dto.use_points && totalAfterMemberLevel >= rewardConfig.min_order_for_points) {
        const maxPointsAllowed = Math.floor(
          (totalAfterMemberLevel * rewardConfig.max_points_discount_percent) / 100,
        );
        if (maxPointsAllowed > 0) {
          const debitPts = await this.debitPointsFefoInTx(tx, {
            customerId,
            maxAllowedPoints: maxPointsAllowed,
            referenceType: 'STOREFRONT_ORDER',
            referenceId: orderNumber,
            idempotencyPrefix: `cart:${orderNumber}:pts`,
            description: `Pemakaian Poin untuk Keranjang (${orderNumber})`,
          });
          pointsUsed = debitPts.pointsUsed;
          pointsHoldSnapshot = debitPts.holdSnapshot;
        }
      }

      payableAfterPoints = Math.max(0, totalAfterMemberLevel - pointsUsed);

      if (payableAfterPoints === 0) {
        walletUsed = 0;
        gatewayDue = 0;
      } else if (dto.payment_method === 'WALLET') {
        if (currentBalance < payableAfterPoints) {
          throw new BadRequestException(
            `Saldo akun tidak mencukupi (Saldo: Rp ${currentBalance.toLocaleString('id-ID')}, Sisa Tagihan: Rp ${payableAfterPoints.toLocaleString('id-ID')})`,
          );
        }
        walletUsed = payableAfterPoints;
        gatewayDue = 0;
      } else if (dto.payment_method === 'SPLIT') {
        walletUsed = Math.min(currentBalance, payableAfterPoints);
        gatewayDue = Math.max(0, payableAfterPoints - walletUsed);
      } else {
        walletUsed = 0;
        gatewayDue = payableAfterPoints;
      }

      const isInstantPaid = gatewayDue === 0;
      const effectiveMethod =
        payableAfterPoints === 0 && pointsUsed > 0
          ? 'POINTS'
          : payableAfterPoints === 0 && memberDiscountAmount > 0
            ? 'PROMO'
            : walletUsed > 0 && gatewayDue > 0
              ? 'SPLIT'
              : walletUsed > 0
                ? 'WALLET'
                : 'GATEWAY';

      if (walletUsed > 0) {
        await this.debitWalletInTx(tx, {
          customerId,
          amount: walletUsed,
          type: isInstantPaid ? 'PURCHASE' : 'SPLIT_HOLD',
          referenceType: 'STOREFRONT_ORDER',
          referenceId: orderNumber,
          idempotencyKey: `cart:${orderNumber}:wallet`,
          description: isInstantPaid
            ? `Pembayaran Keranjang (${orderNumber})`
            : `Saldo ditahan untuk Split Payment (${orderNumber})`,
        });
      }

      const pointsRatio = totalAfterMemberLevel > 0 ? payableAfterPoints / totalAfterMemberLevel : 0;

      const snapshot = preparedLineItems.map((i) => ({
        kind: i.kind,
        name: i.displayName,
        qty: i.qty,
        unit_price: i.unitPrice,
      }));

      const orderRows = (await this.postgresProvider.rawQuery(
        `
          INSERT INTO storefront_order (
            order_number, customer_account_id, buyer_name, buyer_email, buyer_whatsapp,
            total_amount, wallet_amount_used, gateway_amount_due, points_used, points_hold_snapshot,
            member_level_id, member_level_name, member_discount_amount,
            payment_method, payment_status, items_snapshot, paid_at
          )
          VALUES (
            :orderNumber, :customerId, :buyerName, :buyerEmail, :buyerWhatsapp,
            :totalAmount, :walletUsed, :gatewayDue, :pointsUsed, :pointsHoldSnapshot::jsonb,
            :memberLevelId, :memberLevelName, :memberDiscountAmount,
            :paymentMethod, :paymentStatus, :snapshot::jsonb, :paidAt
          )
          RETURNING id
        `,
        {
          replacements: {
            orderNumber,
            customerId,
            buyerName: resolvedName,
            buyerEmail: resolvedEmail,
            buyerWhatsapp: resolvedWa,
            totalAmount: totalAfterMemberLevel,
            walletUsed,
            gatewayDue,
            pointsUsed,
            pointsHoldSnapshot: JSON.stringify(pointsHoldSnapshot),
            memberLevelId: appliedMemberLevelId,
            memberLevelName: appliedMemberLevelName,
            memberDiscountAmount,
            paymentMethod: effectiveMethod,
            paymentStatus: isInstantPaid ? 'PAID' : 'PENDING',
            snapshot: JSON.stringify(snapshot),
            paidAt: isInstantPaid ? new Date() : null,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];
      storefrontOrderId = String(orderRows[0].id);

      const txn = await this.transactionRepository.create(
        {
          id: orderNumber,
          customer: resolvedName,
          platform: 'landing',
          total_price: payableAfterPoints,
          mdr_fee: 0,
          platform_fee: 0,
          net_profit: payableAfterPoints,
        },
        { transaction: tx },
      );

      await this.trafficService.attachSessionToOrderInTx(tx, tenantId, {
        trafficSessionId: dto.traffic_session_id,
        transactionId: txn.id,
        storefrontOrderId,
      });
      await this.affiliateService.attachReferralMetadataInTx(tx, tenantId, {
        referralCode: dto.referral_code,
        visitorId: dto.traffic_visitor_id,
        transactionId: txn.id,
        storefrontOrderId,
      });

      for (const item of preparedLineItems) {
        const itemIsEligible = !item.flashSaleItemId || allowStackFlash;
        if (item.kind === 'VARIANT' && item.variant) {
          for (let q = 0; q < item.qty; q++) {
            const txnItem = await this.transactionItemRepository.create(
              { name: item.displayName, transaction_id: txn.id },
              { transaction: tx },
            );
            const vcCode = `VC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
            const expiryHours = item.variant.voucher_expiry_hours ?? 24;
            const expiredAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
            const itemMemberDisc =
              itemIsEligible && memberDiscountAmount > 0 && levelEligibleSubtotal > 0
                ? Math.round((item.unitPrice / levelEligibleSubtotal) * memberDiscountAmount)
                : 0;
            const itemAfterMember = Math.max(0, item.unitPrice - itemMemberDisc);
            const itemAllocatedPrice =
              pointsUsed > 0 || itemMemberDisc > 0
                ? Math.round(itemAfterMember * pointsRatio)
                : item.unitPrice;

            await this.voucherRepository.create(
              {
                id: vcCode,
                buyer_name: resolvedName,
                buyer_email: resolvedEmail,
                buyer_whatsapp: resolvedWa,
                product_variant_id: item.variant.id,
                payment_id: orderNumber,
                transaction_id: txn.id,
                transaction_item_id: txnItem.id,
                payment_status: isInstantPaid ? 'PAID' : 'PENDING',
                status: isInstantPaid ? 'UNUSED' : 'PENDING',
                expired_at: expiredAt,
                allocated_price: itemAllocatedPrice,
                flash_sale_item_id: item.flashSaleItemId || null,
                customer_account_id: customerId,
                storefront_order_id: storefrontOrderId,
                payment_method: effectiveMethod,
                points_used: 0,
                points_hold_snapshot: [],
                member_level_id: itemIsEligible ? appliedMemberLevelId : null,
                member_level_name: itemIsEligible ? appliedMemberLevelName : null,
                member_discount_amount: itemMemberDisc,
              },
              { transaction: tx },
            );

            createdVoucherIds.push(vcCode);
            emailJobs.push({ voucherCode: vcCode, productName: item.displayName, expiredAt });
          }

          if (isInstantPaid && item.flashSaleItemId) {
            flashSaleIncrements.push({ flashSaleItemId: item.flashSaleItemId, qty: item.qty });
          }
        } else if (item.kind === 'BUNDLE' && item.bundle && item.bundleItems) {
          // Expand tiap item bundle menjadi voucher individual dengan proporsi harga bundle & 1 flash_sale_item_id per paket
          const expandedBundleVariants: ProductVariant[] = [];
          for (const bi of item.bundleItems) {
            const v = variantMap.get(String(bi.product_variant_id));
            if (!v) continue;
            for (let bq = 0; bq < Number(bi.quantity || 1); bq++) {
              expandedBundleVariants.push(v);
            }
          }
          const allocatedBundlePrices = allocateBundleVoucherPrices(
            expandedBundleVariants.map((v) => Number(v.price || 0)),
            item.unitPrice,
          );

          for (let q = 0; q < item.qty; q++) {
            for (let idx = 0; idx < expandedBundleVariants.length; idx++) {
              const v = expandedBundleVariants[idx];
              const lineName = `${(v as any).product?.name || 'Produk'} - ${v.name} (Bundle: ${item.bundle.name})`;
              const txnItem = await this.transactionItemRepository.create(
                { name: lineName, transaction_id: txn.id },
                { transaction: tx },
              );
              const vcCode = `VC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
              const expiryHours = v.voucher_expiry_hours ?? 24;
              const expiredAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
              const childBasePrice = allocatedBundlePrices[idx] ?? Number(v.price || 0);
              const itemMemberDisc =
                itemIsEligible && memberDiscountAmount > 0 && levelEligibleSubtotal > 0
                  ? Math.round((childBasePrice / levelEligibleSubtotal) * memberDiscountAmount)
                  : 0;
              const itemAfterMember = Math.max(0, childBasePrice - itemMemberDisc);
              const itemAllocatedPrice =
                pointsUsed > 0 || itemMemberDisc > 0
                  ? Math.round(itemAfterMember * pointsRatio)
                  : childBasePrice;

              await this.voucherRepository.create(
                {
                  id: vcCode,
                  buyer_name: resolvedName,
                  buyer_email: resolvedEmail,
                  buyer_whatsapp: resolvedWa,
                  product_variant_id: v.id,
                  payment_id: orderNumber,
                  transaction_id: txn.id,
                  transaction_item_id: txnItem.id,
                  payment_status: isInstantPaid ? 'PAID' : 'PENDING',
                  status: isInstantPaid ? 'UNUSED' : 'PENDING',
                  expired_at: expiredAt,
                  allocated_price: itemAllocatedPrice,
                  flash_sale_item_id: idx === 0 ? (item.flashSaleItemId || null) : null,
                  customer_account_id: customerId,
                  storefront_order_id: storefrontOrderId,
                  payment_method: effectiveMethod,
                  points_used: 0,
                  points_hold_snapshot: [],
                  member_level_id: itemIsEligible ? appliedMemberLevelId : null,
                  member_level_name: itemIsEligible ? appliedMemberLevelName : null,
                  member_discount_amount: itemMemberDisc,
                },
                { transaction: tx },
              );

              createdVoucherIds.push(vcCode);
              emailJobs.push({ voucherCode: vcCode, productName: lineName, expiredAt });
            }
          }
          if (isInstantPaid && item.flashSaleItemId) {
            flashSaleIncrements.push({ flashSaleItemId: item.flashSaleItemId, qty: item.qty });
          }
        }
      }

      if (isInstantPaid) {
        for (const inc of flashSaleIncrements) {
          for (let k = 0; k < inc.qty; k++) {
            await this.flashSaleService.incrementSoldCount(inc.flashSaleItemId, tx);
          }
        }
        await this.trafficService.markOrderConvertedInTx(tx, tenantId, {
          transactionId: orderNumber,
          storefrontOrderId,
          paidAmount: payableAfterPoints,
        });
        affiliateNotifyPayload = await this.affiliateService.processOrderCommissionInTx(
          tx,
          tenantId,
          {
            orderId: orderNumber,
            customerAccountId: customerId,
            buyerEmail: resolvedEmail,
            buyerWhatsapp: resolvedWa,
            cashPaidAmount: payableAfterPoints,
            referralCode: dto.referral_code,
            visitorId: dto.traffic_visitor_id,
          },
        );
      }

      // Hapus item keranjang yang baru di-checkout
      const selectedIds = selectedRows.map((r) => String(r.id));
      await this.postgresProvider.rawQuery(
        `DELETE FROM cart_item WHERE customer_account_id = :customerId AND id IN (:ids)`,
        { replacements: { customerId, ids: selectedIds }, transaction: tx },
      );

      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }

    if (gatewayDue > 0) {
      try {
        const tenantBaseUrl = await this.getTenantBaseUrl(tenantId);
        const callbackUrl = `${tenantBaseUrl}/success?order_id=${encodeURIComponent(orderNumber)}`;
        const dokuRes = await requestDokuCheckoutUrl(
          this.configService,
          {
            order: {
              invoice_number: orderNumber,
              amount: gatewayDue,
              currency: 'IDR',
              callback_url: callbackUrl,
              auto_redirect: true,
            },
            customer: {
              name: resolvedName,
              email: resolvedEmail,
            },
          },
          60,
        );

        const updTx = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(tenantId, updTx);
          await this.postgresProvider.rawQuery(
            `UPDATE storefront_order SET payment_url = :url, updated_at = NOW() WHERE id = :id`,
            { replacements: { url: dokuRes.payment_url, id: storefrontOrderId }, transaction: updTx },
          );
          await updTx.commit();
        } catch {
          await updTx.rollback();
        }

        return {
          order_id: orderNumber,
          is_cart_order: true,
          is_instant_paid: false,
          payment_url: dokuRes.payment_url,
          total_amount: totalAmount,
          member_level_name: appliedMemberLevelName,
          member_discount_amount: memberDiscountAmount,
          points_used: pointsUsed,
          wallet_amount_used: walletUsed,
          gateway_amount_due: gatewayDue,
          voucher_codes: createdVoucherIds,
        };
      } catch (dokuErr) {
        await this.failCartOrderAndRefundHold(tenantId, orderNumber);
        throw dokuErr;
      }
    }

    // Instant paid via WALLET: kirim WA + Email + CRM non-blocking
    if (affiliateNotifyPayload) {
      this.affiliateService.sendCommissionNotification(affiliateNotifyPayload).catch(() => {});
    }
    this.dispatchCartOrderNotifications(tenantId, {
      orderNumber,
      buyerName: resolvedName,
      buyerEmail: resolvedEmail,
      buyerWhatsapp: resolvedWa,
      totalAmount,
      siteName,
      vouchers: emailJobs,
    });

    return {
      order_id: orderNumber,
      is_cart_order: true,
      is_instant_paid: true,
      payment_url: null,
      total_amount: totalAmount,
      member_level_name: appliedMemberLevelName,
      member_discount_amount: memberDiscountAmount,
      points_used: pointsUsed,
      wallet_amount_used: walletUsed,
      gateway_amount_due: 0,
      voucher_codes: createdVoucherIds,
      voucher_code: createdVoucherIds[0] || null,
    };
  }

  async resolveCustomerForCheckoutInTx(
    tx: SequelizeTransaction,
    customerId: string,
    fallback: { name?: string; email?: string; whatsapp?: string },
  ): Promise<{ name: string; email: string; whatsapp: string; walletBalance: number }> {
    const custRows = (await this.postgresProvider.rawQuery(
      `SELECT id, full_name, email, whatsapp, status, synced_via_email, wallet_balance FROM customer_account WHERE id = :customerId FOR UPDATE`,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    const custRow = custRows?.[0];
    if (!custRow) {
      throw new NotFoundException('Akun pelanggan tidak ditemukan');
    }
    if (String(custRow.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') {
      throw new UnauthorizedException('Akun pelanggan sedang dinonaktifkan');
    }

    const email = String(custRow.email);
    const name =
      custRow.full_name && String(custRow.full_name).trim() !== '-'
        ? String(custRow.full_name).trim()
        : (fallback.name || '').trim() || email.split('@')[0] || 'Pelanggan';

    const providedWa = fallback.whatsapp?.trim()
      ? this.normalizeWhatsapp(fallback.whatsapp)
      : null;
    const profileWa = custRow.whatsapp ? String(custRow.whatsapp) : null;
    const whatsapp = profileWa || providedWa;
    if (!whatsapp) {
      throw new BadRequestException('Nomor WhatsApp wajib dilengkapi sekali sebelum checkout');
    }

    if (!profileWa && providedWa) {
      const waTaken = (await this.postgresProvider.rawQuery(
        `SELECT id FROM customer_account WHERE whatsapp = :wa AND id <> :customerId LIMIT 1`,
        { replacements: { wa: providedWa, customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (waTaken?.[0]) {
        throw new BadRequestException('Nomor WhatsApp ini sudah ditautkan ke akun Google lain');
      }
      const syncedFromCheckout = custRow.synced_via_email
        ? 0
        : await this.syncGuestVouchersByPhone(tx, customerId, providedWa);
      await this.postgresProvider.rawQuery(
        `UPDATE customer_account SET whatsapp = :wa, whatsapp_locked = :locked, updated_at = NOW() WHERE id = :customerId`,
        { replacements: { wa: providedWa, locked: syncedFromCheckout > 0, customerId }, transaction: tx },
      );
    }

    return {
      name,
      email,
      whatsapp,
      walletBalance: Number(custRow.wallet_balance || 0),
    };
  }

  private async refundAndClosePendingCartOrderInTx(
    tx: SequelizeTransaction,
    order: any,
    nextPaymentStatus: 'FAILED' | 'EXPIRED',
    reasonLabel: string,
  ): Promise<void> {
    await this.postgresProvider.rawQuery(
      `UPDATE storefront_order SET payment_status = :status, updated_at = NOW() WHERE id = :id`,
      { replacements: { id: order.id, status: nextPaymentStatus }, transaction: tx },
    );
    await this.voucherRepository.update(
      { payment_status: 'FAILED', status: 'EXPIRED' },
      { where: { storefront_order_id: order.id }, transaction: tx },
    );

    if (Number(order.wallet_amount_used || 0) > 0 && order.customer_account_id) {
      await this.creditWalletInTx(tx, {
        customerId: order.customer_account_id,
        amount: Number(order.wallet_amount_used),
        type: 'REVERSAL',
        referenceType: 'STOREFRONT_ORDER',
        referenceId: order.order_number,
        idempotencyKey: `cart:${order.order_number}:reversal`,
        description: `${reasonLabel} (${order.order_number})`,
      });
    }

    if (Number(order.points_used || 0) > 0 && order.customer_account_id) {
      await this.refundPointsHoldInTx(tx, {
        customerId: order.customer_account_id,
        holdSnapshot: order.points_hold_snapshot,
        referenceType: 'STOREFRONT_ORDER',
        referenceId: order.order_number,
        idempotencyPrefix: `cart:${order.order_number}:pts-refund`,
        description: `Pengembalian Poin ${reasonLabel} (${order.order_number})`,
      });
    }
  }

  async expireStalePendingCartOrders(
    tenantId: string,
    tx: SequelizeTransaction,
    customerId?: string,
  ): Promise<number> {
    await this.ensureStorefrontSchema(tenantId, tx);
    await this.expirePointLotsInTx(tx, customerId);
    const customerFilter = customerId ? 'AND customer_account_id = :customerId' : '';
    const staleOrders = (await this.postgresProvider.rawQuery(
      `
        SELECT * FROM storefront_order
        WHERE payment_status = 'PENDING'
          AND created_at <= NOW() - INTERVAL '65 minutes'
          ${customerFilter}
        FOR UPDATE SKIP LOCKED
      `,
      {
        replacements: { ...(customerId ? { customerId } : {}) },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    for (const order of staleOrders) {
      await this.refundAndClosePendingCartOrderInTx(
        tx,
        order,
        'EXPIRED',
        'Pengembalian Saldo Split Payment Kadaluarsa',
      );
    }

    // Release expired pending bundle orders (created_at > 65m ago) before single vouchers
    const staleBundles = (await this.postgresProvider.rawQuery(
      `
        SELECT id, payment_id
        FROM bundle_order
        WHERE payment_status = 'PENDING'
          AND created_at <= NOW() - INTERVAL '65 minutes'
        FOR UPDATE SKIP LOCKED
      `,
      { type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as Array<{ id: string; payment_id: string }>;

    for (const sb of staleBundles) {
      await this.postgresProvider.rawQuery(
        `UPDATE bundle_order SET payment_status = 'FAILED', status = 'EXPIRED', updated_at = NOW() WHERE id = :id`,
        { replacements: { id: sb.id }, transaction: tx },
      );
      const bundleChildFilter = customerId ? 'AND customer_account_id = :customerId' : '';
      const childVouchers = (await this.postgresProvider.rawQuery(
        `
          SELECT id, payment_id, customer_account_id, points_used, points_hold_snapshot
          FROM voucher
          WHERE bundle_order_id = :bundleOrderId
            ${bundleChildFilter}
          FOR UPDATE
        `,
        {
          replacements: { bundleOrderId: sb.id, ...(customerId ? { customerId } : {}) },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await this.voucherRepository.update(
        { payment_status: 'FAILED', status: 'EXPIRED' },
        { where: { bundle_order_id: sb.id }, transaction: tx },
      );

      for (const cv of childVouchers) {
        if (cv.customer_account_id && Number(cv.points_used || 0) > 0) {
          await this.refundPointsHoldInTx(tx, {
            customerId: String(cv.customer_account_id),
            holdSnapshot: cv.points_hold_snapshot,
            referenceType: 'ORDER',
            referenceId: String(cv.payment_id || sb.payment_id || sb.id),
            idempotencyPrefix: `order:${cv.payment_id || sb.payment_id || sb.id}:pts-refund`,
            description: `Pengembalian Poin Bundle Kadaluarsa (${sb.payment_id || sb.id})`,
          });
        }
      }

      const reservedBundlePromos = (await this.postgresProvider.rawQuery(
        `SELECT id, promo_code_id, amount_used FROM promo_balance_usage WHERE voucher_id = :bundleOrderId AND status = 'RESERVED' FOR UPDATE`,
        { replacements: { bundleOrderId: sb.id }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      for (const usage of reservedBundlePromos) {
        const refundAmount = Number(usage.amount_used || 0);
        if (refundAmount > 0) {
          await this.postgresProvider.rawQuery(
            `UPDATE promo_code SET remaining_balance = COALESCE(remaining_balance, 0) + :refundAmount, updated_at = NOW() WHERE id = :promoId`,
            { replacements: { refundAmount, promoId: usage.promo_code_id }, transaction: tx },
          );
        }
        await this.postgresProvider.rawQuery(
          `UPDATE promo_balance_usage SET status = 'RELEASED', updated_at = NOW() WHERE id = :usageId`,
          { replacements: { usageId: usage.id }, transaction: tx },
        );
      }
    }

    // Release points hold on expired single-item DOKU orders (created_at > 65m ago)
    const staleSingleVouchers = (await this.postgresProvider.rawQuery(
      `
        SELECT id, payment_id, customer_account_id, points_used, points_hold_snapshot
        FROM voucher
        WHERE storefront_order_id IS NULL
          AND bundle_order_id IS NULL
          AND payment_status = 'PENDING'
          AND points_used > 0
          AND created_at <= NOW() - INTERVAL '65 minutes'
          ${customerFilter}
        FOR UPDATE SKIP LOCKED
      `,
      {
        replacements: { ...(customerId ? { customerId } : {}) },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    for (const sv of staleSingleVouchers) {
      await this.voucherRepository.update(
        { payment_status: 'FAILED', status: 'EXPIRED' },
        { where: { id: sv.id }, transaction: tx },
      );
      if (sv.customer_account_id && Number(sv.points_used || 0) > 0) {
        await this.refundPointsHoldInTx(tx, {
          customerId: String(sv.customer_account_id),
          holdSnapshot: sv.points_hold_snapshot,
          referenceType: 'ORDER',
          referenceId: String(sv.payment_id || sv.id),
          idempotencyPrefix: `order:${sv.payment_id || sv.id}:pts-refund`,
          description: `Pengembalian Poin Checkout Kadaluarsa (${sv.payment_id || sv.id})`,
        });
      }
      const reservedPromoUsages = (await this.postgresProvider.rawQuery(
        `SELECT id, promo_code_id, amount_used FROM promo_balance_usage WHERE voucher_id = :voucherId AND status = 'RESERVED' FOR UPDATE`,
        { replacements: { voucherId: sv.id }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      for (const usage of reservedPromoUsages) {
        const refundAmount = Number(usage.amount_used || 0);
        if (refundAmount > 0) {
          await this.postgresProvider.rawQuery(
            `UPDATE promo_code SET remaining_balance = COALESCE(remaining_balance, 0) + :refundAmount, updated_at = NOW() WHERE id = :promoId`,
            { replacements: { refundAmount, promoId: usage.promo_code_id }, transaction: tx },
          );
        }
        await this.postgresProvider.rawQuery(
          `UPDATE promo_balance_usage SET status = 'RELEASED', updated_at = NOW() WHERE id = :usageId`,
          { replacements: { usageId: usage.id }, transaction: tx },
        );
      }
    }

    await this.postgresProvider.rawQuery(
      `
        UPDATE wallet_topup
        SET status = 'EXPIRED', updated_at = NOW()
        WHERE status = 'PENDING'
          AND expired_at IS NOT NULL
          AND expired_at <= NOW() - INTERVAL '5 minutes'
          ${customerFilter}
      `,
      {
        replacements: { ...(customerId ? { customerId } : {}) },
        transaction: tx,
      },
    );

    return staleOrders.length;
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleExpiredStorefrontOrdersCron() {
    let tenants: Array<{ id: string }> = [];
    const masterTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', masterTx);
      tenants = (await this.postgresProvider.rawQuery(
        `SELECT id FROM master.tenant WHERE is_active = TRUE`,
        { type: QueryTypes.SELECT, transaction: masterTx },
      )) as unknown as Array<{ id: string }>;
      await masterTx.commit();
    } catch {
      await masterTx.rollback();
      return;
    }

    for (const tenant of tenants) {
      if (!tenant?.id || !/^[a-z0-9_]+$/i.test(tenant.id)) continue;
      const tx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenant.id, tx);
        const released = await this.expireStalePendingCartOrders(tenant.id, tx);
        await tx.commit();
        if (released > 0) {
          this.logger.log(
            `[StorefrontCron] Released ${released} expired pending split cart order(s) for tenant ${tenant.id}`,
          );
        }
      } catch {
        await tx.rollback();
      }
    }
  }

  async cancelPendingCartOrder(tenantId: string, customerId: string, orderNumber: string) {
    const cleanOrderNo = String(orderNumber || '').trim().toUpperCase();
    if (!cleanOrderNo.startsWith('CART-')) {
      throw new BadRequestException('Nomor pesanan keranjang tidak valid');
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT * FROM storefront_order
          WHERE UPPER(order_number) = :orderNumber AND customer_account_id = :customerId
          LIMIT 1
          FOR UPDATE
        `,
        { replacements: { orderNumber: cleanOrderNo, customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const order = rows?.[0];
      if (!order) {
        throw new NotFoundException('Pesanan keranjang tidak ditemukan');
      }
      if (order.payment_status !== 'PENDING') {
        throw new BadRequestException('Hanya pesanan berstatus PENDING yang dapat dibatalkan');
      }

      await this.refundAndClosePendingCartOrderInTx(
        tx,
        order,
        'FAILED',
        'Pembatalan Split Payment oleh Pembeli',
      );
      await tx.commit();

      const refundedAmount = Number(order.wallet_amount_used || 0);
      return {
        ok: true,
        order_number: order.order_number,
        refunded_wallet_amount: refundedAmount,
        message:
          refundedAmount > 0
            ? `Pesanan dibatalkan dan saldo Rp ${refundedAmount.toLocaleString('id-ID')} dikembalikan ke dompet.`
            : 'Pesanan keranjang berhasil dibatalkan.',
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  private async failCartOrderAndRefundHold(tenantId: string, orderNumber: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM storefront_order WHERE order_number = :orderNumber FOR UPDATE`,
        { replacements: { orderNumber }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const order = rows?.[0];
      if (!order || order.payment_status === 'PAID') {
        await tx.commit();
        return;
      }

      await this.refundAndClosePendingCartOrderInTx(
        tx,
        order,
        'FAILED',
        'Pengembalian Saldo Split Payment',
      );

      await tx.commit();
    } catch {
      await tx.rollback();
    }
  }

  async processCartOrderNotify(
    tenantId: string,
    orderId: string,
    transactionStatus: string,
    tx: SequelizeTransaction,
  ): Promise<{ handled: boolean; paidNotifyPayload?: any; affiliateNotifyPayload?: AffiliateNotifyPayload | null }> {
    await this.ensureStorefrontSchema(tenantId, tx);
    const rows = (await this.postgresProvider.rawQuery(
      `SELECT * FROM storefront_order WHERE order_number = :orderId FOR UPDATE`,
      { replacements: { orderId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    const order = rows?.[0];
    if (!order) return { handled: false };

    const isPaid = transactionStatus === 'SUCCESS';
    const isFailed = transactionStatus === 'FAILED' || transactionStatus === 'EXPIRED';

    if (isPaid && order.payment_status !== 'PAID') {
      await this.postgresProvider.rawQuery(
        `UPDATE storefront_order SET payment_status = 'PAID', paid_at = NOW(), updated_at = NOW() WHERE id = :id`,
        { replacements: { id: order.id }, transaction: tx },
      );
      const vouchers = await this.voucherRepository.findAll({
        where: { storefront_order_id: order.id },
        include: [{ model: ProductVariant, as: 'product_variant', include: [{ model: Product, as: 'product' }] }],
        transaction: tx,
      });

      await this.voucherRepository.update(
        { payment_status: 'PAID', status: 'UNUSED' },
        { where: { storefront_order_id: order.id }, transaction: tx },
      );

      for (const v of vouchers) {
        if (v.flash_sale_item_id) {
          await this.flashSaleService.incrementSoldCount(v.flash_sale_item_id, tx);
        }
      }

      const paidCartAmount =
        Number(order.wallet_amount_used || 0) + Number(order.gateway_amount_due || 0);
      await this.trafficService.markOrderConvertedInTx(tx, tenantId, {
        transactionId: order.order_number,
        storefrontOrderId: String(order.id),
        paidAmount: paidCartAmount > 0 ? paidCartAmount : Number(order.total_amount || 0),
      });
      const affiliateNotifyPayload = await this.affiliateService.processOrderCommissionInTx(
        tx,
        tenantId,
        {
          orderId: order.order_number,
          customerAccountId: order.customer_account_id ? String(order.customer_account_id) : null,
          buyerEmail: order.buyer_email,
          buyerWhatsapp: order.buyer_whatsapp,
          cashPaidAmount: paidCartAmount > 0 ? paidCartAmount : Number(order.total_amount || 0),
          referralCode: order.referral_code || null,
          visitorId: order.visitor_id || null,
        },
      );

      const siteName = await this.getSiteName(tenantId, tx);
      return {
        handled: true,
        affiliateNotifyPayload,
        paidNotifyPayload: {
          orderNumber: order.order_number,
          buyerName: order.buyer_name,
          buyerEmail: order.buyer_email,
          buyerWhatsapp: order.buyer_whatsapp,
          totalAmount: Number(order.total_amount || 0),
          siteName,
          vouchers: vouchers.map((v) => ({
            voucherCode: v.id,
            productName: `${(v.product_variant as any)?.product?.name || 'Produk'} - ${v.product_variant?.name || ''}`,
            expiredAt: v.expired_at,
          })),
        },
      };
    }

    if (isFailed && order.payment_status !== 'PAID') {
      await this.refundAndClosePendingCartOrderInTx(
        tx,
        order,
        'FAILED',
        'Pengembalian Saldo Split Payment',
      );
    }

    return { handled: true };
  }

  async getCartOrderStatus(tenantId: string, orderNumber: string, tx: SequelizeTransaction) {
    await this.ensureStorefrontSchema(tenantId, tx);
    const rows = (await this.postgresProvider.rawQuery(
      `SELECT id, order_number, payment_status, total_amount, items_snapshot FROM storefront_order WHERE order_number = :orderNumber LIMIT 1`,
      { replacements: { orderNumber }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];
    if (!rows?.[0]) return null;

    const vouchers = await this.voucherRepository.findAll({
      where: { storefront_order_id: rows[0].id },
      attributes: ['id', 'status', 'payment_status', 'expired_at'],
      transaction: tx,
    });

    return {
      order_id: rows[0].order_number,
      payment_status: rows[0].payment_status,
      voucher_code: rows[0].payment_status === 'PAID' ? vouchers[0]?.id || null : null,
      voucher_codes: rows[0].payment_status === 'PAID' ? vouchers.map((v) => v.id) : [],
      is_cart_order: true,
    };
  }

  async getCartOrderByOrderNumberOrVoucher(tenantId: string, code: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM storefront_order WHERE order_number = :code LIMIT 1`,
        { replacements: { code }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (!rows?.[0]) {
        await tx.commit();
        return null;
      }

      const vouchers = await this.voucherRepository.findAll({
        where: { storefront_order_id: rows[0].id },
        include: [{ model: ProductVariant, as: 'product_variant', include: [{ model: Product, as: 'product' }] }],
        transaction: tx,
      });
      await tx.commit();

      return {
        is_cart_order: true,
        order: {
          order_number: rows[0].order_number,
          total_amount: Number(rows[0].total_amount || 0),
          wallet_amount_used: Number(rows[0].wallet_amount_used || 0),
          payment_method: rows[0].payment_method,
          payment_status: rows[0].payment_status,
          paid_at: rows[0].paid_at,
        },
        items: vouchers.map((v) => ({
          id: v.id,
          status: v.status,
          payment_status: v.payment_status,
          expired_at: v.expired_at,
          product_name: (v.product_variant as any)?.product?.name || 'Produk',
          variant_name: v.product_variant?.name || '-',
        })),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  dispatchCartOrderNotifications(
    tenantId: string,
    payload: {
      orderNumber: string;
      buyerName: string;
      buyerEmail: string;
      buyerWhatsapp: string;
      totalAmount: number;
      siteName: string;
      vouchers: Array<{ voucherCode: string; productName: string; expiredAt: Date }>;
    },
  ) {
    if (payload.buyerWhatsapp) {
      this.crmSyncService
        .handleOrderEvent(tenantId, {
          buyerWhatsapp: payload.buyerWhatsapp,
          transactionId: payload.orderNumber,
          totalPrice: payload.totalAmount,
          isPaid: true,
        })
        .catch(() => {});

      for (const v of payload.vouchers.slice(0, 5)) {
        this.whatsappService
          .sendVoucherCode({
            buyerPhone: payload.buyerWhatsapp,
            buyerName: payload.buyerName,
            voucherCode: v.voucherCode,
            productName: v.productName,
            expiredAt: v.expiredAt,
            tenantId,
          })
          .catch((err) =>
            this.logger.error(`[WA] Gagal kirim voucher cart ${v.voucherCode}:`, err),
          );
      }
    }

    if (payload.vouchers.length > 0 && payload.buyerEmail) {
      this.sendCartConfirmationEmail(tenantId, payload).catch((err) =>
        this.logger.error(`[CartEmail] Gagal kirim email order ${payload.orderNumber}: ${err.message}`),
      );
    }
  }

  private async sendCartConfirmationEmail(
    tenantId: string,
    payload: {
      orderNumber: string;
      buyerName: string;
      buyerEmail: string;
      siteName: string;
      vouchers: Array<{ voucherCode: string; productName: string; expiredAt: Date }>;
    },
  ) {
    const baseUrl = await this.getTenantBaseUrl(tenantId);

    const rowsHtml = payload.vouchers
      .map(
        (v) => `
          <tr>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;">${v.productName}</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-weight:bold;">${v.voucherCode}</td>
            <td style="padding:10px;border-bottom:1px solid #e2e8f0;">
              <a href="${baseUrl}/redeem?code=${encodeURIComponent(v.voucherCode)}" style="color:#f97316;font-weight:bold;">Redeem</a>
            </td>
          </tr>
        `,
      )
      .join('');

    await this.mailService.sendMail({
      fromName: payload.siteName,
      to: payload.buyerEmail,
      toName: payload.buyerName,
      subject: `${payload.vouchers.length} Voucher Pesanan ${payload.orderNumber} Siap Digunakan`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;padding:24px;">
          <h2 style="margin-top:0;">Pesanan Anda Berhasil Diterbitkan!</h2>
          <p>Halo <strong>${payload.buyerName}</strong>, berikut daftar kode voucher untuk pesanan <strong>${payload.orderNumber}</strong>:</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            <thead>
              <tr style="background:#f8fafc;text-align:left;">
                <th style="padding:10px;">Produk</th>
                <th style="padding:10px;">Kode Voucher</th>
                <th style="padding:10px;">Aksi</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <p><a href="${baseUrl}/account" style="color:#f97316;font-weight:bold;">Buka Akun Saya untuk melihat riwayat lengkap</a></p>
        </div>
      `,
    });
  }

  // ─── VERIFIED REVIEWS ───────────────────────────────────────────────────────

  async getProductRatingSummaryMap(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<Map<string, { avg_rating: number; review_count: number }>> {
    const map = new Map<string, { avg_rating: number; review_count: number }>();
    try {
      await this.ensureStorefrontSchema(tenantId, tx);
      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            product_id,
            ROUND(AVG(rating)::numeric, 1) AS avg_rating,
            COUNT(*)::int AS review_count
          FROM "${tenantId}"."product_review"
          WHERE is_hidden = FALSE
          GROUP BY product_id
        `,
        { type: QueryTypes.SELECT, ...(tx ? { transaction: tx } : {}) },
      )) as unknown as any[];

      for (const r of rows) {
        map.set(String(r.product_id), {
          avg_rating: Number(r.avg_rating || 0),
          review_count: Number(r.review_count || 0),
        });
      }
    } catch {
      // Non-fatal
    }
    return map;
  }

  async getProductReviews(
    tenantId: string,
    productId: string,
    ratingFilter?: number,
    limit = 50,
    offset = 0,
  ) {
    const safeLimit = Math.min(50, Math.max(1, Math.round(Number(limit) || 6)));
    const safeOffset = Math.max(0, Math.round(Number(offset) || 0));
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const summaryRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COALESCE(ROUND(AVG(rating)::numeric, 1), 0) AS avg_rating,
            COUNT(*)::int AS total_reviews,
            COUNT(*) FILTER (WHERE rating = 5)::int AS star_5,
            COUNT(*) FILTER (WHERE rating = 4)::int AS star_4,
            COUNT(*) FILTER (WHERE rating = 3)::int AS star_3,
            COUNT(*) FILTER (WHERE rating = 2)::int AS star_2,
            COUNT(*) FILTER (WHERE rating = 1)::int AS star_1
          FROM product_review
          WHERE product_id = :productId AND is_hidden = FALSE
        `,
        { replacements: { productId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const hasRatingFilter = Boolean(ratingFilter && ratingFilter >= 1 && ratingFilter <= 5);
      const ratingClause = hasRatingFilter ? `AND pr.rating = :ratingFilter` : '';

      const reviewRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            pr.id,
            pr.rating,
            pr.comment,
            pr.quick_tags,
            pr.is_anonymous,
            pr.admin_reply,
            pr.replied_at,
            pr.created_at,
            ca.full_name,
            ca.avatar_url,
            pv.name AS variant_name
          FROM product_review pr
          JOIN customer_account ca ON ca.id = pr.customer_account_id
          LEFT JOIN product_variant pv ON pv.id = pr.product_variant_id
          WHERE pr.product_id = :productId AND pr.is_hidden = FALSE ${ratingClause}
          ORDER BY pr.created_at DESC
          LIMIT :limit OFFSET :offset
        `,
        {
          replacements: {
            productId,
            limit: safeLimit,
            offset: safeOffset,
            ...(hasRatingFilter ? { ratingFilter } : {}),
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      const s = summaryRows?.[0] || {};
      const breakdown: Record<number, number> = {
        5: Number(s.star_5 || 0),
        4: Number(s.star_4 || 0),
        3: Number(s.star_3 || 0),
        2: Number(s.star_2 || 0),
        1: Number(s.star_1 || 0),
      };
      const filteredTotal = hasRatingFilter
        ? Number(breakdown[ratingFilter as number] || 0)
        : Number(s.total_reviews || 0);

      return {
        summary: {
          avg_rating: Number(s.avg_rating || 0),
          total_reviews: Number(s.total_reviews || 0),
          breakdown,
        },
        pagination: {
          total: filteredTotal,
          limit: safeLimit,
          offset: safeOffset,
        },
        reviews: reviewRows.map((r) => ({
          id: r.id,
          rating: Number(r.rating),
          comment: r.comment || '',
          quick_tags: Array.isArray(r.quick_tags) ? r.quick_tags : [],
          author_name: r.is_anonymous ? this.maskDisplayName(r.full_name) : r.full_name,
          avatar_url: r.is_anonymous ? null : r.avatar_url || null,
          variant_name: r.variant_name || null,
          admin_reply: r.admin_reply || null,
          replied_at: r.replied_at || null,
          created_at: r.created_at,
        })),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async getRecentPublicTestimonials(tenantId: string, limit = 6) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            pr.id,
            pr.rating,
            pr.comment,
            pr.is_anonymous,
            ca.full_name,
            ca.avatar_url,
            p.name AS product_name,
            pv.name AS variant_name
          FROM product_review pr
          JOIN customer_account ca ON ca.id = pr.customer_account_id
          LEFT JOIN product p ON p.id = pr.product_id
          LEFT JOIN product_variant pv ON pv.id = pr.product_variant_id
          WHERE pr.is_hidden = FALSE
            AND pr.rating >= 4
            AND NULLIF(TRIM(COALESCE(pr.comment, '')), '') IS NOT NULL
          ORDER BY pr.rating DESC, pr.created_at DESC
          LIMIT :limit
        `,
        { replacements: { limit }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();
      return rows.map((r) => {
        const displayName = r.is_anonymous ? this.maskDisplayName(r.full_name) : r.full_name;
        return {
          name: displayName,
          role: r.product_name ? `Pembeli ${r.product_name}` : 'Pembeli Terverifikasi',
          content: r.comment,
          avatar: (displayName[0] || 'P').toUpperCase(),
          avatar_url: r.is_anonymous ? null : r.avatar_url || null,
          rating: Number(r.rating),
        };
      });
    } catch {
      await tx.rollback();
      return [];
    }
  }

  private async tryGrantReviewRewardInTx(
    tx: SequelizeTransaction,
    params: {
      tenantId: string;
      customerId: string;
      voucher: any;
      reviewRow: any;
      comment?: string | null;
      config: ReviewRewardConfig;
      rewardOption?: RewardDurationOption;
    },
  ): Promise<{
    rewardGranted: number;
    rewardNote: string | null;
    rewardDurationChoice: RewardDurationOption | null;
    rewardExpiresAt: string | null;
  }> {
    const { customerId, voucher, reviewRow, comment, config } = params;
    const rewardOption = normalizeRewardOption(params.rewardOption);
    if (reviewRow?.reward_granted_at) {
      return {
        rewardGranted: 0,
        rewardNote: null,
        rewardDurationChoice: reviewRow.reward_duration_choice || null,
        rewardExpiresAt: reviewRow.reward_expires_at ? new Date(reviewRow.reward_expires_at).toISOString() : null,
      };
    }

    const paidAmount = Number(
      voucher.allocated_price ??
        Math.max(
          0,
          Number(voucher.variant_price || 0) -
            Number(voucher.discount_amount || 0) -
            Number(voucher.member_discount_amount || 0),
        ),
    );

    const statsRows = (await this.postgresProvider.rawQuery(
      `
        SELECT
          COUNT(*) FILTER (WHERE reward_granted_at IS NOT NULL)::int AS total_rewarded,
          COUNT(*) FILTER (WHERE reward_granted_at >= DATE_TRUNC('day', NOW()))::int AS today_rewarded
        FROM product_review
        WHERE customer_account_id = :customerId
      `,
      { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    const isFirstRewardedReview = Number(statsRows?.[0]?.total_rewarded || 0) === 0;
    const todayGrantedCount = Number(rewardStatsRowsOrZero(statsRows));

    function rewardStatsRowsOrZero(r: any[]) {
      return r?.[0]?.today_rewarded || 0;
    }

    const evalResult = this.evaluateVoucherRewardEligibility({
      config,
      paidAmount,
      paymentStatus: voucher.payment_status,
      voucherStatus: voucher.status,
      voucherCreatedAt: voucher.created_at,
      rewardGrantedAt: reviewRow?.reward_granted_at,
      isFirstRewardedReview,
      todayGrantedCount,
    });

    const chosenCalc = calculateReviewRewardAmount(paidAmount, config, isFirstRewardedReview, rewardOption);

    if (!evalResult.eligible || chosenCalc.totalReward <= 0) {
      if (evalResult.reason === 'REDEEM_REQUIRED') {
        return {
          rewardGranted: 0,
          rewardNote: 'Redeem voucher terlebih dahulu untuk mengklaim bonus Poin.',
          rewardDurationChoice: null,
          rewardExpiresAt: null,
        };
      }
      if (evalResult.reason === 'DAILY_LIMIT') {
        return {
          rewardGranted: 0,
          rewardNote: `Batas harian (${config.daily_reward_limit}x bonus/hari) sudah tercapai. Ulasan tetap tersimpan.`,
          rewardDurationChoice: null,
          rewardExpiresAt: null,
        };
      }
      return { rewardGranted: 0, rewardNote: null, rewardDurationChoice: null, rewardExpiresAt: null };
    }

    const cleanCommentLen = this.getCleanCommentCharLength(comment);
    if (cleanCommentLen < config.min_comment_length) {
      return {
        rewardGranted: 0,
        rewardNote: `Tambahkan komentar minimal ${config.min_comment_length} karakter untuk mengklaim bonus Poin +${chosenCalc.totalReward.toLocaleString('id-ID')} Poin.`,
        rewardDurationChoice: null,
        rewardExpiresAt: null,
      };
    }

    const durationText =
      rewardOption === '3D' ? 'berlaku 3 hari (3x)' : rewardOption === '7D' ? 'berlaku 7 hari (2x)' : 'Lifetime (1x)';

    const mainLot = await this.creditPointLotInTx(tx, {
      customerId,
      sourceType: 'REVIEW_REWARD',
      sourceReferenceId: String(voucher.id),
      multiplierChoice: rewardOption,
      amount: chosenCalc.baseReward,
      durationDays: chosenCalc.durationDays,
      ledgerType: 'EARN_REVIEW',
      referenceType: 'PRODUCT_REVIEW',
      referenceId: String(voucher.id),
      idempotencyKey: `review-reward-pts:${voucher.id}`,
      description: `Apresiasi Poin Ulasan (${voucher.id}) · ${durationText}`,
    });

    let firstBonusGranted = 0;
    if (chosenCalc.firstReviewBonus > 0) {
      const firstLot = await this.creditPointLotInTx(tx, {
        customerId,
        sourceType: 'FIRST_REVIEW_BONUS',
        sourceReferenceId: customerId,
        multiplierChoice: 'LIFETIME',
        amount: chosenCalc.firstReviewBonus,
        durationDays: null,
        ledgerType: 'EARN_FIRST_BONUS',
        referenceType: 'PRODUCT_REVIEW',
        referenceId: String(voucher.id),
        idempotencyKey: `first-review-bonus-pts:${customerId}`,
        description: `Ekstra Poin Ulasan Pertama · Lifetime (${voucher.id})`,
      });
      if (!firstLot.skipped) {
        firstBonusGranted = chosenCalc.firstReviewBonus;
      }
    }

    const totalGranted = (!mainLot.skipped ? chosenCalc.baseReward : 0) + firstBonusGranted;
    if (totalGranted > 0) {
      await this.postgresProvider.rawQuery(
        `
          UPDATE product_review
          SET reward_amount = :amount,
              reward_granted_at = NOW(),
              reward_duration_choice = :rewardOption,
              reward_expires_at = :expiresAt
          WHERE id = :reviewId
        `,
        {
          replacements: {
            amount: totalGranted,
            rewardOption,
            expiresAt: mainLot.expiresAt ? new Date(mainLot.expiresAt) : null,
            reviewId: reviewRow.id,
          },
          transaction: tx,
        },
      );
      return {
        rewardGranted: totalGranted,
        rewardDurationChoice: rewardOption,
        rewardExpiresAt: mainLot.expiresAt,
        rewardNote:
          firstBonusGranted > 0
            ? `+${totalGranted.toLocaleString('id-ID')} Poin masuk (${chosenCalc.baseReward.toLocaleString('id-ID')} ${durationText} + ${firstBonusGranted.toLocaleString('id-ID')} Poin Ekstra Pertama Lifetime)!`
            : `+${totalGranted.toLocaleString('id-ID')} Poin (${durationText}) berhasil masuk ke akun Anda!`,
      };
    }

    return { rewardGranted: 0, rewardNote: null, rewardDurationChoice: null, rewardExpiresAt: null };
  }

  async createReview(tenantId: string, customerId: string, dto: CreateProductReviewDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);
      const baseRewardConfig = await this.getReviewRewardConfig(tenantId, tx);
      const memberLevelForReward = await this.memberLevelService.resolveCustomerMemberLevelInTx(tx, tenantId, customerId);
      const reviewBonusPct = Math.max(0, Number(memberLevelForReward.current_level?.review_bonus_percent || 0));
      const rewardConfig: ReviewRewardConfig =
        reviewBonusPct > 0
          ? {
              ...baseRewardConfig,
              multiplier: Number(baseRewardConfig.multiplier || 1) * (1 + reviewBonusPct / 100),
            }
          : baseRewardConfig;

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            v.id,
            v.customer_account_id,
            v.payment_status,
            v.status,
            v.allocated_price,
            v.discount_amount,
            v.member_discount_amount,
            v.created_at,
            v.product_variant_id,
            pv.product_id,
            pv.price AS variant_price
          FROM voucher v
          JOIN product_variant pv ON pv.id = v.product_variant_id
          WHERE v.id = :voucherId
          LIMIT 1
          FOR UPDATE
        `,
        { replacements: { voucherId: dto.voucher_id }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const v = rows?.[0];
      if (!v) {
        throw new NotFoundException('Pembelian / voucher tidak ditemukan');
      }
      if (String(v.customer_account_id || '') !== customerId) {
        throw new UnauthorizedException('Anda hanya dapat mengulas pembelian dari akun Google Anda sendiri');
      }
      if (v.payment_status !== 'PAID') {
        throw new BadRequestException('Hanya pesanan yang sudah dibayar lunas yang dapat diulas');
      }

      const tags = Array.isArray(dto.quick_tags)
        ? dto.quick_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
        : [];
      const cleanComment = dto.comment?.trim() || null;

      const existingReviewRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM product_review WHERE voucher_id = :voucherId LIMIT 1 FOR UPDATE`,
        { replacements: { voucherId: dto.voucher_id }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      let savedReview: any;
      const isUpdated = Boolean(existingReviewRows?.[0]);

      if (isUpdated) {
        const updated = (await this.postgresProvider.rawQuery(
          `
            UPDATE product_review
            SET rating = :rating,
                comment = :comment,
                quick_tags = :tags::jsonb,
                is_anonymous = :isAnon,
                updated_at = NOW()
            WHERE id = :reviewId AND customer_account_id = :customerId
            RETURNING *
          `,
          {
            replacements: {
              reviewId: existingReviewRows[0].id,
              customerId,
              rating: dto.rating,
              comment: cleanComment,
              tags: JSON.stringify(tags),
              isAnon: Boolean(dto.is_anonymous),
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        savedReview = updated[0];
      } else {
        const inserted = (await this.postgresProvider.rawQuery(
          `
            INSERT INTO product_review (
              product_id, product_variant_id, customer_account_id, voucher_id,
              rating, comment, quick_tags, is_anonymous
            )
            VALUES (:productId, :variantId, :customerId, :voucherId, :rating, :comment, :tags::jsonb, :isAnon)
            RETURNING *
          `,
          {
            replacements: {
              productId: v.product_id,
              variantId: v.product_variant_id,
              customerId,
              voucherId: v.id,
              rating: dto.rating,
              comment: cleanComment,
              tags: JSON.stringify(tags),
              isAnon: Boolean(dto.is_anonymous),
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        savedReview = inserted[0];
      }

      const {
        rewardGranted,
        rewardNote,
        rewardDurationChoice,
        rewardExpiresAt,
      } = await this.tryGrantReviewRewardInTx(tx, {
        tenantId,
        customerId,
        voucher: v,
        reviewRow: savedReview,
        comment: cleanComment,
        config: rewardConfig,
        rewardOption: normalizeRewardOption(dto.reward_option),
      });

      await tx.commit();
      return {
        message:
          rewardGranted > 0
            ? `Ulasan terbit & +${rewardGranted.toLocaleString('id-ID')} Poin masuk ke akun Anda!`
            : isUpdated
              ? 'Ulasan Anda berhasil diperbarui!'
              : 'Terima kasih! Ulasan Anda berhasil dikirim.',
        is_updated: isUpdated,
        reward_granted: rewardGranted,
        reward_note: rewardNote,
        reward_duration_choice: rewardDurationChoice,
        reward_expires_at: rewardExpiresAt,
        review: {
          ...savedReview,
          reward_amount: rewardGranted > 0 ? rewardGranted : Number(savedReview?.reward_amount || 0),
        },
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  // ─── ADMIN MODERATION ───────────────────────────────────────────────────────

  async getAdminReviews(tenantId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            pr.*,
            ca.full_name AS customer_name,
            ca.email AS customer_email,
            p.name AS product_name,
            pv.name AS variant_name
          FROM product_review pr
          JOIN customer_account ca ON ca.id = pr.customer_account_id
          LEFT JOIN product p ON p.id = pr.product_id
          LEFT JOIN product_variant pv ON pv.id = pr.product_variant_id
          ORDER BY pr.created_at DESC
          LIMIT 100
        `,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();
      return rows;
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async moderateReview(tenantId: string, reviewId: string, dto: ModerateReviewDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          UPDATE product_review
          SET is_hidden = COALESCE(:isHidden, is_hidden),
              admin_reply = COALESCE(:adminReply, admin_reply),
              replied_at = CASE WHEN :adminReply IS NOT NULL THEN NOW() ELSE replied_at END,
              updated_at = NOW()
          WHERE id = :reviewId
          RETURNING *
        `,
        {
          replacements: {
            reviewId,
            isHidden: dto.is_hidden ?? null,
            adminReply: dto.admin_reply !== undefined ? dto.admin_reply.trim() : null,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      if (!rows?.[0]) throw new NotFoundException('Ulasan tidak ditemukan');
      await tx.commit();
      return rows[0];
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }
}
