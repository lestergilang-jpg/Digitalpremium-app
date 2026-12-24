import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  ensureTenantDdlOnce,
  listActiveTenantSchemas,
} from 'src/database/tenant-schema-ensure.util';
import { MailService } from '../utility/mail.service';
import { AFFILIATE_DDL_STATEMENTS } from './affiliate-schema.sql';
import { UpdateAffiliateConfigDto } from './affiliate.dto';
import {
  AffiliateConfig,
  checkAffiliateFraud,
  computeAffiliateCommission,
  generateDefaultReferralCode,
  maskEmailForAffiliate,
  normalizeReferralCode,
  parseAffiliateConfig,
} from './affiliate.util';
import { StorefrontService } from './storefront.service';

export interface AffiliateNotifyPayload {
  referrerEmail: string;
  referrerName: string;
  commissionPoints: number;
  orderAmount: number;
  siteName: string;
  accountUrl: string;
}

@Injectable()
export class AffiliateService implements OnModuleInit {
  private readonly logger = new Logger(AffiliateService.name);
  private static readonly CONFIG_KEY = 'STOREFRONT_AFFILIATE_CONFIG';

  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(forwardRef(() => StorefrontService))
    private readonly storefrontService: StorefrontService,
    private readonly mailService: MailService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const schemas = await listActiveTenantSchemas(this.postgresProvider);
      for (const schema of schemas) {
        try {
          await this.ensureAffiliateSchema(schema);
        } catch (err: any) {
          this.logger.warn(
            `[AffiliateInit][${schema}] Skip schema ensure: ${err?.message || err}`,
          );
        }
      }
    } catch {
      // Non-fatal during fresh bootstrap before DB ready
    }
  }

  private assertSafeTenantId(tenantId: string): void {
    if (!tenantId || !/^[a-z0-9_]+$/i.test(tenantId)) {
      throw new BadRequestException('Tenant ID tidak valid');
    }
  }

  async ensureAffiliateSchema(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<void> {
    this.assertSafeTenantId(tenantId);
    await this.storefrontService.ensureStorefrontSchema(tenantId, tx);
    await ensureTenantDdlOnce({
      postgresProvider: this.postgresProvider,
      tenantId,
      scope: 'affiliate',
      ddlSql: AFFILIATE_DDL_STATEMENTS(tenantId),
      tx,
    });
  }

  async getAffiliateConfig(
    tenantId: string,
    tx?: SequelizeTransaction,
  ): Promise<AffiliateConfig> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM "${tenantId}"."tenant_setting" WHERE key = :key LIMIT 1`,
        {
          replacements: { key: AffiliateService.CONFIG_KEY },
          type: QueryTypes.SELECT,
          ...(tx ? { transaction: tx } : {}),
        },
      )) as unknown as any[];
      return parseAffiliateConfig(rows?.[0]?.value || null);
    } catch {
      return parseAffiliateConfig(null);
    }
  }

  async updateAffiliateConfig(
    tenantId: string,
    dto: UpdateAffiliateConfigDto,
  ): Promise<AffiliateConfig> {
    const cleanConfig = parseAffiliateConfig(JSON.stringify(dto));
    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const existing = (await this.postgresProvider.rawQuery(
        `SELECT id FROM tenant_setting WHERE key = :key LIMIT 1`,
        {
          replacements: { key: AffiliateService.CONFIG_KEY },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      const serialized = JSON.stringify(cleanConfig);
      if (existing?.[0]?.id) {
        await this.postgresProvider.rawQuery(
          `UPDATE tenant_setting SET value = :val, updated_at = NOW() WHERE id = :id`,
          { replacements: { val: serialized, id: existing[0].id }, transaction: tx },
        );
      } else {
        await this.postgresProvider.rawQuery(
          `INSERT INTO tenant_setting (id, key, value) VALUES (:id, :key, :val)`,
          {
            replacements: {
              id: `setting_${Date.now()}`,
              key: AffiliateService.CONFIG_KEY,
              val: serialized,
            },
            transaction: tx,
          },
        );
      }

      await tx.commit();
      return cleanConfig;
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async ensureCustomerReferralCodeInTx(
    tx: SequelizeTransaction,
    customerId: string,
  ): Promise<string> {
    const rows = (await this.postgresProvider.rawQuery(
      `SELECT referral_code FROM customer_account WHERE id = :id LIMIT 1`,
      { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    if (!rows?.[0]) {
      throw new NotFoundException('Akun pelanggan tidak ditemukan');
    }

    if (rows[0].referral_code) {
      return String(rows[0].referral_code);
    }

    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateDefaultReferralCode();
      const collision = (await this.postgresProvider.rawQuery(
        `SELECT 1 FROM customer_account WHERE UPPER(referral_code) = UPPER(:code) LIMIT 1`,
        { replacements: { code: candidate }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (collision?.[0]) continue;

      await this.postgresProvider.rawQuery(
        `UPDATE customer_account SET referral_code = :code, updated_at = NOW() WHERE id = :id`,
        { replacements: { code: candidate, id: customerId }, transaction: tx },
      );
      return candidate;
    }

    const fallback = `DP-${customerId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
    await this.postgresProvider.rawQuery(
      `UPDATE customer_account SET referral_code = :code, updated_at = NOW() WHERE id = :id`,
      { replacements: { code: fallback, id: customerId }, transaction: tx },
    );
    return fallback;
  }

  async getPublicReferralInfo(tenantId: string, rawCode: string) {
    const code = normalizeReferralCode(rawCode);
    if (!code) {
      return { valid: false };
    }

    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const cfg = await this.getAffiliateConfig(tenantId, tx);
      if (!cfg.enabled) {
        await tx.commit();
        return { valid: false };
      }

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT full_name, email, referral_code
          FROM customer_account
          WHERE UPPER(referral_code) = UPPER(:code) AND status = 'ACTIVE'
          LIMIT 1
        `,
        { replacements: { code }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();
      if (!rows?.[0]) {
        return { valid: false };
      }

      const rawName = String(rows[0].full_name || '').trim();
      const firstName =
        rawName && rawName !== '-'
          ? rawName.split(/\s+/)[0]
          : maskEmailForAffiliate(rows[0].email);

      return {
        valid: true,
        referral_code: String(rows[0].referral_code),
        referrer_display_name: firstName,
        referee_bonus_points: cfg.referee_bonus_points,
        referee_bonus_duration_days: cfg.referee_bonus_duration_days,
        min_order_amount: cfg.min_order_amount,
      };
    } catch {
      await tx.rollback();
      return { valid: false };
    }
  }

  private async hasSharedDeviceVisitorInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    referrerId: string,
    visitorId?: string | null,
    buyerCustomerId?: string | null,
  ): Promise<boolean> {
    const cleanVisitor = (visitorId || '').trim();
    try {
      const reg = (await this.postgresProvider.rawQuery(
        `SELECT to_regclass(:tbl) IS NOT NULL AS ok`,
        {
          replacements: { tbl: `"${tenantId}"."traffic_session"` },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as Array<{ ok: boolean }>;
      if (!reg?.[0]?.ok) return false;

      if (cleanVisitor) {
        const rows = (await this.postgresProvider.rawQuery(
          `
            SELECT 1 FROM "${tenantId}"."traffic_session"
            WHERE visitor_id = :visitorId AND customer_account_id = :referrerId
            LIMIT 1
          `,
          {
            replacements: { visitorId: cleanVisitor, referrerId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        if (rows?.[0]) return true;
      }

      if (buyerCustomerId) {
        const sharedRows = (await this.postgresProvider.rawQuery(
          `
            SELECT 1
            FROM "${tenantId}"."traffic_session" ts_ref
            JOIN "${tenantId}"."traffic_session" ts_buy
              ON ts_ref.visitor_id = ts_buy.visitor_id
            WHERE ts_ref.customer_account_id = :referrerId
              AND ts_buy.customer_account_id = :buyerId
            LIMIT 1
          `,
          {
            replacements: { referrerId, buyerId: buyerCustomerId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        if (sharedRows?.[0]) return true;
      }
    } catch {
      // traffic_session may not exist in an unmigrated schema yet
    }
    return false;
  }

  async bindReferralForCustomer(
    tenantId: string,
    customerId: string,
    rawCode: string,
    visitorId?: string | null,
  ) {
    const code = normalizeReferralCode(rawCode);
    if (!code) {
      return { bound: false, reason: 'INVALID_CODE' };
    }

    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const cfg = await this.getAffiliateConfig(tenantId, tx);
      if (!cfg.enabled) {
        await tx.commit();
        return { bound: false, reason: 'PROGRAM_DISABLED' };
      }

      const customerRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE id = :id FOR UPDATE`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const buyer = customerRows?.[0];
      if (!buyer) {
        throw new NotFoundException('Akun tidak ditemukan');
      }

      if (buyer.referred_by_customer_id) {
        await tx.commit();
        return { bound: false, reason: 'ALREADY_BOUND' };
      }

      const priorPaid = (await this.postgresProvider.rawQuery(
        `SELECT 1 FROM voucher WHERE customer_account_id = :id AND payment_status = 'PAID' LIMIT 1`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (priorPaid?.[0]) {
        await tx.commit();
        return { bound: false, reason: 'EXISTING_BUYER' };
      }

      const refRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM customer_account WHERE UPPER(referral_code) = UPPER(:code) AND status = 'ACTIVE' LIMIT 1`,
        { replacements: { code }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const referrer = refRows?.[0];
      if (!referrer) {
        await tx.commit();
        return { bound: false, reason: 'CODE_NOT_FOUND' };
      }

      const visitorOverlap = await this.hasSharedDeviceVisitorInTx(
        tx,
        tenantId,
        String(referrer.id),
        visitorId,
        customerId,
      );

      const fraudCheck = checkAffiliateFraud({
        referrerId: String(referrer.id),
        referrerEmail: referrer.email,
        referrerWhatsapp: referrer.whatsapp,
        buyerCustomerId: customerId,
        buyerEmail: buyer.email,
        buyerWhatsapp: buyer.whatsapp,
        referrerHasVisitorOverlap: visitorOverlap,
      });

      if (!fraudCheck.allowed) {
        await tx.commit();
        return { bound: false, reason: fraudCheck.reason };
      }

      await this.postgresProvider.rawQuery(
        `
          UPDATE customer_account
          SET referred_by_customer_id = :referrerId,
              referred_at = NOW(),
              updated_at = NOW()
          WHERE id = :customerId
        `,
        {
          replacements: { referrerId: referrer.id, customerId },
          transaction: tx,
        },
      );

      let welcomeBonusGranted = 0;
      if (cfg.referee_bonus_points > 0) {
        const durDays = cfg.referee_bonus_duration_days;
        const creditRes = await this.storefrontService.creditPointLotInTx(tx, {
          customerId,
          sourceType: 'REFERRAL_WELCOME',
          sourceReferenceId: customerId,
          multiplierChoice: durDays === 3 ? '3D' : durDays === 7 ? '7D' : 'LIFETIME',
          amount: cfg.referee_bonus_points,
          durationDays: durDays,
          ledgerType: 'EARN_REFERRAL_WELCOME',
          referenceType: 'AFFILIATE_BIND',
          referenceId: String(referrer.id),
          idempotencyKey: `referral_welcome:${customerId}`,
          description: `Bonus sambutan referral dari kode ${referrer.referral_code}`,
        });
        if (!creditRes.skipped) {
          welcomeBonusGranted = cfg.referee_bonus_points;
        }
      }

      await tx.commit();
      return {
        bound: true,
        referrer_code: String(referrer.referral_code),
        welcome_bonus_points: welcomeBonusGranted,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async customizeReferralCode(
    tenantId: string,
    customerId: string,
    rawCode: string,
  ) {
    const cleanCode = normalizeReferralCode(rawCode);
    if (!cleanCode) {
      throw new BadRequestException(
        'Kode referral harus 4–16 karakter (huruf, angka, - atau _)',
      );
    }

    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const cfg = await this.getAffiliateConfig(tenantId, tx);
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT id, referral_code, referral_code_customized FROM customer_account WHERE id = :id FOR UPDATE`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const customer = rows?.[0];
      if (!customer) throw new NotFoundException('Akun tidak ditemukan');

      if (!cfg.allow_custom_code_once) {
        throw new BadRequestException('Perubahan kode referral saat ini dinonaktifkan admin');
      }
      if (customer.referral_code_customized) {
        throw new BadRequestException('Kode referral hanya dapat diubah 1 kali');
      }

      const duplicate = (await this.postgresProvider.rawQuery(
        `SELECT id FROM customer_account WHERE UPPER(referral_code) = UPPER(:code) AND id <> :id LIMIT 1`,
        {
          replacements: { code: cleanCode, id: customerId },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];
      if (duplicate?.[0]) {
        throw new ConflictException('Kode referral tersebut sudah digunakan pengguna lain');
      }

      await this.postgresProvider.rawQuery(
        `
          UPDATE customer_account
          SET referral_code = :code,
              referral_code_customized = TRUE,
              updated_at = NOW()
          WHERE id = :id
        `,
        { replacements: { code: cleanCode, id: customerId }, transaction: tx },
      );

      await tx.commit();
      return { referral_code: cleanCode, can_customize_code: false };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async getCustomerAffiliateSummary(tenantId: string, customerId: string) {
    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const cfg = await this.getAffiliateConfig(tenantId, tx);
      const referralCode = await this.ensureCustomerReferralCodeInTx(tx, customerId);

      const customerRows = (await this.postgresProvider.rawQuery(
        `
          SELECT ca.referral_code_customized, ca.referred_by_customer_id,
                 ref.referral_code AS referred_by_code, ref.full_name AS referred_by_name
          FROM customer_account ca
          LEFT JOIN customer_account ref ON ref.id = ca.referred_by_customer_id
          WHERE ca.id = :id
          LIMIT 1
        `,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const c = customerRows?.[0] || {};

      const referredRows = (await this.postgresProvider.rawQuery(
        `SELECT COUNT(*)::int AS total FROM customer_account WHERE referred_by_customer_id = :id`,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const statsRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COUNT(*) FILTER (WHERE status = 'CREDITED')::int AS total_orders,
            COALESCE(SUM(commission_points) FILTER (WHERE status = 'CREDITED'), 0)::bigint AS total_points_earned,
            COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected_count
          FROM affiliate_commission
          WHERE referrer_customer_id = :id
        `,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const st = statsRows?.[0] || {};

      const historyRows = (await this.postgresProvider.rawQuery(
        `
          SELECT id, referee_email, order_id, order_amount, commission_percent,
                 commission_points, status, rejection_reason, created_at
          FROM affiliate_commission
          WHERE referrer_customer_id = :id
          ORDER BY created_at DESC
          LIMIT 30
        `,
        { replacements: { id: customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();
      const baseUrl = await this.storefrontService.getTenantBaseUrl(tenantId);

      return {
        enabled: cfg.enabled,
        referral_code: referralCode,
        referral_link: `${baseUrl}/?ref=${encodeURIComponent(referralCode)}`,
        can_customize_code:
          Boolean(cfg.allow_custom_code_once) && !Boolean(c.referral_code_customized),
        config: {
          first_order_percent: cfg.first_order_percent,
          repeat_order_percent: cfg.repeat_order_percent,
          max_commission_points: cfg.max_commission_points,
          min_order_amount: cfg.min_order_amount,
          point_duration_days: cfg.point_duration_days,
          referee_bonus_points: cfg.referee_bonus_points,
          referee_bonus_duration_days: cfg.referee_bonus_duration_days,
        },
        referred_by: c.referred_by_customer_id
          ? {
              code: c.referred_by_code || null,
              name: c.referred_by_name && c.referred_by_name !== '-' ? c.referred_by_name : 'Member',
            }
          : null,
        stats: {
          total_referred: Number(referredRows?.[0]?.total || 0),
          total_orders: Number(st.total_orders || 0),
          total_points_earned: Number(st.total_points_earned || 0),
          rejected_count: Number(st.rejected_count || 0),
        },
        commissions: historyRows.map((row) => ({
          id: String(row.id),
          referee_label: maskEmailForAffiliate(row.referee_email),
          order_id: String(row.order_id),
          order_amount: Number(row.order_amount || 0),
          commission_percent: Number(row.commission_percent || 0),
          commission_points: Number(row.commission_points || 0),
          status: String(row.status),
          rejection_reason: row.rejection_reason || null,
          created_at: row.created_at,
        })),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async attachReferralMetadataInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    params: {
      referralCode?: string | null;
      visitorId?: string | null;
      transactionId?: string | null;
      storefrontOrderId?: string | null;
    },
  ): Promise<void> {
    const cleanCode = normalizeReferralCode(params.referralCode);
    const cleanVisitor = (params.visitorId || '').trim().slice(0, 64) || null;
    if (!cleanCode && !cleanVisitor) return;

    try {
      await this.ensureAffiliateSchema(tenantId, tx);
      if (params.transactionId) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."transaction"
            SET "referral_code" = COALESCE("referral_code", :code),
                "visitor_id" = COALESCE("visitor_id", :visitorId)
            WHERE "id" = :id
          `,
          {
            replacements: {
              code: cleanCode,
              visitorId: cleanVisitor,
              id: params.transactionId,
            },
            transaction: tx,
          },
        );
      }
      if (params.storefrontOrderId) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."storefront_order"
            SET "referral_code" = COALESCE("referral_code", :code),
                "visitor_id" = COALESCE("visitor_id", :visitorId)
            WHERE "id" = :id
          `,
          {
            replacements: {
              code: cleanCode,
              visitorId: cleanVisitor,
              id: params.storefrontOrderId,
            },
            transaction: tx,
          },
        );
      }
    } catch (error: any) {
      this.logger.warn(
        `[AffiliateAttach][${tenantId}] Non-fatal error attaching metadata: ${error?.message}`,
      );
    }
  }

  async readOrderReferralMetadataInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    transactionId: string,
  ): Promise<{ referralCode: string | null; visitorId: string | null; totalPrice: number }> {
    try {
      await this.ensureAffiliateSchema(tenantId, tx);
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT referral_code, visitor_id, total_price FROM "${tenantId}"."transaction" WHERE id = :id LIMIT 1`,
        { replacements: { id: transactionId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      return {
        referralCode: rows?.[0]?.referral_code || null,
        visitorId: rows?.[0]?.visitor_id || null,
        totalPrice: Number(rows?.[0]?.total_price || 0),
      };
    } catch {
      return { referralCode: null, visitorId: null, totalPrice: 0 };
    }
  }

  /**
   * Evaluates and credits affiliate commission inside an active checkout/notify transaction.
   * Non-fatal: catches errors cleanly so payment settlement is never rolled back.
   */
  async processOrderCommissionInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    params: {
      orderId: string;
      customerAccountId?: string | null;
      buyerEmail: string;
      buyerWhatsapp?: string | null;
      cashPaidAmount: number;
      referralCode?: string | null;
      visitorId?: string | null;
    },
  ): Promise<AffiliateNotifyPayload | null> {
    try {
      await this.ensureAffiliateSchema(tenantId, tx);

      const cfg = await this.getAffiliateConfig(tenantId, tx);
      if (!cfg.enabled) return null;

      const existingCommission = (await this.postgresProvider.rawQuery(
        `SELECT 1 FROM affiliate_commission WHERE order_id = :orderId LIMIT 1`,
        { replacements: { orderId: params.orderId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (existingCommission?.[0]) return null;

      let referrer: any = null;
      if (params.customerAccountId) {
        const refByCustomerRows = (await this.postgresProvider.rawQuery(
          `
            SELECT ref.*
            FROM customer_account buyer
            JOIN customer_account ref ON ref.id = buyer.referred_by_customer_id
            WHERE buyer.id = :buyerId AND ref.status = 'ACTIVE'
            LIMIT 1
          `,
          {
            replacements: { buyerId: params.customerAccountId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        referrer = refByCustomerRows?.[0] || null;
      }

      if (!referrer) {
        const cleanCode = normalizeReferralCode(params.referralCode);
        if (!cleanCode) return null;
        const refByCodeRows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM customer_account WHERE UPPER(referral_code) = UPPER(:code) AND status = 'ACTIVE' LIMIT 1`,
          { replacements: { code: cleanCode }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        referrer = refByCodeRows?.[0] || null;
      }

      if (!referrer) return null;

      const priorPaidRows = (await this.postgresProvider.rawQuery(
        `
          SELECT 1 FROM voucher
          WHERE payment_status = 'PAID'
            AND COALESCE(payment_id, '') <> :orderId
            AND COALESCE(transaction_id::text, '') <> :orderId
            AND (
              (:customerId::uuid IS NOT NULL AND customer_account_id = :customerId)
              OR LOWER(buyer_email) = LOWER(:email)
            )
          LIMIT 1
        `,
        {
          replacements: {
            orderId: params.orderId,
            customerId: params.customerAccountId || null,
            email: params.buyerEmail,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];
      const isFirstOrder = !priorPaidRows?.[0];

      const { percent, points } = computeAffiliateCommission({
        cashPaidAmount: params.cashPaidAmount,
        isFirstOrder,
        config: cfg,
      });
      if (points <= 0 || percent <= 0) {
        return null;
      }

      const visitorOverlap = await this.hasSharedDeviceVisitorInTx(
        tx,
        tenantId,
        String(referrer.id),
        params.visitorId,
        params.customerAccountId,
      );

      const fraud = checkAffiliateFraud({
        referrerId: String(referrer.id),
        referrerEmail: referrer.email,
        referrerWhatsapp: referrer.whatsapp,
        buyerCustomerId: params.customerAccountId,
        buyerEmail: params.buyerEmail,
        buyerWhatsapp: params.buyerWhatsapp,
        referrerHasVisitorOverlap: visitorOverlap,
      });

      if (!fraud.allowed) {
        await this.postgresProvider.rawQuery(
          `
            INSERT INTO affiliate_commission (
              referrer_customer_id, referee_customer_id, referee_email,
              order_id, order_amount, commission_percent, commission_points,
              status, rejection_reason, visitor_id
            )
            VALUES (
              :referrerId, :refereeId, :refereeEmail,
              :orderId, :orderAmount, :percent, 0,
              'REJECTED', :reason, :visitorId
            )
            ON CONFLICT (order_id) DO NOTHING
          `,
          {
            replacements: {
              referrerId: referrer.id,
              refereeId: params.customerAccountId || null,
              refereeEmail: params.buyerEmail,
              orderId: params.orderId,
              orderAmount: Math.round(params.cashPaidAmount),
              percent,
              reason: fraud.reason,
              visitorId: params.visitorId || null,
            },
            transaction: tx,
          },
        );
        return null;
      }

      // Auto-bind buyer to referrer if logged in without referrer and eligible
      if (params.customerAccountId && isFirstOrder) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE customer_account
            SET referred_by_customer_id = COALESCE(referred_by_customer_id, :referrerId),
                referred_at = COALESCE(referred_at, NOW()),
                updated_at = NOW()
            WHERE id = :buyerId AND id <> :referrerId
          `,
          {
            replacements: { referrerId: referrer.id, buyerId: params.customerAccountId },
            transaction: tx,
          },
        );
      }

      const durDays = cfg.point_duration_days;
      const creditRes = await this.storefrontService.creditPointLotInTx(tx, {
        customerId: String(referrer.id),
        sourceType: 'AFFILIATE_COMMISSION',
        sourceReferenceId: params.orderId,
        multiplierChoice: durDays === 3 ? '3D' : durDays === 7 ? '7D' : 'LIFETIME',
        amount: points,
        durationDays: durDays,
        ledgerType: 'EARN_AFFILIATE',
        referenceType: 'AFFILIATE_ORDER',
        referenceId: params.orderId,
        idempotencyKey: `affiliate:${params.orderId}:${referrer.id}`,
        description: `Komisi Affiliate ${percent}% dari order teman (${maskEmailForAffiliate(params.buyerEmail)})`,
      });

      if (creditRes.skipped) return null;

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO affiliate_commission (
            referrer_customer_id, referee_customer_id, referee_email,
            order_id, order_amount, commission_percent, commission_points,
            status, point_lot_id, visitor_id
          )
          VALUES (
            :referrerId, :refereeId, :refereeEmail,
            :orderId, :orderAmount, :percent, :points,
            'CREDITED', :pointLotId, :visitorId
          )
          ON CONFLICT (order_id) DO NOTHING
        `,
        {
          replacements: {
            referrerId: referrer.id,
            refereeId: params.customerAccountId || null,
            refereeEmail: params.buyerEmail,
            orderId: params.orderId,
            orderAmount: Math.round(params.cashPaidAmount),
            percent,
            points,
            pointLotId: creditRes.lotId,
            visitorId: params.visitorId || null,
          },
          transaction: tx,
        },
      );

      const baseUrl = await this.storefrontService.getTenantBaseUrl(tenantId);
      return {
        referrerEmail: String(referrer.email),
        referrerName:
          referrer.full_name && referrer.full_name !== '-'
            ? String(referrer.full_name)
            : 'Partner',
        commissionPoints: points,
        orderAmount: Math.round(params.cashPaidAmount),
        siteName: 'Digital Premium',
        accountUrl: `${baseUrl}/account?tab=affiliate`,
      };
    } catch (error: any) {
      this.logger.warn(
        `[Affiliate][${tenantId}] Non-fatal commission error for ${params.orderId}: ${error?.message}`,
      );
      return null;
    }
  }

  async sendCommissionNotification(payload: AffiliateNotifyPayload | null): Promise<void> {
    if (!payload || !payload.referrerEmail) return;
    await this.mailService.sendMail({
      fromName: payload.siteName || 'Digital Premium',
      to: payload.referrerEmail,
      toName: payload.referrerName,
      subject: `🎉 Komisi Affiliate +${payload.commissionPoints.toLocaleString('id-ID')} Poin Belanja Masuk!`,
      html: `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <div style="background:#f97316;color:#fff;padding:24px;text-align:center;">
            <h2 style="margin:0;">Komisi Affiliate Masuk! 🎉</h2>
          </div>
          <div style="padding:24px;color:#1e293b;line-height:1.6;">
            <p>Halo <strong>${payload.referrerName}</strong>,</p>
            <p>Teman yang kamu ajak baru saja menyelesaikan transaksi sebesar <strong>Rp ${payload.orderAmount.toLocaleString('id-ID')}</strong>.</p>
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;text-align:center;margin:20px 0;">
              <div style="font-size:12px;color:#166534;font-weight:bold;text-transform:uppercase;">Komisi Poin Belanja Diterima</div>
              <div style="font-size:28px;font-weight:900;color:#15803d;">+${payload.commissionPoints.toLocaleString('id-ID')} Poin</div>
            </div>
            <p>Poin ini langsung aktif dan bisa ditukar otomatis sebagai potongan belanja di checkout berikutnya.</p>
            <div style="text-align:center;margin-top:24px;">
              <a href="${payload.accountUrl}" style="display:inline-block;background:#f97316;color:#fff;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:bold;">Lihat Saldo Poin &amp; Affiliate</a>
            </div>
          </div>
        </div>
      `,
    });
  }

  async getAdminAffiliateOverview(
    tenantId: string,
    params: { search?: string; status?: string; page?: number; limit?: number },
  ) {
    await this.ensureAffiliateSchema(tenantId);
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const config = await this.getAffiliateConfig(tenantId, tx);

      const statsRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COUNT(*) FILTER (WHERE status = 'CREDITED')::int AS total_credited_orders,
            COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS total_rejected_orders,
            COALESCE(SUM(order_amount) FILTER (WHERE status = 'CREDITED'), 0)::bigint AS total_revenue_driven,
            COALESCE(SUM(commission_points) FILTER (WHERE status = 'CREDITED'), 0)::bigint AS total_points_issued,
            (SELECT COUNT(*)::int FROM customer_account WHERE referred_by_customer_id IS NOT NULL) AS total_referred_customers
          FROM affiliate_commission
        `,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const st = statsRows?.[0] || {};

      const leaderboardRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            ca.id,
            ca.full_name,
            ca.email,
            ca.referral_code,
            COUNT(ac.id) FILTER (WHERE ac.status = 'CREDITED')::int AS credited_orders,
            COALESCE(SUM(ac.order_amount) FILTER (WHERE ac.status = 'CREDITED'), 0)::bigint AS revenue_driven,
            COALESCE(SUM(ac.commission_points) FILTER (WHERE ac.status = 'CREDITED'), 0)::bigint AS points_earned,
            (SELECT COUNT(*)::int FROM customer_account sub WHERE sub.referred_by_customer_id = ca.id) AS total_referred
          FROM customer_account ca
          LEFT JOIN affiliate_commission ac ON ac.referrer_customer_id = ca.id
          WHERE ca.referral_code IS NOT NULL
          GROUP BY ca.id, ca.full_name, ca.email, ca.referral_code
          HAVING COUNT(ac.id) > 0 OR EXISTS (
            SELECT 1 FROM customer_account sub2 WHERE sub2.referred_by_customer_id = ca.id
          )
          ORDER BY points_earned DESC, total_referred DESC
          LIMIT 15
        `,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const page = Math.max(1, Number(params.page || 1));
      const limit = Math.min(50, Math.max(5, Number(params.limit || 20)));
      const offset = (page - 1) * limit;
      const search = (params.search || '').trim();
      const status = (params.status || '').trim().toUpperCase();

      let whereSql = 'WHERE 1=1';
      const repl: Record<string, any> = { limit, offset };
      if (status && ['CREDITED', 'REJECTED', 'REVERSED'].includes(status)) {
        whereSql += ' AND ac.status = :status';
        repl.status = status;
      }
      if (search) {
        whereSql += ` AND (ac.order_id ILIKE :q OR ac.referee_email ILIKE :q OR ref.email ILIKE :q OR ref.referral_code ILIKE :q)`;
        repl.q = `%${search}%`;
      }

      const countRows = (await this.postgresProvider.rawQuery(
        `
          SELECT COUNT(*)::int AS total
          FROM affiliate_commission ac
          JOIN customer_account ref ON ref.id = ac.referrer_customer_id
          ${whereSql}
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const commissionRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            ac.*,
            ref.full_name AS referrer_name,
            ref.email AS referrer_email,
            ref.referral_code AS referrer_code
          FROM affiliate_commission ac
          JOIN customer_account ref ON ref.id = ac.referrer_customer_id
          ${whereSql}
          ORDER BY ac.created_at DESC
          LIMIT :limit OFFSET :offset
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();

      return {
        config,
        stats: {
          total_credited_orders: Number(st.total_credited_orders || 0),
          total_rejected_orders: Number(st.total_rejected_orders || 0),
          total_revenue_driven: Number(st.total_revenue_driven || 0),
          total_points_issued: Number(st.total_points_issued || 0),
          total_referred_customers: Number(st.total_referred_customers || 0),
        },
        leaderboard: leaderboardRows.map((row) => ({
          customer_id: String(row.id),
          full_name: row.full_name && row.full_name !== '-' ? String(row.full_name) : 'Member',
          email: String(row.email),
          referral_code: String(row.referral_code),
          total_referred: Number(row.total_referred || 0),
          credited_orders: Number(row.credited_orders || 0),
          revenue_driven: Number(row.revenue_driven || 0),
          points_earned: Number(row.points_earned || 0),
        })),
        commissions: {
          items: commissionRows.map((r) => ({
            id: String(r.id),
            order_id: String(r.order_id),
            order_amount: Number(r.order_amount || 0),
            commission_percent: Number(r.commission_percent || 0),
            commission_points: Number(r.commission_points || 0),
            status: String(r.status),
            rejection_reason: r.rejection_reason || null,
            referrer_name: r.referrer_name && r.referrer_name !== '-' ? String(r.referrer_name) : 'Member',
            referrer_email: String(r.referrer_email),
            referrer_code: String(r.referrer_code || ''),
            referee_email: String(r.referee_email),
            created_at: r.created_at,
          })),
          total: Number(countRows?.[0]?.total || 0),
          page,
          limit,
        },
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }
}
