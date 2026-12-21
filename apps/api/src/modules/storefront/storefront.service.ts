import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'node:crypto';
import * as nodemailer from 'nodemailer';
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
import { CrmSyncService } from '../crm/crm-sync.service';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { AppLoggerService } from '../logger/logger.service';
import {
  BundleItemPricingInput,
  calculateBundlePricing,
  computeBundleStock,
} from '../product-bundle/bundle-pricing.util';
import { queryVariantStockMap } from '../utility/stock-query.util';
import { TokenProvider } from '../utility/token.provider';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { getCustomerJwtSecret } from './customer-auth.guard';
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

@Injectable()
export class StorefrontService {
  private ensuredSchemas = new Set<string>();

  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly configService: ConfigService,
    private readonly tokenProvider: TokenProvider,
    private readonly flashSaleService: FlashSaleService,
    private readonly crmSyncService: CrmSyncService,
    private readonly whatsappService: WhatsappService,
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

  async ensureStorefrontSchema(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<void> {
    this.assertSafeTenantId(tenantId);
    if (this.ensuredSchemas.has(tenantId)) return;

    await this.postgresProvider.rawQuery(STOREFRONT_DDL_STATEMENTS(tenantId), {
      ...(tx ? { transaction: tx } : {}),
    });
    this.ensuredSchemas.add(tenantId);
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
      return rows?.[0]?.value || 'Volve Capital';
    } catch {
      return 'Volve Capital';
    }
  }

  // ─── GOOGLE AUTH ────────────────────────────────────────────────────────────

  getAuthConfig() {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
    const hasSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
    return {
      google_enabled: Boolean(clientId),
      google_client_id: clientId,
      oauth_redirect_enabled: Boolean(clientId && hasSecret),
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

      // Link ke CRM customer jika ada email cocok
      let crmCustomerId: number | null = customerRow?.crm_customer_id ?? null;
      let existingWhatsapp: string | null = customerRow?.whatsapp ?? null;

      if (!crmCustomerId || !existingWhatsapp) {
        try {
          const crmRows = (await this.postgresProvider.rawQuery(
            `SELECT id, wa_e164 FROM customer WHERE LOWER(email) = LOWER(:email) LIMIT 1`,
            {
              replacements: { email: googleUser.email },
              type: QueryTypes.SELECT,
              transaction: tx,
            },
          )) as unknown as any[];
          if (crmRows?.[0]) {
            crmCustomerId = crmCustomerId ?? Number(crmRows[0].id);
            existingWhatsapp = existingWhatsapp ?? crmRows[0].wa_e164 ?? null;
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

      // Sinkronkan voucher lama milik email terverifikasi Google ini
      await this.postgresProvider.rawQuery(
        `
          UPDATE voucher
          SET customer_account_id = :customerId
          WHERE LOWER(buyer_email) = LOWER(:email)
            AND customer_account_id IS NULL
        `,
        {
          replacements: { customerId: customerRow.id, email: googleUser.email },
          transaction: tx,
        },
      );

      await tx.commit();
      return this.formatCustomerProfile(customerRow);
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

  private formatCustomerProfile(row: any) {
    return {
      id: String(row.id),
      email: String(row.email),
      full_name: String(row.full_name || '-'),
      avatar_url: row.avatar_url || null,
      whatsapp: row.whatsapp || null,
      wallet_balance: Number(row.wallet_balance || 0),
      status: String(row.status || 'ACTIVE'),
      last_login_at: row.last_login_at || null,
      created_at: row.created_at || null,
    };
  }

  // ─── PROFILE & PURCHASES ────────────────────────────────────────────────────

  async getCustomerProfile(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE id = :id LIMIT 1`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const row = rows?.[0];
      if (!row) {
        throw new NotFoundException('Akun pelanggan tidak ditemukan');
      }

      const statsRows = (await this.postgresProvider.rawQuery(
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
      )) as unknown as any[];

      await tx.commit();
      return {
        ...this.formatCustomerProfile(row),
        paid_orders_count: Number(statsRows?.[0]?.paid_orders_count || 0),
        pending_reviews_count: Number(statsRows?.[0]?.pending_reviews_count || 0),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async updateCustomerProfile(tenantId: string, customerId: string, dto: UpdateCustomerProfileDto) {
    const normalizedWa = dto.whatsapp !== undefined ? this.normalizeWhatsapp(dto.whatsapp) : undefined;
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      let crmCustomerId: number | null = null;
      if (normalizedWa) {
        try {
          const crmRows = (await this.postgresProvider.rawQuery(
            `SELECT id FROM customer WHERE wa_e164 = :wa LIMIT 1`,
            { replacements: { wa: normalizedWa }, type: QueryTypes.SELECT, transaction: tx },
          )) as unknown as any[];
          if (crmRows?.[0]) crmCustomerId = Number(crmRows[0].id);
        } catch {
          // ignore
        }
      }

      const rows = (await this.postgresProvider.rawQuery(
        `
          UPDATE customer_account
          SET full_name = COALESCE(:fullName, full_name),
              whatsapp = COALESCE(:whatsapp, whatsapp),
              crm_customer_id = COALESCE(crm_customer_id, :crmCustomerId),
              updated_at = NOW()
          WHERE id = :id
          RETURNING *
        `,
        {
          replacements: {
            id: customerId,
            fullName: dto.full_name?.trim() || null,
            whatsapp: normalizedWa ?? null,
            crmCustomerId,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      if (!rows?.[0]) throw new NotFoundException('Akun pelanggan tidak ditemukan');
      await tx.commit();
      return this.formatCustomerProfile(rows[0]);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async getCustomerPurchases(tenantId: string, customerId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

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
            v.expired_at,
            v.created_at,
            v.storefront_order_id,
            pv.id AS product_variant_id,
            pv.name AS variant_name,
            pv.price AS variant_price,
            p.id AS product_id,
            p.name AS product_name,
            p.slug AS product_slug,
            pr.id AS review_id,
            pr.rating AS review_rating,
            pr.comment AS review_comment,
            pr.admin_reply AS review_admin_reply,
            pr.created_at AS review_created_at
          FROM voucher v
          LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
          LEFT JOIN product p ON p.id = pv.product_id
          LEFT JOIN product_review pr ON pr.voucher_id = v.id
          WHERE v.customer_account_id = :customerId
          ORDER BY v.created_at DESC
          LIMIT 50
        `,
        {
          replacements: { customerId },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();

      return rows.map((r) => ({
        id: r.id,
        payment_id: r.payment_id,
        transaction_id: r.transaction_id,
        status: r.status,
        payment_status: r.payment_status,
        payment_method: r.payment_method || 'GATEWAY',
        price: Number(r.allocated_price ?? r.variant_price ?? 0),
        discount_amount: Number(r.discount_amount || 0),
        expired_at: r.expired_at,
        created_at: r.created_at,
        storefront_order_id: r.storefront_order_id || null,
        product: r.product_id
          ? { id: r.product_id, name: r.product_name, slug: r.product_slug }
          : null,
        variant: r.product_variant_id
          ? { id: r.product_variant_id, name: r.variant_name }
          : null,
        can_review: r.payment_status === 'PAID' && !r.review_id && Boolean(r.product_id),
        review: r.review_id
          ? {
              id: r.review_id,
              rating: Number(r.review_rating),
              comment: r.review_comment,
              admin_reply: r.review_admin_reply,
              created_at: r.review_created_at,
            }
          : null,
      }));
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
      type: 'TOPUP' | 'REFUND' | 'REVERSAL' | 'ADMIN_ADJUSTMENT';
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

      await tx.commit();
      return {
        balance: Number(accRows[0].wallet_balance || 0),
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
      const callbackUrl = `${tenantBaseUrl}/account?tab=wallet&topup_order_id=${encodeURIComponent(paymentId)}`;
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
      await this.postgresProvider.rawQuery(
        `UPDATE wallet_topup SET status = 'PAID', paid_at = NOW(), updated_at = NOW() WHERE id = :id`,
        { replacements: { id: topup.id }, transaction: tx },
      );

      await this.creditWalletInTx(tx, {
        customerId: topup.customer_account_id,
        amount: Number(topup.amount),
        type: 'TOPUP',
        referenceType: 'TOPUP',
        referenceId: orderId,
        idempotencyKey: `topup:${orderId}`,
        description: `Top Up Saldo via DOKU (${orderId})`,
      });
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
    return {
      order_id: rows[0].payment_id,
      payment_status: rows[0].status,
      amount: Number(rows[0].amount),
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
    const cleanWa = this.normalizeWhatsapp(dto.buyer_whatsapp) || dto.buyer_whatsapp.trim();
    const orderNumber = `CART-${tenantId.toUpperCase()}-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const tx = await this.postgresProvider.transaction();
    const createdVoucherIds: string[] = [];
    const emailJobs: Array<{ voucherCode: string; productName: string; expiredAt: Date }> = [];
    const flashSaleIncrements: Array<{ flashSaleItemId: string; qty: number }> = [];
    let siteName = 'Volve Capital';
    let totalAmount = 0;
    let walletUsed = 0;
    let gatewayDue = 0;
    let storefrontOrderId = '';

    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);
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

      // Hitung split/wallet payment
      const custRows = (await this.postgresProvider.rawQuery(
        `SELECT wallet_balance FROM customer_account WHERE id = :customerId FOR UPDATE`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const currentBalance = Number(custRows?.[0]?.wallet_balance || 0);

      if (dto.payment_method === 'WALLET') {
        if (currentBalance < totalAmount) {
          throw new BadRequestException(
            `Saldo akun tidak mencukupi (Saldo: Rp ${currentBalance.toLocaleString('id-ID')}, Total: Rp ${totalAmount.toLocaleString('id-ID')})`,
          );
        }
        walletUsed = totalAmount;
        gatewayDue = 0;
      } else if (dto.payment_method === 'SPLIT') {
        walletUsed = Math.min(currentBalance, totalAmount);
        gatewayDue = Math.max(0, totalAmount - walletUsed);
      } else {
        walletUsed = 0;
        gatewayDue = totalAmount;
      }

      const isInstantPaid = gatewayDue === 0;
      const effectiveMethod =
        walletUsed > 0 && gatewayDue > 0 ? 'SPLIT' : walletUsed > 0 ? 'WALLET' : 'GATEWAY';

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
            total_amount, wallet_amount_used, gateway_amount_due, payment_method, payment_status,
            items_snapshot, paid_at
          )
          VALUES (
            :orderNumber, :customerId, :buyerName, :buyerEmail, :buyerWhatsapp,
            :totalAmount, :walletUsed, :gatewayDue, :paymentMethod, :paymentStatus,
            :snapshot::jsonb, :paidAt
          )
          RETURNING id
        `,
        {
          replacements: {
            orderNumber,
            customerId,
            buyerName: dto.buyer_name.trim(),
            buyerEmail: dto.buyer_email.trim(),
            buyerWhatsapp: cleanWa,
            totalAmount,
            walletUsed,
            gatewayDue,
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
          customer: dto.buyer_name.trim(),
          platform: 'landing',
          total_price: totalAmount,
          mdr_fee: 0,
          platform_fee: 0,
          net_profit: totalAmount,
        },
        { transaction: tx },
      );

      for (const item of preparedLineItems) {
        if (item.kind === 'VARIANT' && item.variant) {
          for (let q = 0; q < item.qty; q++) {
            const txnItem = await this.transactionItemRepository.create(
              { name: item.displayName, transaction_id: txn.id },
              { transaction: tx },
            );
            const vcCode = `VC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
            const expiryHours = item.variant.voucher_expiry_hours ?? 24;
            const expiredAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

            await this.voucherRepository.create(
              {
                id: vcCode,
                buyer_name: dto.buyer_name.trim(),
                buyer_email: dto.buyer_email.trim(),
                buyer_whatsapp: cleanWa,
                product_variant_id: item.variant.id,
                payment_id: orderNumber,
                transaction_id: txn.id,
                transaction_item_id: txnItem.id,
                payment_status: isInstantPaid ? 'PAID' : 'PENDING',
                status: isInstantPaid ? 'UNUSED' : 'PENDING',
                expired_at: expiredAt,
                allocated_price: item.unitPrice,
                flash_sale_item_id: item.flashSaleItemId || null,
                customer_account_id: customerId,
                storefront_order_id: storefrontOrderId,
                payment_method: effectiveMethod,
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
          // Expand tiap item bundle menjadi voucher individual agar bisa langsung diredeem per produk
          for (let q = 0; q < item.qty; q++) {
            for (const bi of item.bundleItems) {
              const v = variantMap.get(String(bi.product_variant_id));
              if (!v) continue;
              const lineName = `${(v as any).product?.name || 'Produk'} - ${v.name} (Bundle: ${item.bundle.name})`;
              for (let bq = 0; bq < Number(bi.quantity || 1); bq++) {
                const txnItem = await this.transactionItemRepository.create(
                  { name: lineName, transaction_id: txn.id },
                  { transaction: tx },
                );
                const vcCode = `VC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
                const expiryHours = v.voucher_expiry_hours ?? 24;
                const expiredAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

                await this.voucherRepository.create(
                  {
                    id: vcCode,
                    buyer_name: dto.buyer_name.trim(),
                    buyer_email: dto.buyer_email.trim(),
                    buyer_whatsapp: cleanWa,
                    product_variant_id: v.id,
                    payment_id: orderNumber,
                    transaction_id: txn.id,
                    transaction_item_id: txnItem.id,
                    payment_status: isInstantPaid ? 'PAID' : 'PENDING',
                    status: isInstantPaid ? 'UNUSED' : 'PENDING',
                    expired_at: expiredAt,
                    allocated_price: Number(v.price || 0),
                    flash_sale_item_id: item.flashSaleItemId || null,
                    customer_account_id: customerId,
                    storefront_order_id: storefrontOrderId,
                    payment_method: effectiveMethod,
                  },
                  { transaction: tx },
                );

                createdVoucherIds.push(vcCode);
                emailJobs.push({ voucherCode: vcCode, productName: lineName, expiredAt });
              }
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
              name: dto.buyer_name.trim(),
              email: dto.buyer_email.trim(),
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
    this.dispatchCartOrderNotifications(tenantId, {
      orderNumber,
      buyerName: dto.buyer_name.trim(),
      buyerEmail: dto.buyer_email.trim(),
      buyerWhatsapp: cleanWa,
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
      wallet_amount_used: walletUsed,
      gateway_amount_due: 0,
      voucher_codes: createdVoucherIds,
      voucher_code: createdVoucherIds[0] || null,
    };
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

      await this.postgresProvider.rawQuery(
        `UPDATE storefront_order SET payment_status = 'FAILED', updated_at = NOW() WHERE id = :id`,
        { replacements: { id: order.id }, transaction: tx },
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
          referenceId: orderNumber,
          idempotencyKey: `cart:${orderNumber}:reversal`,
          description: `Pengembalian Saldo Split Payment (${orderNumber})`,
        });
      }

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
  ): Promise<{ handled: boolean; paidNotifyPayload?: any }> {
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

      const siteName = await this.getSiteName(tenantId, tx);
      return {
        handled: true,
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
      await this.postgresProvider.rawQuery(
        `UPDATE storefront_order SET payment_status = 'FAILED', updated_at = NOW() WHERE id = :id`,
        { replacements: { id: order.id }, transaction: tx },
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
          description: `Pengembalian Saldo Split Payment (${order.order_number})`,
        });
      }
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
    const host = this.configService.get<string>('mail.host');
    const port = this.configService.get<number>('mail.port');
    const user = this.configService.get<string>('mail.user');
    const pass = this.configService.get<string>('mail.pass');
    const from = this.configService.get<string>('mail.from');
    if (!host || !user || !pass) return;

    const transporter = nodemailer.createTransport({ host, port, auth: { user, pass } });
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

    await transporter.sendMail({
      from: `"${payload.siteName}" <${from}>`,
      to: payload.buyerEmail,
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

  async getProductReviews(tenantId: string, productId: string, ratingFilter?: number) {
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

      const ratingClause = ratingFilter && ratingFilter >= 1 && ratingFilter <= 5
        ? `AND pr.rating = :ratingFilter`
        : '';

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
          LIMIT 50
        `,
        {
          replacements: { productId, ...(ratingFilter ? { ratingFilter } : {}) },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      const s = summaryRows?.[0] || {};
      return {
        summary: {
          avg_rating: Number(s.avg_rating || 0),
          total_reviews: Number(s.total_reviews || 0),
          breakdown: {
            5: Number(s.star_5 || 0),
            4: Number(s.star_4 || 0),
            3: Number(s.star_3 || 0),
            2: Number(s.star_2 || 0),
            1: Number(s.star_1 || 0),
          },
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

  async createReview(tenantId: string, customerId: string, dto: CreateProductReviewDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureStorefrontSchema(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT v.id, v.customer_account_id, v.payment_status, v.product_variant_id, pv.product_id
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

      const dup = (await this.postgresProvider.rawQuery(
        `SELECT id FROM product_review WHERE voucher_id = :voucherId LIMIT 1`,
        { replacements: { voucherId: dto.voucher_id }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (dup?.[0]) {
        throw new BadRequestException('Pembelian ini sudah pernah diulas sebelumnya');
      }

      const tags = Array.isArray(dto.quick_tags)
        ? dto.quick_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
        : [];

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
            comment: dto.comment?.trim() || null,
            tags: JSON.stringify(tags),
            isAnon: Boolean(dto.is_anonymous),
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      return {
        message: 'Terima kasih! Ulasan Anda berhasil dikirim.',
        review: inserted[0],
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
