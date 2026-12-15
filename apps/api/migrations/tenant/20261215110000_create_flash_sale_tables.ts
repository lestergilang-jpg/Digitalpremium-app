import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."flash_sale" (
      "id" BIGSERIAL PRIMARY KEY,
      "title" VARCHAR(150) NOT NULL,
      "description" TEXT NULL,
      "start_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "end_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "allow_promo" BOOLEAN NOT NULL DEFAULT false,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."flash_sale_item" (
      "id" BIGSERIAL PRIMARY KEY,
      "flash_sale_id" BIGINT NOT NULL
        REFERENCES "${schema}"."flash_sale"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "item_type" VARCHAR(20) NOT NULL,
      "product_variant_id" BIGINT NULL
        REFERENCES "${schema}"."product_variant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "product_bundle_id" BIGINT NULL
        REFERENCES "${schema}"."product_bundle"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "discount_type" VARCHAR(20) NOT NULL DEFAULT 'FIXED_PRICE',
      "discount_value" INTEGER NOT NULL DEFAULT 0,
      "flash_price" INTEGER NOT NULL DEFAULT 0,
      "quota" INTEGER NOT NULL DEFAULT 0,
      "sold_count" INTEGER NOT NULL DEFAULT 0,
      "sort_order" INTEGER NOT NULL DEFAULT 0
    );
  `);

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."voucher"
      ADD COLUMN IF NOT EXISTS "flash_sale_item_id" BIGINT NULL
        REFERENCES "${schema}"."flash_sale_item"("id") ON UPDATE CASCADE ON DELETE SET NULL;
  `);

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."bundle_order"
      ADD COLUMN IF NOT EXISTS "flash_sale_item_id" BIGINT NULL
        REFERENCES "${schema}"."flash_sale_item"("id") ON UPDATE CASCADE ON DELETE SET NULL;
  `);

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_flash_sale_active_window"
      ON "${schema}"."flash_sale" ("is_active", "start_at", "end_at");
    CREATE INDEX IF NOT EXISTS "idx_flash_sale_item_sale_id"
      ON "${schema}"."flash_sale_item" ("flash_sale_id");
    CREATE INDEX IF NOT EXISTS "idx_flash_sale_item_variant_id"
      ON "${schema}"."flash_sale_item" ("product_variant_id")
      WHERE "product_variant_id" IS NOT NULL;
    CREATE INDEX IF NOT EXISTS "idx_flash_sale_item_bundle_id"
      ON "${schema}"."flash_sale_item" ("product_bundle_id")
      WHERE "product_bundle_id" IS NOT NULL;
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."bundle_order"
      DROP COLUMN IF EXISTS "flash_sale_item_id";
    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "flash_sale_item_id";
    DROP TABLE IF EXISTS "${schema}"."flash_sale_item";
    DROP TABLE IF EXISTS "${schema}"."flash_sale";
  `);
};
