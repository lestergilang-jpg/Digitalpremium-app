import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."product_bundle" (
      "id" BIGSERIAL PRIMARY KEY,
      "name" VARCHAR(150) NOT NULL,
      "slug" VARCHAR(160) NOT NULL UNIQUE,
      "description" TEXT NULL,
      "bundle_price" INTEGER NOT NULL DEFAULT 0,
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "allow_promo" BOOLEAN NOT NULL DEFAULT false,
      "badge_text" VARCHAR(50) NULL,
      "sort_order" INTEGER NOT NULL DEFAULT 0,
      "start_date" TIMESTAMP WITH TIME ZONE NULL,
      "end_date" TIMESTAMP WITH TIME ZONE NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."product_bundle_item" (
      "id" BIGSERIAL PRIMARY KEY,
      "bundle_id" BIGINT NOT NULL REFERENCES "${schema}"."product_bundle"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "product_variant_id" BIGINT NOT NULL REFERENCES "${schema}"."product_variant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "quantity" INTEGER NOT NULL DEFAULT 1,
      "sort_order" INTEGER NOT NULL DEFAULT 0
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."bundle_order" (
      "id" VARCHAR(64) PRIMARY KEY,
      "bundle_id" BIGINT NOT NULL REFERENCES "${schema}"."product_bundle"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
      "transaction_id" VARCHAR(255) NOT NULL,
      "payment_id" VARCHAR(255) NOT NULL,
      "buyer_name" VARCHAR(255) NOT NULL,
      "buyer_email" VARCHAR(255) NOT NULL,
      "buyer_whatsapp" VARCHAR(255) NOT NULL,
      "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      "payment_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      "promo_code_id" UUID NULL,
      "discount_amount" DECIMAL(10, 2) NULL DEFAULT 0,
      "expired_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."voucher"
      ADD COLUMN IF NOT EXISTS "bundle_order_id" VARCHAR(64) NULL
        REFERENCES "${schema}"."bundle_order"("id") ON UPDATE CASCADE ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS "allocated_price" INTEGER NULL;
  `);

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_product_bundle_sort_order"
      ON "${schema}"."product_bundle" ("sort_order", "name");
    CREATE INDEX IF NOT EXISTS "idx_product_bundle_item_bundle_id"
      ON "${schema}"."product_bundle_item" ("bundle_id");
    CREATE INDEX IF NOT EXISTS "idx_bundle_order_payment_id"
      ON "${schema}"."bundle_order" ("payment_id");
    CREATE INDEX IF NOT EXISTS "idx_voucher_bundle_order_id"
      ON "${schema}"."voucher" ("bundle_order_id");
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."voucher"
      DROP COLUMN IF EXISTS "allocated_price",
      DROP COLUMN IF EXISTS "bundle_order_id";
    DROP TABLE IF EXISTS "${schema}"."bundle_order";
    DROP TABLE IF EXISTS "${schema}"."product_bundle_item";
    DROP TABLE IF EXISTS "${schema}"."product_bundle";
  `);
};
