import { Injectable } from '@nestjs/common';
import { QueryTypes } from 'sequelize';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  resolveStatisticDateRange,
  StatisticParams,
} from './statistic-date-range.util';

export type {
  ChartGranularity,
  StatisticFilterType,
  StatisticParams,
} from './statistic-date-range.util';

@Injectable()
export class StatisticService {
  constructor(private readonly postgresProvider: PostgresProvider) {}

  // ──────────────────────────────────────────────────────────────────────────
  // Main entry-point
  // ──────────────────────────────────────────────────────────────────────────
  async getStatistic(tenantId: string, params: StatisticParams) {
    const tx = await this.postgresProvider.transaction();

    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const { start, end, prevStart, prevEnd, granularity } = resolveStatisticDateRange(params);

      // Build dynamic filters
      // Exclude transactions associated with unpaid / pending vouchers
      let trxWhere = ` AND t.id NOT IN (
        SELECT transaction_id FROM "voucher" WHERE transaction_id IS NOT NULL AND (payment_status IS NULL OR payment_status != 'PAID')
        UNION
        SELECT payment_id FROM "voucher" WHERE payment_id IS NOT NULL AND (payment_status IS NULL OR payment_status != 'PAID')
      )`;
      if (params.platform) {
        trxWhere += ` AND t.platform ILIKE :platform`;
      }
      if (params.product_variant_id) {
        trxWhere += ` AND (
          t.id IN (
            SELECT ti.transaction_id
            FROM "transaction_item" ti
            JOIN "account_user" au ON au.id = ti.account_user_id
            JOIN "account" acc ON acc.id = au.account_id
            WHERE acc.product_variant_id = :product_variant_id
          )
          OR t.id IN (
            SELECT v.transaction_id
            FROM "voucher" v
            WHERE v.product_variant_id = :product_variant_id
          )
        )`;
      }

      // Build capital dynamic query
      let capitalQuery = '';
      if (params.product_variant_id) {
        capitalQuery = `
          (SELECT COALESCE(SUM(capital_price), 0) FROM "account" WHERE product_variant_id = :product_variant_id AND created_at >= :start AND created_at <= :end) +
          (SELECT COALESCE(SUM(ac.amount), 0) FROM "account_capital" ac JOIN "account" acc ON acc.id = ac.account_id WHERE acc.product_variant_id = :product_variant_id AND ac.created_at >= :start AND ac.created_at <= :end)
        `;
      }
      else {
        capitalQuery = `
          (SELECT COALESCE(SUM(capital_price), 0) FROM "account" WHERE created_at >= :start AND created_at <= :end) +
          (SELECT COALESCE(SUM(amount), 0) FROM "account_capital" WHERE created_at >= :start AND created_at <= :end)
        `;
      }

      const repl = {
        start: start.toISOString(),
        end: end.toISOString(),
        granularity,
        product_variant_id: params.product_variant_id ?? null,
        platform: params.platform ?? null,
      };

      // ── Summary card ────────────────────────────────────────────
      const summaryRaw = await this.postgresProvider.rawQuery(
        `SELECT
           COALESCE(rev.total_revenue, 0) AS total_revenue,
           COALESCE(cap.total_capital_price, 0) AS total_capital_price,
           (COALESCE(rev.total_revenue, 0) - COALESCE(cap.total_capital_price, 0)) AS gross_profit,
           COALESCE(rev.transaction_count, 0) AS transaction_count
         FROM
           (SELECT SUM(t.total_price) AS total_revenue, COUNT(t.id) AS transaction_count 
            FROM "transaction" t
            WHERE t.created_at >= :start AND t.created_at <= :end${trxWhere}) rev,
           (SELECT ${capitalQuery} AS total_capital_price) cap`,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      const summary = summaryRaw[0] ?? {};

      // ── Previous Summary card for % comparison ──────────────────
      let prevSummary: any = {};
      if (prevStart && prevEnd) {
        const prevRepl = {
          start: prevStart.toISOString(),
          end: prevEnd.toISOString(),
          product_variant_id: params.product_variant_id ?? null,
          platform: params.platform ?? null,
        };
        const prevSummaryRaw = await this.postgresProvider.rawQuery(
          `SELECT
             COALESCE(rev.total_revenue, 0) AS total_revenue,
             COALESCE(cap.total_capital_price, 0) AS total_capital_price,
             (COALESCE(rev.total_revenue, 0) - COALESCE(cap.total_capital_price, 0)) AS gross_profit,
             COALESCE(rev.transaction_count, 0) AS transaction_count
           FROM
             (SELECT SUM(t.total_price) AS total_revenue, COUNT(t.id) AS transaction_count 
              FROM "transaction" t
              WHERE t.created_at >= :start AND t.created_at <= :end${trxWhere}) rev,
             (SELECT ${capitalQuery} AS total_capital_price) cap`,
          { type: QueryTypes.SELECT, transaction: tx, replacements: prevRepl },
        ) as any[];
        prevSummary = prevSummaryRaw[0] ?? {};
      }

      // ── Revenue chart (bucketed by granularity) ─────────────────
      const revenueChart = await this.postgresProvider.rawQuery(
        `SELECT
           date_trunc(:granularity, t.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta') AS bucket,
           COALESCE(SUM(t.total_price), 0)        AS total_revenue,
           COUNT(DISTINCT t.id)                   AS transaction_count
         FROM "transaction" t
         WHERE t.created_at >= :start
           AND t.created_at <= :end${trxWhere}
         GROUP BY bucket
         ORDER BY bucket ASC`,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      // ── Peak-hour distribution ───────────────────────────────────
      const peakHour = await this.postgresProvider.rawQuery(
        `SELECT
           EXTRACT(hour FROM t.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta')::INTEGER AS hour,
           COUNT(DISTINCT t.id)                     AS transaction_count
         FROM "transaction" t
         WHERE t.created_at >= :start
           AND t.created_at <= :end${trxWhere}
         GROUP BY hour
         ORDER BY hour ASC`,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      // ── Platform breakdown ───────────────────────────────────────
      const platform = await this.postgresProvider.rawQuery(
        `SELECT
           t.platform,
           COUNT(DISTINCT t.id)::INTEGER AS transaction_count,
           COALESCE(SUM(t.total_price), 0) AS total_revenue
         FROM "transaction" t
         WHERE t.created_at >= :start
           AND t.created_at <= :end${trxWhere}
         GROUP BY t.platform
         ORDER BY transaction_count DESC`,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      // ── Top products ─────────────────────────────────────────────
      const products = await this.postgresProvider.rawQuery(
        `SELECT
           pv.id          AS product_variant_id,
           p.name         AS product_name,
           pv.name        AS variant_name,
           COUNT(ti.id)::INTEGER AS items_sold
         FROM "transaction_item" ti
         JOIN "transaction"    t   ON t.id   = ti.transaction_id
         JOIN "account_user"   au  ON au.id  = ti.account_user_id
         JOIN "account"        acc ON acc.id = au.account_id
         JOIN "product_variant" pv ON pv.id  = acc.product_variant_id
         JOIN "product"         p  ON p.id   = pv.product_id
         WHERE t.created_at >= :start
           AND t.created_at <= :end${trxWhere}
         GROUP BY pv.id, p.name, pv.name
         ORDER BY items_sold DESC
         LIMIT 10`,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      // ── Capital Details ──────────────────────────────────────────
      let capitalDetailsQuery = '';
      if (params.product_variant_id) {
        capitalDetailsQuery = `
          SELECT 
            e.email,
            CONCAT(p.name, ' - ', pv.name) AS variant_name,
            acc.created_at AS date,
            acc.capital_price AS nominal,
            'Account Creation' AS type
          FROM "account" acc
          JOIN "email" e ON e.id = acc.email_id
          JOIN "product_variant" pv ON pv.id = acc.product_variant_id
          JOIN "product" p ON p.id = pv.product_id
          WHERE acc.product_variant_id = :product_variant_id 
            AND acc.created_at >= :start AND acc.created_at <= :end
            AND acc.capital_price > 0
          
          UNION ALL
          
          SELECT 
            e.email,
            CONCAT(p.name, ' - ', pv.name) AS variant_name,
            ac.created_at AS date,
            ac.amount AS nominal,
            'Additional Capital' AS type
          FROM "account_capital" ac
          JOIN "account" acc ON acc.id = ac.account_id
          JOIN "email" e ON e.id = acc.email_id
          JOIN "product_variant" pv ON pv.id = acc.product_variant_id
          JOIN "product" p ON p.id = pv.product_id
          WHERE acc.product_variant_id = :product_variant_id 
            AND ac.created_at >= :start AND ac.created_at <= :end
            AND ac.amount > 0
          
          ORDER BY date DESC
        `;
      }
      else {
        capitalDetailsQuery = `
          SELECT 
            e.email,
            CONCAT(p.name, ' - ', pv.name) AS variant_name,
            acc.created_at AS date,
            acc.capital_price AS nominal,
            'Account Creation' AS type
          FROM "account" acc
          JOIN "email" e ON e.id = acc.email_id
          JOIN "product_variant" pv ON pv.id = acc.product_variant_id
          JOIN "product" p ON p.id = pv.product_id
          WHERE acc.created_at >= :start AND acc.created_at <= :end
            AND acc.capital_price > 0
          
          UNION ALL
          
          SELECT 
            e.email,
            CONCAT(p.name, ' - ', pv.name) AS variant_name,
            ac.created_at AS date,
            ac.amount AS nominal,
            'Additional Capital' AS type
          FROM "account_capital" ac
          JOIN "account" acc ON acc.id = ac.account_id
          JOIN "email" e ON e.id = acc.email_id
          JOIN "product_variant" pv ON pv.id = acc.product_variant_id
          JOIN "product" p ON p.id = pv.product_id
          WHERE ac.created_at >= :start AND ac.created_at <= :end
            AND ac.amount > 0
            
          ORDER BY date DESC
        `;
      }

      const capitalDetails = await this.postgresProvider.rawQuery(
        capitalDetailsQuery,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      // ── Revenue Details ──────────────────────────────────────────
      const revenueDetailsQuery = `
        SELECT 
          t.id,
          t.created_at AS date,
          COALESCE(MAX(e.email), MAX(v.buyer_email), '-') AS email,
          COALESCE(MAX(CONCAT(p.name, ' - ', pv.name)), MAX(CONCAT(vp.name, ' - ', vpv.name)), MAX(ti.name), '-') AS variant_name,
          t.customer,
          t.platform,
          t.total_price AS nominal
        FROM "transaction" t
        LEFT JOIN "transaction_item" ti ON ti.transaction_id = t.id
        LEFT JOIN "account_user" au ON au.id = ti.account_user_id
        LEFT JOIN "account" acc ON acc.id = au.account_id
        LEFT JOIN "email" e ON e.id = acc.email_id
        LEFT JOIN "product_variant" pv ON pv.id = acc.product_variant_id
        LEFT JOIN "product" p ON p.id = pv.product_id
        LEFT JOIN "voucher" v ON (v.transaction_id = t.id OR v.payment_id = t.id)
        LEFT JOIN "product_variant" vpv ON vpv.id = v.product_variant_id
        LEFT JOIN "product" vp ON vp.id = vpv.product_id
        WHERE t.created_at >= :start AND t.created_at <= :end ${trxWhere}
        GROUP BY t.id, t.created_at, t.customer, t.platform, t.total_price
        ORDER BY t.created_at DESC
      `;

      const revenueDetails = await this.postgresProvider.rawQuery(
        revenueDetailsQuery,
        { type: QueryTypes.SELECT, transaction: tx, replacements: repl },
      ) as any[];

      await tx.commit();

      // ── Format label for X-axis based on granularity ─────────────
      const fmtBucket = (raw: string) => {
        const d = new Date(raw);
        // raw is already truncated in WIB using AT TIME ZONE 'Asia/Jakarta'
        // Which means Postgres returns the timestamp without timezone at the WIB local time.
        // E.g., '2026-05-22 00:00:00'. When passed to new Date(raw), JS interprets it in UTC since we use `toISOString` later, or local.
        // It's safest to treat `d` as UTC because of Postgres driver behavior with "timestamp without time zone".
        if (granularity === 'hour')
          return `${String(d.getUTCHours()).padStart(2, '0')}:00`;
        if (granularity === 'month')
          return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        // day: YYYY-MM-DD
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      };

      const calcPercentage = (current: number, prev: number) => {
        if (prev === 0 && current === 0)
          return 0;
        if (prev === 0)
          return 100;
        return ((current - prev) / Math.abs(prev)) * 100;
      };

      const curRevenue = Number(summary.total_revenue ?? 0);
      const prevRevenue = Number(prevSummary.total_revenue ?? 0);
      const curProfit = Number(summary.gross_profit ?? 0);
      const prevProfit = Number(prevSummary.gross_profit ?? 0);
      const curTrx = Number(summary.transaction_count ?? 0);
      const prevTrx = Number(prevSummary.transaction_count ?? 0);

      return {
        summary: {
          total_revenue: curRevenue,
          revenue_percentage: calcPercentage(curRevenue, prevRevenue),
          total_capital_price: Number(summary.total_capital_price ?? 0),
          gross_profit: curProfit,
          profit_percentage: calcPercentage(curProfit, prevProfit),
          transaction_count: curTrx,
          transaction_percentage: calcPercentage(curTrx, prevTrx),
        },
        charts: {
          revenue: revenueChart.map(r => ({
            bucket: fmtBucket(r.bucket),
            total_revenue: Number(r.total_revenue),
            transaction_count: Number(r.transaction_count),
          })),
          peakHour: peakHour.map(p => ({
            hour: Number(p.hour),
            transaction_count: Number(p.transaction_count),
          })),
          platform: platform.map(p => ({
            platform: p.platform as string,
            transaction_count: Number(p.transaction_count),
            total_revenue: Number(p.total_revenue),
          })),
          products: products.map(p => ({
            product_variant_id: String(p.product_variant_id),
            product_name: p.product_name as string,
            variant_name: p.variant_name as string,
            items_sold: Number(p.items_sold),
          })),
          capital_details: capitalDetails.map(c => ({
            email: c.email as string,
            variant_name: c.variant_name as string,
            date: new Date(c.date).toISOString(),
            nominal: Number(c.nominal),
            type: c.type as string,
          })),
          revenue_details: revenueDetails.map(r => ({
            id: r.id as string,
            date: new Date(r.date).toISOString(),
            email: r.email as string,
            variant_name: r.variant_name as string,
            customer: r.customer as string,
            platform: r.platform as string,
            nominal: Number(r.nominal),
          })),
        },
        meta: {
          filter: params.filter ?? 'today',
          granularity,
          start: start.toISOString(),
          end: end.toISOString(),
        },
      };
    }
    catch (error) {
      await tx.rollback();
      throw error;
    }
  }
}
