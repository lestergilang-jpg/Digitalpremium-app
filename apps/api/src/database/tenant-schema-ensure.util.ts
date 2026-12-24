import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import { PostgresProvider } from './postgres.provider';

const ensuredScopes = new Set<string>();
const tenantQueues = new Map<string, Promise<void>>();

/**
 * Serializes DDL execution per tenant schema across all NestJS services
 * in this Node process so parallel requests never deadlock in PostgreSQL.
 */
export function runSerializedForTenant(
  tenantId: string,
  task: () => Promise<void>,
): Promise<void> {
  const prev = tenantQueues.get(tenantId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  tenantQueues.set(tenantId, next);
  return next.finally(() => {
    if (tenantQueues.get(tenantId) === next) {
      tenantQueues.delete(tenantId);
    }
  });
}

/**
 * Ensures idempotent schema DDL runs once per (scope, tenantId) with a
 * PostgreSQL advisory lock, and only caches completion after commit so a
 * rolled-back transaction never poisons the in-memory cache.
 */
export async function ensureTenantDdlOnce(params: {
  postgresProvider: PostgresProvider;
  tenantId: string;
  scope: string;
  ddlSql: string;
  tx?: SequelizeTransaction;
}): Promise<void> {
  const { postgresProvider, tenantId, scope, ddlSql, tx } = params;
  const cacheKey = `${scope}:${tenantId}`;
  if (ensuredScopes.has(cacheKey)) return;

  await runSerializedForTenant(tenantId, async () => {
    if (ensuredScopes.has(cacheKey)) return;

    if (tx) {
      await postgresProvider.rawQuery(
        `SELECT pg_advisory_xact_lock(hashtext(:lockKey))`,
        {
          replacements: { lockKey: `ddl:${tenantId}` },
          transaction: tx,
        },
      );
      await postgresProvider.rawQuery(ddlSql, { transaction: tx });
      if (typeof (tx as { afterCommit?: unknown }).afterCommit === 'function') {
        tx.afterCommit(() => {
          ensuredScopes.add(cacheKey);
        });
      } else {
        ensuredScopes.add(cacheKey);
      }
      return;
    }

    const ddlTx = await postgresProvider.transaction();
    try {
      await postgresProvider.rawQuery(
        `SELECT pg_advisory_xact_lock(hashtext(:lockKey))`,
        {
          replacements: { lockKey: `ddl:${tenantId}` },
          transaction: ddlTx,
        },
      );
      await postgresProvider.rawQuery(ddlSql, { transaction: ddlTx });
      await ddlTx.commit();
      ensuredScopes.add(cacheKey);
    } catch (error) {
      await ddlTx.rollback();
      throw error;
    }
  });
}

/**
 * Lists all active tenant schemas that contain the core `voucher` table.
 */
export async function listActiveTenantSchemas(
  postgresProvider: PostgresProvider,
): Promise<string[]> {
  const tx = await postgresProvider.transaction();
  try {
    await postgresProvider.setSchema('master', tx);
    const regRows = (await postgresProvider.rawQuery(
      `SELECT to_regclass('master.tenant') IS NOT NULL AS has_tenant`,
      { type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as Array<{ has_tenant: boolean }>;

    const candidateSchemas: string[] = [];
    if (regRows?.[0]?.has_tenant) {
      const rows = (await postgresProvider.rawQuery(
        `SELECT id FROM master.tenant`,
        { type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as Array<{ id: string }>;
      for (const row of rows || []) {
        const schema = String(row.id || '').trim();
        if (schema && /^[a-z0-9_]+$/i.test(schema)) {
          candidateSchemas.push(schema);
        }
      }
    }

    const voucherTableRows = (await postgresProvider.rawQuery(
      `
        SELECT table_schema
        FROM information_schema.tables
        WHERE table_name = 'voucher'
          AND table_schema NOT IN ('pg_catalog', 'information_schema')
      `,
      { type: QueryTypes.SELECT, transaction: tx },
    )) as unknown as Array<{ table_schema: string }>;
    for (const row of voucherTableRows || []) {
      const schema = String(row.table_schema || '').trim();
      if (schema && /^[a-z0-9_]+$/i.test(schema)) {
        candidateSchemas.push(schema);
      }
    }

    const activeSchemas: string[] = [];
    for (const schema of Array.from(new Set(candidateSchemas))) {
      const hasVoucher = (await postgresProvider.rawQuery(
        `SELECT to_regclass(:vTable) IS NOT NULL AS ok`,
        {
          replacements: { vTable: `"${schema}"."voucher"` },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as Array<{ ok: boolean }>;
      if (hasVoucher?.[0]?.ok) {
        activeSchemas.push(schema);
      }
    }

    await tx.commit();
    return activeSchemas;
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

export function _resetTenantDdlCacheForTest(): void {
  ensuredScopes.clear();
  tenantQueues.clear();
}
