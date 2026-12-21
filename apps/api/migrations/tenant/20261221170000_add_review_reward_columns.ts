import { QueryInterface } from 'sequelize';
import { STOREFRONT_DDL_STATEMENTS } from '../../src/modules/storefront/storefront-schema.sql';

export async function up(
  queryInterface: QueryInterface,
  schema: string = 'public',
): Promise<void> {
  await queryInterface.sequelize.query(STOREFRONT_DDL_STATEMENTS(schema));
}

export async function down(
  queryInterface: QueryInterface,
  schema: string = 'public',
): Promise<void> {
  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."product_review"
      DROP COLUMN IF EXISTS "reward_amount",
      DROP COLUMN IF EXISTS "reward_granted_at";
  `);
}
