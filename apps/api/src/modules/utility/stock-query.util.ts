import { QueryTypes, Transaction } from 'sequelize';
import { PostgresProvider } from 'src/database/postgres.provider';

/**
 * Menghitung stok slot akun tersedia per product_variant_id dalam 1 query agregat SQL.
 * Menggantikan loop N+1 (variant -> account -> account_profile -> COUNT account_user).
 */
export async function queryVariantStockMap(
  postgresProvider: PostgresProvider,
  transaction: Transaction,
  variantIds?: string[],
): Promise<Map<string, number>> {
  const stockMap = new Map<string, number>();

  let normalizedIds: string[] | undefined;
  if (variantIds !== undefined) {
    normalizedIds = Array.from(new Set(variantIds.map(String).filter(Boolean)));
    if (normalizedIds.length === 0) {
      return stockMap;
    }
    for (const id of normalizedIds) {
      stockMap.set(id, 0);
    }
  }

  const filterClause = normalizedIds
    ? 'AND a.product_variant_id IN (:variantIds)'
    : '';

  const stockJoinSql = normalizedIds
    ? `LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS active_users
         FROM account_user au
         WHERE au.account_profile_id = ap.id
           AND au.status = 'active'
       ) au_cnt ON TRUE`
    : `LEFT JOIN (
         SELECT account_profile_id, COUNT(*)::int AS active_users
         FROM account_user
         WHERE status = 'active'
         GROUP BY account_profile_id
       ) au_cnt
         ON au_cnt.account_profile_id = ap.id`;

  const rows = (await postgresProvider.rawQuery(
    `SELECT
       a.product_variant_id::text AS product_variant_id,
       COALESCE(
         SUM(GREATEST(0, ap.max_user - COALESCE(au_cnt.active_users, 0))),
         0
       )::int AS stock
     FROM account a
     INNER JOIN account_profile ap
       ON ap.account_id = a.id
      AND ap.allow_generate = true
     ${stockJoinSql}
     WHERE a.status NOT IN ('disable', 'banned')
       AND a.subscription_expiry > NOW()
       AND a.freeze_until IS NULL
       ${filterClause}
     GROUP BY a.product_variant_id`,
    {
      replacements: normalizedIds ? { variantIds: normalizedIds } : undefined,
      type: QueryTypes.SELECT,
      transaction,
    },
  )) as Array<{ product_variant_id: string; stock: number }>;

  for (const row of rows) {
    stockMap.set(String(row.product_variant_id), Number(row.stock || 0));
  }

  return stockMap;
}

/**
 * Menghitung stok slot non-Owner (Slot 2-5) yang tersedia khusus untuk mode Perpanjang & Transfer Profil.
 * Slot 1 (Owner) dikecualikan karena profil bawaan Slot 1 tidak bisa dihapus di akun tujuan Netflix.
 */
export async function queryVariantRenewalStockMap(
  postgresProvider: PostgresProvider,
  transaction: Transaction,
  variantIds?: string[],
  excludeAccountId?: string | null,
): Promise<Map<string, number>> {
  const stockMap = new Map<string, number>();

  let normalizedIds: string[] | undefined;
  if (variantIds !== undefined) {
    normalizedIds = Array.from(new Set(variantIds.map(String).filter(Boolean)));
    if (normalizedIds.length === 0) {
      return stockMap;
    }
    for (const id of normalizedIds) {
      stockMap.set(id, 0);
    }
  }

  const filterClause = normalizedIds
    ? 'AND a.product_variant_id IN (:variantIds)'
    : '';
  const excludeAccountClause = excludeAccountId
    ? 'AND a.id <> :excludeAccountId'
    : '';

  const rows = (await postgresProvider.rawQuery(
    `SELECT
       a.product_variant_id::text AS product_variant_id,
       COALESCE(
         SUM(GREATEST(0, ap.max_user - COALESCE(au_cnt.active_users, 0))),
         0
       )::int AS stock
     FROM account a
     INNER JOIN account_profile ap
       ON ap.account_id = a.id
      AND ap.allow_generate = true
      AND COALESCE(ap.is_owner, FALSE) = FALSE
      AND (ap.slot_index IS NULL OR ap.slot_index >= 1)
      AND ap.id > (
        SELECT MIN(ap2.id)
        FROM account_profile ap2
        WHERE ap2.account_id = a.id
      )
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS active_users
       FROM account_user au
       WHERE au.account_profile_id = ap.id
         AND au.status = 'active'
     ) au_cnt ON TRUE
     WHERE a.status NOT IN ('disable', 'banned')
       AND a.subscription_expiry > NOW()
       AND a.freeze_until IS NULL
       ${filterClause}
       ${excludeAccountClause}
     GROUP BY a.product_variant_id`,
    {
      replacements: {
        ...(normalizedIds ? { variantIds: normalizedIds } : {}),
        ...(excludeAccountId ? { excludeAccountId: String(excludeAccountId) } : {}),
      },
      type: QueryTypes.SELECT,
      transaction,
    },
  )) as Array<{ product_variant_id: string; stock: number }>;

  for (const row of rows) {
    stockMap.set(String(row.product_variant_id), Number(row.stock || 0));
  }

  return stockMap;
}
