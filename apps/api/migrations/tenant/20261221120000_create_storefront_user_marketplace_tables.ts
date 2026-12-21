import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';
import { STOREFRONT_DDL_STATEMENTS } from '../../src/modules/storefront/storefront-schema.sql';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(STOREFRONT_DDL_STATEMENTS(schema));
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_storefront_order";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_customer_account";
    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "payment_method",
      DROP COLUMN IF EXISTS "storefront_order_id",
      DROP COLUMN IF EXISTS "customer_account_id";

    DROP TABLE IF EXISTS "${schema}"."product_review";
    DROP TABLE IF EXISTS "${schema}"."storefront_order";
    DROP TABLE IF EXISTS "${schema}"."cart_item";
    DROP TABLE IF EXISTS "${schema}"."wallet_topup";
    DROP TABLE IF EXISTS "${schema}"."wallet_ledger";
    DROP TABLE IF EXISTS "${schema}"."customer_account";
  `);
};
