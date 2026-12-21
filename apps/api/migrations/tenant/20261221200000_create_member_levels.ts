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
    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "member_discount_amount",
      DROP COLUMN IF EXISTS "member_level_name",
      DROP COLUMN IF EXISTS "member_level_id";

    ALTER TABLE "${schema}"."storefront_order"
      DROP COLUMN IF EXISTS "member_discount_amount",
      DROP COLUMN IF EXISTS "member_level_name",
      DROP COLUMN IF EXISTS "member_level_id";

    ALTER TABLE "${schema}"."customer_account"
      DROP COLUMN IF EXISTS "level_last_evaluated_order_at",
      DROP COLUMN IF EXISTS "level_penalty_orders",
      DROP COLUMN IF EXISTS "manual_level_exempt_downgrade",
      DROP COLUMN IF EXISTS "manual_member_level_id";

    DROP TABLE IF EXISTS "${schema}"."member_level";
  `);
};
