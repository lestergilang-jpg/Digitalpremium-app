import {
  _resetTenantDdlCacheForTest,
  ensureTenantDdlOnce,
} from './tenant-schema-ensure.util';

describe('tenant-schema-ensure.util', () => {
  beforeEach(() => {
    _resetTenantDdlCacheForTest();
  });

  it('serializes parallel standalone DDL calls and runs DDL only once after commit', async () => {
    let rawCalls = 0;
    let commits = 0;
    const postgresProvider: any = {
      transaction: jest.fn(async () => ({
        commit: jest.fn(async () => {
          commits += 1;
        }),
        rollback: jest.fn(async () => undefined),
      })),
      rawQuery: jest.fn(async (sql: string) => {
        if (!sql.includes('pg_advisory_xact_lock')) {
          rawCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
        }
        return [];
      }),
    };

    await Promise.all([
      ensureTenantDdlOnce({
        postgresProvider,
        tenantId: 'paytronik',
        scope: 'storefront',
        ddlSql: 'CREATE TABLE foo ();',
      }),
      ensureTenantDdlOnce({
        postgresProvider,
        tenantId: 'paytronik',
        scope: 'storefront',
        ddlSql: 'CREATE TABLE foo ();',
      }),
      ensureTenantDdlOnce({
        postgresProvider,
        tenantId: 'paytronik',
        scope: 'storefront',
        ddlSql: 'CREATE TABLE foo ();',
      }),
    ]);

    expect(rawCalls).toBe(1);
    expect(commits).toBe(1);
  });

  it('does not cache schema when caller transaction rolls back without firing afterCommit', async () => {
    const callbacks: Array<() => void> = [];
    let ddlRuns = 0;
    const postgresProvider: any = {
      rawQuery: jest.fn(async (sql: string) => {
        if (!sql.includes('pg_advisory_xact_lock')) {
          ddlRuns += 1;
        }
        return [];
      }),
    };

    const rolledBackTx: any = {
      afterCommit: (fn: () => void) => callbacks.push(fn),
    };
    await ensureTenantDdlOnce({
      postgresProvider,
      tenantId: 'paytronik',
      scope: 'affiliate',
      ddlSql: 'ALTER TABLE customer_account ADD COLUMN referral_code VARCHAR(32);',
      tx: rolledBackTx,
    });
    // Rollback simulated: do not invoke callbacks
    expect(ddlRuns).toBe(1);

    const committedCallbacks: Array<() => void> = [];
    const committedTx: any = {
      afterCommit: (fn: () => void) => committedCallbacks.push(fn),
    };
    await ensureTenantDdlOnce({
      postgresProvider,
      tenantId: 'paytronik',
      scope: 'affiliate',
      ddlSql: 'ALTER TABLE customer_account ADD COLUMN referral_code VARCHAR(32);',
      tx: committedTx,
    });
    expect(ddlRuns).toBe(2);

    for (const cb of committedCallbacks) cb();

    await ensureTenantDdlOnce({
      postgresProvider,
      tenantId: 'paytronik',
      scope: 'affiliate',
      ddlSql: 'ALTER TABLE customer_account ADD COLUMN referral_code VARCHAR(32);',
      tx: committedTx,
    });
    expect(ddlRuns).toBe(2);
  });
});
