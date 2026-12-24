import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';
import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import { REDIS_CLIENT } from 'src/constants/provider.const';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  ensureTenantDdlOnce,
  listActiveTenantSchemas,
} from 'src/database/tenant-schema-ensure.util';
import { STOREFRONT_DDL_STATEMENTS } from '../storefront/storefront-schema.sql';
import {
  resolveStatisticDateRange,
  StatisticParams,
} from '../statistic/statistic-date-range.util';
import { CollectTrafficEventDto } from './traffic.dto';
import { TRAFFIC_DDL_STATEMENTS } from './traffic-schema.sql';
import {
  calcPercentageChange,
  detectTrafficSource,
  extractProductSlugFromPath,
  isBotUserAgent,
  normalizeTrafficPath,
  normalizeTrafficUuid,
  parseUserAgentInfo,
} from './traffic.util';

@Injectable()
export class TrafficService implements OnModuleInit {
  private readonly logger = new Logger(TrafficService.name);
  private static readonly ONLINE_WINDOW_MS = 5 * 60 * 1000;

  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(REDIS_CLIENT) private readonly redisClient: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const schemas = await listActiveTenantSchemas(this.postgresProvider);
      for (const schema of schemas) {
        try {
          await this.ensureTrafficSchema(schema);
        } catch (err: any) {
          this.logger.warn(
            `[TrafficInit][${schema}] Skip schema ensure: ${err?.message || err}`,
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

  async ensureTrafficSchema(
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
    await ensureTenantDdlOnce({
      postgresProvider: this.postgresProvider,
      tenantId,
      scope: 'traffic',
      ddlSql: TRAFFIC_DDL_STATEMENTS(tenantId),
      tx,
    });
  }

  private async touchOnlineVisitor(
    tenantId: string,
    visitorId: string,
  ): Promise<void> {
    try {
      const now = Date.now();
      const key = `traffic:online:${tenantId}`;
      const cutoff = now - TrafficService.ONLINE_WINDOW_MS;
      await this.redisClient
        .multi()
        .zadd(key, now, visitorId)
        .zremrangebyscore(key, 0, cutoff)
        .expire(key, 600)
        .exec();
    } catch {
      // Non-fatal: analytics tracking must never fail on Redis hiccups
    }
  }

  async getOnlineVisitorCount(tenantId: string): Promise<number> {
    try {
      const key = `traffic:online:${tenantId}`;
      const cutoff = Date.now() - TrafficService.ONLINE_WINDOW_MS;
      await this.redisClient.zremrangebyscore(key, 0, cutoff);
      return Number(await this.redisClient.zcard(key)) || 0;
    } catch {
      return 0;
    }
  }

  async collectEvent(
    tenantId: string,
    dto: CollectTrafficEventDto,
    context: {
      userAgent?: string | null;
      host?: string | null;
      countryCode?: string | null;
      customerAccountId?: string | null;
    },
  ): Promise<{ tracked: boolean; reason?: string }> {
    if (isBotUserAgent(context.userAgent)) {
      return { tracked: false, reason: 'bot' };
    }

    const sessionId = normalizeTrafficUuid(dto.session_id);
    const visitorId = (dto.visitor_id || '').trim().slice(0, 64);
    if (!sessionId || !visitorId) {
      return { tracked: false, reason: 'invalid_session' };
    }

    const cleanCustomerId = normalizeTrafficUuid(context.customerAccountId);
    await this.touchOnlineVisitor(tenantId, visitorId);

    const eventType = dto.event_type || 'PAGEVIEW';
    const cleanPath = normalizeTrafficPath(dto.path);
    const productSlug =
      (dto.product_slug || '').trim().slice(0, 120) ||
      extractProductSlugFromPath(cleanPath);

    await this.ensureTrafficSchema(tenantId);

    if (eventType === 'HEARTBEAT') {
      await this.postgresProvider.rawQuery(
        `
          UPDATE "${tenantId}"."traffic_session"
          SET
            "last_seen_at" = NOW(),
            "customer_account_id" = COALESCE("customer_account_id", :customerId)
          WHERE "id" = :sessionId
        `,
        {
          replacements: {
            sessionId,
            customerId: cleanCustomerId,
          },
        },
      );
      return { tracked: true };
    }

    const ua = parseUserAgentInfo(context.userAgent);
    const source = detectTrafficSource({
      utmSource: dto.utm_source,
      referrer: dto.referrer,
      currentHost: dto.current_host || context.host,
      userAgent: context.userAgent,
      path: cleanPath,
    });

    const rawCountry = (context.countryCode || '').trim().toUpperCase();
    const countryCode =
      rawCountry && rawCountry !== 'XX' && rawCountry !== 'T1'
        ? rawCountry.slice(0, 8)
        : null;

    const isPageview = eventType === 'PAGEVIEW';
    const isProductView = eventType === 'VIEW_PRODUCT' || Boolean(productSlug);
    const isBeginCheckout = eventType === 'BEGIN_CHECKOUT';

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.rawQuery(
        `
          INSERT INTO "${tenantId}"."traffic_session" (
            "id", "visitor_id", "customer_account_id",
            "source_channel", "referrer_url", "referrer_domain",
            "utm_source", "utm_medium", "utm_campaign", "utm_content",
            "landing_path", "entry_product_slug",
            "pageviews_count", "viewed_product", "started_checkout",
            "device_type", "os_name", "browser_name", "is_in_app_browser", "country_code",
            "started_at", "last_seen_at"
          )
          VALUES (
            :sessionId, :visitorId, :customerId,
            :sourceChannel, :referrerUrl, :referrerDomain,
            :utmSource, :utmMedium, :utmCampaign, :utmContent,
            :landingPath, :entryProductSlug,
            :initialPageviews, :viewedProduct, :startedCheckout,
            :deviceType, :osName, :browserName, :isInAppBrowser, :countryCode,
            NOW(), NOW()
          )
          ON CONFLICT ("id") DO UPDATE SET
            "last_seen_at" = NOW(),
            "customer_account_id" = COALESCE("${tenantId}"."traffic_session"."customer_account_id", EXCLUDED."customer_account_id"),
            "pageviews_count" = "${tenantId}"."traffic_session"."pageviews_count" + CASE WHEN :isPageview THEN 1 ELSE 0 END,
            "viewed_product" = "${tenantId}"."traffic_session"."viewed_product" OR EXCLUDED."viewed_product",
            "started_checkout" = "${tenantId}"."traffic_session"."started_checkout" OR EXCLUDED."started_checkout",
            "entry_product_slug" = COALESCE("${tenantId}"."traffic_session"."entry_product_slug", EXCLUDED."entry_product_slug")
        `,
        {
          replacements: {
            sessionId,
            visitorId,
            customerId: cleanCustomerId,
            sourceChannel: source.sourceChannel,
            referrerUrl: source.referrerUrl,
            referrerDomain: source.referrerDomain,
            utmSource: dto.utm_source?.trim().slice(0, 100) || null,
            utmMedium: dto.utm_medium?.trim().slice(0, 100) || null,
            utmCampaign: dto.utm_campaign?.trim().slice(0, 150) || null,
            utmContent: dto.utm_content?.trim().slice(0, 150) || null,
            landingPath: cleanPath,
            entryProductSlug: productSlug,
            initialPageviews: isPageview ? 1 : 0,
            viewedProduct: isProductView,
            startedCheckout: isBeginCheckout,
            deviceType: ua.deviceType,
            osName: ua.osName,
            browserName: ua.browserName,
            isInAppBrowser: ua.isInAppBrowser,
            countryCode,
            isPageview,
          },
          transaction: tx,
        },
      );

      await this.postgresProvider.rawQuery(
        `
          INSERT INTO "${tenantId}"."traffic_event" (
            "session_id", "visitor_id", "event_type", "path", "product_slug"
          )
          VALUES (:sessionId, :visitorId, :eventType, :path, :productSlug)
        `,
        {
          replacements: {
            sessionId,
            visitorId,
            eventType,
            path: cleanPath,
            productSlug,
          },
          transaction: tx,
        },
      );

      await tx.commit();
      return { tracked: true };
    } catch (error: any) {
      await tx.rollback();
      this.logger.warn(
        `[TrafficCollect][${tenantId}] Gagal menyimpan event: ${error?.message}`,
      );
      return { tracked: false, reason: 'error' };
    }
  }

  /** Links a created transaction or storefront order to a traffic session inside the checkout TX. */
  async attachSessionToOrderInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    params: {
      trafficSessionId?: string | null;
      transactionId?: string | null;
      storefrontOrderId?: string | null;
    },
  ): Promise<void> {
    const cleanSessionId = normalizeTrafficUuid(params.trafficSessionId);
    if (!cleanSessionId) return;

    try {
      await this.ensureTrafficSchema(tenantId, tx);

      await this.postgresProvider.rawQuery(
        `
          UPDATE "${tenantId}"."traffic_session"
          SET "started_checkout" = TRUE, "last_seen_at" = NOW()
          WHERE "id" = :sessionId
        `,
        { replacements: { sessionId: cleanSessionId }, transaction: tx },
      );

      if (params.transactionId) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."transaction"
            SET "traffic_session_id" = COALESCE("traffic_session_id", :sessionId)
            WHERE "id" = :transactionId
          `,
          {
            replacements: {
              sessionId: cleanSessionId,
              transactionId: params.transactionId,
            },
            transaction: tx,
          },
        );
      }

      if (params.storefrontOrderId) {
        await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."storefront_order"
            SET "traffic_session_id" = COALESCE("traffic_session_id", :sessionId)
            WHERE "id" = :storefrontOrderId
          `,
          {
            replacements: {
              sessionId: cleanSessionId,
              storefrontOrderId: params.storefrontOrderId,
            },
            transaction: tx,
          },
        );
      }
    } catch (error: any) {
      this.logger.warn(
        `[TrafficAttach][${tenantId}] Non-fatal error attaching session: ${error?.message}`,
      );
    }
  }

  /** Atomically attributes a paid order's count and revenue to its originating traffic session once. */
  async markOrderConvertedInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    params: {
      transactionId?: string | null;
      storefrontOrderId?: string | null;
      paidAmount: number;
    },
  ): Promise<void> {
    const safeAmount = Math.max(0, Math.round(Number(params.paidAmount || 0)));
    try {
      await this.ensureTrafficSchema(tenantId, tx);

      let attributedSessionId: string | null = null;

      if (params.storefrontOrderId) {
        const rows = (await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."storefront_order"
            SET "traffic_attributed" = TRUE
            WHERE "id" = :id
              AND "traffic_attributed" = FALSE
              AND "traffic_session_id" IS NOT NULL
            RETURNING "traffic_session_id"
          `,
          {
            replacements: { id: params.storefrontOrderId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        attributedSessionId = rows?.[0]?.traffic_session_id || null;
      }

      if (params.transactionId) {
        const rows = (await this.postgresProvider.rawQuery(
          `
            UPDATE "${tenantId}"."transaction"
            SET "traffic_attributed" = TRUE
            WHERE "id" = :id
              AND "traffic_attributed" = FALSE
              AND "traffic_session_id" IS NOT NULL
            RETURNING "traffic_session_id"
          `,
          {
            replacements: { id: params.transactionId },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        if (!attributedSessionId) {
          attributedSessionId = rows?.[0]?.traffic_session_id || null;
        }
      }

      const cleanSessionId = normalizeTrafficUuid(attributedSessionId);
      if (!cleanSessionId) return;

      await this.postgresProvider.rawQuery(
        `
          UPDATE "${tenantId}"."traffic_session"
          SET
            "started_checkout" = TRUE,
            "converted_orders" = "converted_orders" + 1,
            "converted_revenue" = "converted_revenue" + :paidAmount,
            "last_seen_at" = NOW()
          WHERE "id" = :sessionId
        `,
        {
          replacements: {
            sessionId: cleanSessionId,
            paidAmount: safeAmount,
          },
          transaction: tx,
        },
      );
    } catch (error: any) {
      this.logger.warn(
        `[TrafficConvert][${tenantId}] Non-fatal error attributing conversion: ${error?.message}`,
      );
    }
  }

  async getTrafficAnalytics(tenantId: string, params: StatisticParams) {
    this.assertSafeTenantId(tenantId);
    const { start, end, prevStart, prevEnd, granularity } =
      resolveStatisticDateRange(params);

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureTrafficSchema(tenantId, tx);

      const repl = {
        start: start.toISOString(),
        end: end.toISOString(),
        granularity,
      };

      const summaryRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COUNT(DISTINCT "visitor_id")::int AS unique_visitors,
            COUNT(*)::int AS total_sessions,
            COALESCE(SUM("pageviews_count"), 0)::int AS total_pageviews,
            COUNT(*) FILTER (WHERE "viewed_product" = TRUE)::int AS product_sessions,
            COUNT(*) FILTER (WHERE "started_checkout" = TRUE)::int AS checkout_sessions,
            COALESCE(SUM("converted_orders"), 0)::int AS converted_orders,
            COALESCE(SUM("converted_revenue"), 0)::bigint AS converted_revenue
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const summary = summaryRows?.[0] || {};
      let prevSummary: any = {};
      if (prevStart && prevEnd) {
        const prevRows = (await this.postgresProvider.rawQuery(
          `
            SELECT
              COUNT(DISTINCT "visitor_id")::int AS unique_visitors,
              COUNT(*)::int AS total_sessions,
              COALESCE(SUM("converted_orders"), 0)::int AS converted_orders,
              COALESCE(SUM("converted_revenue"), 0)::bigint AS converted_revenue
            FROM "${tenantId}"."traffic_session"
            WHERE "started_at" >= :prevStart AND "started_at" <= :prevEnd
          `,
          {
            replacements: {
              prevStart: prevStart.toISOString(),
              prevEnd: prevEnd.toISOString(),
            },
            type: QueryTypes.SELECT,
            transaction: tx,
          },
        )) as unknown as any[];
        prevSummary = prevRows?.[0] || {};
      }

      const trendRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            date_trunc(:granularity, "started_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta') AS bucket,
            COUNT(DISTINCT "visitor_id")::int AS visitors,
            COUNT(*)::int AS sessions,
            COALESCE(SUM("pageviews_count"), 0)::int AS pageviews,
            COALESCE(SUM("converted_orders"), 0)::int AS orders,
            COALESCE(SUM("converted_revenue"), 0)::bigint AS revenue
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
          GROUP BY bucket
          ORDER BY bucket ASC
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const sourceRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            "source_channel" AS channel,
            COUNT(DISTINCT "visitor_id")::int AS visitors,
            COUNT(*)::int AS sessions,
            COUNT(*) FILTER (WHERE "viewed_product" = TRUE)::int AS product_sessions,
            COUNT(*) FILTER (WHERE "started_checkout" = TRUE)::int AS checkout_sessions,
            COALESCE(SUM("converted_orders"), 0)::int AS orders,
            COALESCE(SUM("converted_revenue"), 0)::bigint AS revenue
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
          GROUP BY "source_channel"
          ORDER BY sessions DESC, visitors DESC
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const topPageRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            "path",
            MAX("product_slug") AS product_slug,
            COUNT(*)::int AS views,
            COUNT(DISTINCT "visitor_id")::int AS unique_visitors
          FROM "${tenantId}"."traffic_event"
          WHERE "created_at" >= :start
            AND "created_at" <= :end
            AND "event_type" IN ('PAGEVIEW', 'VIEW_PRODUCT')
          GROUP BY "path"
          ORDER BY views DESC
          LIMIT 10
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const deviceRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            "device_type",
            COUNT(*)::int AS sessions
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
          GROUP BY "device_type"
          ORDER BY sessions DESC
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const browserRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            "browser_name",
            BOOL_OR("is_in_app_browser") AS is_in_app_browser,
            COUNT(*)::int AS sessions
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
          GROUP BY "browser_name"
          ORDER BY sessions DESC
          LIMIT 8
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      const countryRows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            COALESCE("country_code", 'UNKNOWN') AS country_code,
            COUNT(*)::int AS sessions
          FROM "${tenantId}"."traffic_session"
          WHERE "started_at" >= :start AND "started_at" <= :end
          GROUP BY COALESCE("country_code", 'UNKNOWN')
          ORDER BY sessions DESC
          LIMIT 8
        `,
        { replacements: repl, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];

      await tx.commit();

      const onlineNow = await this.getOnlineVisitorCount(tenantId);

      const uniqueVisitors = Number(summary.unique_visitors || 0);
      const totalSessions = Number(summary.total_sessions || 0);
      const totalPageviews = Number(summary.total_pageviews || 0);
      const convertedOrders = Number(summary.converted_orders || 0);
      const convertedRevenue = Number(summary.converted_revenue || 0);

      const formatBucketLabel = (bucket: string) => {
        const d = new Date(bucket);
        if (granularity === 'hour') {
          return `${String(d.getUTCHours()).padStart(2, '0')}:00`;
        }
        if (granularity === 'day') {
          return d.toISOString().split('T')[0];
        }
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      };

      return {
        summary: {
          unique_visitors: uniqueVisitors,
          visitors_percentage: calcPercentageChange(
            uniqueVisitors,
            Number(prevSummary.unique_visitors || 0),
          ),
          total_sessions: totalSessions,
          sessions_percentage: calcPercentageChange(
            totalSessions,
            Number(prevSummary.total_sessions || 0),
          ),
          total_pageviews: totalPageviews,
          avg_pages_per_session:
            totalSessions > 0
              ? Number((totalPageviews / totalSessions).toFixed(1))
              : 0,
          online_now: onlineNow,
          converted_orders: convertedOrders,
          conversion_rate:
            totalSessions > 0
              ? Number(((convertedOrders / totalSessions) * 100).toFixed(2))
              : 0,
          converted_revenue: convertedRevenue,
          revenue_per_visitor:
            uniqueVisitors > 0 ? Math.round(convertedRevenue / uniqueVisitors) : 0,
        },
        funnel: {
          visit_sessions: totalSessions,
          product_sessions: Number(summary.product_sessions || 0),
          checkout_sessions: Number(summary.checkout_sessions || 0),
          paid_orders: convertedOrders,
        },
        charts: {
          traffic: trendRows.map((row) => ({
            bucket: formatBucketLabel(row.bucket),
            visitors: Number(row.visitors || 0),
            sessions: Number(row.sessions || 0),
            pageviews: Number(row.pageviews || 0),
            orders: Number(row.orders || 0),
            revenue: Number(row.revenue || 0),
          })),
        },
        sources: sourceRows.map((row) => {
          const sessions = Number(row.sessions || 0);
          const orders = Number(row.orders || 0);
          return {
            channel: String(row.channel || 'DIRECT'),
            visitors: Number(row.visitors || 0),
            sessions,
            product_sessions: Number(row.product_sessions || 0),
            checkout_sessions: Number(row.checkout_sessions || 0),
            orders,
            conversion_rate:
              sessions > 0 ? Number(((orders / sessions) * 100).toFixed(2)) : 0,
            revenue: Number(row.revenue || 0),
          };
        }),
        top_pages: topPageRows.map((row) => ({
          path: String(row.path || '/'),
          product_slug: row.product_slug ? String(row.product_slug) : null,
          views: Number(row.views || 0),
          unique_visitors: Number(row.unique_visitors || 0),
        })),
        devices: {
          device_types: deviceRows.map((row) => ({
            device_type: String(row.device_type || 'desktop'),
            sessions: Number(row.sessions || 0),
          })),
          browsers: browserRows.map((row) => ({
            browser_name: String(row.browser_name || 'Other'),
            is_in_app_browser: Boolean(row.is_in_app_browser),
            sessions: Number(row.sessions || 0),
          })),
          countries: countryRows.map((row) => ({
            country_code: String(row.country_code || 'UNKNOWN'),
            sessions: Number(row.sessions || 0),
          })),
        },
        meta: {
          filter: params.filter ?? 'today',
          granularity,
          start: start.toISOString(),
          end: end.toISOString(),
        },
      };
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  /** Deletes traffic_event rows older than 90 days across all active tenant schemas. */
  async cleanupOldTrafficEvents(retentionDays = 90): Promise<void> {
    try {
      const tenantRows = (await this.postgresProvider.rawQuery(
        `SELECT id FROM "master"."tenant"`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string }>;

      for (const t of tenantRows) {
        if (!t?.id || !/^[a-z0-9_]+$/i.test(t.id)) continue;
        try {
          const tableCheck = (await this.postgresProvider.rawQuery(
            `SELECT to_regclass(:tableName) AS reg`,
            {
              replacements: { tableName: `"${t.id}"."traffic_event"` },
              type: QueryTypes.SELECT,
            },
          )) as unknown as Array<{ reg: string | null }>;
          if (!tableCheck?.[0]?.reg) continue;

          await this.postgresProvider.rawQuery(
            `
              DELETE FROM "${t.id}"."traffic_event"
              WHERE "created_at" < (NOW() - (:days || ' days')::interval)
            `,
            { replacements: { days: String(Math.max(7, retentionDays)) } },
          );
        } catch (tenantErr: any) {
          this.logger.warn(
            `[TrafficTTL][${t.id}] Skip cleanup: ${tenantErr?.message}`,
          );
        }
      }
    } catch (error: any) {
      this.logger.error(`[TrafficTTL] Failed: ${error?.message}`);
    }
  }
}
