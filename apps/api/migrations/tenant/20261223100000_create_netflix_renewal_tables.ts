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
    DROP TABLE IF EXISTS "${schema}"."netflix_renewal_job";

    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "renewal_source_profile_id",
      DROP COLUMN IF EXISTS "renewal_source_account_id",
      DROP COLUMN IF EXISTS "renewal_source_voucher_id",
      DROP COLUMN IF EXISTS "renewal_mode";

    ALTER TABLE "${schema}"."account_profile"
      DROP COLUMN IF EXISTS "is_owner",
      DROP COLUMN IF EXISTS "slot_index",
      DROP COLUMN IF EXISTS "netflix_profile_guid";
  `);
};
