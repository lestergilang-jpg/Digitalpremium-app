import * as crypto from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { QueryTypes } from 'sequelize';
import { CRM_DDL_STATEMENTS } from './crm-schema.sql';
import {
  CRM_CAMPAIGN_REPOSITORY,
  CRM_TOUCHPOINT_REPOSITORY,
  CUSTOMER_REPOSITORY,
} from 'src/constants/database.const';
import { ALL_PERMISSIONS } from 'src/constants/permissions.const';
import { CrmCampaign } from 'src/database/models/crm-campaign.model';
import { CrmTouchpoint } from 'src/database/models/crm-touchpoint.model';
import { Customer } from 'src/database/models/customer.model';
import { PostgresProvider } from 'src/database/postgres.provider';

export interface SyncCustomerResult {
  tenant_id: string;
  synced_customers: number;
  duration_ms: number;
}

@Injectable()
export class CrmSyncService implements OnModuleInit {
  private readonly logger = new Logger(CrmSyncService.name);
  private readonly ensuredSchemas = new Set<string>();

  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customerRepository: typeof Customer,
    @Inject(CRM_CAMPAIGN_REPOSITORY)
    private readonly crmCampaignRepository: typeof CrmCampaign,
    @Inject(CRM_TOUCHPOINT_REPOSITORY)
    private readonly crmTouchpointRepository: typeof CrmTouchpoint,
  ) {}

  async onModuleInit() {
    // Pastikan tabel CRM & permission tersedia di seluruh schema tenant saat API startup
    try {
      const tenants = (await this.postgresProvider.rawQuery(
        `SELECT id FROM master.tenant`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string }>;

      for (const t of tenants) {
        if (t?.id) {
          await this.ensureSchemaCrmSetup(t.id).catch(err =>
            this.logger.warn(`Skip CRM schema setup for ${t.id}: ${err.message}`),
          );
        }
      }
    }
    catch (err: any) {
      this.logger.warn(`Skip CRM onModuleInit: ${err.message}`);
    }
  }

  /**
   * Normalisasi nomor WhatsApp ke format E.164 Indonesia tanpa tanda '+' (628xxxx).
   */
  normalizeWaE164(raw?: string | null): string | null {
    if (!raw) return null;
    let digits = String(raw).replace(/\D/g, '');
    if (digits.startsWith('0')) {
      digits = `62${digits.slice(1)}`;
    }
    else if (digits.startsWith('8')) {
      digits = `62${digits}`;
    }
    if (digits.length < 9 || digits.length > 15) {
      return null;
    }
    return digits;
  }

  /**
   * Memastikan tabel customer, crm_campaign, crm_touchpoint serta permission crm.*
   * sudah tersedia dan ter-seed di schema tenant tertentu (idempoten).
   */
  async ensureSchemaCrmSetup(tenantId: string): Promise<void> {
    if (this.ensuredSchemas.has(tenantId)) return;
    if (!/^[\w-]+$/.test(tenantId)) return;
    if (['public', 'master', 'information_schema', 'pg_catalog'].includes(tenantId)) return;

    const tableCheck = (await this.postgresProvider.rawQuery(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = :schema AND table_name = 'transaction' LIMIT 1`,
      { replacements: { schema: tenantId }, type: QueryTypes.SELECT },
    )) as unknown as any[];

    if (!tableCheck.length) return;

    await this.postgresProvider.rawQuery(CRM_DDL_STATEMENTS(tenantId), {
      type: QueryTypes.RAW,
    });

    // Seed permissions baru jika belum ada
    const existingPerms = (await this.postgresProvider.rawQuery(
      `SELECT id, name FROM "${tenantId}"."permissions"`,
      { type: QueryTypes.SELECT },
    )) as unknown as Array<{ id: string; name: string }>;

    const existingNames = new Set(existingPerms.map(p => p.name));
    const missingPerms = ALL_PERMISSIONS.filter(p => !existingNames.has(p.name));

    if (missingPerms.length > 0) {
      const nowIso = new Date().toISOString();
      const values = missingPerms
        .map((p) => {
          const safeDesc = p.description.replace(/'/g, "''");
          return `('${crypto.randomUUID()}', '${p.name}', '${safeDesc}', '${nowIso}', '${nowIso}')`;
        })
        .join(', ');

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO "${tenantId}"."permissions" (id, name, description, created_at, updated_at)
          VALUES ${values}
          ON CONFLICT DO NOTHING;
        `,
        { type: QueryTypes.RAW },
      );

      const crmPerms = (await this.postgresProvider.rawQuery(
        `SELECT id, name FROM "${tenantId}"."permissions" WHERE name LIKE 'crm.%'`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string; name: string }>;

      const roles = (await this.postgresProvider.rawQuery(
        `SELECT id, name FROM "${tenantId}"."roles" WHERE name IN ('Super Admin', 'Admin', 'Viewer')`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string; name: string }>;

      for (const role of roles) {
        const allowed = crmPerms.filter((p) => {
          if (role.name === 'Super Admin') return true;
          if (role.name === 'Admin') return p.name !== 'crm.export';
          if (role.name === 'Viewer') return p.name === 'crm.view';
          return false;
        });

        for (const perm of allowed) {
          await this.postgresProvider.rawQuery(
            `
              INSERT INTO "${tenantId}"."role_permissions" (role_id, permission_id, created_at, updated_at)
              SELECT :roleId, :permId, :nowIso, :nowIso
              WHERE NOT EXISTS (
                SELECT 1 FROM "${tenantId}"."role_permissions"
                WHERE role_id = :roleId AND permission_id = :permId
              );
            `,
            {
              replacements: { roleId: role.id, permId: perm.id, nowIso },
              type: QueryTypes.RAW,
            },
          );
        }
      }
    }

    this.ensuredSchemas.add(tenantId);
  }

  /**
   * Backfill seluruh data customer (atau 1 customer spesifik jika filterWaE164 diisi)
   * secara idempoten tanpa menimpa field manual (tags, notes, do_not_contact, touchpoints).
   */
  async syncCustomerDirectory(
    tenantId: string,
    options?: { filterWaE164?: string },
  ): Promise<SyncCustomerResult> {
    const startMs = Date.now();
    await this.ensureSchemaCrmSetup(tenantId);

    const filterWa = options?.filterWaE164
      ? this.normalizeWaE164(options.filterWaE164)
      : null;

    if (options?.filterWaE164 && !filterWa) {
      return { tenant_id: tenantId, synced_customers: 0, duration_ms: 0 };
    }

    const waVariants = filterWa
      ? Array.from(
          new Set([
            filterWa,
            filterWa.startsWith('62') ? `0${filterWa.slice(2)}` : filterWa,
            filterWa.startsWith('62') ? filterWa.slice(2) : filterWa,
          ]),
        )
      : [];

    const replacements: Record<string, any> = filterWa
      ? { filterWa, waVariants }
      : {};

    const txFilterCte = filterWa
      ? `
        candidate_txn_ids AS (
          SELECT id AS txn_id
          FROM transaction
          WHERE buyer_whatsapp IS NOT NULL
            AND REGEXP_REPLACE(buyer_whatsapp, '[^0-9]', '', 'g') IN (:waVariants)
          UNION
          SELECT COALESCE(v.transaction_id, v.payment_id) AS txn_id
          FROM voucher v
          WHERE v.buyer_whatsapp IS NOT NULL
            AND REGEXP_REPLACE(v.buyer_whatsapp, '[^0-9]', '', 'g') IN (:waVariants)
            AND COALESCE(v.transaction_id, v.payment_id) IS NOT NULL
          UNION
          SELECT ti.transaction_id AS txn_id
          FROM voucher v
          JOIN transaction_item ti ON ti.id = v.transaction_item_id
          WHERE v.buyer_whatsapp IS NOT NULL
            AND REGEXP_REPLACE(v.buyer_whatsapp, '[^0-9]', '', 'g') IN (:waVariants)
        ),
        scoped_transactions AS (
          SELECT t.*
          FROM transaction t
          JOIN candidate_txn_ids c ON c.txn_id = t.id
        ),
        scoped_vouchers AS (
          SELECT v.*
          FROM voucher v
          WHERE v.buyer_whatsapp IS NOT NULL
            AND REGEXP_REPLACE(v.buyer_whatsapp, '[^0-9]', '', 'g') IN (:waVariants)
        ),
      `
      : `
        scoped_transactions AS (
          SELECT * FROM transaction
        ),
        scoped_vouchers AS (
          SELECT * FROM voucher
        ),
      `;

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const upsertSql = `
        WITH ${txFilterCte}
        latest_ti AS (
          SELECT DISTINCT ON (ti.transaction_id)
            ti.transaction_id,
            ti.id AS ti_id,
            ti.account_user_id
          FROM transaction_item ti
          ${filterWa ? 'JOIN scoped_transactions st ON st.id = ti.transaction_id' : ''}
          ORDER BY ti.transaction_id, ti.id DESC
        ),
        voucher_by_txn AS (
          SELECT DISTINCT ON (v.transaction_id)
            v.*
          FROM scoped_vouchers v
          WHERE v.transaction_id IS NOT NULL
          ORDER BY v.transaction_id, (v.payment_status = 'PAID') DESC, v.created_at DESC
        ),
        voucher_by_pay AS (
          SELECT DISTINCT ON (v.payment_id)
            v.*
          FROM scoped_vouchers v
          WHERE v.payment_id IS NOT NULL
          ORDER BY v.payment_id, (v.payment_status = 'PAID') DESC, v.created_at DESC
        ),
        voucher_by_ti AS (
          SELECT DISTINCT ON (v.transaction_item_id)
            v.*
          FROM scoped_vouchers v
          WHERE v.transaction_item_id IS NOT NULL
          ORDER BY v.transaction_item_id, (v.payment_status = 'PAID') DESC, v.created_at DESC
        ),
        raw_events AS (
          SELECT
            t.id AS txn_id,
            t.created_at AS event_at,
            COALESCE(t.total_price, 0)::bigint AS amount,
            LOWER(COALESCE(t.platform, '')) AS plat_lower,
            COALESCE(
              NULLIF(TRIM(v_best.buyer_whatsapp), ''),
              NULLIF(TRIM(t.buyer_whatsapp), '')
            ) AS wa_raw,
            COALESCE(
              NULLIF(TRIM(v_best.buyer_name), ''),
              NULLIF(TRIM(t.customer), ''),
              '-'
            ) AS buyer_name,
            CASE
              WHEN v_best.buyer_email IS NOT NULL
                AND TRIM(v_best.buyer_email) != ''
                AND TRIM(v_best.buyer_email) != '-'
                AND v_best.buyer_email LIKE '%@%'
              THEN TRIM(v_best.buyer_email)
              ELSE NULL
            END AS buyer_email,
            CASE
              WHEN LOWER(COALESCE(t.platform, '')) LIKE '%shopee%' THEN NULLIF(TRIM(t.customer), '')
              ELSE NULL
            END AS shopee_user,
            CASE
              WHEN v_best.has_voucher = FALSE OR v_best.payment_status = 'PAID' THEN TRUE
              ELSE FALSE
            END AS is_paid,
            COALESCE(pv_v.id, pv_a.id) AS pv_id,
            COALESCE(pv_v.name, pv_a.name) AS variant_name,
            COALESCE(p_v.id, p_a.id) AS product_id,
            COALESCE(p_v.name, p_a.name) AS product_name,
            COALESCE(p_v.slug, p_a.slug) AS product_slug
          FROM scoped_transactions t
          LEFT JOIN latest_ti lti ON lti.transaction_id = t.id
          LEFT JOIN account_user au ON au.id = lti.account_user_id
          LEFT JOIN account a ON a.id = au.account_id
          LEFT JOIN product_variant pv_a ON pv_a.id = a.product_variant_id
          LEFT JOIN product p_a ON p_a.id = pv_a.product_id
          LEFT JOIN voucher_by_txn vt ON vt.transaction_id = t.id
          LEFT JOIN voucher_by_pay vp ON vt.id IS NULL AND vp.payment_id = t.id
          LEFT JOIN voucher_by_ti vi ON vt.id IS NULL AND vp.id IS NULL AND lti.ti_id IS NOT NULL AND vi.transaction_item_id = lti.ti_id
          CROSS JOIN LATERAL (
            SELECT
              (COALESCE(vt.id, vp.id, vi.id) IS NOT NULL) AS has_voucher,
              COALESCE(vt.payment_status, vp.payment_status, vi.payment_status) AS payment_status,
              COALESCE(vt.buyer_whatsapp, vp.buyer_whatsapp, vi.buyer_whatsapp) AS buyer_whatsapp,
              COALESCE(vt.buyer_name, vp.buyer_name, vi.buyer_name) AS buyer_name,
              COALESCE(vt.buyer_email, vp.buyer_email, vi.buyer_email) AS buyer_email,
              COALESCE(vt.product_variant_id, vp.product_variant_id, vi.product_variant_id) AS product_variant_id
          ) v_best
          LEFT JOIN product_variant pv_v ON pv_v.id = v_best.product_variant_id
          LEFT JOIN product p_v ON p_v.id = pv_v.product_id

          UNION ALL

          -- Paid/pending voucher yang tidak terhubung ke tabel transaction
          SELECT
            ('VCH-' || v.id) AS txn_id,
            v.created_at AS event_at,
            0::bigint AS amount,
            'landing' AS plat_lower,
            NULLIF(TRIM(v.buyer_whatsapp), '') AS wa_raw,
            COALESCE(NULLIF(TRIM(v.buyer_name), ''), '-') AS buyer_name,
            CASE
              WHEN v.buyer_email IS NOT NULL
                AND TRIM(v.buyer_email) != ''
                AND TRIM(v.buyer_email) != '-'
                AND v.buyer_email LIKE '%@%'
              THEN TRIM(v.buyer_email)
              ELSE NULL
            END AS buyer_email,
            NULL AS shopee_user,
            (v.payment_status = 'PAID') AS is_paid,
            pv_v.id AS pv_id,
            pv_v.name AS variant_name,
            p_v.id AS product_id,
            p_v.name AS product_name,
            p_v.slug AS product_slug
          FROM scoped_vouchers v
          LEFT JOIN product_variant pv_v ON pv_v.id = v.product_variant_id
          LEFT JOIN product p_v ON p_v.id = pv_v.product_id
          WHERE v.transaction_id IS NULL
            AND v.payment_id IS NULL
            AND v.transaction_item_id IS NULL
        ),
        normalized_events AS (
          SELECT
            *,
            CASE
              WHEN digits ~ '^0' THEN '62' || SUBSTRING(digits FROM 2)
              WHEN digits ~ '^62' THEN digits
              WHEN digits ~ '^8' THEN '62' || digits
              ELSE digits
            END AS wa_e164
          FROM raw_events
          CROSS JOIN LATERAL (
            SELECT REGEXP_REPLACE(COALESCE(wa_raw, ''), '[^0-9]', '', 'g') AS digits
          ) d
          WHERE LENGTH(d.digits) >= 9 AND LENGTH(d.digits) <= 15
        ),
        filtered_events AS (
          SELECT * FROM normalized_events
          ${filterWa ? 'WHERE wa_e164 = :filterWa' : ''}
        ),
        paid_stats AS (
          SELECT
            wa_e164,
            COUNT(*) AS total_orders,
            COALESCE(SUM(amount), 0)::bigint AS total_spent,
            ROUND(AVG(amount))::integer AS avg_order_value,
            MIN(event_at) AS first_order_at,
            MAX(event_at) AS last_order_at,
            BOOL_OR(plat_lower LIKE '%shopee%') AS bought_shopee,
            BOOL_OR(plat_lower = 'landing') AS bought_landing,
            BOOL_OR(plat_lower NOT LIKE '%shopee%' AND plat_lower != 'landing') AS bought_manual,
            CASE
              WHEN COUNT(*) >= 2 AND EXTRACT(EPOCH FROM (MAX(event_at) - MIN(event_at))) > 0
              THEN ROUND((EXTRACT(EPOCH FROM (MAX(event_at) - MIN(event_at))) / 86400.0 / (COUNT(*) - 1))::numeric, 2)
              ELSE NULL
            END AS avg_repeat_days
          FROM filtered_events
          WHERE is_paid = TRUE
          GROUP BY wa_e164
        ),
        pending_stats AS (
          SELECT
            wa_e164,
            MAX(event_at) AS last_pending_at
          FROM filtered_events
          WHERE is_paid = FALSE
          GROUP BY wa_e164
        ),
        latest_identity AS (
          SELECT DISTINCT ON (wa_e164)
            wa_e164,
            wa_raw AS wa_raw_latest,
            buyer_name AS latest_name
          FROM filtered_events
          ORDER BY wa_e164, is_paid DESC, event_at DESC
        ),
        latest_email AS (
          SELECT DISTINCT ON (wa_e164)
            wa_e164,
            buyer_email AS email
          FROM filtered_events
          WHERE buyer_email IS NOT NULL
          ORDER BY wa_e164, event_at DESC
        ),
        latest_product AS (
          SELECT DISTINCT ON (wa_e164)
            wa_e164,
            product_id AS last_product_id,
            product_name AS last_product_name,
            variant_name AS last_variant_name
          FROM filtered_events
          WHERE is_paid = TRUE AND product_id IS NOT NULL
          ORDER BY wa_e164, event_at DESC
        ),
        product_counts AS (
          SELECT
            wa_e164,
            product_id,
            product_name,
            product_slug,
            COUNT(*) AS orders,
            MAX(event_at) AS last_at
          FROM filtered_events
          WHERE is_paid = TRUE AND product_id IS NOT NULL
          GROUP BY wa_e164, product_id, product_name, product_slug
        ),
        products_json AS (
          SELECT
            wa_e164,
            JSONB_AGG(
              JSONB_BUILD_OBJECT(
                'id', product_id::text,
                'name', product_name,
                'slug', product_slug,
                'orders', orders,
                'last_at', last_at
              )
              ORDER BY orders DESC, last_at DESC
            ) AS purchased_products
          FROM product_counts
          GROUP BY wa_e164
        ),
        shopee_users AS (
          SELECT
            wa_e164,
            JSONB_AGG(DISTINCT shopee_user) FILTER (WHERE shopee_user IS NOT NULL) AS usernames
          FROM filtered_events
          WHERE shopee_user IS NOT NULL
          GROUP BY wa_e164
        ),
        all_keys AS (
          SELECT wa_e164 FROM paid_stats
          UNION
          SELECT wa_e164 FROM pending_stats
        ),
        assembled AS (
          SELECT
            k.wa_e164,
            li.wa_raw_latest,
            COALESCE(NULLIF(li.latest_name, ''), '-') AS display_name,
            le.email,
            COALESCE(su.usernames, '[]'::jsonb) AS shopee_usernames,
            COALESCE(ps.total_orders, 0)::integer AS total_orders,
            COALESCE(ps.total_spent, 0)::bigint AS total_spent,
            COALESCE(ps.avg_order_value, 0)::integer AS avg_order_value,
            ps.avg_repeat_days,
            ps.first_order_at,
            ps.last_order_at,
            COALESCE(ps.bought_shopee, FALSE) AS bought_shopee,
            COALESCE(ps.bought_landing, FALSE) AS bought_landing,
            COALESCE(ps.bought_manual, FALSE) AS bought_manual,
            lp.last_product_id,
            lp.last_product_name,
            lp.last_variant_name,
            COALESCE(pj.purchased_products, '[]'::jsonb) AS purchased_products,
            CASE
              WHEN pend.last_pending_at IS NOT NULL
                AND (ps.last_order_at IS NULL OR pend.last_pending_at > ps.last_order_at)
              THEN TRUE
              ELSE FALSE
            END AS has_pending_checkout,
            pend.last_pending_at,
            CASE
              WHEN COALESCE(ps.total_orders, 0) >= 10 THEN 'VIP'
              WHEN COALESCE(ps.total_orders, 0) BETWEEN 4 AND 9 THEN 'LOYAL'
              WHEN COALESCE(ps.total_orders, 0) BETWEEN 2 AND 3 THEN 'REPEAT'
              ELSE 'ONE_TIME'
            END AS loyalty_tier,
            CASE
              WHEN COALESCE(ps.last_order_at, pend.last_pending_at) >= NOW() - INTERVAL '7 days' THEN 'ACTIVE'
              WHEN COALESCE(ps.last_order_at, pend.last_pending_at) >= NOW() - INTERVAL '30 days' THEN 'WARM'
              WHEN COALESCE(ps.last_order_at, pend.last_pending_at) >= NOW() - INTERVAL '90 days' THEN 'DORMANT'
              ELSE 'LOST'
            END AS lifecycle_status,
            CASE
              WHEN COALESCE(ps.bought_shopee, FALSE) AND COALESCE(ps.bought_landing, FALSE) THEN 'migrated'
              WHEN COALESCE(ps.bought_shopee, FALSE) THEN 'shopee_only'
              WHEN COALESCE(ps.bought_landing, FALSE) THEN 'landing_only'
              ELSE 'manual_only'
            END AS channel_profile,
            CASE
              WHEN COALESCE(ps.total_orders, 0) >= 4
                AND ps.last_order_at IS NOT NULL
                AND (
                  (ps.avg_repeat_days IS NOT NULL AND NOW() - ps.last_order_at > GREATEST(ps.avg_repeat_days * 2.0, 10) * INTERVAL '1 day')
                  OR (ps.avg_repeat_days IS NULL AND NOW() - ps.last_order_at > INTERVAL '14 days')
                )
              THEN TRUE
              ELSE FALSE
            END AS is_vip_churn_risk
          FROM all_keys k
          LEFT JOIN paid_stats ps ON ps.wa_e164 = k.wa_e164
          LEFT JOIN pending_stats pend ON pend.wa_e164 = k.wa_e164
          LEFT JOIN latest_identity li ON li.wa_e164 = k.wa_e164
          LEFT JOIN latest_email le ON le.wa_e164 = k.wa_e164
          LEFT JOIN latest_product lp ON lp.wa_e164 = k.wa_e164
          LEFT JOIN products_json pj ON pj.wa_e164 = k.wa_e164
          LEFT JOIN shopee_users su ON su.wa_e164 = k.wa_e164
        ),
        upserted AS (
          INSERT INTO "${tenantId}"."customer" (
            wa_e164,
            wa_raw_latest,
            display_name,
            email,
            shopee_usernames,
            loyalty_tier,
            lifecycle_status,
            channel_profile,
            bought_shopee,
            bought_landing,
            bought_manual,
            total_orders,
            total_spent,
            avg_order_value,
            avg_repeat_days,
            is_vip_churn_risk,
            first_order_at,
            last_order_at,
            last_product_id,
            last_product_name,
            last_variant_name,
            purchased_products,
            has_pending_checkout,
            last_pending_at,
            updated_at
          )
          SELECT
            wa_e164,
            wa_raw_latest,
            display_name,
            email,
            shopee_usernames,
            loyalty_tier,
            lifecycle_status,
            channel_profile,
            bought_shopee,
            bought_landing,
            bought_manual,
            total_orders,
            total_spent,
            avg_order_value,
            avg_repeat_days,
            is_vip_churn_risk,
            first_order_at,
            last_order_at,
            last_product_id,
            last_product_name,
            last_variant_name,
            purchased_products,
            has_pending_checkout,
            last_pending_at,
            NOW()
          FROM assembled
          ON CONFLICT (wa_e164) DO UPDATE SET
            wa_raw_latest        = EXCLUDED.wa_raw_latest,
            display_name         = CASE
                                     WHEN EXCLUDED.display_name != '-' THEN EXCLUDED.display_name
                                     ELSE customer.display_name
                                   END,
            email                = COALESCE(EXCLUDED.email, customer.email),
            shopee_usernames     = EXCLUDED.shopee_usernames,
            loyalty_tier         = EXCLUDED.loyalty_tier,
            lifecycle_status     = EXCLUDED.lifecycle_status,
            channel_profile      = EXCLUDED.channel_profile,
            bought_shopee        = EXCLUDED.bought_shopee,
            bought_landing       = EXCLUDED.bought_landing,
            bought_manual        = EXCLUDED.bought_manual,
            total_orders         = EXCLUDED.total_orders,
            total_spent          = EXCLUDED.total_spent,
            avg_order_value      = EXCLUDED.avg_order_value,
            avg_repeat_days      = EXCLUDED.avg_repeat_days,
            is_vip_churn_risk    = EXCLUDED.is_vip_churn_risk,
            first_order_at       = EXCLUDED.first_order_at,
            last_order_at        = EXCLUDED.last_order_at,
            last_product_id      = COALESCE(EXCLUDED.last_product_id, customer.last_product_id),
            last_product_name    = COALESCE(EXCLUDED.last_product_name, customer.last_product_name),
            last_variant_name    = COALESCE(EXCLUDED.last_variant_name, customer.last_variant_name),
            purchased_products   = EXCLUDED.purchased_products,
            has_pending_checkout = EXCLUDED.has_pending_checkout,
            last_pending_at      = EXCLUDED.last_pending_at,
            updated_at           = NOW()
          RETURNING id
        )
        SELECT COUNT(*)::integer AS synced_count FROM upserted;
      `;

      const rows = (await this.postgresProvider.rawQuery(upsertSql, {
        replacements,
        type: QueryTypes.SELECT,
        transaction: tx,
      })) as unknown as Array<{ synced_count: number }>;

      await tx.commit();

      const syncedCount = Number(rows?.[0]?.synced_count || 0);
      const durationMs = Date.now() - startMs;

      if (!filterWa) {
        this.logger.log(
          `[CRM Sync] Tenant '${tenantId}' synced ${syncedCount} customers in ${durationMs}ms`,
        );
      }

      return {
        tenant_id: tenantId,
        synced_customers: syncedCount,
        duration_ms: durationMs,
      };
    }
    catch (error) {
      if (!(tx as any).finished) {
        await tx.rollback();
      }
      throw error;
    }
  }

  /**
   * Dipanggil non-blocking saat ada transaksi paid baru atau checkout pending baru.
   * Sekaligus menjalankan auto-attribution ke crm_touchpoint jika customer repeat dalam 7 hari!
   */
  async handleOrderEvent(
    tenantId: string,
    params: {
      buyerWhatsapp?: string | null;
      transactionId?: string | null;
      totalPrice?: number | null;
      isPaid: boolean;
    },
  ): Promise<void> {
    const waE164 = this.normalizeWaE164(params.buyerWhatsapp);
    if (!waE164) return;

    try {
      await this.syncCustomerDirectory(tenantId, { filterWaE164: waE164 });

      if (params.isPaid && params.transactionId) {
        await this.attributeConversionIfApplicable(
          tenantId,
          waE164,
          params.transactionId,
          Number(params.totalPrice || 0),
        );
      }
    }
    catch (error: any) {
      this.logger.warn(
        `[CRM Hook] Non-fatal sync error for ${waE164} in tenant ${tenantId}: ${error.message}`,
      );
    }
  }

  /**
   * Jika customer baru saja order <= 7 hari setelah menerima follow-up (touchpoint SENT/REPLIED),
   * tandai touchpoint tersebut sebagai CONVERTED dan catat revenue-nya.
   */
  private async attributeConversionIfApplicable(
    tenantId: string,
    waE164: string,
    transactionId: string,
    revenue: number,
  ): Promise<void> {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const customer = await this.customerRepository.findOne({
        where: { wa_e164: waE164 },
        transaction: tx,
      });
      if (!customer) {
        await tx.commit();
        return;
      }

      // Cegah duplikasi atribusi untuk transaction_id yang sama
      const existingAttributed = await this.crmTouchpointRepository.findOne({
        where: { converted_transaction_id: transactionId },
        transaction: tx,
      });
      if (existingAttributed) {
        await tx.commit();
        return;
      }

      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const touchpoints = (await this.postgresProvider.rawQuery(
        `
          SELECT id, campaign_id
          FROM crm_touchpoint
          WHERE customer_id = :customerId
            AND status IN ('SENT', 'REPLIED')
            AND converted_transaction_id IS NULL
            AND created_at >= :sevenDaysAgo
          ORDER BY created_at DESC
          LIMIT 1
        `,
        {
          replacements: { customerId: customer.id, sevenDaysAgo },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as Array<{ id: string; campaign_id: string | null }>;

      if (!touchpoints.length) {
        await tx.commit();
        return;
      }

      let finalRevenue = Number(revenue || 0);
      if (finalRevenue <= 0 && transactionId) {
        const txnRows = (await this.postgresProvider.rawQuery(
          `SELECT total_price FROM transaction WHERE id = :transactionId LIMIT 1`,
          {
            replacements: { transactionId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as Array<{ total_price: number }>;
        if (txnRows?.[0]?.total_price !== undefined) {
          finalRevenue = Number(txnRows[0].total_price || 0);
        }
      }

      const tp = touchpoints[0];
      await this.postgresProvider.rawQuery(
        `
          UPDATE crm_touchpoint
          SET
            status = 'CONVERTED',
            converted_transaction_id = :transactionId,
            converted_revenue = :revenue,
            converted_at = NOW(),
            updated_at = NOW()
          WHERE id = :tpId
        `,
        {
          replacements: { tpId: tp.id, transactionId, revenue: finalRevenue },
          type: QueryTypes.UPDATE,
          transaction: tx,
        },
      );

      await this.postgresProvider.rawQuery(
        `
          UPDATE customer
          SET
            total_converted = total_converted + 1,
            total_converted_rev = total_converted_rev + :revenue,
            updated_at = NOW()
          WHERE id = :customerId
        `,
        {
          replacements: { customerId: customer.id, revenue: finalRevenue },
          type: QueryTypes.UPDATE,
          transaction: tx,
        },
      );

      if (tp.campaign_id) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE crm_campaign
            SET
              total_converted = total_converted + 1,
              total_revenue = total_revenue + :revenue,
              updated_at = NOW()
            WHERE id = :campaignId
          `,
          {
            replacements: { campaignId: tp.campaign_id, revenue: finalRevenue },
            type: QueryTypes.UPDATE,
            transaction: tx,
          },
        );
      }

      await tx.commit();
      this.logger.log(
        `[CRM Attribution] Customer ${waE164} converted touchpoint #${tp.id} -> txn ${transactionId} (Rp ${finalRevenue})`,
      );
    }
    catch (error: any) {
      if (!(tx as any).finished) {
        await tx.rollback();
      }
      this.logger.warn(`[CRM Attribution] Failed for ${transactionId}: ${error.message}`);
    }
  }

  /**
   * Cron harian jam 02:00 WIB untuk memperbarui lifecycle_status (ACTIVE/WARM/DORMANT/LOST)
   * dan mendeteksi customer VIP/Loyal yang mulai berisiko churn.
   */
  @Cron('0 2 * * *', { timeZone: 'Asia/Jakarta' })
  async recalculateLifecycleCron(): Promise<void> {
    this.logger.log('[CRM Cron] Running daily lifecycle & VIP churn recalculation...');
    try {
      const tenants = (await this.postgresProvider.rawQuery(
        `SELECT id FROM master.tenant`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string }>;

      for (const t of tenants) {
        if (!t?.id) continue;
        try {
          await this.ensureSchemaCrmSetup(t.id);
          await this.postgresProvider.rawQuery(
            `
              UPDATE "${t.id}"."customer"
              SET
                lifecycle_status = CASE
                  WHEN COALESCE(last_order_at, last_pending_at) >= NOW() - INTERVAL '7 days' THEN 'ACTIVE'
                  WHEN COALESCE(last_order_at, last_pending_at) >= NOW() - INTERVAL '30 days' THEN 'WARM'
                  WHEN COALESCE(last_order_at, last_pending_at) >= NOW() - INTERVAL '90 days' THEN 'DORMANT'
                  ELSE 'LOST'
                END,
                is_vip_churn_risk = CASE
                  WHEN total_orders >= 4
                    AND last_order_at IS NOT NULL
                    AND (
                      (avg_repeat_days IS NOT NULL AND NOW() - last_order_at > GREATEST(avg_repeat_days * 2.0, 10) * INTERVAL '1 day')
                      OR (avg_repeat_days IS NULL AND NOW() - last_order_at > INTERVAL '14 days')
                    )
                  THEN TRUE
                  ELSE FALSE
                END,
                updated_at = NOW();
            `,
            { type: QueryTypes.RAW },
          );
        }
        catch (err: any) {
          this.logger.warn(`[CRM Cron] Skip tenant ${t.id}: ${err.message}`);
        }
      }
    }
    catch (err: any) {
      this.logger.error(`[CRM Cron] Failed: ${err.message}`);
    }
  }
}
