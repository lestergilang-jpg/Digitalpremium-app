import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'node:crypto';
import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import { PostgresProvider } from 'src/database/postgres.provider';
import { ensureTenantDdlOnce } from 'src/database/tenant-schema-ensure.util';
import {
  CreateMemberLevelDto,
  OverrideCustomerLevelDto,
  UpdateMemberLevelDto,
  UpdateMemberLevelRulesDto,
} from './member-level.dto';
import {
  DEFAULT_MEMBER_LEVEL_RULES,
  DEFAULT_MEMBER_LEVEL_SEEDS,
  evaluateCustomerLevelStatus,
  EvaluatedCustomerLevel,
  formatMemberLevelRow,
  MEMBER_LEVEL_PAID_AMOUNT_SQL,
  MemberLevelDefinition,
  MemberLevelRulesConfig,
  normalizeBadgeTheme,
  parseMemberLevelRules,
} from './member-level.util';
import { STOREFRONT_DDL_STATEMENTS } from './storefront-schema.sql';

export const MEMBER_LEVEL_RULES_SETTING_KEY = 'STOREFRONT_MEMBER_LEVEL_SETTINGS';

@Injectable()
export class MemberLevelService implements OnModuleInit {
  private readonly logger = new Logger(MemberLevelService.name);
  private seededSchemas = new Set<string>();

  constructor(private readonly postgresProvider: PostgresProvider) {}

  async onModuleInit(): Promise<void> {
    try {
      const tx = await this.postgresProvider.transaction();
      let tenantIds: string[] = ['master'];
      try {
        await this.postgresProvider.setSchema('master', tx);
        const regRows = (await this.postgresProvider.rawQuery(
          `SELECT to_regclass('master.tenant') IS NOT NULL AS has_tenant`,
          { type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as Array<{ has_tenant: boolean }>;
        if (regRows?.[0]?.has_tenant) {
          const rows = (await this.postgresProvider.rawQuery(
            `SELECT id FROM master.tenant`,
            { type: QueryTypes.SELECT, transaction: tx },
          )) as unknown as Array<{ id: string }>;
          tenantIds = Array.from(new Set(['master', ...rows.map((r) => String(r.id)).filter(Boolean)]));
        }
        await tx.commit();
      } catch {
        await tx.rollback();
      }

      for (const schema of tenantIds) {
        if (!/^[a-z0-9_]+$/i.test(schema)) continue;
        const t = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(schema, t);
          const hasVoucher = (await this.postgresProvider.rawQuery(
            `SELECT to_regclass(:vTable) IS NOT NULL AS ok`,
            {
              replacements: { vTable: `"${schema}"."voucher"` },
              type: QueryTypes.SELECT,
              transaction: t,
            },
          )) as unknown as Array<{ ok: boolean }>;
          if (hasVoucher?.[0]?.ok) {
            await this.ensureMemberLevelsReadyInTx(schema, t);
          }
          await t.commit();
        } catch (err: any) {
          await t.rollback();
          this.logger.warn(`[Init] Skip schema ${schema}: ${err?.message || err}`);
        }
      }
    } catch {
      // Non-fatal during fresh bootstrap before DB ready
    }
  }

  async ensureMemberLevelsReadyInTx(
    tenantId: string,
    tx: SequelizeTransaction,
  ): Promise<void> {
    if (this.seededSchemas.has(tenantId)) return;
    if (!/^[a-z0-9_]+$/i.test(tenantId)) {
      throw new BadRequestException('Tenant ID tidak valid');
    }

    await ensureTenantDdlOnce({
      postgresProvider: this.postgresProvider,
      tenantId,
      scope: 'storefront',
      ddlSql: STOREFRONT_DDL_STATEMENTS(tenantId),
      tx,
    });

    const countRows = (await this.postgresProvider.rawQuery(
      `SELECT COUNT(*)::int AS cnt FROM member_level`,
      { type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as Array<{ cnt: number }>;

    if (Number(countRows?.[0]?.cnt || 0) === 0) {
      for (const seed of DEFAULT_MEMBER_LEVEL_SEEDS) {
        await this.postgresProvider.rawQuery(
          `
            INSERT INTO member_level (
              code, name, description, min_orders, max_orders,
              discount_percent, max_discount_amount, review_bonus_percent,
              allow_stack_promo, allow_stack_flash_sale, badge_theme,
              custom_benefits, sort_order, is_active
            )
            VALUES (
              :code, :name, :description, :minOrders, :maxOrders,
              :discountPercent, :maxDiscountAmount, :reviewBonusPercent,
              :allowStackPromo, :allowStackFlashSale, :badgeTheme,
              :customBenefits::jsonb, :sortOrder, :isActive
            )
            ON CONFLICT (code) DO NOTHING
          `,
          {
            replacements: {
              code: seed.code,
              name: seed.name,
              description: seed.description,
              minOrders: seed.min_orders,
              maxOrders: seed.max_orders,
              discountPercent: seed.discount_percent,
              maxDiscountAmount: seed.max_discount_amount,
              reviewBonusPercent: seed.review_bonus_percent,
              allowStackPromo: seed.allow_stack_promo,
              allowStackFlashSale: seed.allow_stack_flash_sale,
              badgeTheme: seed.badge_theme,
              customBenefits: JSON.stringify(seed.custom_benefits),
              sortOrder: seed.sort_order,
              isActive: seed.is_active,
            },
            transaction: tx,
          },
        );
      }
    }

    if (typeof (tx as { afterCommit?: unknown }).afterCommit === 'function') {
      tx.afterCommit(() => {
        this.seededSchemas.add(tenantId);
      });
    } else {
      this.seededSchemas.add(tenantId);
    }
  }

  async getRulesInTx(tx: SequelizeTransaction): Promise<MemberLevelRulesConfig> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM tenant_setting WHERE key = :key LIMIT 1`,
        {
          replacements: { key: MEMBER_LEVEL_RULES_SETTING_KEY },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as Array<{ value: string }>;
      return parseMemberLevelRules(rows?.[0]?.value || null);
    } catch {
      return DEFAULT_MEMBER_LEVEL_RULES;
    }
  }

  async getLevelsInTx(
    tx: SequelizeTransaction,
    onlyActive = false,
  ): Promise<MemberLevelDefinition[]> {
    const activeClause = onlyActive ? 'WHERE is_active = TRUE' : '';
    const rows = (await this.postgresProvider.rawQuery(
      `
        SELECT *
        FROM member_level
        ${activeClause}
        ORDER BY sort_order ASC, min_orders ASC, created_at ASC
      `,
      { type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    return rows.map((r) => formatMemberLevelRow(r));
  }

  async getCustomerOrderStatsForLevelInTx(
    tx: SequelizeTransaction,
    customerId: string,
    rules: MemberLevelRulesConfig,
  ): Promise<{ paidOrdersCount: number; lastPaidAt: string | null }> {
    const minPaid = Math.max(0, Number(rules.min_paid_amount_to_count || 0));
    const countExpr =
      rules.count_basis === 'ORDER'
        ? `COUNT(DISTINCT COALESCE(NULLIF(v.payment_id, ''), v.id))::int`
        : `COUNT(v.id)::int`;

    const rows = (await this.postgresProvider.rawQuery(
      `
        SELECT
          ${countExpr} AS paid_orders_count,
          MAX(v.created_at) AS last_paid_at
        FROM voucher v
        LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
        WHERE v.customer_account_id = :customerId
          AND v.payment_status = 'PAID'
          AND ${MEMBER_LEVEL_PAID_AMOUNT_SQL} >= :minPaid
      `,
      {
        replacements: { customerId, minPaid },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    return {
      paidOrdersCount: Number(rows?.[0]?.paid_orders_count || 0),
      lastPaidAt: rows?.[0]?.last_paid_at ? new Date(rows[0].last_paid_at).toISOString() : null,
    };
  }

  async resolveCustomerMemberLevelInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    customerId: string,
  ): Promise<EvaluatedCustomerLevel> {
    await this.ensureMemberLevelsReadyInTx(tenantId, tx);
    const [rules, levels, accRows] = await Promise.all([
      this.getRulesInTx(tx),
      this.getLevelsInTx(tx, false),
      this.postgresProvider.rawQuery(
        `
          SELECT id, manual_member_level_id, manual_level_exempt_downgrade, level_penalty_orders, level_last_evaluated_order_at
          FROM customer_account
          WHERE id = :customerId
          LIMIT 1
        `,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      ) as unknown as Promise<any[]>,
    ]);

    const acc = accRows?.[0];
    const orderStats = await this.getCustomerOrderStatsForLevelInTx(tx, customerId, rules);

    let penaltyOrders = Number(acc?.level_penalty_orders || 0);
    if (
      acc &&
      rules.inactivity_downgrade_enabled &&
      rules.inactivity_recovery_mode === 'STRICT_STEP' &&
      orderStats.lastPaidAt
    ) {
      const lastEvalAt = acc.level_last_evaluated_order_at
        ? new Date(acc.level_last_evaluated_order_at)
        : null;
      const latestPaidDate = new Date(orderStats.lastPaidAt);
      const activeTiers = levels
        .filter((l) => l.is_active)
        .sort((a, b) => a.min_orders - b.min_orders || a.sort_order - b.sort_order);

      if (lastEvalAt && latestPaidDate.getTime() > lastEvalAt.getTime() && activeTiers.length > 0) {
        const gapDays = Math.floor(
          (latestPaidDate.getTime() - lastEvalAt.getTime()) / (24 * 60 * 60 * 1000),
        );
        const gapSteps = Math.floor(gapDays / rules.inactivity_downgrade_days);
        if (gapSteps > 0) {
          const minPaid = Math.max(0, Number(rules.min_paid_amount_to_count || 0));
          const countExpr =
            rules.count_basis === 'ORDER'
              ? `COUNT(DISTINCT COALESCE(NULLIF(v.payment_id, ''), v.id))::int`
              : `COUNT(v.id)::int`;
          const prevRows = (await this.postgresProvider.rawQuery(
            `
              SELECT ${countExpr} AS prev_paid_count
              FROM voucher v
              LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
              WHERE v.customer_account_id = :customerId
                AND v.payment_status = 'PAID'
                AND v.created_at <= :lastEvalAt
                AND ${MEMBER_LEVEL_PAID_AMOUNT_SQL} >= :minPaid
            `,
            {
              replacements: { customerId, lastEvalAt, minPaid },
              type: QueryTypes.SELECT,
              transaction: tx,
            },
          )) as unknown as any[];
          const prevPaidCount = Number(prevRows?.[0]?.prev_paid_count || 0);
          const prevEffective = Math.max(0, prevPaidCount - penaltyOrders);
          let prevIdx = 0;
          for (let i = 0; i < activeTiers.length; i++) {
            if (prevEffective >= activeTiers[i].min_orders) prevIdx = i;
          }
          const targetIdx = Math.max(0, prevIdx - gapSteps);
          const targetOrders = activeTiers[targetIdx].min_orders;
          penaltyOrders = Math.max(penaltyOrders, Math.max(0, prevPaidCount - targetOrders));
          await this.postgresProvider.rawQuery(
            `
              UPDATE customer_account
              SET level_penalty_orders = :penaltyOrders,
                  level_last_evaluated_order_at = :latestPaidAt,
                  updated_at = NOW()
              WHERE id = :customerId
            `,
            {
              replacements: { penaltyOrders, latestPaidAt: latestPaidDate, customerId },
              transaction: tx,
            },
          );
        } else {
          await this.postgresProvider.rawQuery(
            `
              UPDATE customer_account
              SET level_last_evaluated_order_at = :latestPaidAt
              WHERE id = :customerId
            `,
            { replacements: { latestPaidAt: latestPaidDate, customerId }, transaction: tx },
          );
        }
      } else if (!lastEvalAt) {
        await this.postgresProvider.rawQuery(
          `UPDATE customer_account SET level_last_evaluated_order_at = :latestPaidAt WHERE id = :customerId`,
          { replacements: { latestPaidAt: latestPaidDate, customerId }, transaction: tx },
        );
      }
    }

    return evaluateCustomerLevelStatus({
      levels,
      rules,
      paidOrdersCount: orderStats.paidOrdersCount,
      lastPaidAt: orderStats.lastPaidAt,
      manualLevelId: acc?.manual_member_level_id ? String(acc.manual_member_level_id) : null,
      manualExemptDowngrade: acc ? acc.manual_level_exempt_downgrade !== false : true,
      penaltyOrders,
    });
  }

  async getPublicMemberLevels(tenantId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);
      const [rules, levels] = await Promise.all([
        this.getRulesInTx(tx),
        this.getLevelsInTx(tx, true),
      ]);
      await tx.commit();
      return { rules, levels };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  // ─── ADMIN ENDPOINTS ────────────────────────────────────────────────────────

  async getAdminDashboardOverview(tenantId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const rules = await this.getRulesInTx(tx);
      const minPaid = Math.max(0, Number(rules.min_paid_amount_to_count || 0));
      const [levels, memberStatsRows, discountStatsRows] = await Promise.all([
        this.getLevelsInTx(tx, false),
        this.postgresProvider.rawQuery(
          `
            SELECT
              ca.id,
              ca.manual_member_level_id,
              ca.manual_level_exempt_downgrade,
              ca.level_penalty_orders,
              COUNT(v.id)::int AS voucher_count,
              COUNT(DISTINCT COALESCE(NULLIF(v.payment_id, ''), v.id))::int AS order_count,
              MAX(v.created_at) AS last_paid_at
            FROM customer_account ca
            LEFT JOIN (
              SELECT v.id, v.customer_account_id, v.payment_id, v.created_at
              FROM voucher v
              LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
              WHERE v.customer_account_id IS NOT NULL
                AND v.payment_status = 'PAID'
                AND ${MEMBER_LEVEL_PAID_AMOUNT_SQL} >= :minPaid
            ) v ON v.customer_account_id = ca.id
            GROUP BY ca.id
          `,
          { replacements: { minPaid }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
        this.postgresProvider.rawQuery(
          `
            SELECT
              COALESCE(SUM(member_discount_amount), 0)::bigint AS total_member_discount,
              COUNT(*)::int AS discounted_voucher_count
            FROM voucher
            WHERE customer_account_id IS NOT NULL
              AND payment_status = 'PAID'
              AND member_discount_amount > 0
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
      ]);

      await tx.commit();

      const perLevelCounts: Record<string, number> = {};
      for (const lv of levels) perLevelCounts[lv.id] = 0;

      let warningCount = 0;
      let downgradedCount = 0;

      for (const m of memberStatsRows) {
        const countVal =
          rules.count_basis === 'ORDER'
            ? Number(m.order_count || 0)
            : Number(m.voucher_count || 0);
        const evalLv = evaluateCustomerLevelStatus({
          levels,
          rules,
          paidOrdersCount: countVal,
          lastPaidAt: m.last_paid_at,
          manualLevelId: m.manual_member_level_id ? String(m.manual_member_level_id) : null,
          manualExemptDowngrade: m.manual_level_exempt_downgrade !== false,
          penaltyOrders: Number(m.level_penalty_orders || 0),
        });
        if (evalLv.current_level?.id) {
          perLevelCounts[evalLv.current_level.id] = (perLevelCounts[evalLv.current_level.id] || 0) + 1;
        }
        if (evalLv.is_downgrade_warning) warningCount++;
        if (evalLv.is_downgraded) downgradedCount++;
      }

      return {
        rules,
        levels: levels.map((lv) => ({
          ...lv,
          member_count: perLevelCounts[lv.id] || 0,
        })),
        stats: {
          total_google_members: memberStatsRows.length,
          total_member_discount_given: Number(discountStatsRows?.[0]?.total_member_discount || 0),
          discounted_voucher_count: Number(discountStatsRows?.[0]?.discounted_voucher_count || 0),
          warning_downgrade_count: warningCount,
          downgraded_count: downgradedCount,
        },
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async createLevel(tenantId: string, dto: CreateMemberLevelDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const cleanName = dto.name.trim();
      const minOrders = Math.max(0, Number(dto.min_orders || 0));
      const maxOrders =
        dto.max_orders !== null && dto.max_orders !== undefined ? Number(dto.max_orders) : null;
      if (maxOrders !== null && maxOrders < minOrders) {
        throw new BadRequestException('Maksimal order tidak boleh lebih kecil dari minimal order');
      }
      if (dto.is_active !== false) {
        const dupMin = (await this.postgresProvider.rawQuery(
          `SELECT id, name FROM member_level WHERE min_orders = :minOrders AND is_active = TRUE LIMIT 1`,
          { replacements: { minOrders }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        if (dupMin?.[0]) {
          throw new BadRequestException(
            `Minimal order ${minOrders} sudah digunakan oleh level aktif "${dupMin[0].name}"`,
          );
        }
      }
      const rawCode = dto.code?.trim() || cleanName.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      const code = `${rawCode.slice(0, 30)}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const maxSortRows = (await this.postgresProvider.rawQuery(
        `SELECT COALESCE(MAX(sort_order), 0)::int AS max_sort FROM member_level`,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as Array<{ max_sort: number }>;
      const sortOrder = dto.sort_order ?? Number(maxSortRows?.[0]?.max_sort || 0) + 1;

      const inserted = (await this.postgresProvider.rawQuery(
        `
          INSERT INTO member_level (
            code, name, description, min_orders, max_orders,
            discount_percent, max_discount_amount, review_bonus_percent,
            allow_stack_promo, allow_stack_flash_sale, badge_theme,
            custom_benefits, sort_order, is_active
          )
          VALUES (
            :code, :name, :description, :minOrders, :maxOrders,
            :discountPercent, :maxDiscountAmount, :reviewBonusPercent,
            :allowStackPromo, :allowStackFlashSale, :badgeTheme,
            :customBenefits::jsonb, :sortOrder, :isActive
          )
          RETURNING *
        `,
        {
          replacements: {
            code,
            name: cleanName,
            description: dto.description?.trim() || null,
            minOrders: Math.max(0, Number(dto.min_orders || 0)),
            maxOrders:
              dto.max_orders !== null && dto.max_orders !== undefined ? Number(dto.max_orders) : null,
            discountPercent: Math.min(50, Math.max(0, Number(dto.discount_percent || 0))),
            maxDiscountAmount:
              dto.max_discount_amount !== null && dto.max_discount_amount !== undefined
                ? Number(dto.max_discount_amount)
                : null,
            reviewBonusPercent: Math.min(500, Math.max(0, Number(dto.review_bonus_percent || 0))),
            allowStackPromo: dto.allow_stack_promo !== false,
            allowStackFlashSale: Boolean(dto.allow_stack_flash_sale),
            badgeTheme: normalizeBadgeTheme(dto.badge_theme),
            customBenefits: JSON.stringify(
              Array.isArray(dto.custom_benefits)
                ? dto.custom_benefits.map((b) => String(b).trim()).filter(Boolean)
                : [],
            ),
            sortOrder,
            isActive: dto.is_active !== false,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      return formatMemberLevelRow(inserted[0]);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async updateLevel(tenantId: string, levelId: string, dto: UpdateMemberLevelDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const existingRows = (await this.postgresProvider.rawQuery(
        `SELECT * FROM member_level WHERE id = :id LIMIT 1 FOR UPDATE`,
        { replacements: { id: levelId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      const existing = existingRows?.[0];
      if (!existing) {
        throw new NotFoundException('Level nasabah tidak ditemukan');
      }

      const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
      if (!nextName) throw new BadRequestException('Nama level tidak boleh kosong');

      const nextMinOrders =
        dto.min_orders !== undefined ? Math.max(0, Number(dto.min_orders)) : Number(existing.min_orders);
      const nextMaxOrders =
        dto.max_orders !== undefined
          ? (dto.max_orders === null ? null : Number(dto.max_orders))
          : (existing.max_orders !== null && existing.max_orders !== undefined ? Number(existing.max_orders) : null);
      const nextIsActive =
        dto.is_active !== undefined ? Boolean(dto.is_active) : Boolean(existing.is_active);
      if (nextMaxOrders !== null && nextMaxOrders < nextMinOrders) {
        throw new BadRequestException('Maksimal order tidak boleh lebih kecil dari minimal order');
      }
      if (nextIsActive) {
        const dupMin = (await this.postgresProvider.rawQuery(
          `SELECT id, name FROM member_level WHERE min_orders = :minOrders AND is_active = TRUE AND id <> :id LIMIT 1`,
          { replacements: { minOrders: nextMinOrders, id: levelId }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        if (dupMin?.[0]) {
          throw new BadRequestException(
            `Minimal order ${nextMinOrders} sudah digunakan oleh level aktif "${dupMin[0].name}"`,
          );
        }
      }

      const nextBenefits =
        dto.custom_benefits !== undefined
          ? dto.custom_benefits.map((b) => String(b).trim()).filter(Boolean)
          : Array.isArray(existing.custom_benefits)
            ? existing.custom_benefits
            : [];

      const updated = (await this.postgresProvider.rawQuery(
        `
          UPDATE member_level
          SET name = :name,
              description = :description,
              min_orders = :minOrders,
              max_orders = :maxOrders,
              discount_percent = :discountPercent,
              max_discount_amount = :maxDiscountAmount,
              review_bonus_percent = :reviewBonusPercent,
              allow_stack_promo = :allowStackPromo,
              allow_stack_flash_sale = :allowStackFlashSale,
              badge_theme = :badgeTheme,
              custom_benefits = :customBenefits::jsonb,
              sort_order = :sortOrder,
              is_active = :isActive,
              updated_at = NOW()
          WHERE id = :id
          RETURNING *
        `,
        {
          replacements: {
            id: levelId,
            name: nextName,
            description:
              dto.description !== undefined ? (dto.description?.trim() || null) : existing.description,
            minOrders:
              dto.min_orders !== undefined ? Math.max(0, Number(dto.min_orders)) : Number(existing.min_orders),
            maxOrders:
              dto.max_orders !== undefined
                ? (dto.max_orders === null ? null : Number(dto.max_orders))
                : existing.max_orders,
            discountPercent:
              dto.discount_percent !== undefined
                ? Math.min(50, Math.max(0, Number(dto.discount_percent)))
                : Number(existing.discount_percent),
            maxDiscountAmount:
              dto.max_discount_amount !== undefined
                ? (dto.max_discount_amount === null ? null : Number(dto.max_discount_amount))
                : existing.max_discount_amount,
            reviewBonusPercent:
              dto.review_bonus_percent !== undefined
                ? Math.min(500, Math.max(0, Number(dto.review_bonus_percent)))
                : Number(existing.review_bonus_percent || 0),
            allowStackPromo:
              dto.allow_stack_promo !== undefined
                ? Boolean(dto.allow_stack_promo)
                : Boolean(existing.allow_stack_promo),
            allowStackFlashSale:
              dto.allow_stack_flash_sale !== undefined
                ? Boolean(dto.allow_stack_flash_sale)
                : Boolean(existing.allow_stack_flash_sale),
            badgeTheme:
              dto.badge_theme !== undefined
                ? normalizeBadgeTheme(dto.badge_theme)
                : normalizeBadgeTheme(existing.badge_theme),
            customBenefits: JSON.stringify(nextBenefits),
            sortOrder:
              dto.sort_order !== undefined ? Math.max(1, Number(dto.sort_order)) : Number(existing.sort_order),
            isActive:
              dto.is_active !== undefined ? Boolean(dto.is_active) : Boolean(existing.is_active),
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      return formatMemberLevelRow(updated[0]);
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async deleteLevel(tenantId: string, levelId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const allRows = (await this.postgresProvider.rawQuery(
        `SELECT id, min_orders FROM member_level ORDER BY min_orders ASC`,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      if (allRows.length <= 1) {
        throw new BadRequestException('Minimal harus tersisa 1 level aktif');
      }

      const target = allRows.find((r) => String(r.id) === levelId);
      if (!target) {
        throw new NotFoundException('Level tidak ditemukan');
      }
      if (Number(target.min_orders) === 0 && allRows.filter((r) => Number(r.min_orders) === 0).length === 1) {
        throw new BadRequestException('Level dasar (min. order 0) tidak boleh dihapus');
      }

      await this.postgresProvider.rawQuery(
        `UPDATE customer_account SET manual_member_level_id = NULL WHERE manual_member_level_id = :id`,
        { replacements: { id: levelId }, transaction: tx },
      );
      await this.postgresProvider.rawQuery(
        `DELETE FROM member_level WHERE id = :id`,
        { replacements: { id: levelId }, transaction: tx },
      );

      await tx.commit();
      return { deleted: true, id: levelId };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async updateRules(tenantId: string, dto: UpdateMemberLevelRulesDto) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const current = await this.getRulesInTx(tx);
      const next: MemberLevelRulesConfig = parseMemberLevelRules(
        JSON.stringify({
          ...current,
          ...dto,
        }),
      );

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO tenant_setting (key, value, created_at, updated_at)
          VALUES (:key, :val, NOW(), NOW())
          ON CONFLICT (key) DO UPDATE SET value = :val, updated_at = NOW()
        `,
        {
          replacements: {
            key: MEMBER_LEVEL_RULES_SETTING_KEY,
            val: JSON.stringify(next),
          },
          transaction: tx,
        },
      );

      await tx.commit();
      return next;
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async listGoogleMembersForAdmin(
    tenantId: string,
    params: { search?: string; level_id?: string; page?: number; limit?: number } = {},
  ) {
    const page = Math.max(1, Math.floor(Number(params.page || 1)));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(params.limit || 25))));
    const search = params.search?.trim() || '';

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const [rules, levels] = await Promise.all([
        this.getRulesInTx(tx),
        this.getLevelsInTx(tx, false),
      ]);

      const minPaid = Math.max(0, Number(rules.min_paid_amount_to_count || 0));

      const searchClause = search
        ? `WHERE (ca.full_name ILIKE :searchLike OR ca.email ILIKE :searchLike OR COALESCE(ca.whatsapp, '') ILIKE :searchLike)`
        : '';

      const members = (await this.postgresProvider.rawQuery(
        `
          SELECT
            ca.id,
            ca.email,
            ca.full_name,
            ca.avatar_url,
            ca.whatsapp,
            ca.wallet_balance,
            ca.manual_member_level_id,
            ca.manual_level_exempt_downgrade,
            ca.level_penalty_orders,
            ca.last_login_at,
            ca.created_at,
            COUNT(v.id)::int AS voucher_count,
            COUNT(DISTINCT COALESCE(NULLIF(v.payment_id, ''), v.id))::int AS order_count,
            COALESCE(SUM(v.paid_amt), 0)::bigint AS total_spent,
            MAX(v.created_at) AS last_paid_at
          FROM customer_account ca
          LEFT JOIN (
            SELECT
              v.id,
              v.customer_account_id,
              v.payment_id,
              v.created_at,
              ${MEMBER_LEVEL_PAID_AMOUNT_SQL} AS paid_amt
            FROM voucher v
            LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
            WHERE v.customer_account_id IS NOT NULL
              AND v.payment_status = 'PAID'
              AND ${MEMBER_LEVEL_PAID_AMOUNT_SQL} >= :minPaid
          ) v ON v.customer_account_id = ca.id
          ${searchClause}
          GROUP BY ca.id
          ORDER BY MAX(v.created_at) DESC NULLS LAST, ca.created_at DESC
        `,
        {
          replacements: { minPaid, ...(search ? { searchLike: `%${search}%` } : {}) },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();

      const enriched = members
        .map((m) => {
          const paidOrdersCount =
            rules.count_basis === 'ORDER'
              ? Number(m.order_count || 0)
              : Number(m.voucher_count || 0);
          const evaluated = evaluateCustomerLevelStatus({
            levels,
            rules,
            paidOrdersCount,
            lastPaidAt: m.last_paid_at,
            manualLevelId: m.manual_member_level_id ? String(m.manual_member_level_id) : null,
            manualExemptDowngrade: m.manual_level_exempt_downgrade !== false,
            penaltyOrders: Number(m.level_penalty_orders || 0),
          });
          return {
            id: String(m.id),
            email: String(m.email),
            full_name: String(m.full_name || '-'),
            avatar_url: m.avatar_url || null,
            whatsapp: m.whatsapp || null,
            wallet_balance: Number(m.wallet_balance || 0),
            total_spent: Number(m.total_spent || 0),
            last_paid_at: m.last_paid_at ? new Date(m.last_paid_at).toISOString() : null,
            last_login_at: m.last_login_at ? new Date(m.last_login_at).toISOString() : null,
            manual_member_level_id: m.manual_member_level_id ? String(m.manual_member_level_id) : null,
            manual_level_exempt_downgrade: m.manual_level_exempt_downgrade !== false,
            level_status: evaluated,
          };
        })
        .filter((item) => {
          if (!params.level_id || params.level_id === 'ALL') return true;
          return item.level_status.current_level?.id === params.level_id;
        });

      const total = enriched.length;
      const offset = (page - 1) * limit;
      return {
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
        },
        items: enriched.slice(offset, offset + limit),
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async overrideCustomerLevel(
    tenantId: string,
    customerId: string,
    dto: OverrideCustomerLevelDto,
  ) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureMemberLevelsReadyInTx(tenantId, tx);

      const accRows = (await this.postgresProvider.rawQuery(
        `SELECT id FROM customer_account WHERE id = :customerId LIMIT 1`,
        { replacements: { customerId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      if (!accRows?.[0]) {
        throw new NotFoundException('Akun Google member tidak ditemukan');
      }

      if (dto.manual_member_level_id) {
        const lvRows = (await this.postgresProvider.rawQuery(
          `SELECT id FROM member_level WHERE id = :lvId LIMIT 1`,
          { replacements: { lvId: dto.manual_member_level_id }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        if (!lvRows?.[0]) {
          throw new NotFoundException('Target level tidak ditemukan');
        }
      }

      await this.postgresProvider.rawQuery(
        `
          UPDATE customer_account
          SET manual_member_level_id = :manualLevelId,
              manual_level_exempt_downgrade = :exemptDowngrade,
              level_penalty_orders = CASE WHEN :resetPenalty THEN 0 ELSE level_penalty_orders END,
              updated_at = NOW()
          WHERE id = :customerId
        `,
        {
          replacements: {
            customerId,
            manualLevelId: dto.manual_member_level_id || null,
            exemptDowngrade: dto.manual_level_exempt_downgrade !== false,
            resetPenalty: Boolean(dto.reset_penalty || dto.manual_member_level_id === null),
          },
          transaction: tx,
        },
      );

      const updatedLevel = await this.resolveCustomerMemberLevelInTx(tx, tenantId, customerId);
      await tx.commit();
      return {
        customer_id: customerId,
        level_status: updatedLevel,
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }
}
