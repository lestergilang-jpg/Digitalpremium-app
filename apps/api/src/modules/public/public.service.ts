import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { Op, QueryTypes } from 'sequelize';
import {
  ACCOUNT_PROFILE_REPOSITORY,
  ACCOUNT_REPOSITORY,
  ACCOUNT_USER_REPOSITORY,
  PRODUCT_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
  TRANSACTION_ITEM_REPOSITORY,
  TRANSACTION_REPOSITORY,
  VOUCHER_REPOSITORY,
  TENANT_SETTING_REPOSITORY,
  EMAIL_MESSAGE_REPOSITORY,
  EMAIL_SUBJECT_REPOSITORY,
  TUTORIAL_REPOSITORY,
  TENANT_OWNER_REPOSITORY,
  ARTICLE_REPOSITORY,
  SHORT_URL_REPOSITORY,
  ACCOUNT_SESSION_REPOSITORY,
  PROMO_CODE_REPOSITORY,
  REFUND_RECORD_REPOSITORY,
  PROMO_BALANCE_USAGE_REPOSITORY,
  PRODUCT_BUNDLE_REPOSITORY,
  PRODUCT_BUNDLE_ITEM_REPOSITORY,
  BUNDLE_ORDER_REPOSITORY,
} from 'src/constants/database.const';
import { AccountProfile } from 'src/database/models/account-profile.model';
import { AccountUser } from 'src/database/models/account-user.model';
import { Account } from 'src/database/models/account.model';
import { Email } from 'src/database/models/email.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { ProductCategory } from 'src/database/models/product-category.model';
import { Product } from 'src/database/models/product.model';
import { TransactionItem } from 'src/database/models/transaction-item.model';
import { Transaction } from 'src/database/models/transaction.model';
import { Voucher } from 'src/database/models/voucher.model';
import { EmailMessage } from 'src/database/models/email-message.model';
import { EmailSubject } from 'src/database/models/email-subject.model';
import { TenantSetting } from 'src/database/models/tenant-setting.model';
import { TenantOwner } from 'src/database/models/tenant-owner.model';
import { Tenant } from 'src/database/models/tenant.model';
import { Tutorial } from 'src/database/models/tutorial.model';
import { Article } from 'src/database/models/article.model';
import { ShortUrl } from 'src/database/models/short-url.model';
import { AccountSession } from 'src/database/models/account-session.model';
import { PromoCode } from 'src/database/models/promo-code.model';
import { RefundRecord } from 'src/database/models/refund-record.model';
import { PromoBalanceUsage } from 'src/database/models/promo-balance-usage.model';
import { ProductBundle } from 'src/database/models/product-bundle.model';
import { ProductBundleItem } from 'src/database/models/product-bundle-item.model';
import { BundleOrder } from 'src/database/models/bundle-order.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { AffiliateNotifyPayload, AffiliateService } from '../storefront/affiliate.service';
import { TrafficService } from '../traffic/traffic.service';
import { MailService } from '../utility/mail.service';
import { queryVariantStockMap } from '../utility/stock-query.util';
import { AccountService } from '../account/account.service';
import { CrmSyncService } from '../crm/crm-sync.service';
import { FlashSaleService } from '../flash-sale/flash-sale.service';
import { TenantProvisioningService } from '../tenant/tenant-provisioning.service';
import { PromoService } from '../promo/promo.service';
import { TaskQueueService } from '../task-queue/task-queue.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { SocketGateway } from '../socket/socket.gateway';
import { StorefrontService } from '../storefront/storefront.service';
import { MemberLevelService } from '../storefront/member-level.service';
import {
  NetflixRenewalService,
  ValidatedRenewalSource,
} from '../storefront/netflix-renewal.service';
import { computeMemberLevelDiscount } from '../storefront/member-level.util';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { CreateBundlePaymentDto } from './dto/create-bundle-payment.dto';
import {
  allocateBundleVoucherPrices,
  calculateBundlePricing,
  computeBundleStock,
} from '../product-bundle/bundle-pricing.util';
import { ClaimRefundPromoDto, RevealRefundPromoDto } from './dto/claim-refund-promo.dto';
import { RegisterTenantDto } from './dto/register-tenant.dto';
import { RedeemVoucherDto } from './dto/redeem-voucher.dto';
import {
  calculateRefund,
  maskPromoCode,
  RefundCalculationResult,
  verifyVoucherOwnership,
} from './refund-calculator.util';
import {
  maskBuyerName,
  parsePurchaseNotifConfig,
  RecentPurchaseNotificationItem,
} from './recent-purchase.util';

@Injectable()
export class PublicService {
  private readonly logger = new Logger('PublicService');
  private readonly conversionRateLimitMap = new Map<string, { date: string; count: number }>();

  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly configService: ConfigService,
    @Inject(PRODUCT_REPOSITORY)
    private readonly productRepository: typeof Product,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant,
    @Inject(ACCOUNT_REPOSITORY)
    private readonly accountRepository: typeof Account,
    @Inject(ACCOUNT_PROFILE_REPOSITORY)
    private readonly accountProfileRepository: typeof AccountProfile,
    @Inject(ACCOUNT_USER_REPOSITORY)
    private readonly accountUserRepository: typeof AccountUser,
    @Inject(TRANSACTION_REPOSITORY)
    private readonly transactionRepository: typeof Transaction,
    @Inject(TRANSACTION_ITEM_REPOSITORY)
    private readonly transactionItemRepository: typeof TransactionItem,
    @Inject(VOUCHER_REPOSITORY)
    private readonly voucherRepository: typeof Voucher,
    @Inject(TENANT_SETTING_REPOSITORY)
    private readonly tenantSettingRepository: typeof TenantSetting,
    @Inject(EMAIL_MESSAGE_REPOSITORY)
    private readonly emailMessageRepository: typeof EmailMessage,
    @Inject(EMAIL_SUBJECT_REPOSITORY)
    private readonly emailSubjectRepository: typeof EmailSubject,
    @Inject(TUTORIAL_REPOSITORY)
    private readonly tutorialRepository: typeof Tutorial,
    @Inject(TENANT_OWNER_REPOSITORY)
    private readonly tenantOwnerRepository: typeof TenantOwner,
    @Inject(ARTICLE_REPOSITORY)
    private readonly articleRepository: typeof Article,
    private readonly tenantProvisioningService: TenantProvisioningService,
    private readonly accountService: AccountService,
    private readonly crmSyncService: CrmSyncService,
    private readonly promoService: PromoService,
    private readonly whatsappService: WhatsappService,
    private readonly socketGateway: SocketGateway,
    private readonly taskQueueService: TaskQueueService,
    private readonly flashSaleService: FlashSaleService,
    private readonly storefrontService: StorefrontService,
    private readonly memberLevelService: MemberLevelService,
    private readonly netflixRenewalService: NetflixRenewalService,
    private readonly mailService: MailService,
    private readonly trafficService: TrafficService,
    private readonly affiliateService: AffiliateService,
    @Inject(SHORT_URL_REPOSITORY)
    private readonly shortUrlRepository: typeof ShortUrl,
    @Inject(ACCOUNT_SESSION_REPOSITORY)
    private readonly accountSessionRepository: typeof AccountSession,
    @Inject(PROMO_CODE_REPOSITORY)
    private readonly promoCodeRepository: typeof PromoCode,
    @Inject(REFUND_RECORD_REPOSITORY)
    private readonly refundRecordRepository: typeof RefundRecord,
    @Inject(PROMO_BALANCE_USAGE_REPOSITORY)
    private readonly promoBalanceUsageRepository: typeof PromoBalanceUsage,
    @Inject(PRODUCT_BUNDLE_REPOSITORY)
    private readonly productBundleRepository: typeof ProductBundle,
    @Inject(PRODUCT_BUNDLE_ITEM_REPOSITORY)
    private readonly productBundleItemRepository: typeof ProductBundleItem,
    @Inject(BUNDLE_ORDER_REPOSITORY)
    private readonly bundleOrderRepository: typeof BundleOrder,
  ) {}

  async getSettings(tenantId: string) {
    if (!tenantId) return {};

    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } }
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      return {};
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const settings = await this.tenantSettingRepository.findAll({ transaction });

      const sensitiveSettingPattern =
        /secret|password|passwd|private|token|api_?key|doku_mdr|platform_fee|credential/i;
      const result: Record<string, string> = {};
      settings.forEach(s => {
        if (!sensitiveSettingPattern.test(s.key)) {
          result[s.key] = s.value;
        }
      });

      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getSession(tenantId: string, platform: string, identifier: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const session = await this.accountSessionRepository.findOne({
        where: { platform, identifier },
        transaction,
      });

      if (!session) {
        throw new NotFoundException(`Session for platform ${platform} and identifier ${identifier} not found`);
      }

      await transaction.commit();

      return session.session_data;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  // ─── REGISTER TENANT ────────────────────────────────────────────────────────

  async registerTenant(dto: RegisterTenantDto) {
    if (dto.password !== dto.confirm_password) {
      throw new BadRequestException('Konfirmasi password tidak cocok');
    }

    const tenant = await this.tenantProvisioningService.provision({
      username: dto.username,
      email: dto.email,
      password: dto.password,
    });

    // Send verification email (simulated for now, can be real later)
    await this.sendWelcomeEmail(dto.email, dto.username);

    return {
      message: 'Registrasi berhasil! Silakan cek email Anda untuk konfirmasi.',
      tenant_id: tenant.id,
    };
  }

  private async sendWelcomeEmail(email: string, username: string) {
    await this.mailService.sendMail({
      fromName: 'Digital Premium',
      to: email,
      toName: username,
      subject: 'Selamat Datang di Digital Premium!',
      html: `<div style="font-family: sans-serif; line-height: 1.6; color: #333;">
        <h2>Halo ${username}! 👋</h2>
        <p>Terima kasih telah mendaftar di Digital Premium. Akun Anda telah berhasil dibuat.</p>
        <p>Anda sekarang dapat login ke dashboard menggunakan email dan password yang telah Anda buat.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${this.configService.get('FRONTEND_URL')}/login" style="background: #4CAF50; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">Login ke Dashboard</a>
        </div>
      </div>`,
    });
  }

  async forgotPassword(email: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);

      const owner = await this.tenantOwnerRepository.findOne({
        where: { email },
        include: [{ model: Tenant, as: 'tenant' }],
        transaction,
      });

      if (!owner) {
        // We return success even if user not found for security (avoid enumeration)
        return { message: 'Jika email Anda terdaftar, Anda akan menerima link reset password.' };
      }

      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date();
      expires.setHours(expires.getHours() + 1); // 1 hour expiry

      await owner.update({
        reset_token: token,
        reset_expires: expires,
      }, { transaction });

      await this.sendResetPasswordEmail(email, owner.tenant?.name || 'Owner', token);

      await transaction.commit();
      return { message: 'Jika email Anda terdaftar, Anda akan menerima link reset password.' };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async resetPassword(token: string, password: string) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      throw new BadRequestException('Token reset password wajib diisi');
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      throw new BadRequestException('Password baru minimal 6 karakter');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);

      const owner = await this.tenantOwnerRepository.findOne({
        where: {
          reset_token: token.trim(),
          reset_expires: { [Op.gt]: new Date() },
        },
        transaction,
      });

      if (!owner) {
        throw new BadRequestException('Token tidak valid atau sudah kadaluarsa');
      }

      const hashedPassword = crypto.createHash('sha256').update(password).digest('hex');

      await owner.update({
        password: hashedPassword,
        reset_token: null,
        reset_expires: null,
      }, { transaction });

      await this.postgresProvider.rawQuery(
        `UPDATE device_session SET is_revoked = true WHERE user_id = :userId`,
        {
          replacements: { userId: owner.id },
          transaction,
        },
      );

      await transaction.commit();
      return { message: 'Password Anda berhasil diperbarui. Silakan login kembali.' };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private async sendResetPasswordEmail(email: string, name: string, token: string) {
    const resetUrl = `${this.configService.get('FRONTEND_URL')}/reset-password?token=${token}`;

    await this.mailService.sendMail({
      fromName: 'Digital Premium',
      to: email,
      toName: name,
      subject: 'Reset Password Digital Premium',
      html: `<div style="font-family: sans-serif; line-height: 1.6; color: #333;">
        <h2>Halo ${name}!</h2>
        <p>Anda menerima email ini karena kami menerima permintaan reset password untuk akun Anda.</p>
        <p>Silakan klik tombol di bawah ini untuk mereset password Anda. Link ini akan kadaluarsa dalam 1 jam.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${resetUrl}" style="background: #f44336; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">Reset Password</a>
        </div>
        <p>Jika Anda tidak merasa meminta reset password, silakan abaikan email ini.</p>
      </div>`,
    });
  }

  // ─── LIST PRODUCTS ──────────────────────────────────────────────────────────

  async getProducts(tenantId: string) {
    if (!tenantId) return [];
    
    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } }
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      throw new NotFoundException('Tenant not found');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const products = await this.productRepository.findAll({
        include: [
          { model: ProductVariant, as: 'variants' },
          {
            model: ProductCategory,
            as: 'categories',
            attributes: ['id', 'name', 'slug', 'sort_order'],
            through: { attributes: [] },
          },
        ],
        order: [
          ['created_at', 'ASC'],
          [{ model: ProductCategory, as: 'categories' }, 'sort_order', 'ASC'],
        ],
        transaction,
      });

      // Sum items_sold from product_sales_statistics — same data as dashboard,
      // covers all channels (landingpage, Shopee, manual, etc.)
      const [salesRows] = await this.postgresProvider.rawQuery(
        `SELECT pv.product_id, SUM(pss.items_sold) AS total_sales
         FROM product_sales_statistics pss
         JOIN product_variant pv ON pv.id = pss.product_variant_id
         GROUP BY pv.product_id`,
        { transaction },
      );

      // Build a lookup map: product_id -> total_sales
      const salesMap = new Map<string, number>();
      (salesRows as any[]).forEach((row) => {
        salesMap.set(String(row.product_id), Number(row.total_sales));
      });

      // Merge total_sales, ratings & active flash sale metadata into each product
      const [{ itemMap: flashSaleMap }, ratingMap] = await Promise.all([
        this.flashSaleService.getActiveFlashSaleMap(tenantId, transaction),
        this.storefrontService.getProductRatingSummaryMap(tenantId, transaction),
      ]);

      const result = products.map((p) => {
        const plain = p.toJSON() as any;
        const ratingInfo = ratingMap.get(String(p.id));
        const variants = Array.isArray(plain.variants)
          ? plain.variants.map((v: any) => ({
              ...v,
              flash_sale: flashSaleMap.get(`VARIANT:${v.id}`) || null,
            }))
          : [];
        return {
          ...plain,
          variants,
          total_sales: salesMap.get(String(p.id)) ?? 0,
          avg_rating: ratingInfo?.avg_rating ?? 0,
          review_count: ratingInfo?.review_count ?? 0,
        };
      });

      await transaction.commit();
      return result;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getProductCategories(tenantId: string) {
    if (!tenantId) return [];

    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } },
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      return [];
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      // Only return categories that have at least 1 assigned product (hide empty categories)
      const rows = await this.postgresProvider.rawQuery(
        `SELECT
           pc.id,
           pc.name,
           pc.slug,
           pc.sort_order,
           CAST(COUNT(pcm.product_id) AS INTEGER) AS product_count
         FROM product_category pc
         INNER JOIN product_category_map pcm ON pcm.category_id = pc.id
         INNER JOIN product p ON p.id = pcm.product_id
         GROUP BY pc.id, pc.name, pc.slug, pc.sort_order
         HAVING COUNT(pcm.product_id) > 0
         ORDER BY pc.sort_order ASC, pc.name ASC`,
        {
          type: QueryTypes.SELECT,
          transaction,
        },
      );

      await transaction.commit();
      return rows;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  // ─── PRODUCT BUNDLES ────────────────────────────────────────────────────────

  private generateRandomCode(prefix: string, length = 8): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(length);
    let suffix = '';
    for (let i = 0; i < length; i++) {
      suffix += chars[bytes[i] % chars.length];
    }
    return `${prefix}-${suffix}`;
  }

  private generateBundleCode(): string {
    return this.generateRandomCode('BND', 8);
  }

  async getBundles(
    tenantId: string,
    filter: { productId?: string; slug?: string } = {},
  ) {
    if (!tenantId) return [];

    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } },
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      return [];
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const now = new Date();
      const where: any = {
        is_active: true,
        [Op.and]: [
          { [Op.or]: [{ start_date: null }, { start_date: { [Op.lte]: now } }] },
          { [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: now } }] },
        ],
      };
      if (filter.slug) {
        where.slug = filter.slug;
      }

      const bundles = await this.productBundleRepository.findAll({
        where,
        include: [
          {
            model: ProductBundleItem,
            as: 'items',
            include: [
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        order: [
          ['sort_order', 'ASC'],
          ['name', 'ASC'],
        ],
        transaction,
      });

      const bundleVariantIds: string[] = [];
      for (const b of bundles) {
        for (const it of b.items || []) {
          if (it.product_variant_id) bundleVariantIds.push(String(it.product_variant_id));
        }
      }
      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        transaction,
        bundleVariantIds,
      );

      const { itemMap: flashSaleMap } = await this.flashSaleService.getActiveFlashSaleMap(
        tenantId,
        transaction,
        stockMap,
      );

      const formatted = bundles
        .map((bundle) => {
          const plain = bundle.toJSON() as any;
          const rawItems: any[] = Array.isArray(plain.items) ? plain.items : [];
          const sortedItems = [...rawItems].sort(
            (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
          );
          const items = sortedItems.map((item) => {
            const variant = item.product_variant;
            const vId = String(item.product_variant_id);
            return {
              id: item.id,
              product_variant_id: vId,
              quantity: Number(item.quantity || 1),
              unit_price: Number(variant?.price || 0),
              variant_name: variant?.name || 'Varian',
              duration: Number(variant?.duration || 0),
              product_id: variant?.product?.id ? String(variant.product.id) : null,
              product_name: variant?.product?.name || 'Produk',
              product_slug: variant?.product?.slug || '',
              stock: stockMap.get(vId) ?? 0,
            };
          });

          const pricing = calculateBundlePricing(
            items.map(i => ({
              product_variant_id: i.product_variant_id,
              unit_price: i.unit_price,
              quantity: i.quantity,
            })),
            Number(plain.bundle_price || 0),
          );

          const stock = computeBundleStock(
            items.map(i => ({
              product_variant_id: i.product_variant_id,
              unit_price: i.unit_price,
              quantity: i.quantity,
              available_stock: i.stock,
            })),
          );

          return {
            id: String(plain.id),
            name: plain.name,
            slug: plain.slug,
            description: plain.description,
            is_active: plain.is_active,
            allow_promo: Boolean(plain.allow_promo),
            badge_text: plain.badge_text,
            sort_order: Number(plain.sort_order || 0),
            ...pricing,
            stock,
            flash_sale: flashSaleMap.get(`BUNDLE:${plain.id}`) || null,
            items,
          };
        })
        .filter((b) => {
          if (!filter.productId) return true;
          return b.items.some(
            item => String(item.product_id) === String(filter.productId),
          );
        });

      await transaction.commit();
      return formatted;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getActiveFlashSale(tenantId: string) {
    if (!tenantId) return { active: false, campaign: null, items: [] };

    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } },
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      return { active: false, campaign: null, items: [] };
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const campaigns = await this.flashSaleService.getPopupCampaigns(
        tenantId,
        transaction,
      );

      const availableItems: any[] = [];
      const seenItemKeys = new Set<string>();
      for (const c of campaigns) {
        if (c.status !== 'ACTIVE' && c.status !== 'SCHEDULED') continue;
        for (const item of c.items) {
          const key =
            item.item_type === 'VARIANT'
              ? `VARIANT:${item.product_variant_id}`
              : `BUNDLE:${item.product_bundle_id}`;
          if (seenItemKeys.has(key)) continue;
          seenItemKeys.add(key);
          availableItems.push({
            ...item,
            campaign_title: c.title,
            campaign_description: c.description,
            campaign_status: c.status,
            start_at: c.start_at,
            end_at: c.end_at,
            allow_promo: c.allow_promo,
          });
        }
      }

      // Show active buyable items first, then scheduled items, then sold-out items (FOMO).
      const rankItem = (it: any) => {
        if (it.campaign_status === 'ACTIVE' && it.is_available) return 0;
        if (it.campaign_status === 'SCHEDULED' && it.is_available) return 1;
        return 2;
      };
      availableItems.sort((a, b) => rankItem(a) - rankItem(b));

      const primaryCampaign = campaigns[0]
        ? {
            id: campaigns[0].id,
            title: campaigns[0].title,
            description: campaigns[0].description,
            status: campaigns[0].status,
            start_at: campaigns[0].start_at,
            end_at: campaigns[0].end_at,
            allow_promo: campaigns[0].allow_promo,
            updated_at: campaigns[0].updated_at,
          }
        : null;

      await transaction.commit();
      return {
        active: availableItems.length > 0 && Boolean(primaryCampaign),
        campaign: primaryCampaign,
        items: availableItems,
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async createBundlePayment(tenantId: string, dto: CreateBundlePaymentDto, customerAccountId?: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      await this.storefrontService.ensureStorefrontSchema(tenantId, transaction);
      await this.postgresProvider.rawQuery(
        `SELECT pg_advisory_xact_lock(hashtext(:stockLock))`,
        { replacements: { stockLock: `${tenantId}:stock` }, transaction },
      );

      let buyerName = dto.buyer_name;
      let buyerEmail = dto.buyer_email;
      let buyerWhatsapp = dto.buyer_whatsapp;
      if (customerAccountId) {
        const resolved = await this.storefrontService.resolveCustomerForCheckoutInTx(
          transaction,
          customerAccountId,
          { name: dto.buyer_name, email: dto.buyer_email, whatsapp: dto.buyer_whatsapp },
        );
        buyerName = resolved.name;
        buyerEmail = resolved.email;
        buyerWhatsapp = resolved.whatsapp;
      }

      const bundle = await this.productBundleRepository.findByPk(dto.bundle_id, {
        include: [
          {
            model: ProductBundleItem,
            as: 'items',
            include: [
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        transaction,
      });

      if (!bundle || !bundle.is_active) {
        throw new NotFoundException('Paket bundle tidak ditemukan atau tidak aktif');
      }

      const now = new Date();
      if (bundle.start_date && now < new Date(bundle.start_date)) {
        throw new BadRequestException('Paket bundle belum dimulai');
      }
      if (bundle.end_date && now > new Date(bundle.end_date)) {
        throw new BadRequestException('Paket bundle sudah berakhir');
      }

      const sortedItems = [...(bundle.items || [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
      );
      if (sortedItems.length === 0) {
        throw new BadRequestException('Paket bundle belum memiliki item produk');
      }

      // 1. Validate stock for every variant in bundle
      const requiredByVariant = new Map<string, { qty: number; label: string }>();
      for (const item of sortedItems) {
        const vId = String(item.product_variant_id);
        const qty = Math.max(1, Number(item.quantity || 1));
        const variant = item.product_variant;
        const label = variant
          ? `${(variant as any).product?.name ?? 'Produk'} - ${variant.name}`
          : `Varian #${vId}`;
        const prev = requiredByVariant.get(vId);
        if (prev) {
          prev.qty += qty;
        }
        else {
          requiredByVariant.set(vId, { qty, label });
        }
      }

      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        transaction,
        Array.from(requiredByVariant.keys()),
      );

      let minBundleStock = Number.MAX_SAFE_INTEGER;
      for (const [vId, req] of requiredByVariant.entries()) {
        const available = stockMap.get(vId) ?? 0;
        if (available < req.qty) {
          throw new ServiceUnavailableException(
            `Stok untuk ${req.label} di paket bundle ini tidak mencukupi (tersedia ${available}). Silakan hubungi admin.`,
          );
        }
        const possibleBundles = Math.floor(available / req.qty);
        if (possibleBundles < minBundleStock) {
          minBundleStock = possibleBundles;
        }
      }
      if (minBundleStock === Number.MAX_SAFE_INTEGER) {
        minBundleStock = 0;
      }

      // 2. Price, Flash Sale & Promo validation
      const orderId = this.generateUniqueOrderId(tenantId);
      const baseBundlePrice = Math.max(0, Number(bundle.bundle_price || 0));
      const activeBundleFlashSale = await this.flashSaleService.resolveCheckoutFlashSaleItem(
        'BUNDLE',
        bundle.id,
        baseBundlePrice,
        transaction,
        {
          expectedFlashSaleItemId: dto.flash_sale_item_id,
          availableStock: minBundleStock,
        },
      );
      let grossAmount = activeBundleFlashSale
        ? activeBundleFlashSale.flashPrice
        : baseBundlePrice;
      const flashSaleItemId = activeBundleFlashSale?.flashSaleItemId || null;
      let discountAmount = 0;
      let promoCodeId: string | null = null;
      let isBalancePromo = false;
      let promoRemainingBalance: number | null = null;
      let memberDiscountAmount = 0;
      let memberLevelId: string | null = null;
      let memberLevelName: string | null = null;
      let memberAllowStackPromo = true;

      if (customerAccountId) {
        const evaluatedLevel = await this.memberLevelService.resolveCustomerMemberLevelInTx(
          transaction,
          tenantId,
          customerAccountId,
        );
        const memberDisc = computeMemberLevelDiscount({
          subtotal: grossAmount,
          hasFlashSale: Boolean(flashSaleItemId),
          level: evaluatedLevel.current_level,
        });
        memberDiscountAmount = memberDisc.discountAmount;
        memberLevelId = memberDisc.appliedLevelId;
        memberLevelName = memberDisc.appliedLevelName;
        memberAllowStackPromo = evaluatedLevel.current_level?.allow_stack_promo !== false;
        grossAmount = Math.max(0, grossAmount - memberDiscountAmount);
      }

      if (dto.promo_code) {
        if (memberDiscountAmount > 0 && !memberAllowStackPromo) {
          throw new BadRequestException(
            `Diskon ${memberLevelName || 'Member'} tidak dapat digabung dengan kode promo.`,
          );
        }
        const promoResult = await this.promoService.validate(
          tenantId,
          dto.promo_code,
          grossAmount,
        );
        promoCodeId = promoResult.id;
        isBalancePromo = Boolean(promoResult.is_balance_mode);

        if (activeBundleFlashSale && !activeBundleFlashSale.allowPromo && !isBalancePromo) {
          throw new BadRequestException(
            'Paket flash sale ini tidak dapat digabung dengan kode promo diskon.',
          );
        }

        if (!bundle.allow_promo && !isBalancePromo) {
          throw new BadRequestException(
            'Paket bundling tidak dapat digabung dengan kode promo diskon.',
          );
        }

        if (isBalancePromo) {
          const lockedPromo = await this.promoCodeRepository.findOne({
            where: { id: promoCodeId },
            lock: transaction.LOCK.UPDATE,
            transaction,
          });
          if (!lockedPromo || !lockedPromo.is_active) {
            throw new BadRequestException('Kode promo tidak aktif atau sudah habis');
          }
          if (lockedPromo.end_date && new Date() > new Date(lockedPromo.end_date)) {
            throw new BadRequestException('Promo sudah berakhir');
          }
          const availableBalance = Math.max(0, Math.round(Number(lockedPromo.remaining_balance ?? 0)));
          if (availableBalance <= 0) {
            throw new BadRequestException('Saldo kode promo sudah habis');
          }

          discountAmount = Math.min(availableBalance, Math.round(grossAmount));
          grossAmount = Math.max(0, Math.round(grossAmount - discountAmount));
          promoRemainingBalance = Math.max(0, availableBalance - discountAmount);

          await lockedPromo.update(
            {
              remaining_balance: promoRemainingBalance,
              is_active: promoRemainingBalance > 0,
            },
            { transaction },
          );
        }
        else {
          discountAmount = Math.max(0, Math.min(Math.round(Number(promoResult.discount_amount || 0)), Math.round(grossAmount)));
          grossAmount = Math.max(0, Math.round(grossAmount - discountAmount));
        }
      }

      // Expand items by quantity -> 1 child voucher per unit
      const expandedVariants: ProductVariant[] = [];
      let maxExpiryHours = 24;
      for (const item of sortedItems) {
        const variant = item.product_variant;
        if (!variant) continue;
        if (variant.voucher_expiry_hours && variant.voucher_expiry_hours > maxExpiryHours) {
          maxExpiryHours = variant.voucher_expiry_hours;
        }
        const qty = Math.max(1, Number(item.quantity || 1));
        for (let q = 0; q < qty; q++) {
          expandedVariants.push(variant);
        }
      }

      // Points FEFO & Wallet Instant Payment for Bundle
      let pointsUsed = 0;
      let pointsHoldSnapshot: any[] = [];
      if (dto.use_points) {
        if (!customerAccountId) {
          throw new UnauthorizedException('Silakan login dengan akun Google untuk menggunakan Poin');
        }
        const rewardConfig = await this.storefrontService.getReviewRewardConfig(tenantId, transaction);
        if (grossAmount >= rewardConfig.min_order_for_points && grossAmount > 0) {
          const maxPointsAllowed = Math.floor(
            (grossAmount * rewardConfig.max_points_discount_percent) / 100,
          );
          if (maxPointsAllowed > 0) {
            const debitPts = await this.storefrontService.debitPointsFefoInTx(transaction, {
              customerId: customerAccountId,
              maxAllowedPoints: maxPointsAllowed,
              referenceType: 'ORDER',
              referenceId: orderId,
              idempotencyPrefix: `order:${orderId}:pts`,
              description: `Pemakaian Poin untuk Bundle ${bundle.name} (${orderId})`,
            });
            pointsUsed = debitPts.pointsUsed;
            pointsHoldSnapshot = debitPts.holdSnapshot;
            grossAmount = Math.max(0, grossAmount - pointsUsed);
          }
        }
      }

      let paidWithWalletAmount = 0;
      if (dto.payment_method === 'WALLET') {
        if (!customerAccountId) {
          throw new UnauthorizedException('Silakan login dengan akun Google untuk membayar menggunakan Saldo Akun');
        }
        if (grossAmount > 0) {
          await this.storefrontService.debitWalletInTx(transaction, {
            customerId: customerAccountId,
            amount: grossAmount,
            type: 'PURCHASE',
            referenceType: 'ORDER',
            referenceId: orderId,
            idempotencyKey: `order:${orderId}:wallet`,
            description: `Pembelian Bundle ${bundle.name} (${orderId})`,
          });
          paidWithWalletAmount = Math.round(grossAmount);
          grossAmount = 0;
        }
      }

      grossAmount = Math.max(0, Math.round(grossAmount));
      const allocatedPrices = allocateBundleVoucherPrices(
        expandedVariants.map(v => Number(v.price || 0)),
        paidWithWalletAmount > 0 ? paidWithWalletAmount : grossAmount,
      );

      let bundleCode = this.generateBundleCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const collision = await this.bundleOrderRepository.findByPk(bundleCode, { transaction });
        if (!collision) break;
        bundleCode = this.generateBundleCode();
      }

      const isFreeCheckout = grossAmount === 0;
      const recordedPrice = paidWithWalletAmount > 0 ? paidWithWalletAmount : grossAmount;
      const txn = await this.transactionRepository.create(
        {
          id: orderId,
          customer: buyerName,
          platform: 'landing',
          total_price: recordedPrice,
          mdr_fee: 0,
          platform_fee: 0,
          net_profit: recordedPrice,
        },
        { transaction },
      );

      const bundleExpiry = isFreeCheckout
        ? new Date(Date.now() + maxExpiryHours * 60 * 60 * 1000)
        : new Date(Date.now() + 24 * 60 * 60 * 1000);

      const bundleOrder = await this.bundleOrderRepository.create(
        {
          id: bundleCode,
          bundle_id: bundle.id,
          transaction_id: txn.id,
          payment_id: orderId,
          buyer_name: buyerName,
          buyer_email: buyerEmail,
          buyer_whatsapp: buyerWhatsapp,
          status: isFreeCheckout ? 'UNUSED' : 'PENDING',
          payment_status: isFreeCheckout ? 'PAID' : 'PENDING',
          promo_code_id: promoCodeId,
          discount_amount: discountAmount,
          flash_sale_item_id: flashSaleItemId,
          expired_at: bundleExpiry,
        },
        { transaction },
      );

      const usedVoucherCodes = new Set<string>();
      for (let i = 0; i < expandedVariants.length; i++) {
        const v = expandedVariants[i];
        const itemLabel = `${(v as any).product?.name ?? 'Produk'} - ${v.name} (Bundle: ${bundle.name})`;
        const txnItem = await this.transactionItemRepository.create(
          {
            name: itemLabel,
            transaction_id: txn.id,
          },
          { transaction },
        );

        let childVoucherCode = this.generateRandomCode('VC', 8);
        while (usedVoucherCodes.has(childVoucherCode)) {
          childVoucherCode = this.generateRandomCode('VC', 8);
        }
        usedVoucherCodes.add(childVoucherCode);

        await this.voucherRepository.create(
          {
            id: childVoucherCode,
            buyer_name: buyerName,
            buyer_email: buyerEmail,
            buyer_whatsapp: buyerWhatsapp,
            product_variant_id: v.id,
            payment_id: orderId,
            transaction_id: txn.id,
            transaction_item_id: txnItem.id,
            payment_status: isFreeCheckout ? 'PAID' : 'PENDING',
            status: isFreeCheckout ? 'UNUSED' : 'PENDING',
            expired_at: bundleExpiry,
            promo_code_id: i === 0 ? promoCodeId : null,
            discount_amount: i === 0 ? discountAmount : 0,
            bundle_order_id: bundleOrder.id,
            allocated_price: allocatedPrices[i] ?? 0,
            flash_sale_item_id: flashSaleItemId,
            customer_account_id: customerAccountId || null,
            payment_method: isFreeCheckout
              ? (paidWithWalletAmount > 0 ? 'WALLET' : pointsUsed > 0 ? 'POINTS' : 'PROMO')
              : 'GATEWAY',
            points_used: i === 0 ? pointsUsed : 0,
            points_hold_snapshot: i === 0 ? pointsHoldSnapshot : [],
            member_level_id: memberLevelId,
            member_level_name: memberLevelName,
            member_discount_amount: i === 0 ? memberDiscountAmount : 0,
          },
          { transaction },
        );
      }

      if (promoCodeId) {
        if (isFreeCheckout) {
          await this.postgresProvider.rawQuery(
            `UPDATE promo_code SET current_usage = current_usage + 1, updated_at = NOW() WHERE id = :id`,
            {
              replacements: { id: promoCodeId },
              transaction,
            },
          );
        }
        if (isBalancePromo && discountAmount > 0) {
          await this.promoBalanceUsageRepository.create(
            {
              promo_code_id: promoCodeId,
              voucher_id: bundleOrder.id,
              transaction_id: txn.id,
              amount_used: discountAmount,
              status: isFreeCheckout ? 'USED' : 'RESERVED',
            },
            { transaction },
          );
        }
      }

      const siteName = await this.resolveEmailSiteName(tenantId, transaction);

      await this.trafficService.attachSessionToOrderInTx(transaction, tenantId, {
        trafficSessionId: dto.traffic_session_id,
        transactionId: txn.id,
      });
      await this.affiliateService.attachReferralMetadataInTx(transaction, tenantId, {
        referralCode: dto.referral_code,
        visitorId: dto.traffic_visitor_id,
        transactionId: txn.id,
      });

      if (isFreeCheckout && flashSaleItemId) {
        await this.flashSaleService.incrementSoldCount(flashSaleItemId, transaction);
      }

      let bundleAffiliateNotify: AffiliateNotifyPayload | null = null;
      if (isFreeCheckout) {
        await this.trafficService.markOrderConvertedInTx(transaction, tenantId, {
          transactionId: txn.id,
          paidAmount: recordedPrice,
        });
        bundleAffiliateNotify = await this.affiliateService.processOrderCommissionInTx(
          transaction,
          tenantId,
          {
            orderId: txn.id,
            customerAccountId,
            buyerEmail,
            buyerWhatsapp,
            cashPaidAmount: recordedPrice,
            referralCode: dto.referral_code,
            visitorId: dto.traffic_visitor_id,
          },
        );
      }

      await transaction.commit();
      if (bundleAffiliateNotify) {
        this.affiliateService.sendCommissionNotification(bundleAffiliateNotify).catch(() => {});
      }

      let paymentUrl: string | null = null;
      if (!isFreeCheckout) {
        try {
          const tenantBaseUrl = await this.getTenantBaseUrl(tenantId);
          const callbackUrl = `${tenantBaseUrl}/success?order_id=${orderId}`;
          const dokuPayload = {
            order: {
              invoice_number: orderId,
              amount: grossAmount,
              currency: 'IDR',
              callback_url: callbackUrl,
              auto_redirect: true,
            },
            customer: {
              name: buyerName,
              email: buyerEmail,
            },
          };
          const dokuResponse = await this.requestDokuCheckout(
            dokuPayload,
            flashSaleItemId ? 10 : 60,
          );
          paymentUrl = dokuResponse.payment_url;
        }
        catch (err) {
          await this.failPendingOrder(tenantId, orderId);
          throw err;
        }
      }

      if (isFreeCheckout) {
        if (buyerWhatsapp) {
          this.crmSyncService
            .handleOrderEvent(tenantId, {
              buyerWhatsapp,
              transactionId: txn.id,
              totalPrice: paidWithWalletAmount,
              isPaid: true,
            })
            .catch(() => {});

          this.whatsappService
            .sendVoucherCode({
              buyerPhone: buyerWhatsapp,
              buyerName,
              voucherCode: bundleOrder.id,
              productName: `Paket Bundle: ${bundle.name}`,
              expiredAt: bundleExpiry,
              tenantId,
            })
            .catch(err =>
              this.logger.error(`[WA] Gagal kirim bundle gratis ${bundleOrder.id}:`, err),
            );
        }

        this.sendPaymentConfirmationEmail(
          tenantId,
          buyerEmail,
          buyerName,
          bundleOrder.id,
          `Paket Bundle: ${bundle.name}`,
          bundleExpiry,
          siteName,
        ).catch((err) => {
          this.logger.error(`[CreateBundlePayment] Failed to send email: ${err.message}`);
        });

        return {
          order_id: orderId,
          voucher_code: bundleOrder.id,
          is_bundle: true,
          is_free_checkout: true,
          is_wallet_payment: paidWithWalletAmount > 0,
          is_points_payment: pointsUsed > 0,
          points_used: pointsUsed,
          member_level_name: memberLevelName,
          member_level_discount: memberDiscountAmount,
          payment_url: null,
          qris_string: '',
          amount: paidWithWalletAmount,
          promo_remaining_balance: promoRemainingBalance,
        };
      }

      this.sendInvoiceEmail(
        buyerEmail,
        buyerName,
        paymentUrl!,
        `Paket Bundle: ${bundle.name}`,
        grossAmount,
      ).catch((err) => {
        this.logger.error(`[CreateBundlePayment] Failed to send invoice email: ${err.message}`);
      });

      if (buyerWhatsapp) {
        this.crmSyncService
          .handleOrderEvent(tenantId, {
            buyerWhatsapp,
            transactionId: txn.id,
            totalPrice: grossAmount,
            isPaid: false,
          })
          .catch(() => {});
      }

      return {
        order_id: orderId,
        is_bundle: true,
        is_free_checkout: false,
        member_level_name: memberLevelName,
        member_level_discount: memberDiscountAmount,
        points_used: pointsUsed,
        payment_url: paymentUrl,
        qris_string: '',
        amount: grossAmount,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // ─── CREATE PAYMENT ─────────────────────────────────────────────────────────

  async createPayment(tenantId: string, dto: CreatePaymentDto, customerAccountId?: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      await this.storefrontService.ensureStorefrontSchema(tenantId, transaction);
      await this.postgresProvider.rawQuery(
        `SELECT pg_advisory_xact_lock(hashtext(:stockLock))`,
        { replacements: { stockLock: `${tenantId}:stock` }, transaction },
      );

      let buyerName = dto.buyer_name;
      let buyerEmail = dto.buyer_email;
      let buyerWhatsapp = dto.buyer_whatsapp;

      if (customerAccountId) {
        const resolved = await this.storefrontService.resolveCustomerForCheckoutInTx(
          transaction,
          customerAccountId,
          { name: dto.buyer_name, email: dto.buyer_email, whatsapp: dto.buyer_whatsapp },
        );
        buyerName = resolved.name;
        buyerEmail = resolved.email;
        buyerWhatsapp = resolved.whatsapp;
      }

      // 1. Get variant
      const variant = await this.productVariantRepository.findByPk(
        dto.product_variant_id,
        {
          include: [{ model: Product, as: 'product' }],
          transaction,
        },
      );
      if (!variant) throw new NotFoundException('Varian produk tidak ditemukan');

      // 2. Check stock under advisory lock
      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        transaction,
        [String(variant.id)],
      );
      const variantAvailableStock = stockMap.get(String(variant.id)) ?? 0;
      if (variantAvailableStock <= 0) {
        const fullVariantName = (variant as any).product?.name ? `${(variant as any).product.name} ${variant.name}` : variant.name;
        throw new ServiceUnavailableException(`Stok untuk ${fullVariantName} habis silahkan hubungi admin untuk restock`);
      }

      let validatedRenewal: ValidatedRenewalSource | null = null;
      if (dto.renewal_mode === 'RENEW_TRANSFER') {
        validatedRenewal = await this.netflixRenewalService.validateRenewalCheckoutInTx(
          transaction,
          {
            tenantId,
            customerId: customerAccountId,
            targetVariantId: String(variant.id),
            targetProductName: (variant as any).product?.name,
            targetVariantName: variant.name,
            targetVariantDurationMs: Number(variant.duration || 0),
            renewalSourceVoucherId: dto.renewal_source_voucher_id,
          },
        );
      }

      // 3. Create order record (Payment Status: PENDING)
      const orderId = this.generateUniqueOrderId(tenantId);
      const baseVariantPrice = Math.max(0, Number(variant.price || 0));
      const activeVariantFlashSale = await this.flashSaleService.resolveCheckoutFlashSaleItem(
        'VARIANT',
        variant.id,
        baseVariantPrice,
        transaction,
        {
          expectedFlashSaleItemId: dto.flash_sale_item_id,
          availableStock: variantAvailableStock,
        },
      );
      let grossAmount = activeVariantFlashSale
        ? activeVariantFlashSale.flashPrice
        : baseVariantPrice;
      const flashSaleItemId = activeVariantFlashSale?.flashSaleItemId || null;
      let discountAmount = 0;
      let promoCodeId: string | null = null;
      let isBalancePromo = false;
      let promoRemainingBalance: number | null = null;
      let memberDiscountAmount = 0;
      let memberLevelId: string | null = null;
      let memberLevelName: string | null = null;
      let memberAllowStackPromo = true;

      if (customerAccountId) {
        const evaluatedLevel = await this.memberLevelService.resolveCustomerMemberLevelInTx(
          transaction,
          tenantId,
          customerAccountId,
        );
        const memberDisc = computeMemberLevelDiscount({
          subtotal: grossAmount,
          hasFlashSale: Boolean(flashSaleItemId),
          level: evaluatedLevel.current_level,
        });
        memberDiscountAmount = memberDisc.discountAmount;
        memberLevelId = memberDisc.appliedLevelId;
        memberLevelName = memberDisc.appliedLevelName;
        memberAllowStackPromo = evaluatedLevel.current_level?.allow_stack_promo !== false;
        grossAmount = Math.max(0, grossAmount - memberDiscountAmount);
      }

      // Validate promo code if provided
      if (dto.promo_code) {
        if (memberDiscountAmount > 0 && !memberAllowStackPromo) {
          throw new BadRequestException(
            `Diskon ${memberLevelName || 'Member'} tidak dapat digabung dengan kode promo.`,
          );
        }
        try {
          const promoResult = await this.promoService.validate(
            tenantId,
            dto.promo_code,
            grossAmount,
            dto.product_variant_id,
          );
          promoCodeId = promoResult.id;
          isBalancePromo = Boolean(promoResult.is_balance_mode);

          if (activeVariantFlashSale && !activeVariantFlashSale.allowPromo && !isBalancePromo) {
            throw new BadRequestException(
              'Produk flash sale ini tidak dapat digabung dengan kode promo diskon.',
            );
          }

          if (isBalancePromo) {
            const lockedPromo = await this.promoCodeRepository.findOne({
              where: { id: promoCodeId },
              lock: transaction.LOCK.UPDATE,
              transaction,
            });
            if (!lockedPromo || !lockedPromo.is_active) {
              throw new BadRequestException('Kode promo tidak aktif atau sudah habis');
            }
            if (lockedPromo.end_date && new Date() > new Date(lockedPromo.end_date)) {
              throw new BadRequestException('Promo sudah berakhir');
            }
            const availableBalance = Math.max(0, Math.round(Number(lockedPromo.remaining_balance ?? 0)));
            if (availableBalance <= 0) {
              throw new BadRequestException('Saldo kode promo sudah habis');
            }

            discountAmount = Math.min(availableBalance, Math.round(grossAmount));
            grossAmount = Math.max(0, Math.round(grossAmount - discountAmount));
            promoRemainingBalance = Math.max(0, availableBalance - discountAmount);

            await lockedPromo.update(
              {
                remaining_balance: promoRemainingBalance,
                is_active: promoRemainingBalance > 0,
              },
              { transaction },
            );
          }
          else {
            discountAmount = Math.max(0, Math.min(Math.round(Number(promoResult.discount_amount || 0)), Math.round(grossAmount)));
            grossAmount = Math.max(0, Math.round(grossAmount - discountAmount));
          }
        } catch (error: any) {
          throw new BadRequestException(error.message || 'Kode promo tidak valid');
        }
      }

      const productFullName = `${(variant as any).product?.name ?? 'Produk'} - ${variant.name}`;

      // 2b. Redeem Poin FEFO (bila user login dan memilih use_points)
      let pointsUsed = 0;
      let pointsHoldSnapshot: any[] = [];
      if (dto.use_points) {
        if (!customerAccountId) {
          throw new UnauthorizedException('Silakan login dengan akun Google untuk menggunakan Poin');
        }
        const rewardConfig = await this.storefrontService.getReviewRewardConfig(tenantId, transaction);
        if (grossAmount >= rewardConfig.min_order_for_points && grossAmount > 0) {
          const maxPointsAllowed = Math.floor(
            (grossAmount * rewardConfig.max_points_discount_percent) / 100,
          );
          if (maxPointsAllowed > 0) {
            const debitPts = await this.storefrontService.debitPointsFefoInTx(transaction, {
              customerId: customerAccountId,
              maxAllowedPoints: maxPointsAllowed,
              referenceType: 'ORDER',
              referenceId: orderId,
              idempotencyPrefix: `order:${orderId}:pts`,
              description: `Pemakaian Poin untuk ${productFullName} (${orderId})`,
            });
            pointsUsed = debitPts.pointsUsed;
            pointsHoldSnapshot = debitPts.holdSnapshot;
            grossAmount = Math.max(0, grossAmount - pointsUsed);
          }
        }
      }

      // 3a. Wallet Instant Payment (jika user login dan memilih WALLET)
      let paidWithWalletAmount = 0;
      if (dto.payment_method === 'WALLET') {
        if (!customerAccountId) {
          throw new UnauthorizedException('Silakan login dengan akun Google untuk membayar menggunakan Saldo Akun');
        }
        if (grossAmount > 0) {
          await this.storefrontService.debitWalletInTx(transaction, {
            customerId: customerAccountId,
            amount: grossAmount,
            type: 'PURCHASE',
            referenceType: 'ORDER',
            referenceId: orderId,
            idempotencyKey: `order:${orderId}:wallet`,
            description: `Pembelian ${productFullName} (${orderId})`,
          });
          paidWithWalletAmount = Math.round(grossAmount);
          grossAmount = 0;
        }
      }

      grossAmount = Math.max(0, Math.round(grossAmount));

      // 3b. Free checkout or 100% Wallet payment bypass (total gateway bayar Rp 0)
      if (grossAmount === 0) {
        const finalRecordedPrice = paidWithWalletAmount > 0 ? paidWithWalletAmount : 0;
        const txn = await this.transactionRepository.create(
          {
            id: orderId,
            customer: buyerName,
            platform: 'landing',
            total_price: finalRecordedPrice,
            mdr_fee: 0,
            platform_fee: 0,
            net_profit: finalRecordedPrice,
          },
          { transaction },
        );

        const txnItem = await this.transactionItemRepository.create(
          {
            name: productFullName,
            transaction_id: txn.id,
          },
          { transaction },
        );

        const expiryHours = variant.voucher_expiry_hours ?? 24;
        const voucherExpiry = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
        const createdVoucher = await this.voucherRepository.create(
          {
            id: `VC-${Date.now().toString(36).toUpperCase()}`,
            buyer_name: buyerName,
            buyer_email: buyerEmail,
            buyer_whatsapp: buyerWhatsapp,
            product_variant_id: variant.id,
            payment_id: orderId,
            transaction_id: txn.id,
            transaction_item_id: txnItem.id,
            payment_status: 'PAID',
            status: 'UNUSED',
            expired_at: voucherExpiry,
            promo_code_id: promoCodeId,
            discount_amount: discountAmount,
            allocated_price: paidWithWalletAmount > 0 ? paidWithWalletAmount : 0,
            flash_sale_item_id: flashSaleItemId,
            customer_account_id: customerAccountId || null,
            payment_method:
              paidWithWalletAmount > 0 ? 'WALLET' : pointsUsed > 0 ? 'POINTS' : 'PROMO',
            points_used: pointsUsed,
            points_hold_snapshot: pointsHoldSnapshot,
            member_level_id: memberLevelId,
            member_level_name: memberLevelName,
            member_discount_amount: memberDiscountAmount,
            renewal_mode: validatedRenewal ? 'RENEW_TRANSFER' : 'NEW',
            renewal_source_voucher_id: validatedRenewal?.sourceVoucherId || null,
            renewal_source_account_id: validatedRenewal?.sourceAccountId || null,
            renewal_source_profile_id: validatedRenewal?.sourceProfileId || null,
          },
          { transaction },
        );

        if (flashSaleItemId) {
          await this.flashSaleService.incrementSoldCount(flashSaleItemId, transaction);
        }

        if (promoCodeId) {
          await this.postgresProvider.rawQuery(
            `UPDATE promo_code SET current_usage = current_usage + 1, updated_at = NOW() WHERE id = :id`,
            {
              replacements: { id: promoCodeId },
              transaction,
            },
          );

          if (isBalancePromo && discountAmount > 0) {
            await this.promoBalanceUsageRepository.create(
              {
                promo_code_id: promoCodeId,
                voucher_id: createdVoucher.id,
                transaction_id: txn.id,
                amount_used: discountAmount,
                status: 'USED',
              },
              { transaction },
            );
          }
        }

        const siteName = await this.resolveEmailSiteName(tenantId, transaction);

        await this.trafficService.attachSessionToOrderInTx(transaction, tenantId, {
          trafficSessionId: dto.traffic_session_id,
          transactionId: txn.id,
        });
        await this.affiliateService.attachReferralMetadataInTx(transaction, tenantId, {
          referralCode: dto.referral_code,
          visitorId: dto.traffic_visitor_id,
          transactionId: txn.id,
        });
        await this.trafficService.markOrderConvertedInTx(transaction, tenantId, {
          transactionId: txn.id,
          paidAmount: finalRecordedPrice,
        });
        const instantAffiliateNotify = await this.affiliateService.processOrderCommissionInTx(
          transaction,
          tenantId,
          {
            orderId: txn.id,
            customerAccountId,
            buyerEmail,
            buyerWhatsapp,
            cashPaidAmount: finalRecordedPrice,
            referralCode: dto.referral_code,
            visitorId: dto.traffic_visitor_id,
          },
        );

        await transaction.commit();
        if (instantAffiliateNotify) {
          this.affiliateService.sendCommissionNotification(instantAffiliateNotify).catch(() => {});
        }

        if (buyerWhatsapp) {
          this.crmSyncService
            .handleOrderEvent(tenantId, {
              buyerWhatsapp,
              transactionId: txn.id,
              totalPrice: paidWithWalletAmount,
              isPaid: true,
            })
            .catch(() => {});

          this.whatsappService
            .sendVoucherCode({
              buyerPhone: buyerWhatsapp,
              buyerName,
              voucherCode: String(createdVoucher.id),
              productName: productFullName,
              expiredAt: createdVoucher.expired_at,
              tenantId,
            })
            .catch(err =>
              this.logger.error(`[WA] Gagal kirim voucher gratis ${createdVoucher.id}:`, err),
            );
        }

        this.sendPaymentConfirmationEmail(
          tenantId,
          buyerEmail,
          buyerName,
          createdVoucher.id,
          productFullName,
          createdVoucher.expired_at,
          siteName,
        ).catch((err) => {
          this.logger.error(`[CreatePayment] Failed to send free checkout email: ${err.message}`);
        });

        return {
          order_id: orderId,
          voucher_code: createdVoucher.id,
          is_free_checkout: true,
          is_wallet_payment: paidWithWalletAmount > 0,
          is_points_payment: pointsUsed > 0,
          points_used: pointsUsed,
          payment_url: null,
          qris_string: '',
          amount: paidWithWalletAmount,
          promo_remaining_balance: promoRemainingBalance,
        };
      }

      // Skip SNAP QRIS request and use payment_url directly as requested by the user
      const qrisString = '';

      // 4. Create transaction record
      const txn = await this.transactionRepository.create(
        {
          id: orderId,
          customer: buyerName,
          platform: 'landing',
          total_price: grossAmount,
          mdr_fee: 0,
          platform_fee: 0,
          net_profit: grossAmount,
        },
        { transaction },
      );

      // 5. Create transaction item
      const txnItem = await this.transactionItemRepository.create(
        {
          name: productFullName,
          transaction_id: txn.id,
        },
        { transaction },
      );

      // 6. Create voucher record (PENDING)
      // Expiration: 24 hours from now
      const voucherExpiry = new Date();
      voucherExpiry.setHours(voucherExpiry.getHours() + 24);

      const voucherCode = this.generateRandomCode('VC', 8);
      const createdVoucher = await this.voucherRepository.create(
        {
          id: voucherCode,
          buyer_name: buyerName,
          buyer_email: buyerEmail,
          buyer_whatsapp: buyerWhatsapp,
          product_variant_id: variant.id,
          payment_id: orderId,
          transaction_id: txn.id,
          transaction_item_id: txnItem.id,
          payment_status: 'PENDING',
          status: 'PENDING',
          expired_at: voucherExpiry,
          promo_code_id: promoCodeId,
          discount_amount: discountAmount,
          allocated_price: grossAmount,
          flash_sale_item_id: flashSaleItemId,
          customer_account_id: customerAccountId || null,
          payment_method: 'GATEWAY',
          points_used: pointsUsed,
          points_hold_snapshot: pointsHoldSnapshot,
          member_level_id: memberLevelId,
          member_level_name: memberLevelName,
          member_discount_amount: memberDiscountAmount,
          renewal_mode: validatedRenewal ? 'RENEW_TRANSFER' : 'NEW',
          renewal_source_voucher_id: validatedRenewal?.sourceVoucherId || null,
          renewal_source_account_id: validatedRenewal?.sourceAccountId || null,
          renewal_source_profile_id: validatedRenewal?.sourceProfileId || null,
        },
        { transaction },
      );

      if (isBalancePromo && promoCodeId && discountAmount > 0) {
        await this.promoBalanceUsageRepository.create(
          {
            promo_code_id: promoCodeId,
            voucher_id: createdVoucher.id,
            transaction_id: txn.id,
            amount_used: discountAmount,
            status: 'RESERVED',
          },
          { transaction },
        );
      }

      await this.trafficService.attachSessionToOrderInTx(transaction, tenantId, {
        trafficSessionId: dto.traffic_session_id,
        transactionId: txn.id,
      });
      await this.affiliateService.attachReferralMetadataInTx(transaction, tenantId, {
        referralCode: dto.referral_code,
        visitorId: dto.traffic_visitor_id,
        transactionId: txn.id,
      });

      await transaction.commit();

      let paymentUrl: string;
      try {
        // Build DOKU callback URL with tenant subdomain or custom domain
        const tenantBaseUrl = await this.getTenantBaseUrl(tenantId);
        const callbackUrl = `${tenantBaseUrl}/success?order_id=${orderId}`;

        const dokuPayload = {
          order: {
            invoice_number: orderId,
            amount: grossAmount,
            currency: 'IDR',
            callback_url: callbackUrl,
            auto_redirect: true,
          },
          customer: {
            name: buyerName,
            email: buyerEmail,
          },
        };

        const dokuResponse = await this.requestDokuCheckout(
          dokuPayload,
          flashSaleItemId ? 10 : 60,
        );
        paymentUrl = dokuResponse.payment_url;
      }
      catch (err) {
        await this.failPendingOrder(tenantId, orderId);
        throw err;
      }

      // 7. Send invoice email (non-blocking)
      this.sendInvoiceEmail(
        buyerEmail,
        buyerName,
        paymentUrl,
        `${(variant as any).product?.name ?? 'Produk'} - ${variant.name}`,
        grossAmount,
      ).catch((err) => {
        this.logger.error(`[CreatePayment] Failed to send invoice email: ${err.message}`);
      });

      if (buyerWhatsapp) {
        this.crmSyncService
          .handleOrderEvent(tenantId, {
            buyerWhatsapp,
            transactionId: txn.id,
            totalPrice: grossAmount,
            isPaid: false,
          })
          .catch(() => {});
      }

      return {
        order_id: orderId,
        payment_url: paymentUrl,
        qris_string: qrisString,
        amount: grossAmount,
        points_used: pointsUsed,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // ─── DOKU SNAP QRIS (B2B Direct API) ──────────────────────────────────────

  private async getDokuSnapAccessToken(): Promise<string> {
    const clientId = this.configService.get<string>('doku.clientId');
    const privateKeyFile = this.configService.get<string>('doku.privateKeyFile');
    const privateKeyRaw = this.configService.get<string>('doku.privateKey') || '';
    const isProd = this.configService.get<boolean>('doku.isProduction');
    const baseUrl = isProd ? 'api.doku.com' : 'api-sandbox.doku.com';

    // Prefer reading from file (more reliable for large RSA keys)
    let privateKey: string;
    if (privateKeyFile && fs.existsSync(privateKeyFile)) {
      privateKey = fs.readFileSync(privateKeyFile, 'utf8');
      this.logger.log(`[SNAP Token] Using private key from file: ${privateKeyFile}`);
    } else {
      // Fallback: convert escaped \n in env var to real newlines
      privateKey = privateKeyRaw.replace(/\\n/g, '\n');
      this.logger.log(`[SNAP Token] Using private key from env var`);
    }

    if (!privateKey || !privateKey.includes('PRIVATE KEY')) {
      throw new Error('DOKU private key not configured. Set DOKU_PRIVATE_KEY_FILE or DOKU_PRIVATE_KEY in .env');
    }

    // Timestamp in ISO8601 format
    const timestamp = new Date().toISOString().replace(/\..+/, '+00:00');

    // Build asymmetric stringToSign: clientId|timestamp
    const stringToSign = `${clientId}|${timestamp}`;

    const signer = crypto.createSign('SHA256');
    signer.update(stringToSign);
    signer.end();
    const signature = signer.sign(privateKey, 'base64');

    const body = JSON.stringify({ grantType: 'client_credentials' });
    const targetPath = '/authorization/v1/access-token/b2b';

    const options = {
      hostname: baseUrl,
      path: targetPath,
      method: 'POST',
      headers: {
        'X-CLIENT-KEY': clientId,
        'X-TIMESTAMP': timestamp,
        'X-SIGNATURE': signature,
        'Content-Type': 'application/json',
      },
    };

    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (parsed.accessToken) {
              resolve(parsed.accessToken);
            } else {
              reject(new Error(`DOKU SNAP Token error: ${JSON.stringify(parsed)}`));
            }
          } catch {
            reject(new Error('Failed to parse DOKU SNAP access token response'));
          }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  private async requestDokuSnapQris(orderId: string, amount: number): Promise<string> {
    const clientId = this.configService.get<string>('doku.clientId');
    const secretKey = this.configService.get<string>('doku.secretKey') || '';
    const merchantId = this.configService.get<string>('doku.merchantId');
    const isProd = this.configService.get<boolean>('doku.isProduction');
    const baseUrl = isProd ? 'api.doku.com' : 'api-sandbox.doku.com';
    const targetPath = '/snap-adapter/b2b/v1.0/qr/qr-mpm-generate';

    // 1. Get B2B Access Token
    const accessToken = await this.getDokuSnapAccessToken();

    // 2. Build request
    const timestamp = new Date().toISOString().replace(/\..+/, '+00:00');
    const externalId = `EXT-${Date.now()}`;

    const bodyObj = {
      partnerReferenceNo: orderId,
      merchantId: merchantId,
      terminalId: 'A01',
      amount: {
        value: `${amount}.00`,
        currency: 'IDR',
      },
    };
    const body = JSON.stringify(bodyObj);

    // 3. Build symmetric signature (HMAC-SHA512)
    const bodyHash = crypto.createHash('sha256').update(body).digest('hex').toLowerCase();
    const stringToSign = `POST:${targetPath}:${accessToken}:${bodyHash}:${timestamp}`;
    const signature = crypto.createHmac('sha512', secretKey).update(stringToSign).digest('base64');

    const options = {
      hostname: baseUrl,
      path: targetPath,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'X-TIMESTAMP': timestamp,
        'X-SIGNATURE': signature,
        'X-PARTNER-ID': clientId,
        'X-EXTERNAL-ID': externalId,
        'CHANNEL-ID': 'H2H',
        'Content-Type': 'application/json',
      },
    };

    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            this.logger.log(`[SNAP QRIS] Response: ${JSON.stringify(parsed)}`);
            if (parsed.qrContent) {
              resolve(parsed.qrContent);
            } else {
              reject(new Error(`DOKU SNAP QRIS error: ${JSON.stringify(parsed)}`));
            }
          } catch {
            reject(new Error('Failed to parse DOKU SNAP QRIS response'));
          }
        });
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  // ─── DOKU API UTILS ──────────────────────────────────────────────────────────

  private generateUniqueOrderId(tenantId: string): string {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `INV-${tenantId.toUpperCase()}-${Date.now()}-${suffix}`;
  }

  private async releaseReservedPromoBalances(targetId: string, transaction: any): Promise<void> {
    const reservedUsages = await this.promoBalanceUsageRepository.findAll({
      where: {
        voucher_id: targetId,
        status: 'RESERVED',
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    for (const usage of reservedUsages) {
      const refundBack = Number(usage.amount_used || 0);
      if (refundBack > 0) {
        await this.postgresProvider.rawQuery(
          `UPDATE promo_code
           SET remaining_balance = COALESCE(remaining_balance, 0) + :refundBack,
               is_active = CASE WHEN (end_date IS NULL OR end_date > NOW()) THEN true ELSE is_active END,
               updated_at = NOW()
           WHERE id = :promoCodeId`,
          {
            replacements: { refundBack, promoCodeId: usage.promo_code_id },
            transaction,
          },
        );
      }
      await usage.update({ status: 'RELEASED' }, { transaction });
    }
  }

  private async failPendingOrder(tenantId: string, orderId: string): Promise<void> {
    const cleanupTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, cleanupTx);
      const bundleOrder = await this.bundleOrderRepository.findOne({
        where: { payment_id: orderId, payment_status: 'PENDING' },
        lock: cleanupTx.LOCK.UPDATE,
        transaction: cleanupTx,
      });
      if (bundleOrder) {
        await bundleOrder.update(
          { payment_status: 'FAILED', status: 'EXPIRED' },
          { transaction: cleanupTx },
        );
        const childVouchers = await this.voucherRepository.findAll({
          where: { bundle_order_id: bundleOrder.id },
          transaction: cleanupTx,
        });
        await this.voucherRepository.update(
          { payment_status: 'FAILED', status: 'EXPIRED' },
          { where: { bundle_order_id: bundleOrder.id }, transaction: cleanupTx },
        );
        await this.releaseReservedPromoBalances(bundleOrder.id, cleanupTx);
        for (const cv of childVouchers) {
          if (Number(cv.points_used || 0) > 0 && cv.customer_account_id) {
            await this.storefrontService.refundPointsHoldInTx(cleanupTx, {
              customerId: cv.customer_account_id,
              holdSnapshot: cv.points_hold_snapshot,
              referenceType: 'ORDER',
              referenceId: orderId,
              idempotencyPrefix: `order:${orderId}:pts-refund`,
              description: `Pengembalian Poin Bundle Gagal (${orderId})`,
            });
          }
        }
      }
      else {
        const voucher = await this.voucherRepository.findOne({
          where: { payment_id: orderId, payment_status: 'PENDING' },
          lock: cleanupTx.LOCK.UPDATE,
          transaction: cleanupTx,
        });
        if (voucher) {
          await voucher.update(
            { payment_status: 'FAILED', status: 'EXPIRED' },
            { transaction: cleanupTx },
          );
          await this.releaseReservedPromoBalances(voucher.id, cleanupTx);
          if (Number(voucher.points_used || 0) > 0 && voucher.customer_account_id) {
            await this.storefrontService.refundPointsHoldInTx(cleanupTx, {
              customerId: voucher.customer_account_id,
              holdSnapshot: voucher.points_hold_snapshot,
              referenceType: 'ORDER',
              referenceId: orderId,
              idempotencyPrefix: `order:${orderId}:pts-refund`,
              description: `Pengembalian Poin Checkout Gagal (${orderId})`,
            });
          }
        }
      }
      await cleanupTx.commit();
    }
    catch (cleanupErr: any) {
      await cleanupTx.rollback();
      this.logger.error(`[FailPendingOrder] Cleanup error for ${orderId}: ${cleanupErr.message}`);
    }
  }

  private async requestDokuCheckout(payload: any, paymentDueMinutes = 60): Promise<{ payment_url: string }> {
    const clientId = this.configService.get<string>('doku.clientId');
    const secretKey = this.configService.get<string>('doku.secretKey') || '';
    const isProd = this.configService.get<boolean>('doku.isProduction');

    if (!clientId || !secretKey) {
      throw new ServiceUnavailableException(
        'Konfigurasi pembayaran DOKU belum lengkap (DOKU_CLIENT_ID / DOKU_SECRET_KEY belum diisi di .env)',
      );
    }
    
    const baseUrl = isProd ? 'api.doku.com' : 'api-sandbox.doku.com';
    const targetPath = '/checkout/v1/payment';
    const requestId = `REQ-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const timestamp = new Date().toISOString().split('.')[0] + 'Z';

    const fullPayload = {
      ...payload,
      payment: {
        payment_due_date: paymentDueMinutes,
        payment_method_types: ['QRIS'],
      },
    };
    
    const body = JSON.stringify(fullPayload);

    const digest = crypto.createHash('sha256').update(body).digest('base64');
    const signatureComponent = `Client-Id:${clientId}\n` +
                               `Request-Id:${requestId}\n` +
                               `Request-Timestamp:${timestamp}\n` +
                               `Request-Target:${targetPath}\n` +
                               `Digest:${digest}`;

    const signature = crypto
      .createHmac('sha256', secretKey)
      .update(signatureComponent)
      .digest('base64');

    const options = {
      hostname: baseUrl,
      path: targetPath,
      method: 'POST',
      headers: {
        'Client-Id': clientId,
        'Request-Id': requestId,
        'Request-Timestamp': timestamp,
        'Signature': `HMACSHA256=${signature}`,
        'Content-Type': 'application/json',
      },
    };

    return new Promise((resolve, reject) => {
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (parsed.response?.payment?.url) {
              resolve({ payment_url: parsed.response.payment.url });
            } else {
              reject(new Error(`DOKU Checkout error: ${JSON.stringify(parsed)}`));
            }
          } catch {
            reject(new Error('Failed to parse DOKU Checkout response'));
          }
        });
      });

      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  private async ensureTenantExists(tenantId: string): Promise<void> {
    if (!tenantId || !/^[\w-]+$/.test(tenantId)) {
      throw new BadRequestException('Tenant ID tidak valid');
    }
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', tx);
      const [rows] = await this.postgresProvider.rawQuery(
        `SELECT id FROM tenant WHERE id = :tenantId LIMIT 1`,
        { replacements: { tenantId }, transaction: tx },
      );
      await tx.commit();
      if (!rows || (rows as any[]).length === 0) {
        throw new BadRequestException('Tenant ID tidak ditemukan');
      }
    }
    catch (error) {
      try {
        await tx.rollback();
      }
      catch {
        // ignore rollback error
      }
      throw error;
    }
  }

  private verifyDokuWebhookSignature(params: {
    headers: Record<string, any>;
    rawBody?: string;
    body: any;
    defaultTargetPath: string;
    requestTargetPath?: string;
  }): void {
    if (process.env.DOKU_SKIP_WEBHOOK_SIGNATURE === 'true') {
      return;
    }

    const clientId = this.configService.get<string>('doku.clientId');
    const secretKey = this.configService.get<string>('doku.secretKey') || '';
    if (!clientId || !secretKey) {
      throw new ServiceUnavailableException('DOKU webhook credentials not configured');
    }

    const normalizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(params.headers || {})) {
      if (typeof v === 'string') {
        normalizedHeaders[k.toLowerCase()] = v;
      }
      else if (Array.isArray(v) && typeof v[0] === 'string') {
        normalizedHeaders[k.toLowerCase()] = v[0];
      }
    }

    const incomingClientId = normalizedHeaders['client-id'] || '';
    const requestId = normalizedHeaders['request-id'] || '';
    const timestamp = normalizedHeaders['request-timestamp'] || '';
    const incomingSignature = normalizedHeaders['signature'] || '';
    const incomingTarget = normalizedHeaders['request-target'] || '';

    if (!incomingClientId || !requestId || !timestamp || !incomingSignature) {
      throw new UnauthorizedException('Missing DOKU webhook signature headers');
    }

    if (incomingClientId !== clientId) {
      throw new UnauthorizedException('Invalid DOKU Client-Id');
    }

    const payloadText = params.rawBody ?? JSON.stringify(params.body ?? {});
    const digest = crypto.createHash('sha256').update(payloadText, 'utf8').digest('base64');

    let notifyUrlPath: string | undefined;
    const configuredNotifyUrl = this.configService.get<string>('doku.notifyUrl');
    if (configuredNotifyUrl) {
      try {
        notifyUrlPath = new URL(configuredNotifyUrl).pathname;
      }
      catch {
        // ignore invalid notifyUrl
      }
    }

    const candidateTargets = Array.from(
      new Set(
        [
          incomingTarget,
          notifyUrlPath,
          params.defaultTargetPath,
          params.requestTargetPath,
        ]
          .filter((p): p is string => Boolean(p))
          .map(p => p.split('?')[0]),
      ),
    );

    const expectedSignatures = candidateTargets.map(targetPath => {
      const signatureComponent =
        `Client-Id:${clientId}\n` +
        `Request-Id:${requestId}\n` +
        `Request-Timestamp:${timestamp}\n` +
        `Request-Target:${targetPath}\n` +
        `Digest:${digest}`;
      const expectedHmac = crypto
        .createHmac('sha256', secretKey)
        .update(signatureComponent)
        .digest('base64');
      return `HMACSHA256=${expectedHmac}`;
    });

    const incomingBuf = Buffer.from(incomingSignature, 'utf8');
    const matched = expectedSignatures.some(expected => {
      const expectedBuf = Buffer.from(expected, 'utf8');
      return (
        incomingBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(incomingBuf, expectedBuf)
      );
    });

    if (!matched) {
      this.logger.warn(
        `[DokuWebhook] Invalid signature rejected for Request-Id=${requestId} (hasRawBody=${Boolean(params.rawBody)}, targets=${candidateTargets.join(',')}, incomingTarget=${incomingTarget || '-'})`,
      );
      throw new UnauthorizedException('Invalid DOKU webhook signature');
    }
  }

  async handleSubscriptionPaymentNotify(
    tenantId: string,
    body: any,
    webhookContext?: { headers: Record<string, any>; rawBody?: string; requestTargetPath?: string },
  ) {
    if (webhookContext) {
      this.verifyDokuWebhookSignature({
        headers: webhookContext.headers,
        rawBody: webhookContext.rawBody,
        body,
        defaultTargetPath: '/public/payment/notify',
        requestTargetPath: webhookContext.requestTargetPath,
      });
    }

    const { order, transaction } = body;
    const transactionStatus = transaction?.status;

    if (transactionStatus !== 'SUCCESS') {
      return { ok: true };
    }

    const dbTransaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', dbTransaction);

      const [tenants] = await this.postgresProvider.rawQuery(
        `SELECT id, subscription_ends_at, trial_ends_at FROM tenant WHERE id = :tenantId`,
        {
          replacements: { tenantId },
          transaction: dbTransaction,
        }
      );

      if (!tenants || (tenants as any[]).length === 0) {
        await dbTransaction.commit();
        return { ok: true };
      }

      const tenant = (tenants as any[])[0];
      let baseDate = new Date();

      if (tenant.subscription_ends_at && new Date(tenant.subscription_ends_at) > baseDate) {
        baseDate = new Date(tenant.subscription_ends_at);
      }

      const newSubscriptionEndsAt = new Date(baseDate);
      newSubscriptionEndsAt.setDate(newSubscriptionEndsAt.getDate() + 30);

      await this.postgresProvider.rawQuery(
        `UPDATE tenant SET subscription_ends_at = :newSubscriptionEndsAt, status = 'active' WHERE id = :tenantId`,
        {
          replacements: {
            newSubscriptionEndsAt,
            tenantId,
          },
          transaction: dbTransaction,
        }
      );

      await dbTransaction.commit();
      this.logger.log(`[SubscriptionNotify] Successfully extended subscription for tenant: ${tenantId} to ${newSubscriptionEndsAt.toISOString()}`);
      return { ok: true };
    } catch (error: any) {
      await dbTransaction.rollback();
      this.logger.error(`[SubscriptionNotify] Error processing notification: ${error.message}`, error.stack);
      throw error;
    }
  }

  // ─── PAYMENT NOTIFY WEBHOOK (DOKU) ───────────────────────────────────────────

  async handlePaymentNotify(
    tenantId: string,
    body: any,
    webhookContext?: { headers: Record<string, any>; rawBody?: string; requestTargetPath?: string },
  ) {
    if (webhookContext) {
      this.verifyDokuWebhookSignature({
        headers: webhookContext.headers,
        rawBody: webhookContext.rawBody,
        body,
        defaultTargetPath: '/public/payment/notify',
        requestTargetPath: webhookContext.requestTargetPath,
      });
    }

    await this.ensureTenantExists(tenantId);

    const { order, transaction } = body;
    const orderId = order?.invoice_number;
    const transactionStatus = transaction?.status;

    const dbTransaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, dbTransaction);

      // Handle Wallet Topup webhook (TOPUP-TENANTID-...)
      if (String(orderId || '').startsWith('TOPUP-')) {
        const handled = await this.storefrontService.processWalletTopupNotify(
          tenantId,
          orderId,
          transactionStatus,
          dbTransaction,
        );
        await dbTransaction.commit();
        if (handled) return { ok: true };
        return { ok: true };
      }

      // Handle Multi-Item Cart Order webhook (CART-TENANTID-...)
      if (String(orderId || '').startsWith('CART-')) {
        const cartRes = await this.storefrontService.processCartOrderNotify(
          tenantId,
          orderId,
          transactionStatus,
          dbTransaction,
        );
        await dbTransaction.commit();
        if (cartRes.affiliateNotifyPayload) {
          this.affiliateService.sendCommissionNotification(cartRes.affiliateNotifyPayload).catch(() => {});
        }
        if (cartRes.paidNotifyPayload) {
          this.storefrontService.dispatchCartOrderNotifications(tenantId, cartRes.paidNotifyPayload);
        }
        return { ok: true };
      }

      // Lock bundle_order row first to serialize concurrent DOKU webhooks
      await this.postgresProvider.rawQuery(
        `SELECT id FROM bundle_order WHERE payment_id = :orderId FOR UPDATE`,
        {
          replacements: { orderId },
          transaction: dbTransaction,
        },
      );

      // Check if this payment belongs to a bundle order first
      const bundleOrder = await this.bundleOrderRepository.findOne({
        where: { payment_id: orderId },
        include: [{ model: ProductBundle, as: 'bundle' }],
        transaction: dbTransaction,
      });

      if (bundleOrder) {
        const isPaid = transactionStatus === 'SUCCESS';
        const isExpiredOrFailed = transactionStatus === 'FAILED' || transactionStatus === 'EXPIRED';
        let shouldSendBundleNotif = false;

        let bundleAffiliateNotify: AffiliateNotifyPayload | null = null;
        if (isPaid && bundleOrder.payment_status !== 'PAID') {
          shouldSendBundleNotif = true;
          await bundleOrder.update(
            { payment_status: 'PAID', status: 'UNUSED' },
            { transaction: dbTransaction },
          );
          await this.voucherRepository.update(
            { payment_status: 'PAID', status: 'UNUSED' },
            { where: { bundle_order_id: bundleOrder.id }, transaction: dbTransaction },
          );
          await this.flashSaleService.incrementSoldCount(
            bundleOrder.flash_sale_item_id,
            dbTransaction,
          );

          if (bundleOrder.promo_code_id) {
            await this.postgresProvider.rawQuery(
              `UPDATE promo_code SET current_usage = current_usage + 1 WHERE id = :id`,
              {
                replacements: { id: bundleOrder.promo_code_id },
                transaction: dbTransaction,
              },
            );
            await this.promoBalanceUsageRepository.update(
              { status: 'USED' },
              {
                where: {
                  voucher_id: bundleOrder.id,
                  status: 'RESERVED',
                },
                transaction: dbTransaction,
              },
            );
          }

          const bundleCashPaid = Number(transaction?.amount ?? order?.amount ?? 0);
          await this.trafficService.markOrderConvertedInTx(dbTransaction, tenantId, {
            transactionId: bundleOrder.transaction_id || orderId,
            paidAmount: bundleCashPaid,
          });
          const bundleRefMeta = await this.affiliateService.readOrderReferralMetadataInTx(
            dbTransaction,
            tenantId,
            bundleOrder.transaction_id || orderId,
          );
          const firstChildVoucher = await this.voucherRepository.findOne({
            where: { bundle_order_id: bundleOrder.id },
            transaction: dbTransaction,
          });
          bundleAffiliateNotify = await this.affiliateService.processOrderCommissionInTx(
            dbTransaction,
            tenantId,
            {
              orderId: bundleOrder.transaction_id || orderId,
              customerAccountId: firstChildVoucher?.customer_account_id || null,
              buyerEmail: bundleOrder.buyer_email,
              buyerWhatsapp: bundleOrder.buyer_whatsapp,
              cashPaidAmount: bundleCashPaid > 0 ? bundleCashPaid : bundleRefMeta.totalPrice,
              referralCode: bundleRefMeta.referralCode,
              visitorId: bundleRefMeta.visitorId,
            },
          );
        }
        else if (isExpiredOrFailed && bundleOrder.payment_status !== 'PAID') {
          await bundleOrder.update(
            { payment_status: 'FAILED', status: 'EXPIRED' },
            { transaction: dbTransaction },
          );
          const childVouchers = await this.voucherRepository.findAll({
            where: { bundle_order_id: bundleOrder.id },
            transaction: dbTransaction,
          });
          await this.voucherRepository.update(
            { payment_status: 'FAILED', status: 'EXPIRED' },
            { where: { bundle_order_id: bundleOrder.id }, transaction: dbTransaction },
          );

          await this.releaseReservedPromoBalances(bundleOrder.id, dbTransaction);
          for (const cv of childVouchers) {
            if (Number(cv.points_used || 0) > 0 && cv.customer_account_id) {
              await this.storefrontService.refundPointsHoldInTx(dbTransaction, {
                customerId: cv.customer_account_id,
                holdSnapshot: cv.points_hold_snapshot,
                referenceType: 'ORDER',
                referenceId: orderId,
                idempotencyPrefix: `order:${orderId}:pts-refund`,
                description: `Pengembalian Poin Bundle Gagal/Kadaluarsa (${orderId})`,
              });
            }
          }
        }

        const siteName = shouldSendBundleNotif
          ? await this.resolveEmailSiteName(tenantId, dbTransaction)
          : 'Digital Premium';

        await dbTransaction.commit();
        if (bundleAffiliateNotify) {
          this.affiliateService.sendCommissionNotification(bundleAffiliateNotify).catch(() => {});
        }

        if (shouldSendBundleNotif) {
          const bundleProductName = `Paket Bundle: ${bundleOrder.bundle?.name || 'Bundling'}`;
          if (bundleOrder.buyer_whatsapp) {
            this.crmSyncService
              .handleOrderEvent(tenantId, {
                buyerWhatsapp: bundleOrder.buyer_whatsapp,
                transactionId: bundleOrder.transaction_id || orderId,
                totalPrice: Number(transaction?.amount ?? order?.amount ?? 0),
                isPaid: true,
              })
              .catch(() => {});

            this.whatsappService
              .sendVoucherCode({
                buyerPhone: bundleOrder.buyer_whatsapp,
                buyerName: bundleOrder.buyer_name,
                voucherCode: bundleOrder.id,
                productName: bundleProductName,
                expiredAt: bundleOrder.expired_at,
                tenantId,
              })
              .catch(err =>
                this.logger.error(`[WA] Gagal kirim bundle ${bundleOrder.id}:`, err),
              );
          }

          this.sendPaymentConfirmationEmail(
            tenantId,
            bundleOrder.buyer_email,
            bundleOrder.buyer_name,
            bundleOrder.id,
            bundleProductName,
            bundleOrder.expired_at,
            siteName,
          ).catch((err) => {
            this.logger.error(`[PaymentNotify] Failed to send bundle email: ${err.message}`);
          });
        }

        return { ok: true };
      }

      // Lock voucher row first to serialize concurrent DOKU webhooks
      await this.postgresProvider.rawQuery(
        `SELECT id FROM voucher WHERE payment_id = :orderId FOR UPDATE`,
        {
          replacements: { orderId },
          transaction: dbTransaction,
        },
      );

      const voucher = await this.voucherRepository.findOne({
        where: { payment_id: orderId },
        include: [{ model: ProductVariant, as: 'product_variant', include: [{ model: Product, as: 'product' }] }],
        transaction: dbTransaction,
      });
      
      this.logger.log(`[PaymentNotify DEBUG] Searching for voucher with payment_id: ${orderId}. Found: ${voucher ? voucher.id : 'NOT FOUND'}`);
      
      if (!voucher) {
        await dbTransaction.commit();
        this.logger.log(`[PaymentNotify DEBUG] Early exit because voucher not found.`);
        return { ok: true };
      }

      const isPaid = transactionStatus === 'SUCCESS';
      const isExpiredOrFailed = transactionStatus === 'FAILED' || transactionStatus === 'EXPIRED';

      this.logger.log(`[PaymentNotify DEBUG] Evaluated status: isPaid=${isPaid}, isExpiredOrFailed=${isExpiredOrFailed}`);

      let shouldSendEmail = false;
      let singleAffiliateNotify: AffiliateNotifyPayload | null = null;
      if (isPaid && voucher.payment_status !== 'PAID') {
        this.logger.log(`[PaymentNotify DEBUG] Updating voucher ${voucher.id} to PAID and UNUSED`);
        shouldSendEmail = true;
        await voucher.update({ payment_status: 'PAID', status: 'UNUSED' }, { transaction: dbTransaction });
        await this.flashSaleService.incrementSoldCount(
          voucher.flash_sale_item_id,
          dbTransaction,
        );

        // Update promo code usage if applicable
        if (voucher.promo_code_id) {
          await this.postgresProvider.rawQuery(
            `UPDATE promo_code SET current_usage = current_usage + 1 WHERE id = :id`,
            {
              replacements: { id: voucher.promo_code_id },
              transaction: dbTransaction,
            },
          );

          await this.promoBalanceUsageRepository.update(
            { status: 'USED' },
            {
              where: {
                voucher_id: voucher.id,
                status: 'RESERVED',
              },
              transaction: dbTransaction,
            },
          );
        }

        const singleCashPaid = Number(transaction?.amount ?? order?.amount ?? 0);
        await this.trafficService.markOrderConvertedInTx(dbTransaction, tenantId, {
          transactionId: voucher.transaction_id || orderId,
          paidAmount: singleCashPaid,
        });
        const singleRefMeta = await this.affiliateService.readOrderReferralMetadataInTx(
          dbTransaction,
          tenantId,
          voucher.transaction_id || orderId,
        );
        singleAffiliateNotify = await this.affiliateService.processOrderCommissionInTx(
          dbTransaction,
          tenantId,
          {
            orderId: voucher.transaction_id || orderId,
            customerAccountId: voucher.customer_account_id || null,
            buyerEmail: voucher.buyer_email,
            buyerWhatsapp: voucher.buyer_whatsapp,
            cashPaidAmount: singleCashPaid > 0 ? singleCashPaid : singleRefMeta.totalPrice,
            referralCode: singleRefMeta.referralCode,
            visitorId: singleRefMeta.visitorId,
          },
        );
      }
      else if (isExpiredOrFailed && voucher.payment_status !== 'PAID') {
        await voucher.update(
          { payment_status: 'FAILED', status: 'EXPIRED' },
          { transaction: dbTransaction },
        );

        // Release reserved promo balance if payment failed or expired
        await this.releaseReservedPromoBalances(voucher.id, dbTransaction);
        if (Number(voucher.points_used || 0) > 0 && voucher.customer_account_id) {
          await this.storefrontService.refundPointsHoldInTx(dbTransaction, {
            customerId: voucher.customer_account_id,
            holdSnapshot: voucher.points_hold_snapshot,
            referenceType: 'ORDER',
            referenceId: orderId,
            idempotencyPrefix: `order:${orderId}:pts-refund`,
            description: `Pengembalian Poin Pembayaran Gagal/Kadaluarsa (${orderId})`,
          });
        }
      }

      const siteName = shouldSendEmail
        ? await this.resolveEmailSiteName(tenantId, dbTransaction)
        : 'Digital Premium';

      await dbTransaction.commit();
      if (singleAffiliateNotify) {
        this.affiliateService.sendCommissionNotification(singleAffiliateNotify).catch(() => {});
      }

      if (shouldSendEmail) {
        if (voucher.buyer_whatsapp) {
          this.crmSyncService
            .handleOrderEvent(tenantId, {
              buyerWhatsapp: voucher.buyer_whatsapp,
              transactionId: voucher.transaction_id || orderId,
              totalPrice: Number(transaction?.amount ?? order?.amount ?? 0),
              isPaid: true,
            })
            .catch(() => {});
        }

        const productName = `${(voucher.product_variant as any)?.product?.name ?? 'Produk'} - ${voucher.product_variant?.name ?? ''}`;
        
        // Kirim WhatsApp (non-blocking)
        if (voucher.buyer_whatsapp) {
          this.whatsappService
            .sendVoucherCode({
              buyerPhone: voucher.buyer_whatsapp,
              buyerName: voucher.buyer_name,
              voucherCode: String(voucher.id),
              productName: productName,
              expiredAt: voucher.expired_at,
              tenantId: tenantId,
            })
            .catch(err =>
              this.logger.error(`[WA] Gagal kirim voucher ${voucher.id} (non-fatal):`, err),
            );
        }

        // Kirim Email
        this.logger.log(`[PaymentNotify] Sending confirmation email for voucher ${voucher.id} to ${voucher.buyer_email}`);
        this.sendPaymentConfirmationEmail(
          tenantId,
          voucher.buyer_email,
          voucher.buyer_name,
          voucher.id,
          productName,
          voucher.expired_at,
          siteName,
        ).catch((err) => {
          this.logger.error(`[PaymentNotify] Failed to send email for voucher ${voucher.id}: ${err.message}`);
        });
      }

      return { ok: true };
    }
    catch (error) {
      await dbTransaction.rollback();
      throw error;
    }
  }

  // ─── PAYOUT NOTIFY WEBHOOK (DOKU) ───────────────────────────────────────────

  async handlePayoutNotify(
    tenantId: string,
    withdrawalRequestId: string,
    body: any,
    headers: { signature: string; requestId: string; timestamp: string; clientId?: string; rawBody?: string; requestTargetPath?: string },
  ) {
    await this.ensureTenantExists(tenantId);

    this.verifyDokuWebhookSignature({
      headers: {
        'client-id': headers.clientId || this.configService.get<string>('doku.clientId') || '',
        'request-id': headers.requestId || '',
        'request-timestamp': headers.timestamp || '',
        signature: headers.signature || '',
      },
      rawBody: headers.rawBody,
      body,
      defaultTargetPath: '/public/webhook/doku/payout',
      requestTargetPath: headers.requestTargetPath,
    });

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      
      // Determine status from payload. DOKU Payout usually sends SUCCESS or FAILED.
      // DOKU Payouts notification usually has status in transaction.status or similar.
      const statusStr = (body.transaction?.status || body.payouts?.[0]?.status || body.status || '').toUpperCase();
      let newStatus: 'SUCCESS' | 'FAILED' | null = null;
      
      if (statusStr === 'SUCCESS' || statusStr === 'SUCCESSFUL' || statusStr === 'COMPLETED') {
        newStatus = 'SUCCESS';
      } else if (statusStr === 'FAILED' || statusStr === 'REJECTED') {
        newStatus = 'FAILED';
      }

      if (newStatus) {
        await this.postgresProvider.rawQuery(
          `UPDATE withdrawal_request SET status = :status, updated_at = NOW() WHERE id = :id`,
          { replacements: { status: newStatus, id: withdrawalRequestId }, transaction: tx }
        );
        this.logger.log(`[PayoutNotify] Updated WD Request ${withdrawalRequestId} to ${newStatus}`);
      }

      await tx.commit();
      return { ok: true };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  // ─── CHECK PAYMENT STATUS ────────────────────────────────────────────────────

  async checkPaymentStatus(tenantId: string, orderId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      if (orderId.startsWith('TOPUP-')) {
        const topupStatus = await this.storefrontService.getTopupStatus(tenantId, orderId, transaction);
        if (!topupStatus) throw new NotFoundException('Top up tidak ditemukan');
        await transaction.commit();
        return topupStatus;
      }

      if (orderId.startsWith('CART-')) {
        const cartStatus = await this.storefrontService.getCartOrderStatus(tenantId, orderId, transaction);
        if (!cartStatus) throw new NotFoundException('Pesanan keranjang tidak ditemukan');
        await transaction.commit();
        return cartStatus;
      }

      const bundleOrder = await this.bundleOrderRepository.findOne({
        where: { payment_id: orderId },
        transaction,
      });

      if (bundleOrder) {
        await transaction.commit();
        return {
          order_id: orderId,
          payment_status: bundleOrder.payment_status,
          voucher_code: bundleOrder.payment_status === 'PAID' ? bundleOrder.id : null,
          is_bundle: true,
        };
      }

      const voucher = await this.voucherRepository.findOne({
        where: { payment_id: orderId },
        transaction,
      });

      if (!voucher) {
        throw new NotFoundException('Pesanan tidak ditemukan');
      }

      await transaction.commit();
      return {
        order_id: orderId,
        payment_status: voucher.payment_status,
        voucher_code: voucher.payment_status === 'PAID' ? voucher.id : null,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // ─── GET VOUCHER BY CODE ─────────────────────────────────────────────────────

  private formatVoucherAccountData(voucher: Voucher) {
    const user = (voucher.transaction_item as any)?.user;
    const isExpired = Boolean(user && user.expired_at && new Date() > new Date(user.expired_at));

    const accountData = (user && !isExpired) ? {
      email: user.account?.email?.email,
      password: user.account?.account_password,
      profile_name: user.profile?.name,
      expired_at: user.expired_at,
      metadata: (() => {
        try {
          return user.profile?.metadata ? JSON.parse(user.profile.metadata) : {};
        } catch {
          return {};
        }
      })(),
    } : null;

    return { account: accountData, is_expired: isExpired };
  }

  private sanitizePublicVoucher(voucher: Voucher) {
    const plain = typeof voucher.toJSON === 'function' ? voucher.toJSON() : { ...(voucher as any) };
    return {
      ...plain,
      buyer_name: plain.buyer_name ? maskBuyerName(String(plain.buyer_name), 'ASTERISK', 'landing') : null,
      buyer_email: null,
      buyer_whatsapp: null,
    };
  }

  private sanitizePublicBundleOrder(bundleOrder: BundleOrder) {
    const plain = typeof bundleOrder.toJSON === 'function' ? bundleOrder.toJSON() : { ...(bundleOrder as any) };
    return {
      ...plain,
      buyer_name: plain.buyer_name ? maskBuyerName(String(plain.buyer_name), 'ASTERISK', 'landing') : null,
      buyer_email: null,
      buyer_whatsapp: null,
    };
  }

  private async fetchFormattedChildVouchers(
    whereClause: Record<string, any>,
    transaction: any,
  ) {
    const childVouchers = await this.voucherRepository.findAll({
      where: whereClause,
      include: [
        {
          model: ProductVariant,
          as: 'product_variant',
          include: [
            { model: Product, as: 'product' },
            { model: Tutorial, as: 'tutorial' },
          ],
        },
        {
          model: TransactionItem,
          as: 'transaction_item',
          include: [
            {
              model: AccountUser,
              as: 'user',
              include: [
                {
                  model: Account,
                  as: 'account',
                  include: [{ model: Email, as: 'email' }],
                },
                {
                  model: AccountProfile,
                  as: 'profile',
                },
              ],
            },
          ],
        },
      ],
      order: [['created_at', 'ASC'], ['id', 'ASC']],
      transaction,
    });

    const items = childVouchers.map((cv) => {
      const { account, is_expired } = this.formatVoucherAccountData(cv);
      return {
        voucher: this.sanitizePublicVoucher(cv),
        account,
        is_expired,
      };
    });

    return { childVouchers, items };
  }

  async getVoucher(tenantId: string, code: string) {
    const normalizedCode = (code || '').trim();
    if (normalizedCode.length < 6) {
      throw new BadRequestException('Kode voucher tidak valid');
    }
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      // 0. Check if code refers to a storefront cart order (CART-...)
      if (normalizedCode.toUpperCase().startsWith('CART-')) {
        await this.storefrontService.ensureStorefrontSchema(tenantId, transaction);
        const cartRows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM storefront_order WHERE UPPER(order_number) = UPPER(:code) LIMIT 1`,
          { replacements: { code: normalizedCode }, type: QueryTypes.SELECT, transaction },
        )) as unknown as any[];

        const cartOrder = cartRows?.[0];
        if (cartOrder) {
          const { childVouchers, items } = await this.fetchFormattedChildVouchers(
            { storefront_order_id: cartOrder.id },
            transaction,
          );
          const anyUnused = childVouchers.some((v) => v.status === 'UNUSED');
          const anyUsed = childVouchers.some((v) => v.status === 'USED');
          const derivedStatus = anyUnused ? (anyUsed ? 'PARTIAL' : 'UNUSED') : (anyUsed ? 'USED' : 'EXPIRED');

          await transaction.commit();
          return {
            is_cart_order: true,
            is_bundle: true,
            order: {
              id: cartOrder.id,
              order_number: cartOrder.order_number,
              total_amount: Number(cartOrder.total_amount || 0),
              wallet_amount_used: Number(cartOrder.wallet_amount_used || 0),
              payment_method: cartOrder.payment_method,
              payment_status: cartOrder.payment_status,
              paid_at: cartOrder.paid_at,
              status: derivedStatus,
            },
            bundle_order: {
              id: cartOrder.order_number,
              payment_status: cartOrder.payment_status,
              status: derivedStatus,
              buyer_name: cartOrder.buyer_name
                ? maskBuyerName(String(cartOrder.buyer_name), 'ASTERISK', 'landing')
                : null,
              bundle: {
                name: `Pesanan Keranjang (${childVouchers.length} Voucher)`,
              },
            },
            items,
          };
        }
      }

      // 1. Check if code refers to a bundle order (BND-...)
      const bundleOrder = await this.bundleOrderRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        include: [{ model: ProductBundle, as: 'bundle' }],
        transaction,
      });

      if (bundleOrder) {
        const { items } = await this.fetchFormattedChildVouchers(
          { bundle_order_id: bundleOrder.id },
          transaction,
        );

        await transaction.commit();
        return {
          is_bundle: true,
          bundle_order: this.sanitizePublicBundleOrder(bundleOrder),
          items,
        };
      }

      const voucher = await this.voucherRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [
              { model: Product, as: 'product' },
              { model: Tutorial, as: 'tutorial' }
            ],
          },
          {
            model: TransactionItem,
            as: 'transaction_item',
            include: [
              {
                model: AccountUser,
                as: 'user',
                include: [
                  {
                    model: Account,
                    as: 'account',
                    include: [{ model: Email, as: 'email' }],
                  },
                  {
                    model: AccountProfile,
                    as: 'profile',
                  },
                ],
              },
            ],
          },
        ],
        transaction,
      });

      if (!voucher) {
        throw new NotFoundException('Voucher tidak ditemukan');
      }

      const { account: accountData, is_expired: isExpired } =
        this.formatVoucherAccountData(voucher);
      const isRenewalVoucher = (voucher as any).renewal_mode === 'RENEW_TRANSFER';
      const sanVoucher = this.sanitizePublicVoucher(voucher);

      await transaction.commit();

      let renewalJob: any = null;
      if (isRenewalVoucher) {
        try {
          const renewalStatus = await this.netflixRenewalService.getRenewalStatusByVoucherCode(
            tenantId,
            voucher.id,
          );
          renewalJob = renewalStatus?.job || null;
        } catch (err: any) {
          this.logger.warn(
            `[GetVoucher] Failed to load renewal status for ${voucher.id}: ${err?.message || err}`,
          );
        }
      }

      return { 
        is_bundle: false,
        voucher: sanVoucher, 
        account: accountData,
        is_expired: isExpired,
        renewal_job: renewalJob,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // ─── REFUND CALCULATOR BY VOUCHER CODE ───────────────────────────────────────

  async calculateRefundByVoucher(
    tenantId: string,
    code: string,
  ): Promise<RefundCalculationResult> {
    const normalizedCode = (code || '').trim();
    if (!normalizedCode) {
      throw new BadRequestException('Kode voucher wajib diisi');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const voucher = await this.voucherRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
          {
            model: Transaction,
            as: 'transaction',
            attributes: ['id', 'total_price'],
          },
          {
            model: TransactionItem,
            as: 'transaction_item',
            attributes: ['id', 'account_user_id'],
            include: [
              {
                model: AccountUser,
                as: 'user',
                attributes: ['id', 'status', 'created_at', 'expired_at'],
              },
            ],
          },
        ],
        transaction,
      });

      if (!voucher) {
        throw new NotFoundException('Kode voucher tidak ditemukan');
      }

      const variant = voucher.product_variant;
      const accountUser = (voucher.transaction_item as any)?.user;

      const existingRefund = await this.refundRecordRepository.findOne({
        where: { voucher_id: voucher.id },
        include: [{ model: PromoCode, as: 'promo_code' }],
        transaction,
      });

      const effectiveStatus =
        existingRefund?.status === 'COMPLETED' ? 'REFUNDED' : voucher.status;

      const effectivePurchasePrice =
        voucher.allocated_price && Number(voucher.allocated_price) > 0
          ? Number(voucher.allocated_price)
          : (voucher.transaction?.total_price ?? null);

      const result = calculateRefund({
        voucherCode: voucher.id,
        status: effectiveStatus,
        paymentStatus: voucher.payment_status,
        productName: variant?.product?.name || 'Produk',
        variantName: variant?.name || 'Varian',
        originalPrice: Number(variant?.price ?? 0),
        discountAmount: Number(voucher.discount_amount ?? 0),
        transactionTotalPrice: effectivePurchasePrice,
        variantDurationMs: Number(variant?.duration ?? 0),
        startedAt: accountUser?.created_at ?? voucher.used_at ?? null,
        expiredAt:
          accountUser?.expired_at
          ?? (voucher.status === 'USED' ? voucher.expired_at : null),
      });

      if (existingRefund) {
        const promo = existingRefund.promo_code;
        result.refund_info = {
          method: existingRefund.method,
          status: existingRefund.status,
          refund_amount: Number(existingRefund.refund_amount || 0),
          refunded_at: new Date(existingRefund.updated_at || existingRefund.created_at).toISOString(),
          note: existingRefund.note ?? null,
          promo_code_masked: promo?.code ? maskPromoCode(promo.code) : null,
          promo_initial_balance: promo?.initial_balance ?? null,
          promo_remaining_balance: promo?.remaining_balance ?? null,
          promo_expires_at: promo?.end_date ? new Date(promo.end_date).toISOString() : null,
          promo_is_active: promo ? Boolean(promo.is_active) : null,
        };

        if (existingRefund.status === 'PENDING') {
          result.eligible = false;
          result.ineligible_reason =
            'Pengajuan refund menjadi kode promo sedang menunggu persetujuan admin.';
        }
      }

      await transaction.commit();
      return result;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async claimRefundAsPromo(
    tenantId: string,
    code: string,
    dto: ClaimRefundPromoDto,
  ) {
    const normalizedCode = (code || '').trim();
    if (!normalizedCode) {
      throw new BadRequestException('Kode voucher wajib diisi');
    }
    const buyerReason = (dto.reason || '').trim();
    if (!buyerReason) {
      throw new BadRequestException('Alasan atau kendala pengajuan refund wajib diisi');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      // Lock voucher row to prevent duplicate concurrent submissions
      const lockedVoucher = await this.voucherRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (!lockedVoucher) {
        throw new NotFoundException('Kode voucher tidak ditemukan');
      }

      const existingRefund = await this.refundRecordRepository.findOne({
        where: { voucher_id: lockedVoucher.id },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (existingRefund?.status === 'PENDING') {
        throw new BadRequestException(
          'Pengajuan refund untuk voucher ini sedang menunggu persetujuan admin.',
        );
      }

      if (existingRefund?.status === 'COMPLETED' || lockedVoucher.status === 'REFUNDED') {
        throw new BadRequestException('Voucher ini sudah pernah direfund sebelumnya.');
      }

      const isOwner = verifyVoucherOwnership(
        dto.verification,
        lockedVoucher.buyer_whatsapp,
        lockedVoucher.buyer_email,
        lockedVoucher.buyer_name,
      );
      if (!isOwner) {
        throw new BadRequestException(
          'Verifikasi tidak cocok. Masukkan 4 digit terakhir nomor WhatsApp atau email pembelian Anda.',
        );
      }

      const [variant, txnRecord, txnItem] = await Promise.all([
        this.productVariantRepository.findByPk(lockedVoucher.product_variant_id, {
          include: [{ model: Product, as: 'product' }],
          transaction,
        }),
        lockedVoucher.transaction_id
          ? this.transactionRepository.findByPk(lockedVoucher.transaction_id, {
              attributes: ['id', 'total_price'],
              transaction,
            })
          : Promise.resolve(null),
        lockedVoucher.transaction_item_id
          ? this.transactionItemRepository.findByPk(lockedVoucher.transaction_item_id, {
              include: [{ model: AccountUser, as: 'user' }],
              transaction,
            })
          : Promise.resolve(null),
      ]);

      const effectivePurchasePrice =
        lockedVoucher.allocated_price && Number(lockedVoucher.allocated_price) > 0
          ? Number(lockedVoucher.allocated_price)
          : (txnRecord?.total_price ?? null);

      const accountUser = (txnItem as any)?.user as AccountUser | undefined;
      const calc = calculateRefund({
        voucherCode: lockedVoucher.id,
        status: lockedVoucher.status,
        paymentStatus: lockedVoucher.payment_status,
        productName: variant?.product?.name || 'Produk',
        variantName: variant?.name || 'Varian',
        originalPrice: Number(variant?.price ?? 0),
        discountAmount: Number(lockedVoucher.discount_amount ?? 0),
        transactionTotalPrice: effectivePurchasePrice,
        variantDurationMs: Number(variant?.duration ?? 0),
        startedAt: accountUser?.created_at ?? lockedVoucher.used_at ?? null,
        expiredAt:
          accountUser?.expired_at
          ?? (lockedVoucher.status === 'USED' ? lockedVoucher.expired_at : null),
      });

      if (!calc.eligible || calc.total_refund <= 0) {
        throw new BadRequestException(
          calc.ineligible_reason || 'Voucher ini tidak memenuhi syarat untuk pengajuan refund.',
        );
      }

      // Create PENDING refund request (or re-open previously REJECTED request)
      if (existingRefund && existingRefund.status === 'REJECTED') {
        await existingRefund.update(
          {
            method: 'PROMO_CODE',
            status: 'PENDING',
            refund_amount: calc.total_refund,
            promo_code_id: null,
            note: buyerReason,
          },
          { transaction },
        );
      }
      else {
        await this.refundRecordRepository.create(
          {
            voucher_id: lockedVoucher.id,
            method: 'PROMO_CODE',
            status: 'PENDING',
            refund_amount: calc.total_refund,
            promo_code_id: null,
            note: buyerReason,
          },
          { transaction },
        );
      }

      await transaction.commit();

      return {
        status: 'PENDING',
        voucher_code: lockedVoucher.id,
        refund_amount: calc.total_refund,
        product_name: calc.product_name,
        variant_name: calc.variant_name,
        reason: buyerReason,
        message:
          'Pengajuan refund ke kode promo berhasil dikirim! Mohon tunggu persetujuan admin.',
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async revealRefundPromo(
    tenantId: string,
    code: string,
    dto: RevealRefundPromoDto,
  ) {
    const normalizedCode = (code || '').trim();
    if (!normalizedCode) {
      throw new BadRequestException('Kode voucher wajib diisi');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const voucher = await this.voucherRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        transaction,
      });

      if (!voucher) {
        throw new NotFoundException('Kode voucher tidak ditemukan');
      }

      const refundRecord = await this.refundRecordRepository.findOne({
        where: { voucher_id: voucher.id, status: 'COMPLETED', method: 'PROMO_CODE' },
        include: [{ model: PromoCode, as: 'promo_code' }],
        transaction,
      });

      if (!refundRecord || !refundRecord.promo_code) {
        throw new NotFoundException('Kode promo refund belum tersedia atau belum disetujui admin');
      }

      const isOwner = verifyVoucherOwnership(
        dto.verification,
        voucher.buyer_whatsapp,
        voucher.buyer_email,
        voucher.buyer_name,
      );
      if (!isOwner) {
        throw new BadRequestException(
          'Verifikasi tidak cocok. Masukkan 4 digit terakhir nomor WhatsApp atau email pembelian Anda.',
        );
      }

      const promo = refundRecord.promo_code;
      await transaction.commit();

      return {
        promo_code: promo.code,
        initial_balance: Number(promo.initial_balance ?? promo.value ?? 0),
        remaining_balance: Number(promo.remaining_balance ?? 0),
        expires_at: promo.end_date ? new Date(promo.end_date).toISOString() : null,
        is_active: Boolean(promo.is_active),
        voucher_code: voucher.id,
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  // ─── REDEEM VOUCHER ──────────────────────────────────────────────────────────

  private async redeemSingleVoucherInTransaction(
    voucher: Voucher,
    transaction: any,
    tenantId?: string,
  ) {
    const variant = voucher.product_variant;
    if (!variant) {
      throw new NotFoundException('Varian produk tidak ditemukan');
    }

    const isRenewalTransfer =
      (voucher as any).renewal_mode === 'RENEW_TRANSFER' &&
      Boolean((voucher as any).renewal_source_account_id) &&
      Boolean((voucher as any).renewal_source_profile_id);

    const accounts = await this.accountRepository.findAll({
      where: {
        product_variant_id: voucher.product_variant_id,
        status: { [Op.notIn]: ['disable', 'banned'] },
        subscription_expiry: { [Op.gt]: new Date() },
        freeze_until: null,
        ...(isRenewalTransfer
          ? { id: { [Op.ne]: String((voucher as any).renewal_source_account_id) } }
          : {}),
      },
      include: [
        { model: Email, as: 'email' },
        {
          model: AccountProfile,
          as: 'profile',
          required: true,
        },
      ],
      order: [
        ['subscription_expiry', 'ASC'],
        ['updated_at', 'ASC'],
      ],
      transaction,
    });

    let chosenAccount: Account | null = null;
    let chosenProfile: AccountProfile | null = null;

    for (const account of accounts) {
      const rawProfiles: AccountProfile[] = ((account as any).profile ?? [])
        .slice()
        .sort((a: AccountProfile, b: AccountProfile) => Number(a.id) - Number(b.id));
      const minProfileId = rawProfiles.length > 0 ? Number(rawProfiles[0].id) : 0;

      const candidateProfiles = rawProfiles.filter((profile) => {
        if (!profile.allow_generate) return false;
        if (!isRenewalTransfer) return true;
        // Mode Perpanjang dilarang mendapat Slot 1 (Owner) agar slot lama bisa dihapus & diganti profil hasil transfer
        if ((profile as any).is_owner) return false;
        if ((profile as any).slot_index !== null && (profile as any).slot_index !== undefined && Number((profile as any).slot_index) === 0) {
          return false;
        }
        return Number(profile.id) > minProfileId;
      });

      for (const profile of candidateProfiles) {
        const activeUsers = await this.accountUserRepository.count({
          where: {
            account_profile_id: profile.id,
            status: 'active',
          },
          transaction,
        });
        if (activeUsers < profile.max_user) {
          chosenAccount = account;
          chosenProfile = profile;
          break;
        }
      }
      if (chosenProfile) break;
    }

    if (!chosenAccount || !chosenProfile) {
      const fullLabel = (variant as any).product?.name
        ? `${(variant as any).product.name} - ${variant.name}`
        : variant.name;
      if (isRenewalTransfer) {
        throw new ServiceUnavailableException(
          `Maaf, stok slot khusus Perpanjang (non-Owner) untuk ${fullLabel} sedang habis — sisa slot hanya profil utama. Silakan hubungi admin untuk restock akun baru.`,
        );
      }
      throw new ServiceUnavailableException(
        `Maaf, stok akun untuk ${fullLabel} sedang habis atau semua slot penuh. Hubungi admin.`,
      );
    }

    const expiredAt = new Date(Date.now() + Number(variant.duration));

    const newUser = await this.accountUserRepository.create(
      {
        name: voucher.buyer_name,
        account_id: chosenAccount.id,
        account_profile_id: chosenProfile.id,
        status: 'active',
        expired_at: expiredAt,
      },
      { transaction },
    );

    await this.postgresProvider.rawQuery(
      `
        WITH max_expiry AS (
          SELECT MAX(au.expired_at) AS max_expired_at
          FROM account_user au
          JOIN account_profile ap ON ap.id = au.account_profile_id
          WHERE ap.account_id = :accountId AND au.status = 'active'
        )
        UPDATE account
        SET
          status = 'active',
          batch_start_date = COALESCE(batch_start_date, NOW()),
          batch_end_date = (SELECT max_expired_at FROM max_expiry),
          updated_at = NOW()
        WHERE id = :accountId;
      `,
      {
        type: QueryTypes.UPDATE,
        replacements: { accountId: chosenAccount.id },
        transaction,
      },
    );

    const updatedAccountForTasks = await this.accountRepository.findOne({
      where: { id: chosenAccount.id },
      include: [
        { model: Email, as: 'email' },
        {
          model: ProductVariant,
          as: 'product_variant',
          include: [{ model: Product, as: 'product' }],
        },
      ],
      transaction,
    });

    const accessToken = crypto.randomBytes(32).toString('hex');
    await voucher.update(
      {
        status: 'USED',
        access_token: accessToken,
        used_at: new Date(),
        expired_at: expiredAt,
      },
      { transaction },
    );

    if (voucher.transaction_item_id) {
      await this.transactionItemRepository.update(
        { account_user_id: newUser.id },
        { where: { id: voucher.transaction_item_id }, transaction },
      );
    }
    else if (voucher.payment_id) {
      const txnItem = await this.transactionItemRepository.findOne({
        where: { transaction_id: voucher.payment_id },
        transaction,
      });
      if (txnItem) {
        await txnItem.update({ account_user_id: newUser.id }, { transaction });
        await voucher.update({ transaction_item_id: txnItem.id }, { transaction });
      }
    }

    let renewalJobId: string | null = null;
    if (isRenewalTransfer && tenantId) {
      let sourceProfileName: string | null = null;
      let sourceAccountUserId: string | null = null;
      try {
        const srcRows = (await this.postgresProvider.rawQuery(
          `
            SELECT ap.name AS profile_name, ti.account_user_id
            FROM voucher v_src
            LEFT JOIN transaction_item ti ON ti.id = v_src.transaction_item_id
            LEFT JOIN account_profile ap ON ap.id = :srcProfId
            WHERE UPPER(v_src.id) = UPPER(:srcVoucherId)
            LIMIT 1
          `,
          {
            replacements: {
              srcProfId: (voucher as any).renewal_source_profile_id,
              srcVoucherId: (voucher as any).renewal_source_voucher_id || '',
            },
            type: QueryTypes.SELECT,
            transaction,
          },
        )) as unknown as any[];
        sourceProfileName = srcRows?.[0]?.profile_name || null;
        sourceAccountUserId = srcRows?.[0]?.account_user_id
          ? String(srcRows[0].account_user_id)
          : null;
      } catch {
        // ignore metadata lookup failure
      }

      renewalJobId = await this.netflixRenewalService.enqueueRenewalJobInTx(transaction, tenantId, {
        voucherId: voucher.id,
        customerAccountId: voucher.customer_account_id || null,
        sourceAccountId: String((voucher as any).renewal_source_account_id),
        sourceProfileId: String((voucher as any).renewal_source_profile_id),
        sourceAccountUserId,
        sourceProfileName,
        targetAccountId: String(chosenAccount.id),
        targetProfileId: String(chosenProfile.id),
      });
    }

    return {
      voucher_code: voucher.id,
      access_token: accessToken,
      expired_at: expiredAt,
      email: (chosenAccount as any).email?.email,
      password: chosenAccount.account_password,
      profile_name: chosenProfile.name,
      updatedAccountForTasks,
      renewalJobId,
    };
  }

  private async redeemGroupVouchers(
    tenantId: string,
    transaction: any,
    options: {
      whereClause: Record<string, any>;
      orderCode: string;
      emptyMessage: string;
      successNoun: string;
      buyerWhatsapp?: string | null;
      isCartOrder?: boolean;
      beforeCommit?: () => Promise<void>;
    },
  ) {
    const childVouchers = await this.voucherRepository.findAll({
      where: options.whereClause,
      include: [
        {
          model: ProductVariant,
          as: 'product_variant',
          include: [{ model: Product, as: 'product' }],
        },
      ],
      order: [['created_at', 'ASC'], ['id', 'ASC']],
      transaction,
    });

    const unredeemed = childVouchers.filter(
      v => v.status === 'UNUSED' && v.payment_status === 'PAID',
    );

    if (unredeemed.length === 0) {
      throw new BadRequestException(options.emptyMessage);
    }

    const redeemedResults: any[] = [];
    const accountsForTasks: Account[] = [];

    for (const cv of unredeemed) {
      const res = await this.redeemSingleVoucherInTransaction(cv, transaction, tenantId);
      redeemedResults.push(res);
      if (res.updatedAccountForTasks) {
        accountsForTasks.push(res.updatedAccountForTasks);
      }
    }

    if (options.beforeCommit) {
      await options.beforeCommit();
    }
    await transaction.commit();

    for (const r of redeemedResults) {
      if (r.renewalJobId) {
        this.netflixRenewalService.triggerJobAsync(tenantId, r.renewalJobId);
      }
    }

    for (const acc of accountsForTasks) {
      this.accountService
        .registerAutomaticTasks(tenantId, acc)
        .catch(err =>
          this.logger.error(
            `Failed to register automatic tasks after group redeem for account ${acc.id}: ${err.message}`,
          ),
        );
    }

    if (options.buyerWhatsapp) {
      this.crmSyncService
        .syncCustomerDirectory(tenantId, { filterWaE164: options.buyerWhatsapp })
        .catch(() => {});
    }

    return {
      is_bundle: true,
      ...(options.isCartOrder ? { is_cart_order: true } : {}),
      bundle_code: options.orderCode,
      message: `${redeemedResults.length} ${options.successNoun} berhasil diredeem!`,
      items: redeemedResults.map(r => ({
        voucher_code: r.voucher_code,
        access_token: r.access_token,
        expired_at: r.expired_at,
        email: r.email,
        password: r.password,
        profile_name: r.profile_name,
      })),
    };
  }

  async redeemVoucher(tenantId: string, dto: RedeemVoucherDto) {
    const normalizedCode = (dto.voucher_code || '').trim();
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      // 0. Check if voucher_code is a storefront cart order number (CART-...)
      if (normalizedCode.toUpperCase().startsWith('CART-')) {
        await this.storefrontService.ensureStorefrontSchema(tenantId, transaction);
        const cartRows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM storefront_order WHERE UPPER(order_number) = UPPER(:code) LIMIT 1 FOR UPDATE`,
          { replacements: { code: normalizedCode }, type: QueryTypes.SELECT, transaction },
        )) as unknown as any[];

        const cartOrder = cartRows?.[0];
        if (cartOrder) {
          if (cartOrder.payment_status !== 'PAID') {
            throw new BadRequestException('Pembayaran pesanan keranjang belum selesai.');
          }
          return await this.redeemGroupVouchers(tenantId, transaction, {
            whereClause: { storefront_order_id: cartOrder.id },
            orderCode: cartOrder.order_number,
            emptyMessage: 'Semua voucher di pesanan keranjang ini sudah diredeem atau sudah kadaluarsa.',
            successNoun: 'voucher pesanan keranjang',
            buyerWhatsapp: cartOrder.buyer_whatsapp,
            isCartOrder: true,
          });
        }
      }

      // 1. Check if voucher_code is a bundle code (BND-...)
      const bundleOrder = await this.bundleOrderRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode } },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      if (bundleOrder) {
        if (bundleOrder.payment_status !== 'PAID') {
          throw new BadRequestException('Pembayaran paket bundle belum selesai.');
        }
        return await this.redeemGroupVouchers(tenantId, transaction, {
          whereClause: { bundle_order_id: bundleOrder.id },
          orderCode: bundleOrder.id,
          emptyMessage: 'Semua layanan di paket bundle ini sudah diredeem atau sudah kadaluarsa.',
          successNoun: 'layanan paket bundle',
          buyerWhatsapp: bundleOrder.buyer_whatsapp,
          beforeCommit: async () => {
            await bundleOrder.update({ status: 'USED' }, { transaction });
          },
        });
      }

      // 2. Single voucher redeem
      const voucher = await this.voucherRepository.findOne({
        where: { id: { [Op.iLike]: normalizedCode }, status: 'UNUSED', payment_status: 'PAID' },
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
        ],
        transaction,
      });

      if (!voucher) {
        throw new BadRequestException(
          'Voucher tidak valid, sudah digunakan, atau belum dibayar.',
        );
      }

      const redeemed = await this.redeemSingleVoucherInTransaction(voucher, transaction, tenantId);

      // If this voucher is part of a bundle, update bundleOrder status accordingly
      if (voucher.bundle_order_id) {
        const remainingUnused = await this.voucherRepository.count({
          where: { bundle_order_id: voucher.bundle_order_id, status: 'UNUSED' },
          transaction,
        });
        await this.bundleOrderRepository.update(
          { status: remainingUnused === 0 ? 'USED' : 'PARTIAL' },
          { where: { id: voucher.bundle_order_id }, transaction },
        );
      }

      await transaction.commit();

      if (redeemed.renewalJobId) {
        this.netflixRenewalService.triggerJobAsync(tenantId, redeemed.renewalJobId);
      }

      if (redeemed.updatedAccountForTasks) {
        const accountIdForLog = redeemed.updatedAccountForTasks.id;
        this.accountService
          .registerAutomaticTasks(tenantId, redeemed.updatedAccountForTasks)
          .catch(err =>
            this.logger.error(
              `Failed to register automatic tasks after voucher redeem for account ${accountIdForLog}: ${err.message}`,
            ),
          );
      }

      if (voucher.buyer_whatsapp) {
        this.crmSyncService
          .syncCustomerDirectory(tenantId, { filterWaE164: voucher.buyer_whatsapp })
          .catch(() => {});
      }

      return {
        is_bundle: false,
        message: 'Voucher berhasil diredeem!',
        access_token: redeemed.access_token,
        expired_at: redeemed.expired_at,
        email: redeemed.email,
        password: redeemed.password,
        profile_name: redeemed.profile_name,
        renewal_job_id: redeemed.renewalJobId || null,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // ─── STOCK STATUS ───────────────────────────────────────────────────────────

  async getStockStatus(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      
      // 1. Get low stock threshold from settings
      const thresholdSetting = await this.tenantSettingRepository.findOne({
        where: { key: 'LOW_STOCK_THRESHOLD' },
        transaction,
      });
      const globalThreshold = thresholdSetting ? parseInt(thresholdSetting.value) : 5;

      const variants = await this.productVariantRepository.findAll({ 
        include: [{ model: Product, as: 'product' }],
        transaction, 
      });

      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        transaction,
        variants.map(v => String(v.id)),
      );

      const result: any[] = [];
      for (const v of variants) {
          const availableSlots = stockMap.get(String(v.id)) ?? 0;
          const threshold = v.low_stock_threshold ?? globalThreshold;

          result.push({
            product_variant_id: v.id,
            product_name: (v as any).product?.name || 'Unknown',
            variant_name: v.name,
            stock: availableSlots,
            low_stock: availableSlots <= threshold,
          });
      }

      await transaction.commit();
      return result;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  // ─── EMAIL UTILS ─────────────────────────────────────────────────────────────

  private async resolveEmailSiteName(tenantId: string, transaction?: any): Promise<string> {
    try {
      const setting = await this.tenantSettingRepository.findOne({
        where: { key: 'SITE_NAME' } as any,
        ...(transaction ? { transaction } : {}),
      });
      if (setting?.value?.trim()) {
        return setting.value.trim();
      }
    } catch (e: any) {
      this.logger.warn(`Failed to fetch SITE_NAME for ${tenantId}: ${e?.message}`);
    }
    return 'Digital Premium';
  }

  private async sendPaymentConfirmationEmail(
    tenantId: string,
    email: string,
    buyerName: string,
    voucherCode: string,
    productName: string,
    expiredAt: Date,
    siteName: string,
  ): Promise<void> {
    // Build Redeem URL
    const tenantBaseUrl = await this.getTenantBaseUrl(tenantId);
    const redeemUrl = `${tenantBaseUrl}/redeem?code=${voucherCode}`;

    const expiryFormatted = new Date(expiredAt).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    await this.mailService.sendMail({
      fromName: siteName,
      to: email,
      toName: buyerName,
      subject: `Voucher ${productName} Anda telah berhasil dibuat`,
      html: `
        <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #1e293b; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
          <div style="background: linear-gradient(135deg, #f97316 0%, #ef4444 100%); padding: 40px 20px; text-align: center; color: white;">
            <h1 style="margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.025em;">Voucher Berhasil Dibuat! 🎉</h1>
            <p style="margin: 10px 0 0 0; opacity: 0.9; font-size: 16px;">Terima kasih telah berbelanja di ${siteName}</p>
          </div>
          
          <div style="padding: 32px 24px;">
            <p style="margin: 0 0 20px 0; font-size: 16px;">Halo <strong>${buyerName}</strong>,</p>
            <p style="margin: 0 0 24px 0;">Terima kasih telah melakukan pembelian di <strong>${siteName}</strong>. Berikut adalah detail voucher Anda:</p>
            
            <div style="background-color: #f8fafc; border: 1px solid #f1f5f9; border-radius: 12px; padding: 20px; margin-bottom: 32px;">
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #64748b; font-size: 14px; width: 40%;">Produk</td>
                  <td style="padding: 8px 0; color: #0f172a; font-size: 14px; font-weight: 600;">: ${productName}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #64748b; font-size: 14px;">Kode Voucher</td>
                  <td style="padding: 8px 0; color: #f97316; font-size: 16px; font-weight: 800; letter-spacing: 1px;">: ${voucherCode}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #64748b; font-size: 14px;">Batas Klaim</td>
                  <td style="padding: 8px 0; color: #ef4444; font-size: 14px; font-weight: 600;">: ${expiryFormatted}</td>
                </tr>
              </table>
            </div>

            <h3 style="margin: 0 0 16px 0; font-size: 16px; font-weight: 700; color: #0f172a;">Cara Redeem Voucher:</h3>
            <ol style="margin: 0 0 32px 0; padding-left: 20px; color: #475569;">
              <li style="margin-bottom: 8px;">Klik tombol <strong>"Redeem Voucher"</strong> di bawah ini.</li>
              <li style="margin-bottom: 8px;">Kode voucher akan terisi otomatis (atau masukkan manual jika tidak muncul).</li>
              <li style="margin-bottom: 8px;">Klik <strong>"Cek Sekarang"</strong>, lalu klik <strong>"Aktivasi Voucher"</strong>.</li>
              <li style="margin-bottom: 8px;">Jika berhasil, detail akun yang Anda beli akan muncul seketika.</li>
            </ol>

            <div style="text-align: center; margin-bottom: 32px;">
              <a href="${redeemUrl}" style="display: inline-block; background: linear-gradient(135deg, #f97316 0%, #ef4444 100%); color: white; padding: 16px 40px; border-radius: 12px; text-decoration: none; font-weight: 800; font-size: 16px; box-shadow: 0 10px 15px -3px rgba(249, 115, 22, 0.3);">Redeem Voucher Sekarang</a>
            </div>

            <div style="background-color: #fff7ed; border-left: 4px solid #f97316; padding: 16px; border-radius: 4px; margin-bottom: 32px;">
              <p style="margin: 0; font-size: 13px; color: #9a3412;"><strong>Hati-hati!</strong> Jangan bagikan kode voucher ini kepada siapapun termasuk pihak yang mengaku sebagai admin.</p>
            </div>

            <p style="margin: 0; font-size: 14px; color: #64748b; text-align: center;">Terima kasih,<br><strong>${siteName}</strong></p>
          </div>
          
          <div style="background-color: #f8fafc; padding: 20px; text-align: center; border-top: 1px solid #e2e8f0;">
            <p style="margin: 0; font-size: 12px; color: #94a3b8;">&copy; ${new Date().getFullYear()} ${siteName}. All rights reserved.</p>
          </div>
        </div>
      `,
    });
  }

  private async sendInvoiceEmail(
    email: string,
    buyerName: string,
    paymentUrl: string,
    productName: string,
    amount: number,
  ): Promise<void> {
    const amountFormatted = new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(amount);

    await this.mailService.sendMail({
      fromName: 'Digital Premium',
      to: email,
      toName: buyerName,
      subject: `Invoice Pembayaran ${productName}`,
      text: `Halo ${buyerName}! 👋\n\nTerima kasih telah memesan ${productName}.\n\nTotal Pembayaran: ${amountFormatted}\n\nSilakan selesaikan pembayaran melalui link berikut:\n${paymentUrl}\n\nLink ini akan kadaluarsa dalam 24 jam.\n\nTerima kasih! 🙏`,
      html: `<div style="font-family: sans-serif; line-height: 1.6; color: #333;">
        <h2 style="color: #2196F3;">Invoice Pembayaran 👋</h2>
        <p>Halo <strong>${buyerName}</strong>,</p>
        <p>Terima kasih telah melakukan pemesanan di Digital Premium. Berikut adalah detail pesanan Anda:</p>
        <div style="background: #f4f4f4; padding: 20px; border-radius: 10px; margin: 20px 0;">
          <p style="margin: 5px 0;">📦 <strong>Produk:</strong> ${productName}</p>
          <p style="margin: 5px 0;">💰 <strong>Total:</strong> ${amountFormatted}</p>
        </div>
        <p>Silakan klik tombol di bawah ini untuk menyelesaikan pembayaran Anda:</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${paymentUrl}" style="background: #2196F3; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">Bayar Sekarang</a>
        </div>
        <p style="font-size: 13px; color: #777;">Atau salin link berikut ke browser Anda:<br><code>${paymentUrl}</code></p>
        <p style="font-size: 12px; color: #777; margin-top: 30px;">Jika Anda sudah membayar, silakan abaikan email ini.</p>
      </div>`,
    });
  }

  // ─── GET EMAIL ACCESS FOR BUYER ─────────────────────────────────────────────

  async getEmailAccess(tenantId: string, token: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      // 1. Cari Voucher dulu di schema TENANT
      await this.postgresProvider.setSchema(tenantId, transaction);

      // 1. Find voucher by token
      const voucher = await this.voucherRepository.findOne({
        where: { access_token: token },
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
          {
            model: TransactionItem,
            as: 'transaction_item',
            include: [
              {
                model: AccountUser,
                as: 'user',
                include: [
                  {
                    model: Account,
                    as: 'account',
                    include: [{ model: Email, as: 'email' }],
                  },
                  {
                    model: AccountProfile,
                    as: 'profile',
                  },
                ],
              },
            ],
          },
        ],
        transaction,
      });

      if (!voucher) throw new NotFoundException('Akses tidak ditemukan');

      const user = (voucher.transaction_item as any)?.user;
      if (!user) throw new NotFoundException('Data user tidak ditemukan');

      // Check Expiration
      if (user.expired_at && new Date() > new Date(user.expired_at)) {
        throw new BadRequestException('Masa langganan Anda untuk voucher ini telah berakhir');
      }

      // 2. Security Check (Duration-based)
      // Max 10 minutes session for the tutorial link
      
      // 3. Update access count (Optional but good for stats)
      
      // 2. Ambil daftar subjek yang diizinkan dari schema TENANT (is_public subjects)
      const publicSubjects = await this.emailSubjectRepository.findAll({
        where: { is_public: true },
        transaction,
      });
      
      const productName = (voucher.product_variant as any)?.product?.name?.toLowerCase() || '';
      let allowedSubjectTexts = publicSubjects.map(s => s.subject);

      if (productName.includes('netflix')) {
        allowedSubjectTexts = publicSubjects.filter(s => s.context.includes('NETFLIX')).map(s => s.subject);
      } else if (productName.includes('disney')) {
        allowedSubjectTexts = publicSubjects.filter(s => s.context.includes('DISNEY')).map(s => s.subject);
      } else if (productName.includes('spotify')) {
        allowedSubjectTexts = publicSubjects.filter(s => s.context.includes('SPOTIFY')).map(s => s.subject);
      }

      // 2. Sekarang baru pindah ke schema TENANT untuk mengambil pesan email-nya
      await this.postgresProvider.setSchema(tenantId, transaction);
      const accountEmail = user.account?.email?.email;
      if (!accountEmail) throw new NotFoundException('Email akun tidak ditemukan');

      const messages = await this.emailMessageRepository.findAll({
        where: {
          recipient_email: { [Op.iLike]: accountEmail },
          subject: { [Op.in]: allowedSubjectTexts },
        },
        order: [['email_date', 'DESC']],
        limit: 20,
        transaction,
      });

      // 4. Fetch Tenant Settings for Limit
      const portalLimitSetting = await this.tenantSettingRepository.findOne({ 
        where: { key: 'BUYER_PORTAL_DAILY_LIMIT' },
        transaction 
      });
      const dailyLimit = portalLimitSetting?.value || '10';

      await transaction.commit();

      return {
        account: {
          email: accountEmail,
          profile_name: user.profile?.name,
          expired_at: user.expired_at,
          product_name: productName,
        },
        messages,
        limit: {
          total: parseInt(dailyLimit),
          remaining: parseInt(dailyLimit),
        }
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async convertNetflixCookies(cookiesInput: any, clientIp: string) {
    // 1. Rate Limiting Check (Max 3 conversions per IP per calendar day)
    const todayStr = new Date().toISOString().split('T')[0]; // e.g. "2026-08-17"
    
    // Clean up old entries periodically to prevent memory leak
    if (this.conversionRateLimitMap.size > 1000) {
      for (const [ipKey, record] of this.conversionRateLimitMap.entries()) {
        if (record.date !== todayStr) {
          this.conversionRateLimitMap.delete(ipKey);
        }
      }
    }

    const userRecord = this.conversionRateLimitMap.get(clientIp);
    if (userRecord && userRecord.date === todayStr) {
      if (userRecord.count >= 3) {
        throw new BadRequestException(
          'Batas konversi harian gratis telah tercapai (maksimal 3 kali sehari). Silakan daftar atau masuk ke dashboard untuk konversi tanpa batas!'
        );
      }
    }

    let cookiesList: any[] = [];

    if (typeof cookiesInput === 'string') {
      const trimmed = cookiesInput.trim();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            cookiesList = parsed;
          } else if (parsed && Array.isArray(parsed.cookies)) {
            cookiesList = parsed.cookies;
          } else if (parsed && typeof parsed === 'object') {
            cookiesList = Object.entries(parsed).map(([name, value]) => ({ name, value }));
          }
        } catch (e) {
          // If JSON parse fails, process as semicolon-separated string
        }
      }
      
      if (cookiesList.length === 0) {
        // Parse semicolon separated cookies
        const pairs = trimmed.split(';');
        for (const pair of pairs) {
          const parts = pair.split('=');
          if (parts.length >= 2) {
            cookiesList.push({
              name: parts[0].trim(),
              value: parts.slice(1).join('=').trim()
            });
          }
        }
      }
    } else if (Array.isArray(cookiesInput)) {
      cookiesList = cookiesInput;
    } else if (cookiesInput && typeof cookiesInput === 'object') {
      if (Array.isArray(cookiesInput.cookies)) {
        cookiesList = cookiesInput.cookies;
      } else {
        cookiesList = Object.entries(cookiesInput).map(([name, value]) => ({ name, value }));
      }
    }

    const netflixIdCookie = cookiesList.find((c: any) => c && (c.name === 'NetflixId' || c.key === 'NetflixId'));
    const secureNetflixIdCookie = cookiesList.find((c: any) => c && (c.name === 'SecureNetflixId' || c.key === 'SecureNetflixId'));
    const nfvdidCookie = cookiesList.find((c: any) => c && (c.name === 'nfvdid' || c.key === 'nfvdid'));

    let cookieHeader = '';
    if (netflixIdCookie) {
      const cookieStrings: string[] = [];
      cookieStrings.push(`NetflixId=${netflixIdCookie.value}`);
      if (secureNetflixIdCookie) cookieStrings.push(`SecureNetflixId=${secureNetflixIdCookie.value}`);
      if (nfvdidCookie) cookieStrings.push(`nfvdid=${nfvdidCookie.value}`);
      cookieHeader = cookieStrings.join('; ');
    } else {
      // Fallback: build cookie header from any serialized entries
      if (cookiesList.length > 0) {
        cookieHeader = cookiesList.map(c => `${c.name || c.key || ''}=${c.value || ''}`).filter(Boolean).join('; ');
      } else if (typeof cookiesInput === 'string') {
        cookieHeader = cookiesInput.trim();
      }
    }

    if (!cookieHeader || !cookieHeader.includes('NetflixId=')) {
      throw new BadRequestException('Cookies Netflix tidak valid atau NetflixId tidak ditemukan.');
    }

    const QUERY_PARAMS: Record<string, string> = {
      "appVersion": "15.48.1",
      "config": '{"gamesInTrailersEnabled":"false","isTrailersEvidenceEnabled":"false","cdsMyListSortEnabled":"true","kidsBillboardEnabled":"true","addHorizontalBoxArtToVideoSummariesEnabled":"false","skOverlayTestEnabled":"false","homeFeedTestTVMovieListsEnabled":"false","baselineOnIpadEnabled":"true","trailersVideoIdLoggingFixEnabled":"true","postPlayPreviewsEnabled":"false","bypassContextualAssetsEnabled":"false","roarEnabled":"false","useSeason1AltLabelEnabled":"false","disableCDSSearchPaginationSectionKinds":["searchVideoCarousel"],"cdsSearchHorizontalPaginationEnabled":"true","searchPreQueryGamesEnabled":"true","kidsMyListEnabled":"true","billboardEnabled":"true","useCDSGalleryEnabled":"true","contentWarningEnabled":"true","videosInPopularGamesEnabled":"true","avifFormatEnabled":"false","sharksEnabled":"true"}',
      "device_type": "NFAPPL-02-",
      "esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
      "idiom": "phone",
      "iosVersion": "15.8.5",
      "isTablet": "false",
      "languages": "en-US",
      "locale": "en-US",
      "maxDeviceWidth": "375",
      "model": "saget",
      "modelType": "IPHONE8-1",
      "odpAware": "true",
      "path": '["account","token","default"]',
      "pathFormat": "graph",
      "pixelDensity": "2.0",
      "progressive": "false",
      "responseFormat": "json"
    };

    const urlObj = new URL("https://ios.prod.ftl.netflix.com/iosui/user/15.48");
    for (const [k, v] of Object.entries(QUERY_PARAMS)) {
      urlObj.searchParams.set(k, v);
    }

    const headers = {
      "User-Agent": "Argo/15.48.1 (iPhone; iOS 15.8.5; Scale/2.00)",
      "x-netflix.request.attempt": "1",
      "x-netflix.request.client.user.guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
      "x-netflix.context.profile-guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
      "x-netflix.request.routing": '{"path":"/nq/mobile/nqios/~15.48.0/user","control_tag":"iosui_argo"}',
      "x-netflix.context.app-version": "15.48.1",
      "x-netflix.argo.translated": "true",
      "x-netflix.context.form-factor": "phone",
      "x-netflix.context.sdk-version": "2012.4",
      "x-netflix.client.appversion": "15.48.1",
      "x-netflix.context.max-device-width": "375",
      "x-netflix.context.ab-tests": "",
      "x-netflix.tracing.cl.useractionid": "4DC655F2-9C3C-4343-8229-CA1B003C3053",
      "x-netflix.client.type": "argo",
      "x-netflix.client.ftl.esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
      "x-netflix.context.locales": "en-US",
      "x-netflix.context.top-level-uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
      "x-netflix.client.iosversion": "15.8.5",
      "accept-language": "en-US;q=1",
      "x-netflix.argo.abtests": "",
      "x-netflix.context.os-version": "15.8.5",
      "x-netflix.request.client.context": '{"appState":"foreground"}',
      "x-netflix.context.ui-flavor": "argo",
      "x-netflix.argo.nfnsm": "9",
      "x-netflix.context.pixel-density": "2.0",
      "x-netflix.request.toplevel.uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
      "x-netflix.request.client.timezoneid": "Asia/Dhaka",
      "Cookie": cookieHeader
    };

    try {
      const fetchResponse = await fetch(urlObj.toString(), {
        method: "GET",
        headers: headers
      });

      if (fetchResponse.ok) {
        const resJson = await fetchResponse.json() as any;
        const nftoken = resJson?.value?.account?.token?.default?.token;

        if (nftoken) {
          const pcUrl = `https://www.netflix.com/login?nftoken=${nftoken}`;
          const mobileUrl = `https://www.netflix.com/unsupported?nftoken=${nftoken}`;
          const tvUrl = `https://www.netflix.com/tv9?nftoken=${nftoken}`;
          const generalUrl = `https://www.netflix.com/account?nftoken=${nftoken}`;

          // Create short urls inside master schema
          const masterTx = await this.postgresProvider.transaction();
          try {
            await this.postgresProvider.setSchema('master', masterTx);

            const generateShort = async (url: string) => {
              const code = crypto.randomBytes(4).toString('hex');
              const expiresAt = new Date();
              expiresAt.setHours(expiresAt.getHours() + 24);
              await this.shortUrlRepository.create(
                { id: code, target_url: url, expires_at: expiresAt },
                { transaction: masterTx }
              );
              return code;
            };

            const [pcCode, mobileCode, tvCode, generalCode] = await Promise.all([
              generateShort(pcUrl),
              generateShort(mobileUrl),
              generateShort(tvUrl),
              generateShort(generalUrl)
            ]);

            await masterTx.commit();

            // Increment rate limit count
            const currentCount = userRecord && userRecord.date === todayStr ? userRecord.count : 0;
            this.conversionRateLimitMap.set(clientIp, { date: todayStr, count: currentCount + 1 });

            let landingUrl = process.env.LANDING_URL || 'digitalpremium.id';
            if (!landingUrl.startsWith('http')) {
              landingUrl = `https://${landingUrl}`;
            }

            return {
              success: true,
              token: nftoken,
              pcLink: `${landingUrl}/l/${pcCode}`,
              mobileLink: `${landingUrl}/l/${mobileCode}`,
              tvLink: `${landingUrl}/l/${tvCode}`,
              generalLink: `${landingUrl}/l/${generalCode}`
            };
          } catch (e: any) {
            try {
              await masterTx.rollback();
            } catch (err) {}
            throw new BadRequestException(`Gagal membuat shortlink: ${e.message}`);
          }
        } else {
          throw new BadRequestException('nftoken tidak ditemukan dalam respon FTL Netflix. Pastikan Cookie Anda aktif.');
        }
      } else {
        throw new BadRequestException(`Netflix FTL API gagal merespon: ${fetchResponse.statusText}`);
      }
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(`Gagal menghubungi Netflix: ${err.message}`);
    }
  }

  async getNetflixTokenForBuyer(tenantId: string, token: string) {
    const transaction = await this.postgresProvider.transaction();
    let accountEmail = '';
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const voucher = await this.voucherRepository.findOne({
        where: { access_token: token },
        include: [
          {
            model: TransactionItem,
            as: 'transaction_item',
            include: [
              {
                model: AccountUser,
                as: 'user',
                include: [{ model: Account, as: 'account', include: [{ model: Email, as: 'email' }] }],
              },
            ],
          },
        ],
        transaction,
      });

      if (!voucher) throw new NotFoundException('Akses tidak ditemukan');

      const user = (voucher.transaction_item as any)?.user;
      if (!user) throw new NotFoundException('Data user tidak ditemukan');

      // Check Expiration
      if (user.expired_at && new Date() > new Date(user.expired_at)) {
        throw new BadRequestException('Masa langganan Anda untuk voucher ini telah berakhir');
      }

      accountEmail = user.account?.email?.email;
      if (!accountEmail) throw new NotFoundException('Email akun tidak ditemukan');

      await transaction.commit();
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (e) {
        // Ignore rollback error if already finished
      }
      throw error;
    }

    const emailFileName = accountEmail.toLowerCase().replace(/[.@]/g, '_');
    
    // Check if session exists in the database (Read-only, commit early)
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const accountSessionRepo = (this.postgresProvider as any).sequelize.models.AccountSession;
      const session = await accountSessionRepo.findOne({
        where: {
          platform: 'netflix',
          identifier: emailFileName,
        },
        transaction: sessionTx,
      });
      if (session) {
        sessionData = session.session_data;
      }
      await sessionTx.commit();
    } catch (e: any) {
      await sessionTx.rollback();
      this.logger.error(`[NetflixTokenDirectBuyer] Failed to get session: ${e.message}`, e.stack);
    }

    if (sessionData) {
      const cookies = sessionData.cookies || [];
      const netflixIdCookie = cookies.find((c: any) => c.name === 'NetflixId');
      const secureNetflixIdCookie = cookies.find((c: any) => c.name === 'SecureNetflixId');
      const nfvdidCookie = cookies.find((c: any) => c.name === 'nfvdid');

      if (netflixIdCookie) {
        const cookieStrings: string[] = [];
        cookieStrings.push(`NetflixId=${netflixIdCookie.value}`);
        if (secureNetflixIdCookie) cookieStrings.push(`SecureNetflixId=${secureNetflixIdCookie.value}`);
        if (nfvdidCookie) cookieStrings.push(`nfvdid=${nfvdidCookie.value}`);
        const cookieHeader = cookieStrings.join('; ');

        const QUERY_PARAMS: Record<string, string> = {
          "appVersion": "15.48.1",
          "config": '{"gamesInTrailersEnabled":"false","isTrailersEvidenceEnabled":"false","cdsMyListSortEnabled":"true","kidsBillboardEnabled":"true","addHorizontalBoxArtToVideoSummariesEnabled":"false","skOverlayTestEnabled":"false","homeFeedTestTVMovieListsEnabled":"false","baselineOnIpadEnabled":"true","trailersVideoIdLoggingFixEnabled":"true","postPlayPreviewsEnabled":"false","bypassContextualAssetsEnabled":"false","roarEnabled":"false","useSeason1AltLabelEnabled":"false","disableCDSSearchPaginationSectionKinds":["searchVideoCarousel"],"cdsSearchHorizontalPaginationEnabled":"true","searchPreQueryGamesEnabled":"true","kidsMyListEnabled":"true","billboardEnabled":"true","useCDSGalleryEnabled":"true","contentWarningEnabled":"true","videosInPopularGamesEnabled":"true","avifFormatEnabled":"false","sharksEnabled":"true"}',
          "device_type": "NFAPPL-02-",
          "esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
          "idiom": "phone",
          "iosVersion": "15.8.5",
          "isTablet": "false",
          "languages": "en-US",
          "locale": "en-US",
          "maxDeviceWidth": "375",
          "model": "saget",
          "modelType": "IPHONE8-1",
          "odpAware": "true",
          "path": '["account","token","default"]',
          "pathFormat": "graph",
          "pixelDensity": "2.0",
          "progressive": "false",
          "responseFormat": "json"
        };

        const urlObj = new URL("https://ios.prod.ftl.netflix.com/iosui/user/15.48");
        for (const [k, v] of Object.entries(QUERY_PARAMS)) {
          urlObj.searchParams.set(k, v);
        }

        const headers = {
          "User-Agent": "Argo/15.48.1 (iPhone; iOS 15.8.5; Scale/2.00)",
          "x-netflix.request.attempt": "1",
          "x-netflix.request.client.user.guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
          "x-netflix.context.profile-guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
          "x-netflix.request.routing": '{"path":"/nq/mobile/nqios/~15.48.0/user","control_tag":"iosui_argo"}',
          "x-netflix.context.app-version": "15.48.1",
          "x-netflix.argo.translated": "true",
          "x-netflix.context.form-factor": "phone",
          "x-netflix.context.sdk-version": "2012.4",
          "x-netflix.client.appversion": "15.48.1",
          "x-netflix.context.max-device-width": "375",
          "x-netflix.context.ab-tests": "",
          "x-netflix.tracing.cl.useractionid": "4DC655F2-9C3C-4343-8229-CA1B003C3053",
          "x-netflix.client.type": "argo",
          "x-netflix.client.ftl.esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
          "x-netflix.context.locales": "en-US",
          "x-netflix.context.top-level-uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
          "x-netflix.client.iosversion": "15.8.5",
          "accept-language": "en-US;q=1",
          "x-netflix.argo.abtests": "",
          "x-netflix.context.os-version": "15.8.5",
          "x-netflix.request.client.context": '{"appState":"foreground"}',
          "x-netflix.context.ui-flavor": "argo",
          "x-netflix.argo.nfnsm": "9",
          "x-netflix.context.pixel-density": "2.0",
          "x-netflix.request.toplevel.uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
          "x-netflix.request.client.timezoneid": "Asia/Dhaka",
          "Cookie": cookieHeader
        };

        this.logger.log(`[NetflixTokenDirectBuyer] Fetching token directly for ${accountEmail} in tenant ${tenantId}`);
        
        try {
          const fetchResponse = await fetch(urlObj.toString(), {
            method: "GET",
            headers: headers
          });

          if (fetchResponse.ok) {
            const resJson = await fetchResponse.json() as any;
            const nftoken = resJson?.value?.account?.token?.default?.token;

            if (nftoken) {
              const pcUrl = `https://www.netflix.com/login?nftoken=${nftoken}`;
              const mobileUrl = `https://www.netflix.com/unsupported?nftoken=${nftoken}`;
              const tvUrl = `https://www.netflix.com/tv9?nftoken=${nftoken}`;
              const generalUrl = `https://www.netflix.com/account?nftoken=${nftoken}`;

              // Create short urls inside master schema
              const masterTx = await this.postgresProvider.transaction();
              try {
                await this.postgresProvider.setSchema('master', masterTx);

                const generateShort = async (url: string) => {
                  const code = crypto.randomBytes(4).toString('hex');
                  const expiresAt = new Date();
                  expiresAt.setHours(expiresAt.getHours() + 24);
                  await this.shortUrlRepository.create(
                    { id: code, target_url: url, expires_at: expiresAt },
                    { transaction: masterTx }
                  );
                  return code;
                };

                const [pcCode, mobileCode, tvCode, generalCode] = await Promise.all([
                  generateShort(pcUrl),
                  generateShort(mobileUrl),
                  generateShort(tvUrl),
                  generateShort(generalUrl)
                ]);

                let landingUrl = process.env.LANDING_URL || 'digitalpremium.id';
                if (!landingUrl.startsWith('http')) {
                  landingUrl = `https://${landingUrl}`;
                }
                let baseUrl = landingUrl;
                try {
                  const url = new URL(landingUrl);
                  if (!url.hostname.startsWith(`${tenantId}.`)) {
                    url.hostname = `${tenantId}.${url.hostname}`;
                  }
                  baseUrl = url.toString().replace(/\/$/, '');
                } catch (e) {
                  const cleanBase = landingUrl.replace('https://', '').replace('http://', '');
                  baseUrl = `https://${tenantId}.${cleanBase}`;
                }

                const tenantObj = await (this.postgresProvider as any).sequelize.models.Tenant.findByPk(tenantId, { transaction: masterTx });
                if (tenantObj && tenantObj.custom_domain) {
                  baseUrl = `https://${tenantObj.custom_domain.toLowerCase()}`;
                }

                await masterTx.commit();

                return {
                  status: 'completed',
                  token: nftoken,
                  pcLink: `${baseUrl}/l/${pcCode}`,
                  mobileLink: `${baseUrl}/l/${mobileCode}`,
                  tvLink: `${baseUrl}/l/${tvCode}`,
                  generalLink: `${baseUrl}/l/${generalCode}`
                };
              } catch (masterErr: any) {
                await masterTx.rollback();
                throw masterErr;
              }
            }
          } else {
            const errText = await fetchResponse.text();
            this.logger.error(`[NetflixTokenDirectBuyer] FTL API Error for ${accountEmail}: ${fetchResponse.status} - ${errText}`);
          }
        } catch (fetchErr: any) {
          this.logger.error(`[NetflixTokenDirectBuyer] Fetch failed or master schema error: ${fetchErr.message}`, fetchErr.stack);
        }
      }
    }

    // Fallback: Enqueue task — returns taskId immediately, bot processes asynchronously
    const taskId = await this.taskQueueService.enqueueNetflixGetToken(tenantId, accountEmail);
    return { status: 'processing', taskId };
  }

  async getTutorials(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const tutorials = await this.tutorialRepository.findAll({
        attributes: ['id', 'title', 'slug', 'subtitle', 'thumbnail_url', 'created_at'],
        order: [['created_at', 'DESC']],
        transaction,
      });
      await transaction.commit();
      return tutorials;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getTutorialBySlug(tenantId: string, slug: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const tutorial = await this.tutorialRepository.findOne({
        where: { slug },
        transaction,
      });
      if (!tutorial) throw new NotFoundException('Tutorial tidak ditemukan');
      await transaction.commit();
      return tutorial;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getArticles(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const articles = await this.articleRepository.findAll({
        where: { is_published: true },
        order: [['created_at', 'DESC']],
        transaction,
      });
      await transaction.commit();
      return articles;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getArticleBySlug(tenantId: string, slug: string) {
    if (!tenantId) throw new NotFoundException('Article not found');
    
    const [schemaResult] = await this.postgresProvider.rawQuery(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :tenantId`,
      { replacements: { tenantId } }
    );
    if (!schemaResult || (schemaResult as any[]).length === 0) {
      throw new NotFoundException('Article not found');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const article = await this.articleRepository.findOne({
        where: { slug, is_published: true },
        transaction,
      });
      if (!article) throw new NotFoundException('Artikel tidak ditemukan');
      await transaction.commit();
      return article;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private async getTenantBaseUrl(tenantId: string): Promise<string> {
    let tenant: Tenant | null = null;
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);
      tenant = await Tenant.findByPk(tenantId, { transaction });
      await transaction.commit();
    } catch (e) {
      await transaction.rollback();
      this.logger.error(`Failed to fetch tenant for domain base URL: ${e.message}`);
    }

    if (tenant && tenant.custom_domain) {
      return `https://${tenant.custom_domain.toLowerCase()}`;
    }

    let frontendBaseUrl = this.configService.get<string>('FRONTEND_URL') || 'localhost:3001';
    if (!frontendBaseUrl.startsWith('http')) {
      frontendBaseUrl = `https://${frontendBaseUrl}`;
    }

    try {
      const url = new URL(frontendBaseUrl);
      const hostname = url.hostname;
      if (!hostname.startsWith(`${tenantId}.`)) {
        url.hostname = `${tenantId}.${hostname}`;
      }
      return url.toString().replace(/\/$/, '');
    } catch (e) {
      const cleanBase = frontendBaseUrl.replace('https://', '').replace('http://', '');
      return `https://${tenantId}.${cleanBase}`;
    }
  }

  async createShortUrl(targetUrl: string): Promise<{ code: string }> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL((targetUrl || '').trim());
    }
    catch {
      throw new BadRequestException('target_url tidak valid');
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new BadRequestException('Protokol target_url harus http atau https');
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);

      // Generate random 8 character string
      const code = crypto.randomBytes(4).toString('hex');
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 24); // Expires in 24h

      await this.shortUrlRepository.create(
        {
          id: code,
          target_url: targetUrl,
          expires_at: expiresAt,
        },
        { transaction }
      );

      await transaction.commit();
      return { code };
    } catch (error) {
      await transaction.rollback();
      this.logger.error(`Failed to create short url: ${error.message}`);
      throw new ServiceUnavailableException('Gagal membuat short url');
    }
  }

  async getShortUrl(code: string): Promise<{ target_url: string }> {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema('master', transaction);

      const shortUrl = await this.shortUrlRepository.findOne({
        where: { id: code },
        transaction,
      });

      if (!shortUrl) {
        throw new NotFoundException('Link tidak ditemukan atau sudah kadaluarsa');
      }

      await transaction.commit();
      return { target_url: shortUrl.target_url };
    } catch (error) {
      await transaction.rollback();
      if (error instanceof NotFoundException) throw error;
      this.logger.error(`Failed to get short url: ${error.message}`);
      throw new ServiceUnavailableException('Gagal mengambil short url');
    }
  }

  async getPurchasesByIdentifier(tenantId: string, identifier: string) {
    const cleanIdentifier = (identifier || '').trim();
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanIdentifier);
    const digitsOnly = cleanIdentifier.replace(/\D/g, '');
    const isPhone =
      /^[\d\s+\-()]+$/.test(cleanIdentifier) &&
      digitsOnly.length >= 9 &&
      digitsOnly.length <= 16;
    const isExactOrderOrVoucherId =
      !isEmail && !isPhone && /^[a-z0-9_-]{8,64}$/i.test(cleanIdentifier);

    if (!isEmail && !isPhone && !isExactOrderOrVoucherId) {
      throw new BadRequestException(
        'Masukkan alamat email lengkap atau nomor WhatsApp yang valid (minimal 9 digit).',
      );
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const voucherSearchConditions: any[] = [];
      const transactionSearchConditions: any[] = [];

      if (isEmail) {
        voucherSearchConditions.push({ buyer_email: { [Op.iLike]: cleanIdentifier } });
      }
      else if (isPhone) {
        const phoneVariants = new Set<string>([digitsOnly]);
        if (digitsOnly.startsWith('0')) {
          phoneVariants.add(`62${digitsOnly.substring(1)}`);
        }
        else if (digitsOnly.startsWith('62')) {
          phoneVariants.add(`0${digitsOnly.substring(2)}`);
        }
        for (const variant of phoneVariants) {
          voucherSearchConditions.push({ buyer_whatsapp: variant });
          transactionSearchConditions.push({ buyer_whatsapp: variant });
        }
      }
      else if (isExactOrderOrVoucherId) {
        voucherSearchConditions.push({ id: { [Op.iLike]: cleanIdentifier } });
        transactionSearchConditions.push({ id: cleanIdentifier });
      }

      // Ambil daftar voucher yang lunas (PAID) — dibatasi max 20 hasil & tanpa wildcard nama
      const vouchers = voucherSearchConditions.length > 0
        ? await this.voucherRepository.findAll({
            where: {
              [Op.or]: voucherSearchConditions,
              payment_status: 'PAID',
            },
            include: [
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [
                  { model: Product, as: 'product' },
                  { model: Tutorial, as: 'tutorial' },
                ],
              },
              {
                model: TransactionItem,
                as: 'transaction_item',
                include: [
                  {
                    model: AccountUser,
                    as: 'user',
                    include: [
                      {
                        model: Account,
                        as: 'account',
                        include: [{ model: Email, as: 'email' }],
                      },
                      {
                        model: AccountProfile,
                        as: 'profile',
                      },
                    ],
                  },
                ],
              },
            ],
            order: [['created_at', 'DESC']],
            limit: 20,
            transaction,
          })
        : [];

      // Format response agar Frontend mudah mengonsumsi data akun tanpa membocorkan PII mentah
      const results = vouchers.map(v => {
        const user = (v.transaction_item as any)?.user;
        const isExpired = user && user.expired_at && new Date() > new Date(user.expired_at);
        const accountData = (user && !isExpired) ? {
          email: user.account?.email?.email,
          password: user.account?.account_password,
          profile_name: user.profile?.name,
          expired_at: user.expired_at,
          metadata: (() => {
            try {
              return user.profile?.metadata ? JSON.parse(user.profile.metadata) : {};
            } catch {
              return {};
            }
          })(),
        } : null;

        return {
          id: v.id,
          status: v.status,
          payment_status: v.payment_status,
          buyer_name: null,
          buyer_email: null,
          buyer_whatsapp: null,
          created_at: v.getDataValue('created_at'),
          expired_at: v.expired_at,
          access_token: v.access_token,
          bundle_order_id: v.bundle_order_id ?? null,
          product_variant: v.product_variant,
          account: accountData,
          is_expired: isExpired,
        };
      });

      // === Query 2: Order langsung (hanya exact buyer_whatsapp atau exact transaction.id) ===
      const directOrders = transactionSearchConditions.length > 0
        ? await this.transactionRepository.findAll({
            where: {
              [Op.or]: transactionSearchConditions,
            },
            include: [
              {
                model: TransactionItem,
                as: 'items',
                include: [
                  {
                    model: AccountUser,
                    as: 'user',
                    include: [
                      {
                        model: Account,
                        as: 'account',
                        include: [{ model: Email, as: 'email' }],
                      },
                      {
                        model: AccountProfile,
                        as: 'profile',
                      },
                    ],
                  },
                ],
              },
            ],
            order: [['created_at', 'DESC']],
            limit: 20,
            transaction,
          })
        : [];

      const directResults = directOrders.flatMap((trx: any) => {
        const items = trx.items ?? [];
        return items.map((item: any) => {
          const user = item.user;
          const isExpired = user && user.expired_at && new Date() > new Date(user.expired_at);
          const accountData = (user && !isExpired) ? {
            email: user.account?.email?.email,
            password: user.account?.account_password,
            profile_name: user.profile?.name,
            expired_at: user.expired_at,
            metadata: (() => {
              try {
                return user.profile?.metadata ? JSON.parse(user.profile.metadata) : {};
              } catch {
                return {};
              }
            })(),
          } : null;

          return {
            id: trx.id,
            status: 'DIRECT',
            payment_status: 'PAID',
            buyer_name: null,
            buyer_email: null,
            buyer_whatsapp: null,
            created_at: trx.getDataValue('created_at'),
            expired_at: user?.expired_at ?? null,
            access_token: null,
            product_variant: { name: item.name },
            account: accountData,
            is_expired: isExpired,
          };
        });
      });

      await transaction.commit();
      return [...results, ...directResults];
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async checkTaskStatus(taskId: string) {
    const task = await this.taskQueueService.findOne(taskId);
    let result = null;
    if (task.status === 'COMPLETED') {
      try {
        result = JSON.parse(task.payload);
      } catch (e) {
        // Ignore parsing error
      }
    }
    return {
      id: task.id,
      status: task.status,
      error_message: task.error_message,
      result,
    };
  }

  async getRecentPurchases(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const rawSettings = await this.tenantSettingRepository.findAll({
        where: {
          key: {
            [Op.in]: [
              'PURCHASE_NOTIF_ENABLED',
              'PURCHASE_NOTIF_INCLUDE_MARKETPLACE',
              'PURCHASE_NOTIF_MASK_MODE',
              'PURCHASE_NOTIF_INTERVAL_SEC',
            ],
          },
        },
        transaction,
      });

      const settingsMap: Record<string, string> = {};
      for (const s of rawSettings) {
        settingsMap[s.key] = s.value;
      }

      const config = parsePurchaseNotifConfig(settingsMap);
      if (!config.enabled) {
        await transaction.commit();
        return {
          enabled: false,
          interval_sec: config.intervalSec,
          items: [] as RecentPurchaseNotificationItem[],
        };
      }

      const recentVouchers = await this.voucherRepository.findAll({
        where: {
          payment_status: 'PAID',
          bundle_order_id: null,
        },
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            required: true,
            include: [{ model: Product, as: 'product', required: true }],
          },
        ],
        order: [['updated_at', 'DESC'], ['created_at', 'DESC']],
        limit: 15,
        transaction,
      });

      const recentBundles = await this.bundleOrderRepository.findAll({
        where: {
          payment_status: 'PAID',
        },
        include: [
          {
            model: ProductBundle,
            as: 'bundle',
            required: true,
          },
        ],
        order: [['updated_at', 'DESC'], ['created_at', 'DESC']],
        limit: 10,
        transaction,
      });

      const marketplaceTransactions = config.includeMarketplace
        ? await this.transactionRepository.findAll({
            where: {
              platform: { [Op.ne]: 'landing' },
            },
            include: [
              {
                model: TransactionItem,
                as: 'items',
                required: true,
                include: [
                  {
                    model: AccountUser,
                    as: 'user',
                    required: false,
                    include: [
                      {
                        model: Account,
                        as: 'account',
                        required: false,
                        include: [
                          {
                            model: ProductVariant,
                            as: 'product_variant',
                            required: false,
                            include: [{ model: Product, as: 'product', required: false }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
            order: [['created_at', 'DESC']],
            limit: 12,
            transaction,
          })
        : [];

      const referencedVariantIds: string[] = [];
      for (const v of recentVouchers) {
        if ((v as any).product_variant?.id) {
          referencedVariantIds.push(String((v as any).product_variant.id));
        }
      }
      for (const trx of marketplaceTransactions) {
        const firstItem = ((trx as any).items || [])[0] as any;
        const vId = firstItem?.user?.account?.product_variant?.id;
        if (vId) referencedVariantIds.push(String(vId));
      }

      const stockMap = await queryVariantStockMap(
        this.postgresProvider,
        transaction,
        referencedVariantIds,
      );

      const results: RecentPurchaseNotificationItem[] = [];

      for (const v of recentVouchers) {
        const variant = v.product_variant as any;
        const product = variant?.product;
        if (!variant || !product) continue;

        const vId = String(variant.id);
        const stock = stockMap.get(vId) ?? null;
        const purchasedAt =
          v.getDataValue('updated_at') || v.getDataValue('created_at') || new Date();

        results.push({
          id: `v_${v.id}`,
          display_name: maskBuyerName(v.buyer_name, config.maskMode, 'landing'),
          source: 'landing',
          item_type: 'VARIANT',
          product_name: String(product.name || 'Produk'),
          variant_name: String(variant.name || 'Varian'),
          product_slug: product.slug ? String(product.slug) : null,
          variant_id: vId,
          bundle_slug: null,
          is_flash_sale: Boolean(v.flash_sale_item_id),
          remaining_stock: stock !== null && stock > 0 && stock <= 5 ? stock : null,
          purchased_at: new Date(purchasedAt).toISOString(),
        });
      }

      for (const b of recentBundles) {
        const bundle = b.bundle as any;
        if (!bundle) continue;

        const purchasedAt =
          b.getDataValue('updated_at') || b.getDataValue('created_at') || new Date();

        results.push({
          id: `b_${b.id}`,
          display_name: maskBuyerName(b.buyer_name, config.maskMode, 'landing'),
          source: 'landing',
          item_type: 'BUNDLE',
          product_name: String(bundle.name || 'Paket Bundle'),
          variant_name: 'Paket Bundle',
          product_slug: null,
          variant_id: null,
          bundle_slug: bundle.slug ? String(bundle.slug) : null,
          is_flash_sale: Boolean(b.flash_sale_item_id),
          remaining_stock: null,
          purchased_at: new Date(purchasedAt).toISOString(),
        });
      }

      for (const trx of marketplaceTransactions) {
        const firstItem = ((trx as any).items || [])[0] as any;
        if (!firstItem) continue;

        const linkedVariant = firstItem.user?.account?.product_variant;
        const linkedProduct = linkedVariant?.product;
        const vId = linkedVariant?.id ? String(linkedVariant.id) : null;
        const stock = vId ? stockMap.get(vId) ?? null : null;
        const source = String(trx.platform || 'marketplace').toLowerCase();
        const purchasedAt =
          trx.getDataValue('created_at') || trx.getDataValue('updated_at') || new Date();

        results.push({
          id: `t_${trx.id}`,
          display_name: maskBuyerName(trx.customer, config.maskMode, source),
          source,
          item_type: 'MARKETPLACE',
          product_name: linkedProduct?.name
            ? String(linkedProduct.name)
            : String(firstItem.name || 'Produk Premium'),
          variant_name: linkedVariant?.name ? String(linkedVariant.name) : '',
          product_slug: linkedProduct?.slug ? String(linkedProduct.slug) : null,
          variant_id: vId,
          bundle_slug: null,
          is_flash_sale: false,
          remaining_stock: stock !== null && stock > 0 && stock <= 5 ? stock : null,
          purchased_at: new Date(purchasedAt).toISOString(),
        });
      }

      results.sort(
        (a, b) =>
          new Date(b.purchased_at).getTime() - new Date(a.purchased_at).getTime(),
      );

      await transaction.commit();
      return {
        enabled: true,
        interval_sec: config.intervalSec,
        items: results.slice(0, 15),
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
