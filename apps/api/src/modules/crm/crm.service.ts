import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op, QueryTypes } from 'sequelize';
import {
  CRM_CAMPAIGN_REPOSITORY,
  CRM_TOUCHPOINT_REPOSITORY,
  CUSTOMER_REPOSITORY,
  PROMO_CODE_REPOSITORY,
} from 'src/constants/database.const';
import { CrmCampaign } from 'src/database/models/crm-campaign.model';
import { CrmTouchpoint } from 'src/database/models/crm-touchpoint.model';
import { Customer } from 'src/database/models/customer.model';
import { PromoCode } from 'src/database/models/promo-code.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  evaluateCustomerLevelStatus,
  formatMemberLevelRow,
  parseMemberLevelRules,
} from '../storefront/member-level.util';
import { CrmSyncService } from './crm-sync.service';
import {
  CreateCrmCampaignDto,
  CreateCrmTouchpointDto,
  CrmCustomerListQuery,
  CrmQueueQuery,
  UpdateCrmCampaignDto,
  UpdateCrmCustomerDto,
  UpdateCrmTouchpointStatusDto,
} from './dto/crm.dto';

export type CrmPlaybookType =
  | 'expiring_soon'
  | 'points_expiring'
  | 'shopee_to_landing'
  | 'winback_loyal'
  | 'vip_churn_alert'
  | 'cross_sell'
  | 'abandoned_checkout'
  | 'plan_upsell';

const VALID_PLAYBOOKS: CrmPlaybookType[] = [
  'expiring_soon',
  'points_expiring',
  'shopee_to_landing',
  'winback_loyal',
  'vip_churn_alert',
  'cross_sell',
  'abandoned_checkout',
  'plan_upsell',
];

const CRM_PLAYBOOK_TEMPLATES_KEY = 'CRM_PLAYBOOK_TEMPLATES';

const PLAYBOOK_DEFAULTS: Record<
  CrmPlaybookType,
  { goal: string; template: string }
> = {
  expiring_soon: {
    goal: 'renewal',
    template:
      'Halo Kak $$nama,\n\nLangganan *$$produk* Kakak akan berakhir pada *$$tanggal_expired*. Biar nggak terputus aksesnya, yuk perpanjang sekarang sebelum masa aktif habis!$$promoLine\n\nBalas chat ini ya Kak kalau mau dibantu proses perpanjangannya. Terima kasih!',
  },
  points_expiring: {
    goal: 'points_fomo',
    template:
      'Halo Kak $$nama,\n\nSekadar mengingatkan nih, Kakak masih punya *$$expiring_points Poin Belanja* di akun Google toko kami yang akan hangus dalam *$$points_expiry_text* (bisa langsung buat potongan harga hingga Rp $$expiring_points)!$$promoLine\n\nSayang banget kalau sampai hangus — yuk langsung dipakai checkout hari ini ya Kak!',
  },
  shopee_to_landing: {
    goal: 'shopee_to_landing',
    template:
      'Halo Kak $$nama,\n\nTerima kasih ya sudah order *$$produk* di toko Shopee kami.\nUntuk perpanjangan berikutnya biar lebih cepat tanpa antri (plus lebih hemat tanpa biaya admin marketplace), Kakak bisa langsung order lewat web kami ya!$$promoLine\n\nBalas chat ini kalau mau dibantu link ordernya ya Kak. Terima kasih!',
  },
  winback_loyal: {
    goal: 'winback',
    template:
      'Halo Kak $$nama, apa kabar?\n\nSudah beberapa waktu belum lanjut langganan *$$produk* nih. Kebetulan stok akun lagi fresh & lancar!$$promoLine\n\nKalau mau aktifkan lagi hari ini, balas chat ini aja ya Kak biar langsung kami prioritaskan.',
  },
  vip_churn_alert: {
    goal: 'vip_care',
    template:
      'Halo Kak $$nama,\n\nTerima kasih sudah jadi pelanggan setia kami (*$$total_ordersx order*)! Kami perhatikan beberapa hari ini belum ada order *$$produk* lagi - apakah ada kendala di akun/sistem kami, atau lagi mau ambil paket baru?$$promoLine\n\nKabari kami ya Kak, siap bantu prioritas!',
  },
  cross_sell: {
    goal: 'cross_sell',
    template:
      'Halo Kak $$nama,\n\nKarena Kakak langganan *$$produk*, sekalian mau infoin nih: kami juga ready *$$offer_product* dengan garansi penuh & proses instan!$$promoLine\n\nKalau tertarik coba atau mau tanya paketnya, balas pesan ini ya Kak.',
  },
  abandoned_checkout: {
    goal: 'abandoned_cart',
    template:
      'Halo Kak $$nama,\n\nKami lihat sebelumnya Kakak sempat buat pesanan di web kami tapi pembayarannya belum selesai. Kalau masih butuh *$$produk*, sekarang stok sudah ready & bisa langsung diproses instan ya Kak!$$promoLine\n\nMau dibantu kirim link checkout barunya Kak?',
  },
  plan_upsell: {
    goal: 'renewal',
    template:
      'Halo Kak $$nama,\n\nTerima kasih sudah sering langganan paket harian kami (*$$total_ordersx order*)! Biar lebih hemat dan nggak perlu ribet login ulang tiap hari, kami ada paket *Mingguan / Bulanan* lho.$$promoLine\n\nMau sekalian upgrade ke paket lebih lama Kak?',
  },
};

@Injectable()
export class CrmService {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly crmSyncService: CrmSyncService,
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customerRepository: typeof Customer,
    @Inject(CRM_CAMPAIGN_REPOSITORY)
    private readonly crmCampaignRepository: typeof CrmCampaign,
    @Inject(CRM_TOUCHPOINT_REPOSITORY)
    private readonly crmTouchpointRepository: typeof CrmTouchpoint,
    @Inject(PROMO_CODE_REPOSITORY)
    private readonly promoCodeRepository: typeof PromoCode,
  ) {}

  private parseBool(val: boolean | string | undefined): boolean | undefined {
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val === 'boolean') return val;
    const lower = String(val).trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
    return undefined;
  }

  private renderTemplate(
    template: string,
    customer: any,
    options?: {
      promoCode?: string | null;
      offerProductName?: string | null;
      productNameOverride?: string | null;
      expiredAt?: Date | string | null;
      pointsBalance?: number;
      expiringPoints?: number;
      pointsExpiresAt?: Date | string | null;
      walletBalance?: number;
    },
  ): string {
    const nama = customer.display_name && customer.display_name !== '-' ? customer.display_name : 'Kak';
    const produk = options?.productNameOverride || customer.last_product_name || 'Akun Premium';
    const promo = options?.promoCode || '';
    const promoLine = promo ? `\nPakai kode promo khusus: *${promo}*` : '';
    const offerProduct = options?.offerProductName || 'Canva / CapCut / Streaming Lainnya';

    const formatCountdownPhrase = (targetVal?: Date | string | null): string => {
      if (!targetVal) return 'segera berakhir';
      const d = new Date(targetVal);
      if (Number.isNaN(d.getTime())) return 'segera berakhir';
      const hoursLeft = (d.getTime() - Date.now()) / (1000 * 60 * 60);
      if (hoursLeft < 0) {
        const absHours = Math.abs(Math.round(hoursLeft));
        return absHours < 24
          ? `sudah berakhir ${Math.max(1, absHours)} jam lalu`
          : `sudah berakhir ${Math.max(1, Math.round(absHours / 24))} hari lalu`;
      }
      if (hoursLeft < 24) {
        return `kurang dari ${Math.max(1, Math.ceil(hoursLeft))} jam lagi`;
      }
      const days = Math.floor(hoursLeft / 24);
      const remHours = Math.floor(hoursLeft % 24);
      return remHours > 0 ? `${days} hari ${remHours} jam lagi` : `${days} hari lagi`;
    };

    let expiredAtStr = '-';
    let tanggalExpiredStr = '-';
    let sisaHariStr = 'segera berakhir';
    if (options?.expiredAt) {
      const expDate = new Date(options.expiredAt);
      if (!Number.isNaN(expDate.getTime())) {
        tanggalExpiredStr = expDate.toLocaleDateString('id-ID', {
          timeZone: 'Asia/Jakarta',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
        expiredAtStr = expDate.toLocaleString('id-ID', {
          timeZone: 'Asia/Jakarta',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }) + ' WIB';
        sisaHariStr = formatCountdownPhrase(expDate);
      }
    }

    const ptsBal = Math.max(0, Math.round(Number(options?.pointsBalance ?? customer.storefront_points_balance ?? 0)));
    const expPts = Math.max(0, Math.round(Number(options?.expiringPoints ?? customer.storefront_expiring_points ?? ptsBal)));
    const walBal = Math.max(0, Math.round(Number(options?.walletBalance ?? customer.storefront_wallet_balance ?? 0)));
    const pointsExpiryText = formatCountdownPhrase(options?.pointsExpiresAt ?? customer.storefront_nearest_expires_at);

    return template
      .replace(/\$\$nama/g, nama)
      .replace(/\$\$produk/g, produk)
      .replace(/\$\$product/g, produk)
      .replace(/\$\$total_orders/g, String(customer.total_orders || 0))
      .replace(/\$\$promoLine/g, promoLine)
      .replace(/\$\$promo/g, promo || '-')
      .replace(/\$\$offer_product/g, offerProduct)
      .replace(/\$\$tanggal_expired/g, tanggalExpiredStr)
      .replace(/\$\$expired_at/g, expiredAtStr)
      .replace(/\$\$sisa_hari/g, sisaHariStr)
      .replace(/\$\$points_balance/g, ptsBal.toLocaleString('id-ID'))
      .replace(/\$\$expiring_points/g, expPts.toLocaleString('id-ID'))
      .replace(/\$\$points_expiry_text/g, pointsExpiryText)
      .replace(/\$\$wallet_balance/g, walBal.toLocaleString('id-ID'))
      .replace(/\$\$link/g, '')
      .trim();
  }

  private async readCustomPlaybookTemplates(
    tx: any,
  ): Promise<Partial<Record<CrmPlaybookType, string>>> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT value FROM tenant_setting WHERE key = :key LIMIT 1`,
        {
          replacements: { key: CRM_PLAYBOOK_TEMPLATES_KEY },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as Array<{ value: string }>;

      const raw = rows?.[0]?.value;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};

      const clean: Partial<Record<CrmPlaybookType, string>> = {};
      for (const pb of VALID_PLAYBOOKS) {
        const val = (parsed as Record<string, unknown>)[pb];
        if (typeof val === 'string' && val.trim()) {
          clean[pb] = val.trim();
        }
      }
      return clean;
    }
    catch {
      return {};
    }
  }

  private buildNormWaSql(rawExpr: string): string {
    return `CASE
      WHEN REGEXP_REPLACE(${rawExpr}, '[^0-9]', '', 'g') LIKE '0%'
        THEN '62' || SUBSTRING(REGEXP_REPLACE(${rawExpr}, '[^0-9]', '', 'g') FROM 2)
      WHEN REGEXP_REPLACE(${rawExpr}, '[^0-9]', '', 'g') LIKE '8%'
        THEN '62' || REGEXP_REPLACE(${rawExpr}, '[^0-9]', '', 'g')
      ELSE REGEXP_REPLACE(${rawExpr}, '[^0-9]', '', 'g')
    END`;
  }

  private expandWaVariants(waE164: string): string[] {
    return Array.from(
      new Set([
        waE164,
        waE164.startsWith('62') ? `0${waE164.slice(2)}` : waE164,
        waE164.startsWith('62') ? waE164.slice(2) : waE164,
      ]),
    );
  }

  private normalizeWaDigits(rawDigits: string): string {
    const digits = rawDigits.replace(/\D/g, '');
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    if (digits.startsWith('8')) return `62${digits}`;
    return digits;
  }

  private async getStorefrontTablesStatus(
    tenantId: string,
    tx: any,
  ): Promise<{ hasCa: boolean; hasPl: boolean; hasPr: boolean; hasMl: boolean }> {
    try {
      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            to_regclass(:caName) IS NOT NULL AS has_ca,
            to_regclass(:plName) IS NOT NULL AS has_pl,
            to_regclass(:prName) IS NOT NULL AS has_pr,
            to_regclass(:mlName) IS NOT NULL AS has_ml
        `,
        {
          replacements: {
            caName: `"${tenantId}"."customer_account"`,
            plName: `"${tenantId}"."point_lot"`,
            prName: `"${tenantId}"."product_review"`,
            mlName: `"${tenantId}"."member_level"`,
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];
      return {
        hasCa: Boolean(rows?.[0]?.has_ca),
        hasPl: Boolean(rows?.[0]?.has_pl),
        hasPr: Boolean(rows?.[0]?.has_pr),
        hasMl: Boolean(rows?.[0]?.has_ml),
      };
    } catch {
      return { hasCa: false, hasPl: false, hasPr: false, hasMl: false };
    }
  }

  private buildStorefrontExistsSql(customerAlias = 'c'): string {
    return `EXISTS (
      SELECT 1 FROM customer_account ca
      WHERE ca.whatsapp = ${customerAlias}.wa_e164
         OR (${customerAlias}.email IS NOT NULL AND TRIM(${customerAlias}.email) <> '' AND LOWER(ca.email) = LOWER(TRIM(${customerAlias}.email)))
    )`;
  }

  private applyStorefrontLoginClause(
    clauses: string[],
    storefrontLogin: string | undefined,
    hasStorefrontCa: boolean,
    customerAlias = 'c',
  ) {
    const mode = (storefrontLogin || 'ALL').trim().toUpperCase();
    if (mode === 'LOGGED_IN') {
      clauses.push(hasStorefrontCa ? this.buildStorefrontExistsSql(customerAlias) : '1 = 0');
    } else if (mode === 'NOT_LOGGED_IN' && hasStorefrontCa) {
      clauses.push(`NOT ${this.buildStorefrontExistsSql(customerAlias)}`);
    }
  }

  private async fetchStorefrontAccountMap(
    tx: any,
    rows: Array<{ wa_e164?: string | null; email?: string | null }>,
    sfTables: { hasCa: boolean; hasPl: boolean; hasPr: boolean; hasMl?: boolean },
  ): Promise<
    Map<
      string,
      {
        id: string;
        email: string;
        full_name: string;
        avatar_url: string | null;
        whatsapp: string | null;
        whatsapp_locked: boolean;
        wallet_balance: number;
        points_balance: number;
        expiring_points: number;
        nearest_expires_at: string | null;
        reviews_count: number;
        last_login_at: string | null;
        created_at: string | null;
        member_level_name?: string | null;
        member_level_theme?: string | null;
        member_level_discount_percent?: number;
        is_downgrade_warning?: boolean;
        days_until_downgrade?: number | null;
      }
    >
  > {
    const result = new Map<string, any>();
    if (!sfTables.hasCa || rows.length === 0) return result;

    const waList = Array.from(new Set(rows.map((r) => String(r.wa_e164 || '').trim()).filter(Boolean)));
    const emailList = Array.from(
      new Set(rows.map((r) => String(r.email || '').trim().toLowerCase()).filter(Boolean)),
    );
    if (waList.length === 0 && emailList.length === 0) return result;

    const matchParts: string[] = [];
    const replacements: Record<string, any> = {};
    if (waList.length > 0) {
      matchParts.push(`ca.whatsapp IN (:waList)`);
      replacements.waList = waList;
    }
    if (emailList.length > 0) {
      matchParts.push(`LOWER(ca.email) IN (:emailList)`);
      replacements.emailList = emailList;
    }

    const accounts = (await this.postgresProvider.rawQuery(
      `
        SELECT
          ca.id,
          ca.email,
          ca.full_name,
          ca.avatar_url,
          ca.whatsapp,
          ca.whatsapp_locked,
          ca.wallet_balance,
          ca.last_login_at,
          ca.created_at
          ${sfTables.hasMl ? ', ca.manual_member_level_id, ca.manual_level_exempt_downgrade, ca.level_penalty_orders' : ''}
        FROM customer_account ca
        WHERE ${matchParts.join(' OR ')}
        ORDER BY ca.last_login_at DESC NULLS LAST, ca.created_at DESC
      `,
      { replacements, type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as any[];

    const pointsMap = new Map<string, { points_balance: number; expiring_points: number; nearest_expires_at: string | null }>();
    const reviewsMap = new Map<string, number>();
    let levelsList: any[] = [];
    let levelRules = parseMemberLevelRules(null);
    const orderStatsByCa = new Map<string, { vCnt: number; oCnt: number; lastAt: string | null }>();

    if (accounts.length > 0) {
      const caIds = accounts.map((a) => String(a.id));
      const [ptRows, revRows, mlData] = await Promise.all([
        sfTables.hasPl
          ? (this.postgresProvider.rawQuery(
              `
                SELECT
                  customer_account_id,
                  COALESCE(SUM(amount_remaining), 0)::bigint AS points_balance,
                  COALESCE(SUM(amount_remaining) FILTER (WHERE expires_at IS NOT NULL AND expires_at > NOW()), 0)::bigint AS expiring_points,
                  MIN(expires_at) FILTER (WHERE expires_at IS NOT NULL AND expires_at > NOW()) AS nearest_expires_at
                FROM point_lot
                WHERE customer_account_id IN (:caIds)
                  AND status = 'ACTIVE'
                  AND amount_remaining > 0
                  AND (expires_at IS NULL OR expires_at > NOW())
                GROUP BY customer_account_id
              `,
              { replacements: { caIds }, type: QueryTypes.SELECT, transaction: tx },
            ) as unknown as Promise<any[]>)
          : Promise.resolve([]),
        sfTables.hasPr
          ? (this.postgresProvider.rawQuery(
              `
                SELECT customer_account_id, COUNT(*)::int AS reviews_count
                FROM product_review
                WHERE customer_account_id IN (:caIds)
                GROUP BY customer_account_id
              `,
              { replacements: { caIds }, type: QueryTypes.SELECT, transaction: tx },
            ) as unknown as Promise<any[]>)
          : Promise.resolve([]),
        sfTables.hasMl
          ? Promise.all([
              this.postgresProvider.rawQuery(
                `SELECT * FROM member_level ORDER BY sort_order ASC, min_orders ASC`,
                { type: QueryTypes.SELECT, transaction: tx },
              ) as unknown as Promise<any[]>,
              this.postgresProvider.rawQuery(
                `SELECT value FROM tenant_setting WHERE key = 'STOREFRONT_MEMBER_LEVEL_SETTINGS' LIMIT 1`,
                { type: QueryTypes.SELECT, transaction: tx },
              ) as unknown as Promise<any[]>,
            ])
          : Promise.resolve(null),
      ]);

      for (const pr of ptRows) {
        pointsMap.set(String(pr.customer_account_id), {
          points_balance: Number(pr.points_balance || 0),
          expiring_points: Number(pr.expiring_points || 0),
          nearest_expires_at: pr.nearest_expires_at ? new Date(pr.nearest_expires_at).toISOString() : null,
        });
      }
      for (const rr of revRows) {
        reviewsMap.set(String(rr.customer_account_id), Number(rr.reviews_count || 0));
      }

      if (mlData) {
        const [mlRows, ruleRows] = mlData;
        levelsList = mlRows.map((r) => formatMemberLevelRow(r));
        levelRules = parseMemberLevelRules(ruleRows?.[0]?.value || null);
        const minPaid = Math.max(0, Number(levelRules.min_paid_amount_to_count || 0));
        const vStatsRows = (await this.postgresProvider.rawQuery(
          `
            SELECT
              v.customer_account_id,
              COUNT(v.id)::int AS voucher_count,
              COUNT(DISTINCT COALESCE(NULLIF(v.payment_id, ''), v.id))::int AS order_count,
              MAX(v.created_at) AS last_paid_at
            FROM voucher v
            LEFT JOIN product_variant pv ON pv.id = v.product_variant_id
            WHERE v.customer_account_id IN (:caIds)
              AND v.payment_status = 'PAID'
              AND COALESCE(v.allocated_price, GREATEST(0, COALESCE(pv.price, 0) - COALESCE(v.discount_amount, 0) - COALESCE(v.member_discount_amount, 0))) >= :minPaid
            GROUP BY v.customer_account_id
          `,
          { replacements: { caIds, minPaid }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
        for (const sr of vStatsRows) {
          orderStatsByCa.set(String(sr.customer_account_id), {
            vCnt: Number(sr.voucher_count || 0),
            oCnt: Number(sr.order_count || 0),
            lastAt: sr.last_paid_at ? new Date(sr.last_paid_at).toISOString() : null,
          });
        }
      }
    }

    const byWa = new Map<string, any>();
    const byEmail = new Map<string, any>();
    for (const acc of accounts) {
      let memberLevelName: string | null = null;
      let memberLevelTheme: string | null = null;
      let memberLevelDiscount = 0;
      let isDowngradeWarning = false;
      let daysUntilDowngrade: number | null = null;

      if (sfTables.hasMl && levelsList.length > 0) {
        const st = orderStatsByCa.get(String(acc.id)) || { vCnt: 0, oCnt: 0, lastAt: null };
        const evaluated = evaluateCustomerLevelStatus({
          levels: levelsList,
          rules: levelRules,
          paidOrdersCount: levelRules.count_basis === 'ORDER' ? st.oCnt : st.vCnt,
          lastPaidAt: st.lastAt,
          manualLevelId: acc.manual_member_level_id ? String(acc.manual_member_level_id) : null,
          manualExemptDowngrade: acc.manual_level_exempt_downgrade !== false,
          penaltyOrders: Number(acc.level_penalty_orders || 0),
        });
        memberLevelName = evaluated.current_level?.name || null;
        memberLevelTheme = evaluated.current_level?.badge_theme || null;
        memberLevelDiscount = evaluated.current_level?.discount_percent || 0;
        isDowngradeWarning = evaluated.is_downgrade_warning;
        daysUntilDowngrade = evaluated.days_until_downgrade;
      }

      const ptInfo = pointsMap.get(String(acc.id));
      const formatted = {
        id: String(acc.id),
        email: String(acc.email),
        full_name: String(acc.full_name || '-'),
        avatar_url: acc.avatar_url || null,
        whatsapp: acc.whatsapp || null,
        whatsapp_locked: Boolean(acc.whatsapp_locked),
        wallet_balance: Number(acc.wallet_balance || 0),
        points_balance: ptInfo?.points_balance ?? 0,
        expiring_points: ptInfo?.expiring_points ?? 0,
        nearest_expires_at: ptInfo?.nearest_expires_at ?? null,
        reviews_count: reviewsMap.get(String(acc.id)) ?? 0,
        last_login_at: acc.last_login_at ? new Date(acc.last_login_at).toISOString() : null,
        created_at: acc.created_at ? new Date(acc.created_at).toISOString() : null,
        member_level_name: memberLevelName,
        member_level_theme: memberLevelTheme,
        member_level_discount_percent: memberLevelDiscount,
        is_downgrade_warning: isDowngradeWarning,
        days_until_downgrade: daysUntilDowngrade,
      };
      if (formatted.whatsapp && !byWa.has(formatted.whatsapp)) {
        byWa.set(formatted.whatsapp, formatted);
      }
      const lowerEmail = formatted.email.trim().toLowerCase();
      if (lowerEmail && !byEmail.has(lowerEmail)) {
        byEmail.set(lowerEmail, formatted);
      }
    }

    for (const r of rows) {
      const waKey = String(r.wa_e164 || '').trim();
      const emailKey = String(r.email || '').trim().toLowerCase();
      const matched = (waKey && byWa.get(waKey)) || (emailKey && byEmail.get(emailKey)) || null;
      if (matched && waKey) {
        result.set(waKey, matched);
      }
    }

    return result;
  }

  /**
   * Ringkasan Overview CRM, distribusi segmen, channel profile, dan ROI 30 hari terakhir.
   */
  async getOverview(tenantId: string) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const [summaryRows, matrixRows, channelRows, roiRows, productRows, variantRows, expiringRows] = await Promise.all([
        this.postgresProvider.rawQuery(
          `
            SELECT
              COUNT(*)::integer AS total_customers,
              COUNT(*) FILTER (WHERE loyalty_tier = 'VIP')::integer AS vip_customers,
              COUNT(*) FILTER (WHERE loyalty_tier = 'LOYAL')::integer AS loyal_customers,
              COUNT(*) FILTER (WHERE loyalty_tier = 'REPEAT')::integer AS repeat_customers,
              COUNT(*) FILTER (WHERE loyalty_tier = 'ONE_TIME')::integer AS one_time_customers,
              COUNT(*) FILTER (WHERE is_vip_churn_risk = TRUE AND do_not_contact = FALSE)::integer AS vip_churn_risk_count,
              COUNT(*) FILTER (WHERE has_pending_checkout = TRUE AND do_not_contact = FALSE)::integer AS pending_checkout_count,
              COUNT(*) FILTER (WHERE channel_profile = 'shopee_only' AND do_not_contact = FALSE)::integer AS shopee_only_count,
              COUNT(*) FILTER (WHERE loyalty_tier IN ('VIP', 'LOYAL', 'REPEAT') AND lifecycle_status IN ('WARM', 'DORMANT') AND do_not_contact = FALSE)::integer AS winback_loyal_count,
              COUNT(*) FILTER (WHERE do_not_contact = TRUE)::integer AS opted_out_count,
              COALESCE(SUM(total_spent), 0)::bigint AS total_customer_ltv,
              COALESCE(SUM(total_converted_rev), 0)::bigint AS total_all_time_crm_rev
            FROM customer
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT
              loyalty_tier,
              lifecycle_status,
              COUNT(*)::integer AS customers,
              COALESCE(SUM(total_orders), 0)::integer AS orders,
              COALESCE(SUM(total_spent), 0)::bigint AS revenue
            FROM customer
            GROUP BY loyalty_tier, lifecycle_status
            ORDER BY loyalty_tier, lifecycle_status
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT
              channel_profile,
              COUNT(*)::integer AS customers,
              COALESCE(SUM(total_orders), 0)::integer AS orders,
              COALESCE(SUM(total_spent), 0)::bigint AS revenue,
              ROUND(AVG(total_orders)::numeric, 2) AS avg_orders_per_customer
            FROM customer
            GROUP BY channel_profile
            ORDER BY customers DESC
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT
              COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::integer AS sent_30d,
              COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days' AND status = 'REPLIED')::integer AS replied_30d,
              COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days' AND status = 'CONVERTED')::integer AS converted_30d,
              COALESCE(SUM(converted_revenue) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days' AND status = 'CONVERTED'), 0)::bigint AS revenue_30d,
              COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::integer AS sent_7d,
              COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND status = 'CONVERTED')::integer AS converted_7d,
              COALESCE(SUM(converted_revenue) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days' AND status = 'CONVERTED'), 0)::bigint AS revenue_7d
            FROM crm_touchpoint
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT id, name, slug
            FROM product
            ORDER BY name ASC
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT id, product_id, name
            FROM product_variant
            ORDER BY sort_order ASC, duration ASC, name ASC
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT COUNT(DISTINCT au.id)::integer AS expiring_soon_count
            FROM account_user au
            LEFT JOIN LATERAL (
              SELECT ti.id, ti.transaction_id
              FROM transaction_item ti
              WHERE ti.account_user_id = au.id
              ORDER BY ti.id DESC
              LIMIT 1
            ) ti ON TRUE
            LEFT JOIN transaction t ON t.id = ti.transaction_id
            LEFT JOIN LATERAL (
              SELECT v.buyer_whatsapp
              FROM voucher v
              WHERE v.transaction_item_id = ti.id
              ORDER BY v.created_at DESC
              LIMIT 1
            ) v ON TRUE
            JOIN customer c
              ON c.wa_e164 = ${this.buildNormWaSql("COALESCE(NULLIF(TRIM(v.buyer_whatsapp), ''), NULLIF(TRIM(t.buyer_whatsapp), ''), '')")}
             AND c.do_not_contact = FALSE
            WHERE LOWER(au.status) = 'active'
              AND au.expired_at IS NOT NULL
              AND au.expired_at >= NOW()
              AND au.expired_at <= NOW() + INTERVAL '3 days'
              AND (au.followup_sent_at IS NULL OR au.followup_sent_at < NOW() - INTERVAL '7 days')
          `,
          { type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
      ]);

      await tx.commit();

      const summary = summaryRows[0] || {};
      const roi = roiRows[0] || {};
      const sent30 = Number(roi.sent_30d || 0);
      const conv30 = Number(roi.converted_30d || 0);

      const variantsByProduct = new Map<string, Array<{ id: string; name: string }>>();
      for (const v of variantRows || []) {
        const pid = String(v.product_id);
        const list = variantsByProduct.get(pid) || [];
        list.push({ id: String(v.id), name: v.name });
        variantsByProduct.set(pid, list);
      }

      return {
        summary: {
          ...summary,
          expiring_soon_count: Number(expiringRows?.[0]?.expiring_soon_count || 0),
          total_customer_ltv: Number(summary.total_customer_ltv || 0),
          total_all_time_crm_rev: Number(summary.total_all_time_crm_rev || 0),
        },
        roi: {
          sent_30d: sent30,
          replied_30d: Number(roi.replied_30d || 0),
          converted_30d: conv30,
          conversion_rate_30d: sent30 > 0 ? Number(((conv30 * 100) / sent30).toFixed(2)) : 0,
          revenue_30d: Number(roi.revenue_30d || 0),
          sent_7d: Number(roi.sent_7d || 0),
          converted_7d: Number(roi.converted_7d || 0),
          revenue_7d: Number(roi.revenue_7d || 0),
        },
        segment_matrix: matrixRows.map(r => ({
          ...r,
          revenue: Number(r.revenue || 0),
        })),
        channel_profiles: channelRows.map(r => ({
          ...r,
          revenue: Number(r.revenue || 0),
          avg_orders_per_customer: Number(r.avg_orders_per_customer || 0),
        })),
        products: productRows.map(p => ({
          id: String(p.id),
          name: p.name,
          slug: p.slug,
          variants: variantsByProduct.get(String(p.id)) || [],
        })),
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Query builder shared oleh GET /crm/customers dan export.
   */
  private buildCustomerWhere(
    query: CrmCustomerListQuery,
    options?: { hasStorefrontCa?: boolean },
  ): {
    whereSql: string;
    replacements: Record<string, any>;
  } {
    const clauses: string[] = [];
    const replacements: Record<string, any> = {};
    const hasStorefrontCa = Boolean(options?.hasStorefrontCa);

    const search = query.search?.trim();
    if (search) {
      const digits = search.replace(/\D/g, '');
      const waNormalized = this.crmSyncService.normalizeWaE164(search);
      const searchParts = [
        `c.display_name ILIKE :searchLike`,
        `COALESCE(c.email, '') ILIKE :searchLike`,
        `c.wa_e164 ILIKE :searchLike`,
        `COALESCE(c.wa_raw_latest, '') ILIKE :searchLike`,
        `c.shopee_usernames::text ILIKE :searchLike`,
      ];
      if (hasStorefrontCa) {
        searchParts.push(
          `EXISTS (SELECT 1 FROM customer_account ca WHERE (ca.whatsapp = c.wa_e164 OR (c.email IS NOT NULL AND LOWER(ca.email) = LOWER(TRIM(c.email)))) AND LOWER(ca.email) ILIKE LOWER(:searchLike))`,
        );
      }
      if (digits.length >= 6) {
        searchParts.push(`c.wa_e164 LIKE :digitsLike`);
        replacements.digitsLike = `%${digits}%`;
      }
      if (waNormalized) {
        searchParts.push(`c.wa_e164 = :waExact`);
        replacements.waExact = waNormalized;
      }
      clauses.push(`(${searchParts.join(' OR ')})`);
      replacements.searchLike = `%${search}%`;
    }

    if (query.loyalty_tier) {
      const tiers = query.loyalty_tier.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      if (tiers.length) {
        clauses.push(`c.loyalty_tier IN (:loyaltyTiers)`);
        replacements.loyaltyTiers = tiers;
      }
    }

    if (query.lifecycle_status) {
      const lifecycles = query.lifecycle_status.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
      if (lifecycles.length) {
        clauses.push(`c.lifecycle_status IN (:lifecycleStatuses)`);
        replacements.lifecycleStatuses = lifecycles;
      }
    }

    if (query.channel_profile) {
      const channels = query.channel_profile.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      if (channels.length) {
        clauses.push(`c.channel_profile IN (:channelProfiles)`);
        replacements.channelProfiles = channels;
      }
    }

    this.applyStorefrontLoginClause(clauses, query.storefront_login, hasStorefrontCa, 'c');

    if (query.product_slug?.trim()) {
      const slug = query.product_slug.trim();
      clauses.push(`EXISTS (
        SELECT 1 FROM jsonb_array_elements(c.purchased_products) pp
        WHERE LOWER(COALESCE(pp->>'slug', '')) = LOWER(:productSlug)
           OR LOWER(COALESCE(pp->>'name', '')) ILIKE :productNameLike
      )`);
      replacements.productSlug = slug;
      replacements.productNameLike = `%${slug}%`;
    }

    if (query.exclude_product_slug?.trim()) {
      const slug = query.exclude_product_slug.trim();
      clauses.push(`NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(c.purchased_products) pp
        WHERE LOWER(COALESCE(pp->>'slug', '')) = LOWER(:exclProductSlug)
           OR LOWER(COALESCE(pp->>'name', '')) ILIKE :exclProductNameLike
      )`);
      replacements.exclProductSlug = slug;
      replacements.exclProductNameLike = `%${slug}%`;
    }

    const churnRisk = this.parseBool(query.is_vip_churn_risk);
    if (churnRisk !== undefined) {
      clauses.push(`c.is_vip_churn_risk = :churnRisk`);
      replacements.churnRisk = churnRisk;
    }

    const pendingCheckout = this.parseBool(query.has_pending_checkout);
    if (pendingCheckout !== undefined) {
      clauses.push(`c.has_pending_checkout = :pendingCheckout`);
      replacements.pendingCheckout = pendingCheckout;
    }

    const dnc = this.parseBool(query.do_not_contact);
    if (dnc !== undefined) {
      clauses.push(`c.do_not_contact = :doNotContact`);
      replacements.doNotContact = dnc;
    }

    const excludeDaysRaw = Number(query.exclude_contacted_days);
    if (Number.isFinite(excludeDaysRaw) && excludeDaysRaw > 0) {
      clauses.push(
        `(c.last_contacted_at IS NULL OR c.last_contacted_at < NOW() - (:excludeDays * INTERVAL '1 day'))`,
      );
      replacements.excludeDays = excludeDaysRaw;
    }

    if (query.tag?.trim()) {
      clauses.push(`c.tags @> :tagJson::jsonb`);
      replacements.tagJson = JSON.stringify([query.tag.trim()]);
    }

    const expiringMode = query.expiring_days?.trim();
    const rawVariantId = query.product_variant_id?.trim();
    const validVariantId = rawVariantId && rawVariantId !== 'ALL' && /^\d+$/.test(rawVariantId)
      ? rawVariantId
      : null;

    if ((expiringMode && expiringMode !== 'ALL') || validVariantId) {
      const productSubClause = query.product_slug?.trim()
        ? `AND (LOWER(COALESCE(p.slug, '')) = LOWER(:productSlug) OR LOWER(COALESCE(p.name, '')) ILIKE :productNameLike)`
        : '';
      const variantSubClause = validVariantId
        ? `AND pv.id = :dirVariantId`
        : '';
      if (validVariantId) {
        replacements.dirVariantId = validVariantId;
      }

      let expiryRangeClause = '';
      if (!expiringMode || expiringMode === 'ALL' || expiringMode === 'active') {
        expiryRangeClause = '';
      }
      else if (expiringMode === 'expired_3d') {
        expiryRangeClause = `AND au.expired_at IS NOT NULL AND au.expired_at >= NOW() - INTERVAL '3 days' AND au.expired_at < NOW()`;
      }
      else {
        const daysNum = Number(expiringMode);
        if (Number.isFinite(daysNum) && daysNum > 0) {
          replacements.expiringDays = Math.min(Math.floor(daysNum), 90);
          expiryRangeClause = `AND au.expired_at IS NOT NULL AND au.expired_at >= NOW() AND au.expired_at <= NOW() + (:expiringDays * INTERVAL '1 day')`;
        }
      }

      if (!expiringMode || expiringMode === 'ALL' || expiringMode === 'active' || expiryRangeClause) {
        const waExpr = `COALESCE(NULLIF(TRIM(v.buyer_whatsapp), ''), NULLIF(TRIM(t.buyer_whatsapp), ''), '')`;
        clauses.push(`c.wa_e164 IN (
          SELECT ${this.buildNormWaSql(waExpr)}
          FROM account_user au
          JOIN account a ON a.id = au.account_id
          JOIN product_variant pv ON pv.id = a.product_variant_id
          JOIN product p ON p.id = pv.product_id
          LEFT JOIN LATERAL (
            SELECT ti.id, ti.transaction_id
            FROM transaction_item ti
            WHERE ti.account_user_id = au.id
            ORDER BY ti.id DESC
            LIMIT 1
          ) ti ON TRUE
          LEFT JOIN transaction t ON t.id = ti.transaction_id
          LEFT JOIN LATERAL (
            SELECT v.buyer_whatsapp
            FROM voucher v
            WHERE v.transaction_item_id = ti.id
            ORDER BY v.created_at DESC
            LIMIT 1
          ) v ON TRUE
          WHERE LOWER(au.status) = 'active'
            ${expiryRangeClause}
            ${productSubClause}
            ${variantSubClause}
            AND LENGTH(REGEXP_REPLACE(${waExpr}, '[^0-9]', '', 'g')) >= 8
        )`);
      }
    }

    return {
      whereSql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
      replacements,
    };
  }

  /**
   * Daftar pelanggan CRM 360° dengan filter segmen, produk, channel, dan cooldown.
   */
  async listCustomers(tenantId: string, query: CrmCustomerListQuery = {}) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const pageRaw = Number(query.page ?? 1);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
    const limitRaw = Number(query.limit ?? 30);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 200)
      : 30;
    const offset = (page - 1) * limit;

    const allowedSort: Record<string, string> = {
      total_spent: 'c.total_spent',
      total_orders: 'c.total_orders',
      last_order_at: 'c.last_order_at',
      first_order_at: 'c.first_order_at',
      last_contacted_at: 'c.last_contacted_at',
      created_at: 'c.created_at',
    };
    const sortCol = allowedSort[query.sort_by || ''] || 'c.total_spent';
    const sortDir = query.sort_dir?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const sfTables = await this.getStorefrontTablesStatus(tenantId, tx);
      const { whereSql, replacements } = this.buildCustomerWhere(query, {
        hasStorefrontCa: sfTables.hasCa,
      });
      replacements.limit = limit;
      replacements.offset = offset;

      const countRows = (await this.postgresProvider.rawQuery(
        `SELECT COUNT(*)::integer AS total FROM customer c ${whereSql}`,
        { replacements, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as Array<{ total: number }>;

      const total = Number(countRows?.[0]?.total || 0);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            c.*,
            ROUND(EXTRACT(EPOCH FROM (NOW() - c.last_order_at)) / 86400.0, 1) AS days_since_last_order
          FROM customer c
          ${whereSql}
          ORDER BY ${sortCol} ${sortDir} NULLS LAST, c.id DESC
          LIMIT :limit OFFSET :offset
        `,
        { replacements, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const storefrontMap = await this.fetchStorefrontAccountMap(tx, rows, sfTables);

      const activeSubByWa = new Map<string, any>();
      if (rows.length > 0) {
        const pageWaVariants = Array.from(
          new Set(rows.flatMap(r => this.expandWaVariants(String(r.wa_e164)))),
        );
        const productFilterSql = query.product_slug?.trim()
          ? `AND (LOWER(COALESCE(p.slug, '')) = LOWER(:subProdSlug) OR LOWER(COALESCE(p.name, '')) ILIKE :subProdLike)`
          : '';
        const subVariantId = query.product_variant_id?.trim() && query.product_variant_id.trim() !== 'ALL' && /^\d+$/.test(query.product_variant_id.trim())
          ? query.product_variant_id.trim()
          : null;
        const variantFilterSql = subVariantId ? `AND pv.id = :subVariantId` : '';
        const subRows = (await this.postgresProvider.rawQuery(
          `
            SELECT
              au.id AS user_id,
              au.expired_at,
              au.followup_sent_at,
              p.name AS product_name,
              pv.name AS variant_name,
              COALESCE(NULLIF(TRIM(v.buyer_whatsapp), ''), NULLIF(TRIM(t.buyer_whatsapp), '')) AS buyer_whatsapp
            FROM transaction_item ti
            JOIN account_user au ON au.id = ti.account_user_id
            JOIN account a ON a.id = au.account_id
            JOIN product_variant pv ON pv.id = a.product_variant_id
            JOIN product p ON p.id = pv.product_id
            LEFT JOIN transaction t ON t.id = ti.transaction_id
            LEFT JOIN LATERAL (
              SELECT v.buyer_whatsapp
              FROM voucher v
              WHERE v.transaction_item_id = ti.id
              ORDER BY v.created_at DESC
              LIMIT 1
            ) v ON TRUE
            WHERE LOWER(au.status) = 'active'
              ${productFilterSql}
              ${variantFilterSql}
              AND (
                (t.buyer_whatsapp IS NOT NULL AND REGEXP_REPLACE(t.buyer_whatsapp, '[^0-9]', '', 'g') IN (:pageWaVariants))
                OR
                (v.buyer_whatsapp IS NOT NULL AND REGEXP_REPLACE(v.buyer_whatsapp, '[^0-9]', '', 'g') IN (:pageWaVariants))
              )
            ORDER BY au.expired_at ASC NULLS LAST
          `,
          {
            replacements: {
              pageWaVariants,
              ...(query.product_slug?.trim()
                ? {
                    subProdSlug: query.product_slug.trim(),
                    subProdLike: `%${query.product_slug.trim()}%`,
                  }
                : {}),
              ...(subVariantId ? { subVariantId } : {}),
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];

        for (const sr of subRows) {
          if (!sr.buyer_whatsapp) continue;
          const norm = this.normalizeWaDigits(String(sr.buyer_whatsapp));
          if (!norm || activeSubByWa.has(norm)) continue;
          activeSubByWa.set(norm, sr);
        }
      }

      await tx.commit();

      return {
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
        },
        items: rows.map((r) => {
          const nextSub = activeSubByWa.get(String(r.wa_e164));
          const sfAccount = storefrontMap.get(String(r.wa_e164)) || null;
          return {
            ...r,
            id: String(r.id),
            total_spent: Number(r.total_spent || 0),
            total_converted_rev: Number(r.total_converted_rev || 0),
            avg_repeat_days: r.avg_repeat_days !== null && r.avg_repeat_days !== undefined ? Number(r.avg_repeat_days) : null,
            days_since_last_order: r.days_since_last_order !== null ? Number(r.days_since_last_order) : null,
            next_expiring_user_id: nextSub ? String(nextSub.user_id) : null,
            next_expiring_at: nextSub?.expired_at || null,
            next_expiring_product: nextSub?.product_name || null,
            next_expiring_variant: nextSub?.variant_name || null,
            next_expiring_followup_sent_at: nextSub?.followup_sent_at || null,
            is_storefront_member: Boolean(sfAccount),
            storefront_account: sfAccount,
          };
        }),
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Ekspor segmen customer CRM (permission: crm.export).
   */
  async exportCustomers(tenantId: string, query: CrmCustomerListQuery = {}) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const maxLimit = Math.min(Math.max(Number(query.limit || 5000), 1), 10000);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const sfTables = await this.getStorefrontTablesStatus(tenantId, tx);
      const { whereSql, replacements } = this.buildCustomerWhere(query, {
        hasStorefrontCa: sfTables.hasCa,
      });
      replacements.limit = maxLimit;

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            c.id,
            c.wa_e164,
            c.display_name,
            c.email,
            c.loyalty_tier,
            c.lifecycle_status,
            c.channel_profile,
            c.total_orders,
            c.total_spent,
            c.last_product_name,
            c.last_order_at,
            c.last_contacted_at,
            c.do_not_contact
          FROM customer c
          ${whereSql}
          ORDER BY c.total_spent DESC NULLS LAST
          LIMIT :limit
        `,
        { replacements, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();

      if (query.format === 'csv') {
        const headers = [
          'id',
          'wa_e164',
          'display_name',
          'email',
          'loyalty_tier',
          'lifecycle_status',
          'channel_profile',
          'total_orders',
          'total_spent',
          'last_product_name',
          'last_order_at',
          'last_contacted_at',
          'do_not_contact',
        ];
        const escapeCsv = (v: any) => {
          const s = v === null || v === undefined ? '' : String(v);
          return s.includes(',') || s.includes('"') || s.includes('\n')
            ? `"${s.replace(/"/g, '""')}"`
            : s;
        };
        const lines = [
          headers.join(','),
          ...rows.map(r => headers.map(h => escapeCsv(r[h])).join(',')),
        ];
        return { format: 'csv', count: rows.length, csv: lines.join('\n') };
      }

      return { format: 'json', count: rows.length, items: rows };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Profil Customer 360° berdasarkan customer.id atau nomor WA (08.../628...).
   */
  async getCustomerDetail(tenantId: string, identifier: string) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const trimmed = identifier.trim();
    const waNormalized = this.crmSyncService.normalizeWaE164(trimmed);
    const isNumericId = /^\d+$/.test(trimmed) && !trimmed.startsWith('628') && !trimmed.startsWith('08');

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      let customerRows: any[] = [];
      if (isNumericId) {
        customerRows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM customer WHERE id = :id LIMIT 1`,
          { replacements: { id: trimmed }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
      }

      if (!customerRows.length && waNormalized) {
        customerRows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM customer WHERE wa_e164 = :wa LIMIT 1`,
          { replacements: { wa: waNormalized }, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];
      }

      if (!customerRows.length) {
        throw new NotFoundException(`Customer '${identifier}' tidak ditemukan di CRM`);
      }

      const customer = customerRows[0];
      const waE164 = customer.wa_e164 as string;
      const waVariants = Array.from(
        new Set([
          waE164,
          waE164.startsWith('62') ? `0${waE164.slice(2)}` : waE164,
          waE164.startsWith('62') ? waE164.slice(2) : waE164,
        ]),
      );

      const sfTables = await this.getStorefrontTablesStatus(tenantId, tx);
      const [recentTxns, activeSubs, touchpoints, storefrontMap] = await Promise.all([
        this.postgresProvider.rawQuery(
          `
            WITH candidate_txns AS (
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
            )
            SELECT
              t.id AS transaction_id,
              t.customer,
              t.platform,
              t.total_price,
              t.created_at,
              s.name AS shop_name,
              v.id AS voucher_id,
              v.status AS voucher_status,
              v.payment_status,
              COALESCE(p_v.name, p_a.name) AS product_name,
              COALESCE(pv_v.name, pv_a.name) AS variant_name,
              ti.account_user_id,
              au.status AS user_status,
              au.expired_at AS user_expired_at
            FROM candidate_txns ct
            JOIN transaction t ON t.id = ct.txn_id
            LEFT JOIN shop s ON s.id = t.shop_id
            LEFT JOIN LATERAL (
              SELECT ti.* FROM transaction_item ti WHERE ti.transaction_id = t.id ORDER BY ti.id DESC LIMIT 1
            ) ti ON true
            LEFT JOIN account_user au ON au.id = ti.account_user_id
            LEFT JOIN account a ON a.id = au.account_id
            LEFT JOIN product_variant pv_a ON pv_a.id = a.product_variant_id
            LEFT JOIN product p_a ON p_a.id = pv_a.product_id
            LEFT JOIN LATERAL (
              SELECT v.* FROM voucher v
              WHERE v.transaction_id = t.id OR v.payment_id = t.id OR (ti.id IS NOT NULL AND v.transaction_item_id = ti.id)
              ORDER BY (v.payment_status = 'PAID') DESC, v.created_at DESC
              LIMIT 1
            ) v ON true
            LEFT JOIN product_variant pv_v ON pv_v.id = v.product_variant_id
            LEFT JOIN product p_v ON p_v.id = pv_v.product_id
            ORDER BY t.created_at DESC
            LIMIT 25
          `,
          { replacements: { waVariants }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            WITH candidate_txns AS (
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
            )
            SELECT DISTINCT ON (au.id)
              au.id AS user_id,
              au.name AS user_name,
              au.status,
              au.expired_at,
              au.followup_sent_at,
              au.followup_count,
              e.email AS account_email,
              ap.name AS profile_name,
              p.name AS product_name,
              pv.name AS variant_name
            FROM candidate_txns ct
            JOIN transaction_item ti ON ti.transaction_id = ct.txn_id
            JOIN account_user au ON au.id = ti.account_user_id
            JOIN account a ON a.id = au.account_id
            LEFT JOIN email e ON e.id = a.email_id
            LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
            LEFT JOIN product_variant pv ON pv.id = a.product_variant_id
            LEFT JOIN product p ON p.id = pv.product_id
            WHERE LOWER(au.status) = 'active'
            ORDER BY au.id, au.expired_at ASC
          `,
          { replacements: { waVariants }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,

        this.postgresProvider.rawQuery(
          `
            SELECT
              tp.*,
              camp.name AS campaign_name
            FROM crm_touchpoint tp
            LEFT JOIN crm_campaign camp ON camp.id = tp.campaign_id
            WHERE tp.customer_id = :customerId
            ORDER BY tp.created_at DESC
            LIMIT 30
          `,
          { replacements: { customerId: customer.id }, type: QueryTypes.SELECT, transaction: tx },
        ) as unknown as Promise<any[]>,
        this.fetchStorefrontAccountMap(tx, [customer], sfTables),
      ]);

      await tx.commit();

      const storefrontAccount = storefrontMap.get(String(customer.wa_e164)) || null;

      return {
        customer: {
          ...customer,
          id: String(customer.id),
          total_spent: Number(customer.total_spent || 0),
          total_converted_rev: Number(customer.total_converted_rev || 0),
          avg_repeat_days:
            customer.avg_repeat_days !== null && customer.avg_repeat_days !== undefined
              ? Number(customer.avg_repeat_days)
              : null,
          is_storefront_member: Boolean(storefrontAccount),
          storefront_account: storefrontAccount,
        },
        recent_transactions: recentTxns.map(t => ({
          ...t,
          total_price: Number(t.total_price || 0),
          account_user_id: t.account_user_id ? String(t.account_user_id) : null,
        })),
        active_subscriptions: activeSubs.map(s => ({
          ...s,
          user_id: String(s.user_id),
        })),
        touchpoints: touchpoints.map(tp => ({
          ...tp,
          id: String(tp.id),
          customer_id: String(tp.customer_id),
          campaign_id: tp.campaign_id ? String(tp.campaign_id) : null,
          converted_revenue: Number(tp.converted_revenue || 0),
        })),
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Update metadata manual customer (tags, notes, display_name, do_not_contact).
   */
  async updateCustomer(
    tenantId: string,
    customerId: string,
    dto: UpdateCrmCustomerDto,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const customer = await this.customerRepository.findByPk(customerId, { transaction: tx });
      if (!customer) {
        throw new NotFoundException(`Customer dengan id ${customerId} tidak ditemukan`);
      }

      const updateFields: Record<string, any> = {};
      if (dto.display_name !== undefined && dto.display_name.trim()) {
        updateFields.display_name = dto.display_name.trim();
      }
      if (dto.tags !== undefined) {
        updateFields.tags = Array.from(
          new Set(dto.tags.map(t => t.trim()).filter(Boolean)),
        );
      }
      if (dto.notes !== undefined) {
        updateFields.notes = dto.notes;
      }
      if (dto.do_not_contact !== undefined) {
        updateFields.do_not_contact = Boolean(dto.do_not_contact);
        updateFields.do_not_contact_reason = dto.do_not_contact
          ? (dto.do_not_contact_reason || customer.do_not_contact_reason || 'Opt-out manual')
          : null;
      }

      await customer.update(updateFields, { transaction: tx });
      await tx.commit();
      return customer;
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Ambil daftar template default & custom untuk setiap playbook follow-up.
   */
  async getPlaybookTemplates(tenantId: string) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const customMap = await this.readCustomPlaybookTemplates(tx);
      await tx.commit();

      return VALID_PLAYBOOKS.map((pb) => {
        const def = PLAYBOOK_DEFAULTS[pb];
        const custom = customMap[pb] || null;
        return {
          playbook: pb,
          goal: def.goal,
          default_template: def.template,
          custom_template: custom,
          effective_template: custom || def.template,
          is_custom: Boolean(custom),
        };
      });
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Simpan atau reset template pesan follow-up custom untuk playbook tertentu.
   */
  async updatePlaybookTemplate(
    tenantId: string,
    playbook: string,
    template?: string | null,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    if (!VALID_PLAYBOOKS.includes(playbook as CrmPlaybookType)) {
      throw new BadRequestException(
        `Playbook tidak dikenali. Pilihan valid: ${VALID_PLAYBOOKS.join(', ')}`,
      );
    }

    const pb = playbook as CrmPlaybookType;
    const trimmed = typeof template === 'string' ? template.trim() : '';

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const customMap = await this.readCustomPlaybookTemplates(tx);

      if (trimmed) {
        customMap[pb] = trimmed;
      }
      else {
        delete customMap[pb];
      }

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO tenant_setting (key, value)
          VALUES (:key, :val)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
        `,
        {
          replacements: {
            key: CRM_PLAYBOOK_TEMPLATES_KEY,
            val: JSON.stringify(customMap),
          },
          type: QueryTypes.INSERT,
          transaction: tx,
        },
      );

      await tx.commit();

      const def = PLAYBOOK_DEFAULTS[pb];
      const custom = customMap[pb] || null;
      return {
        playbook: pb,
        goal: def.goal,
        default_template: def.template,
        custom_template: custom,
        effective_template: custom || def.template,
        is_custom: Boolean(custom),
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Antrian Follow-Up siap eksekusi per Playbook (Admin Dashboard & Muse).
   */
  async getPlaybookQueue(
    tenantId: string,
    playbook: string,
    query: CrmQueueQuery = {},
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    if (!VALID_PLAYBOOKS.includes(playbook as CrmPlaybookType)) {
      throw new BadRequestException(
        `Playbook tidak dikenali. Pilihan valid: ${VALID_PLAYBOOKS.join(', ')}`,
      );
    }

    const pb = playbook as CrmPlaybookType;
    const pageRaw = Number(query.page ?? 1);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
    const limitRaw = Number(query.limit ?? 30);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 200)
      : 30;
    const offset = (page - 1) * limit;

    const excludeDaysRaw = Number(query.exclude_contacted_days ?? 7);
    const excludeDays = Number.isFinite(excludeDaysRaw) && excludeDaysRaw >= 0 ? excludeDaysRaw : 7;

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      let campaign: CrmCampaign | null = null;
      let promoCodeStr: string | null = null;
      if (query.campaign_id) {
        campaign = await this.crmCampaignRepository.findByPk(query.campaign_id, {
          include: [{ model: PromoCode, as: 'promo_code' }],
          transaction: tx,
        });
        if (campaign?.promo_code?.code) {
          promoCodeStr = campaign.promo_code.code;
        }
      }

      const customTemplates = await this.readCustomPlaybookTemplates(tx);
      const sfTables = await this.getStorefrontTablesStatus(tenantId, tx);

      const replacements: Record<string, any> = { limit, offset };

      if (pb === 'points_expiring') {
        const def = PLAYBOOK_DEFAULTS.points_expiring;
        const templateToUse = campaign?.message_template || customTemplates.points_expiring || def.template;
        const storefrontMode = (query.storefront_login || 'ALL').trim().toUpperCase();

        if (!sfTables.hasCa || !sfTables.hasPl || storefrontMode === 'NOT_LOGGED_IN') {
          await tx.commit();
          return {
            playbook: pb,
            goal: campaign?.goal || def.goal,
            campaign: campaign
              ? { id: String(campaign.id), name: campaign.name, promo_code: promoCodeStr }
              : null,
            pagination: { page, limit, total: 0, total_pages: 0 },
            items: [],
          };
        }

        const withinRaw = Number(query.within_hours ?? 72);
        const withinHours = Number.isFinite(withinRaw) && withinRaw > 0
          ? Math.min(Math.floor(withinRaw), 720)
          : 72;
        replacements.ptsWithinHours = withinHours;

        const ptsClauses: string[] = [`c.do_not_contact = FALSE`];
        if (excludeDays > 0) {
          ptsClauses.push(
            `(c.last_contacted_at IS NULL OR c.last_contacted_at < NOW() - (:excludeDays * INTERVAL '1 day'))`,
          );
          replacements.excludeDays = excludeDays;
        }
        const ptsWhereSql = `WHERE ${ptsClauses.join(' AND ')}`;

        const pointsCte = `
          WITH expiring_ca AS (
            SELECT
              ca.id AS ca_id,
              ca.email AS ca_email,
              ca.whatsapp AS ca_whatsapp,
              ca.wallet_balance AS ca_wallet_balance,
              ca.last_login_at AS ca_last_login_at,
              COALESCE(SUM(pl.amount_remaining) FILTER (
                WHERE pl.expires_at IS NOT NULL AND pl.expires_at > NOW() AND pl.expires_at <= NOW() + (:ptsWithinHours * INTERVAL '1 hour')
              ), 0)::bigint AS expiring_points,
              COALESCE(SUM(pl.amount_remaining), 0)::bigint AS active_points,
              MIN(pl.expires_at) FILTER (
                WHERE pl.expires_at IS NOT NULL AND pl.expires_at > NOW() AND pl.expires_at <= NOW() + (:ptsWithinHours * INTERVAL '1 hour')
              ) AS nearest_expires_at
            FROM customer_account ca
            JOIN point_lot pl ON pl.customer_account_id = ca.id
            WHERE pl.status = 'ACTIVE'
              AND pl.amount_remaining > 0
              AND (pl.expires_at IS NULL OR pl.expires_at > NOW())
            GROUP BY ca.id, ca.email, ca.whatsapp, ca.wallet_balance, ca.last_login_at
            HAVING COALESCE(SUM(pl.amount_remaining) FILTER (
              WHERE pl.expires_at IS NOT NULL AND pl.expires_at > NOW() AND pl.expires_at <= NOW() + (:ptsWithinHours * INTERVAL '1 hour')
            ), 0) > 0
          ),
          matched_customer AS (
            SELECT DISTINCT ON (c.id)
              c.*,
              ROUND(EXTRACT(EPOCH FROM (NOW() - c.last_order_at)) / 86400.0, 1) AS days_since_last_order,
              eca.expiring_points,
              eca.active_points,
              eca.nearest_expires_at,
              eca.ca_email,
              eca.ca_wallet_balance,
              eca.ca_last_login_at
            FROM expiring_ca eca
            JOIN customer c
              ON c.wa_e164 = eca.ca_whatsapp
              OR (c.email IS NOT NULL AND TRIM(c.email) <> '' AND LOWER(c.email) = LOWER(eca.ca_email))
            ${ptsWhereSql}
            ORDER BY c.id, (c.wa_e164 = eca.ca_whatsapp) DESC, eca.nearest_expires_at ASC
          )
        `;

        const countRows = (await this.postgresProvider.rawQuery(
          `${pointsCte} SELECT COUNT(*)::integer AS total FROM matched_customer`,
          { replacements, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as Array<{ total: number }>;
        const total = Number(countRows?.[0]?.total || 0);

        const rows = (await this.postgresProvider.rawQuery(
          `
            ${pointsCte}
            SELECT *
            FROM matched_customer
            ORDER BY nearest_expires_at ASC, expiring_points DESC, total_spent DESC
            LIMIT :limit OFFSET :offset
          `,
          { replacements, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];

        const storefrontMap = await this.fetchStorefrontAccountMap(tx, rows, sfTables);
        await tx.commit();

        return {
          playbook: pb,
          goal: campaign?.goal || def.goal,
          campaign: campaign
            ? { id: String(campaign.id), name: campaign.name, promo_code: promoCodeStr }
            : null,
          pagination: {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit),
          },
          items: rows.map((row) => {
            const sfAccount = storefrontMap.get(String(row.wa_e164)) || {
              email: row.ca_email,
              wallet_balance: Number(row.ca_wallet_balance || 0),
              points_balance: Number(row.active_points || 0),
              expiring_points: Number(row.expiring_points || 0),
              nearest_expires_at: row.nearest_expires_at ? new Date(row.nearest_expires_at).toISOString() : null,
              last_login_at: row.ca_last_login_at ? new Date(row.ca_last_login_at).toISOString() : null,
            };
            const suggestedMessage = this.renderTemplate(templateToUse, row, {
              promoCode: promoCodeStr,
              pointsBalance: Number(row.active_points || 0),
              expiringPoints: Number(row.expiring_points || 0),
              pointsExpiresAt: row.nearest_expires_at,
              walletBalance: Number(row.ca_wallet_balance || 0),
            });
            return {
              customer_id: String(row.id),
              wa_e164: row.wa_e164,
              display_name: row.display_name,
              email: row.email,
              shopee_usernames: row.shopee_usernames || [],
              loyalty_tier: row.loyalty_tier,
              lifecycle_status: row.lifecycle_status,
              channel_profile: row.channel_profile,
              total_orders: Number(row.total_orders || 0),
              total_spent: Number(row.total_spent || 0),
              avg_repeat_days: row.avg_repeat_days !== null && row.avg_repeat_days !== undefined ? Number(row.avg_repeat_days) : null,
              days_since_last_order: row.days_since_last_order !== null ? Number(row.days_since_last_order) : null,
              is_vip_churn_risk: Boolean(row.is_vip_churn_risk),
              has_pending_checkout: Boolean(row.has_pending_checkout),
              last_order_at: row.last_order_at,
              last_pending_at: row.last_pending_at,
              last_product_name: row.last_product_name,
              last_variant_name: row.last_variant_name,
              last_contacted_at: row.last_contacted_at,
              total_touchpoints: Number(row.total_touchpoints || 0),
              is_storefront_member: true,
              storefront_account: sfAccount,
              expiring_points: Number(row.expiring_points || 0),
              points_expires_at: row.nearest_expires_at || null,
              suggested_message: suggestedMessage,
              wa_url: `https://wa.me/${row.wa_e164}?text=${encodeURIComponent(suggestedMessage)}`,
            };
          }),
        };
      }

      if (pb === 'expiring_soon') {
        const withinRaw = Number(query.within_hours ?? 72);
        const withinHours = Number.isFinite(withinRaw)
          ? Math.min(Math.max(Math.floor(withinRaw), 0), 720)
          : 72;
        const inclExpiredRaw = Number(query.include_expired_hours ?? 0);
        const includeExpiredHours = Number.isFinite(inclExpiredRaw)
          ? Math.min(Math.max(Math.floor(inclExpiredRaw), 0), 168)
          : 0;

        let expiryWindowClause = '';
        if (withinHours === 0 && includeExpiredHours > 0) {
          expiryWindowClause = `AND au.expired_at >= NOW() - (:includeExpiredHours * INTERVAL '1 hour') AND au.expired_at < NOW()`;
          replacements.includeExpiredHours = includeExpiredHours;
        }
        else {
          const effWithin = withinHours > 0 ? withinHours : 72;
          expiryWindowClause = `AND au.expired_at >= NOW() - (:includeExpiredHours * INTERVAL '1 hour') AND au.expired_at <= NOW() + (:withinHours * INTERVAL '1 hour')`;
          replacements.withinHours = effWithin;
          replacements.includeExpiredHours = includeExpiredHours;
        }

        const followupCooldownClause = excludeDays > 0
          ? `AND (au.followup_sent_at IS NULL OR au.followup_sent_at < NOW() - (:excludeDays * INTERVAL '1 day'))`
          : '';
        if (excludeDays > 0) {
          replacements.excludeDays = excludeDays;
        }

        let productClause = '';
        if (query.product_slug?.trim() && query.product_slug.trim().toUpperCase() !== 'ALL') {
          const slug = query.product_slug.trim();
          productClause = `AND (LOWER(COALESCE(p.slug, '')) = LOWER(:expProdSlug) OR LOWER(COALESCE(p.name, '')) ILIKE :expProdLike)`;
          replacements.expProdSlug = slug;
          replacements.expProdLike = `%${slug}%`;
        }

        const rawExpVariantId = query.product_variant_id?.trim();
        let variantClause = '';
        if (rawExpVariantId && rawExpVariantId.toUpperCase() !== 'ALL' && /^\d+$/.test(rawExpVariantId)) {
          variantClause = `AND pv.id = :expVariantId`;
          replacements.expVariantId = rawExpVariantId;
        }

        const waExpr = `COALESCE(NULLIF(TRIM(v.buyer_whatsapp), ''), NULLIF(TRIM(t.buyer_whatsapp), ''), '')`;
        const expiringCte = `
          WITH expiring_subs AS (
            SELECT
              au.id AS account_user_id,
              au.expired_at AS sub_expired_at,
              au.followup_sent_at AS sub_followup_sent_at,
              au.followup_count AS sub_followup_count,
              e.email AS sub_account_email,
              ap.name AS sub_profile_name,
              p.name AS sub_product_name,
              pv.name AS sub_variant_name,
              ${this.buildNormWaSql(waExpr)} AS norm_wa
            FROM account_user au
            JOIN account a ON a.id = au.account_id
            LEFT JOIN email e ON e.id = a.email_id
            LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
            JOIN product_variant pv ON pv.id = a.product_variant_id
            JOIN product p ON p.id = pv.product_id
            LEFT JOIN LATERAL (
              SELECT ti.id, ti.transaction_id
              FROM transaction_item ti
              WHERE ti.account_user_id = au.id
              ORDER BY ti.id DESC
              LIMIT 1
            ) ti ON TRUE
            LEFT JOIN transaction t ON t.id = ti.transaction_id
            LEFT JOIN LATERAL (
              SELECT v.buyer_whatsapp
              FROM voucher v
              WHERE v.transaction_item_id = ti.id
              ORDER BY v.created_at DESC
              LIMIT 1
            ) v ON TRUE
            WHERE LOWER(au.status) = 'active'
              AND au.expired_at IS NOT NULL
              ${expiryWindowClause}
              ${followupCooldownClause}
              ${productClause}
              ${variantClause}
              AND LENGTH(REGEXP_REPLACE(${waExpr}, '[^0-9]', '', 'g')) >= 8
          )
        `;

        const expClauses: string[] = [`c.do_not_contact = FALSE`];
        this.applyStorefrontLoginClause(expClauses, query.storefront_login, sfTables.hasCa, 'c');
        const expWhereSql = `WHERE ${expClauses.join(' AND ')}`;

        const countRows = (await this.postgresProvider.rawQuery(
          `
            ${expiringCte}
            SELECT COUNT(*)::integer AS total
            FROM expiring_subs es
            JOIN customer c ON c.wa_e164 = es.norm_wa
            ${expWhereSql}
          `,
          { replacements, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as Array<{ total: number }>;

        const total = Number(countRows?.[0]?.total || 0);

        const rows = (await this.postgresProvider.rawQuery(
          `
            ${expiringCte}
            SELECT
              c.*,
              ROUND(EXTRACT(EPOCH FROM (NOW() - c.last_order_at)) / 86400.0, 1) AS days_since_last_order,
              es.account_user_id,
              es.sub_expired_at,
              es.sub_followup_sent_at,
              es.sub_followup_count,
              es.sub_account_email,
              es.sub_profile_name,
              es.sub_product_name,
              es.sub_variant_name
            FROM expiring_subs es
            JOIN customer c ON c.wa_e164 = es.norm_wa
            ${expWhereSql}
            ORDER BY es.sub_expired_at ASC, c.total_spent DESC
            LIMIT :limit OFFSET :offset
          `,
          { replacements, type: QueryTypes.SELECT, transaction: tx },
        )) as unknown as any[];

        const storefrontMap = await this.fetchStorefrontAccountMap(tx, rows, sfTables);
        await tx.commit();

        const def = PLAYBOOK_DEFAULTS.expiring_soon;
        const templateToUse = campaign?.message_template || customTemplates.expiring_soon || def.template;

        return {
          playbook: pb,
          goal: campaign?.goal || def.goal,
          campaign: campaign
            ? {
                id: String(campaign.id),
                name: campaign.name,
                promo_code: promoCodeStr,
              }
            : null,
          pagination: {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit),
          },
          items: rows.map((row) => {
            const subLabel = row.sub_product_name
              ? `${row.sub_product_name}${row.sub_variant_name ? ` ${row.sub_variant_name}` : ''}`
              : null;
            const sfAccount = storefrontMap.get(String(row.wa_e164)) || null;
            const suggestedMessage = this.renderTemplate(templateToUse, row, {
              promoCode: promoCodeStr,
              productNameOverride: subLabel,
              expiredAt: row.sub_expired_at,
              pointsBalance: sfAccount?.points_balance,
              expiringPoints: sfAccount?.expiring_points,
              pointsExpiresAt: sfAccount?.nearest_expires_at,
              walletBalance: sfAccount?.wallet_balance,
            });
            return {
              customer_id: String(row.id),
              account_user_id: String(row.account_user_id),
              wa_e164: row.wa_e164,
              display_name: row.display_name,
              email: row.email,
              shopee_usernames: row.shopee_usernames || [],
              loyalty_tier: row.loyalty_tier,
              lifecycle_status: row.lifecycle_status,
              channel_profile: row.channel_profile,
              total_orders: Number(row.total_orders || 0),
              total_spent: Number(row.total_spent || 0),
              avg_repeat_days: row.avg_repeat_days !== null && row.avg_repeat_days !== undefined ? Number(row.avg_repeat_days) : null,
              days_since_last_order: row.days_since_last_order !== null ? Number(row.days_since_last_order) : null,
              is_vip_churn_risk: Boolean(row.is_vip_churn_risk),
              has_pending_checkout: Boolean(row.has_pending_checkout),
              last_order_at: row.last_order_at,
              last_pending_at: row.last_pending_at,
              last_product_name: row.last_product_name,
              last_variant_name: row.last_variant_name,
              last_contacted_at: row.last_contacted_at,
              total_touchpoints: Number(row.total_touchpoints || 0),
              sub_product_name: row.sub_product_name || null,
              sub_variant_name: row.sub_variant_name || null,
              sub_account_email: row.sub_account_email || null,
              sub_profile_name: row.sub_profile_name || null,
              sub_expired_at: row.sub_expired_at || null,
              sub_followup_sent_at: row.sub_followup_sent_at || null,
              is_storefront_member: Boolean(sfAccount),
              storefront_account: sfAccount,
              suggested_message: suggestedMessage,
              wa_url: `https://wa.me/${row.wa_e164}?text=${encodeURIComponent(suggestedMessage)}`,
            };
          }),
        };
      }

      const clauses: string[] = [`c.do_not_contact = FALSE`];
      this.applyStorefrontLoginClause(clauses, query.storefront_login, sfTables.hasCa, 'c');

      if (excludeDays > 0) {
        clauses.push(
          `(c.last_contacted_at IS NULL OR c.last_contacted_at < NOW() - (:excludeDays * INTERVAL '1 day'))`,
        );
        replacements.excludeDays = excludeDays;
      }

      let orderBySql = 'c.total_spent DESC, c.last_order_at DESC NULLS LAST';

      if (pb === 'shopee_to_landing') {
        clauses.push(`c.channel_profile = 'shopee_only'`);
        clauses.push(`c.total_orders >= 1`);
        orderBySql = 'c.last_order_at DESC NULLS LAST, c.total_orders DESC';
      }
      else if (pb === 'winback_loyal') {
        clauses.push(`c.loyalty_tier IN ('VIP', 'LOYAL', 'REPEAT')`);
        clauses.push(`c.lifecycle_status IN ('WARM', 'DORMANT')`);
        orderBySql = 'c.total_spent DESC, c.total_orders DESC';
      }
      else if (pb === 'vip_churn_alert') {
        clauses.push(`c.is_vip_churn_risk = TRUE`);
        orderBySql = 'c.total_spent DESC, c.total_orders DESC';
      }
      else if (pb === 'abandoned_checkout') {
        clauses.push(`c.has_pending_checkout = TRUE`);
        clauses.push(`c.last_pending_at >= NOW() - INTERVAL '30 days'`);
        orderBySql = 'c.last_pending_at DESC';
      }
      else if (pb === 'plan_upsell') {
        clauses.push(`c.total_orders >= 3`);
        clauses.push(`LOWER(COALESCE(c.last_variant_name, '')) LIKE '%harian%'`);
        clauses.push(`c.lifecycle_status IN ('ACTIVE', 'WARM')`);
        orderBySql = 'c.total_orders DESC, c.last_order_at DESC';
      }
      else if (pb === 'cross_sell') {
        const ownedSlug = query.product_slug?.trim() || 'netflix';
        const offerSlug = query.exclude_product_slug?.trim() || 'capcut';
        clauses.push(`c.lifecycle_status IN ('ACTIVE', 'WARM')`);
        clauses.push(`EXISTS (
          SELECT 1 FROM jsonb_array_elements(c.purchased_products) pp
          WHERE LOWER(COALESCE(pp->>'slug', '')) = LOWER(:ownedSlug)
             OR LOWER(COALESCE(pp->>'name', '')) ILIKE :ownedLike
        )`);
        clauses.push(`NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(c.purchased_products) pp
          WHERE LOWER(COALESCE(pp->>'slug', '')) = LOWER(:offerSlug)
             OR LOWER(COALESCE(pp->>'name', '')) ILIKE :offerLike
        )`);
        replacements.ownedSlug = ownedSlug;
        replacements.ownedLike = `%${ownedSlug}%`;
        replacements.offerSlug = offerSlug;
        replacements.offerLike = `%${offerSlug}%`;
        orderBySql = 'c.total_orders DESC, c.total_spent DESC';
      }

      if (query.product_slug?.trim() && pb !== 'cross_sell') {
        const slug = query.product_slug.trim();
        clauses.push(`EXISTS (
          SELECT 1 FROM jsonb_array_elements(c.purchased_products) pp
          WHERE LOWER(COALESCE(pp->>'slug', '')) = LOWER(:filterProductSlug)
             OR LOWER(COALESCE(pp->>'name', '')) ILIKE :filterProductLike
        )`);
        replacements.filterProductSlug = slug;
        replacements.filterProductLike = `%${slug}%`;
      }

      const whereSql = `WHERE ${clauses.join(' AND ')}`;

      const countRows = (await this.postgresProvider.rawQuery(
        `SELECT COUNT(*)::integer AS total FROM customer c ${whereSql}`,
        { replacements, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as Array<{ total: number }>;

      const total = Number(countRows?.[0]?.total || 0);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            c.*,
            ROUND(EXTRACT(EPOCH FROM (NOW() - c.last_order_at)) / 86400.0, 1) AS days_since_last_order
          FROM customer c
          ${whereSql}
          ORDER BY ${orderBySql}
          LIMIT :limit OFFSET :offset
        `,
        { replacements, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const storefrontMap = await this.fetchStorefrontAccountMap(tx, rows, sfTables);
      await tx.commit();

      const def = PLAYBOOK_DEFAULTS[pb];
      const templateToUse = campaign?.message_template || customTemplates[pb] || def.template;
      const offerLabel = query.exclude_product_slug?.trim()
        ? query.exclude_product_slug.trim().toUpperCase()
        : undefined;

      return {
        playbook: pb,
        goal: campaign?.goal || def.goal,
        campaign: campaign
          ? {
              id: String(campaign.id),
              name: campaign.name,
              promo_code: promoCodeStr,
            }
          : null,
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
        },
        items: rows.map((row) => {
          const sfAccount = storefrontMap.get(String(row.wa_e164)) || null;
          const suggestedMessage = this.renderTemplate(templateToUse, row, {
            promoCode: promoCodeStr,
            offerProductName: offerLabel,
            pointsBalance: sfAccount?.points_balance,
            expiringPoints: sfAccount?.expiring_points,
            pointsExpiresAt: sfAccount?.nearest_expires_at,
            walletBalance: sfAccount?.wallet_balance,
          });
          return {
            customer_id: String(row.id),
            wa_e164: row.wa_e164,
            display_name: row.display_name,
            email: row.email,
            shopee_usernames: row.shopee_usernames || [],
            loyalty_tier: row.loyalty_tier,
            lifecycle_status: row.lifecycle_status,
            channel_profile: row.channel_profile,
            total_orders: Number(row.total_orders || 0),
            total_spent: Number(row.total_spent || 0),
            avg_repeat_days: row.avg_repeat_days !== null && row.avg_repeat_days !== undefined ? Number(row.avg_repeat_days) : null,
            days_since_last_order: row.days_since_last_order !== null ? Number(row.days_since_last_order) : null,
            is_vip_churn_risk: Boolean(row.is_vip_churn_risk),
            has_pending_checkout: Boolean(row.has_pending_checkout),
            last_order_at: row.last_order_at,
            last_pending_at: row.last_pending_at,
            last_product_name: row.last_product_name,
            last_variant_name: row.last_variant_name,
            last_contacted_at: row.last_contacted_at,
            total_touchpoints: Number(row.total_touchpoints || 0),
            is_storefront_member: Boolean(sfAccount),
            storefront_account: sfAccount,
            suggested_message: suggestedMessage,
            wa_url: `https://wa.me/${row.wa_e164}?text=${encodeURIComponent(suggestedMessage)}`,
          };
        }),
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Catat touchpoint follow-up baru dengan Global Cooldown & Opt-Out Guard.
   */
  async createTouchpoint(
    tenantId: string,
    dto: CreateCrmTouchpointDto,
    actorNameFallback?: string,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    if (!dto.customer_id && !dto.wa_e164) {
      throw new BadRequestException('customer_id atau wa_e164 wajib diisi.');
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      let customer: Customer | null = null;
      if (dto.customer_id) {
        customer = await this.customerRepository.findByPk(dto.customer_id, { transaction: tx });
      }
      if (!customer && dto.wa_e164) {
        const waNormalized = this.crmSyncService.normalizeWaE164(dto.wa_e164);
        if (!waNormalized) {
          throw new BadRequestException('Format nomor WhatsApp tidak valid.');
        }
        customer = await this.customerRepository.findOne({
          where: { wa_e164: waNormalized },
          transaction: tx,
        });
      }

      if (!customer) {
        throw new NotFoundException('Customer tidak ditemukan di CRM.');
      }

      if (customer.do_not_contact) {
        throw new ConflictException(
          `Customer ${customer.wa_e164} masuk daftar opt-out (do_not_contact). Tidak boleh dihubungi.`,
        );
      }

      let campaign: CrmCampaign | null = null;
      if (dto.campaign_id) {
        campaign = await this.crmCampaignRepository.findByPk(dto.campaign_id, {
          include: [{ model: PromoCode, as: 'promo_code' }],
          transaction: tx,
        });
      }

      const cooldownDays = Number(
        dto.cooldown_days ?? campaign?.cooldown_days ?? 7,
      );
      const isRenewal = (dto.goal || campaign?.goal || '') === 'renewal';

      if (!dto.force && !isRenewal && cooldownDays > 0 && customer.last_contacted_at) {
        const msSince = Date.now() - new Date(customer.last_contacted_at).getTime();
        const minMs = cooldownDays * 24 * 60 * 60 * 1000;
        if (msSince < minMs) {
          const daysAgo = Math.max(0, Math.floor(msSince / (24 * 60 * 60 * 1000)));
          throw new ConflictException(
            `Cooldown aktif: Customer ${customer.wa_e164} baru saja dihubungi ${daysAgo} hari lalu (batas ${cooldownDays} hari).`,
          );
        }
      }

      const goal = dto.goal || campaign?.goal || 'manual';
      const actor = dto.actor || 'admin';
      const actorName = dto.actor_name || actorNameFallback || (actor === 'muse' ? 'Muse' : 'Admin');
      const channel = dto.channel || (actor === 'muse' ? 'muse_wa' : 'wa_manual');
      const status = dto.status || 'SENT';
      const promoUsed = dto.promo_code_used || campaign?.promo_code?.code || null;

      const touchpoint = await this.crmTouchpointRepository.create(
        {
          customer_id: String(customer.id),
          campaign_id: campaign ? String(campaign.id) : null,
          account_user_id: dto.account_user_id || null,
          goal,
          actor,
          actor_name: actorName,
          channel,
          message_preview: dto.message_preview || null,
          promo_code_used: promoUsed,
          status,
        },
        { transaction: tx },
      );

      await this.postgresProvider.rawQuery(
        `
          UPDATE customer
          SET
            last_contacted_at = NOW(),
            last_contact_channel = :channel,
            last_contact_actor = :actor,
            total_touchpoints = total_touchpoints + 1,
            ${status === 'OPTED_OUT' ? `do_not_contact = TRUE, do_not_contact_reason = 'Opt-out via touchpoint',` : ''}
            updated_at = NOW()
          WHERE id = :customerId
        `,
        {
          replacements: {
            customerId: customer.id,
            channel,
            actor,
          },
          type: QueryTypes.UPDATE,
          transaction: tx,
        },
      );

      if (campaign && status === 'SENT') {
        await this.postgresProvider.rawQuery(
          `
            UPDATE crm_campaign
            SET
              total_sent = total_sent + 1,
              updated_at = NOW()
            WHERE id = :campaignId
          `,
          {
            replacements: { campaignId: campaign.id },
            type: QueryTypes.UPDATE,
            transaction: tx,
          },
        );
      }

      if (dto.account_user_id && status === 'SENT') {
        await this.postgresProvider.rawQuery(
          `
            UPDATE account_user
            SET
              followup_sent_at = NOW(),
              followup_count = COALESCE(followup_count, 0) + 1,
              followup_channel = :channel
            WHERE id = :accountUserId
          `,
          {
            replacements: {
              accountUserId: dto.account_user_id,
              channel,
            },
            type: QueryTypes.UPDATE,
            transaction: tx,
          },
        );
      }

      await tx.commit();

      return {
        ...touchpoint.toJSON(),
        id: String(touchpoint.id),
        customer_id: String(touchpoint.customer_id),
        campaign_id: touchpoint.campaign_id ? String(touchpoint.campaign_id) : null,
      };
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Update status touchpoint (REPLIED / OPTED_OUT / FAILED).
   */
  async updateTouchpointStatus(
    tenantId: string,
    touchpointId: string,
    dto: UpdateCrmTouchpointStatusDto,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const tp = await this.crmTouchpointRepository.findByPk(touchpointId, { transaction: tx });
      if (!tp) {
        throw new NotFoundException(`Touchpoint ${touchpointId} tidak ditemukan`);
      }

      const prevStatus = tp.status;
      await tp.update({ status: dto.status }, { transaction: tx });

      if (dto.status === 'REPLIED' && prevStatus !== 'REPLIED' && tp.campaign_id) {
        await this.postgresProvider.rawQuery(
          `UPDATE crm_campaign SET total_replied = total_replied + 1, updated_at = NOW() WHERE id = :campaignId`,
          { replacements: { campaignId: tp.campaign_id }, type: QueryTypes.UPDATE, transaction: tx },
        );
      }

      if (dto.status === 'OPTED_OUT') {
        await this.postgresProvider.rawQuery(
          `
            UPDATE customer
            SET
              do_not_contact = TRUE,
              do_not_contact_reason = :reason,
              updated_at = NOW()
            WHERE id = :customerId
          `,
          {
            replacements: {
              customerId: tp.customer_id,
              reason: dto.do_not_contact_reason || 'Customer meminta berhenti dikirim pesan',
            },
            type: QueryTypes.UPDATE,
            transaction: tx,
          },
        );
      }

      await tx.commit();
      return tp;
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  /**
   * Daftar campaign CRM beserta performa & kode promo terhubung.
   */
  async listCampaigns(tenantId: string) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const campaigns = await this.crmCampaignRepository.findAll({
        include: [{ model: PromoCode, as: 'promo_code' }],
        order: [['created_at', 'DESC']],
        transaction: tx,
      });

      await tx.commit();

      return campaigns.map((c) => {
        const plain = c.toJSON() as any;
        const sent = Number(plain.total_sent || 0);
        const converted = Number(plain.total_converted || 0);
        return {
          ...plain,
          id: String(plain.id),
          total_sent: sent,
          total_replied: Number(plain.total_replied || 0),
          total_converted: converted,
          total_revenue: Number(plain.total_revenue || 0),
          conversion_rate: sent > 0 ? Number(((converted * 100) / sent).toFixed(2)) : 0,
        };
      });
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async createCampaign(
    tenantId: string,
    dto: CreateCrmCampaignDto,
    createdBy?: string,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    if (!dto.name?.trim() || !dto.goal?.trim() || !dto.message_template?.trim()) {
      throw new BadRequestException('name, goal, dan message_template wajib diisi.');
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const campaign = await this.crmCampaignRepository.create(
        {
          name: dto.name.trim(),
          goal: dto.goal.trim(),
          description: dto.description || null,
          status: dto.status || 'ACTIVE',
          segment_filter: dto.segment_filter || {},
          promo_code_id: dto.promo_code_id || null,
          message_template: dto.message_template.trim(),
          cooldown_days: dto.cooldown_days ?? 7,
          created_by: createdBy || 'Admin',
        },
        { transaction: tx },
      );

      await tx.commit();
      return campaign;
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async updateCampaign(
    tenantId: string,
    campaignId: string,
    dto: UpdateCrmCampaignDto,
  ) {
    await this.crmSyncService.ensureSchemaCrmSetup(tenantId);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const campaign = await this.crmCampaignRepository.findByPk(campaignId, { transaction: tx });
      if (!campaign) {
        throw new NotFoundException(`Campaign ${campaignId} tidak ditemukan`);
      }

      const updateFields: Record<string, any> = {};
      if (dto.name !== undefined) updateFields.name = dto.name.trim();
      if (dto.goal !== undefined) updateFields.goal = dto.goal.trim();
      if (dto.description !== undefined) updateFields.description = dto.description;
      if (dto.status !== undefined) updateFields.status = dto.status;
      if (dto.segment_filter !== undefined) updateFields.segment_filter = dto.segment_filter;
      if (dto.promo_code_id !== undefined) updateFields.promo_code_id = dto.promo_code_id || null;
      if (dto.message_template !== undefined) updateFields.message_template = dto.message_template.trim();
      if (dto.cooldown_days !== undefined) updateFields.cooldown_days = dto.cooldown_days;

      await campaign.update(updateFields, { transaction: tx });
      await tx.commit();
      return campaign;
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async getPromoOptions(tenantId: string) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const promos = await this.promoCodeRepository.findAll({
        where: { is_active: true },
        order: [['code', 'ASC']],
        transaction: tx,
      });

      await tx.commit();
      return promos.map(p => ({
        id: p.id,
        code: p.code,
        type: p.type,
        value: Number(p.value),
        min_purchase: Number(p.min_purchase),
        current_usage: p.current_usage,
        max_usage: p.max_usage,
        end_date: p.end_date,
      }));
    }
    catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }
}
