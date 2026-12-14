import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."product_category" (
      "id" BIGSERIAL PRIMARY KEY,
      "name" VARCHAR(100) NOT NULL,
      "slug" VARCHAR(120) NOT NULL UNIQUE,
      "sort_order" INTEGER NOT NULL DEFAULT 0,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."product_category_map" (
      "product_id" BIGINT NOT NULL REFERENCES "${schema}"."product"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "category_id" BIGINT NOT NULL REFERENCES "${schema}"."product_category"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      PRIMARY KEY ("product_id", "category_id")
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_product_category_sort_order"
      ON "${schema}"."product_category" ("sort_order", "name");
    CREATE INDEX IF NOT EXISTS "idx_product_category_map_category_id"
      ON "${schema}"."product_category_map" ("category_id");
    CREATE INDEX IF NOT EXISTS "idx_product_category_map_product_id"
      ON "${schema}"."product_category_map" ("product_id");
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    DROP TABLE IF EXISTS "${schema}"."product_category_map";
    DROP TABLE IF EXISTS "${schema}"."product_category";
  `);
};
