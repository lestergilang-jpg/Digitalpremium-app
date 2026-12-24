import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';
import { TRAFFIC_DDL_STATEMENTS } from '../../src/modules/traffic/traffic-schema.sql';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(TRAFFIC_DDL_STATEMENTS(schema));
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    DROP TABLE IF EXISTS "${schema}"."traffic_event";
    DROP TABLE IF EXISTS "${schema}"."traffic_session";

    ALTER TABLE "${schema}"."transaction"
      DROP COLUMN IF EXISTS "traffic_attributed",
      DROP COLUMN IF EXISTS "traffic_session_id";

    ALTER TABLE "${schema}"."storefront_order"
      DROP COLUMN IF EXISTS "traffic_attributed",
      DROP COLUMN IF EXISTS "traffic_session_id";
  `);
};
