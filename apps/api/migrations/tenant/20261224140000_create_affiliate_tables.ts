import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';
import { QueryTypes } from 'sequelize';
import { AFFILIATE_DDL_STATEMENTS } from '../../src/modules/storefront/affiliate-schema.sql';
import { STOREFRONT_DDL_STATEMENTS } from '../../src/modules/storefront/storefront-schema.sql';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  const rows = (await queryInterface.sequelize.query(
    `
      SELECT
        to_regclass(:vTbl) IS NOT NULL AS has_voucher,
        to_regclass(:tTbl) IS NOT NULL AS has_transaction
    `,
    {
      replacements: {
        vTbl: `"${schema}"."voucher"`,
        tTbl: `"${schema}"."transaction"`,
      },
      type: QueryTypes.SELECT,
    },
  )) as unknown as Array<{ has_voucher: boolean; has_transaction: boolean }>;

  if (!rows?.[0]?.has_voucher || !rows?.[0]?.has_transaction) {
    return;
  }

  await queryInterface.sequelize.query(STOREFRONT_DDL_STATEMENTS(schema));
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
