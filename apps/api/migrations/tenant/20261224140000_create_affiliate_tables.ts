import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';
import { AFFILIATE_DDL_STATEMENTS } from '../../src/modules/storefront/affiliate-schema.sql';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(AFFILIATE_DDL_STATEMENTS(schema));
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    DROP TABLE IF EXISTS "${schema}"."affiliate_commission";

    ALTER TABLE "${schema}"."transaction"
      DROP COLUMN IF EXISTS "visitor_id",
      DROP COLUMN IF EXISTS "referral_code";

    ALTER TABLE "${schema}"."storefront_order"
      DROP COLUMN IF EXISTS "visitor_id",
      DROP COLUMN IF EXISTS "referral_code";

    ALTER TABLE "${schema}"."customer_account"
      DROP COLUMN IF EXISTS "referral_code_customized",
      DROP COLUMN IF EXISTS "referred_at",
      DROP COLUMN IF EXISTS "referred_by_customer_id",
      DROP COLUMN IF EXISTS "referral_code";
  `);
};
