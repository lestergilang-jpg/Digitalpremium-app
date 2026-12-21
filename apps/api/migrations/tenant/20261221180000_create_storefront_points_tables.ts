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
    DROP TABLE IF EXISTS "${schema}"."point_ledger";
    DROP TABLE IF EXISTS "${schema}"."point_lot";

    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "points_hold_snapshot",
      DROP COLUMN IF EXISTS "points_used";

    ALTER TABLE "${schema}"."storefront_order"
      DROP COLUMN IF EXISTS "points_hold_snapshot",
      DROP COLUMN IF EXISTS "points_used";

    ALTER TABLE "${schema}"."product_review"
      DROP COLUMN IF EXISTS "reward_expires_at",
      DROP COLUMN IF EXISTS "reward_duration_choice";
  `);
};
