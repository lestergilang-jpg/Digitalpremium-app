import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."promo_code"
      ADD COLUMN IF NOT EXISTS "is_balance_mode" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "initial_balance" DECIMAL(10, 2) NULL,
      ADD COLUMN IF NOT EXISTS "remaining_balance" DECIMAL(10, 2) NULL,
      ADD COLUMN IF NOT EXISTS "source_voucher_id" VARCHAR(255) NULL;
  `);

  await queryInterface.sequelize.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS "idx_promo_code_source_voucher_id_unique"
      ON "${schema}"."promo_code" ("source_voucher_id")
      WHERE "source_voucher_id" IS NOT NULL;
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."refund_record" (
      "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      "voucher_id" VARCHAR(255) NOT NULL UNIQUE,
      "method" VARCHAR(20) NOT NULL,
      "status" VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
      "refund_amount" INTEGER NOT NULL DEFAULT 0,
      "promo_code_id" UUID NULL REFERENCES "${schema}"."promo_code"("id") ON UPDATE CASCADE ON DELETE SET NULL,
      "note" TEXT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE TABLE IF NOT EXISTS "${schema}"."promo_balance_usage" (
      "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      "promo_code_id" UUID NOT NULL REFERENCES "${schema}"."promo_code"("id") ON UPDATE CASCADE ON DELETE CASCADE,
      "voucher_id" VARCHAR(255) NOT NULL,
      "transaction_id" VARCHAR(255) NOT NULL,
      "amount_used" DECIMAL(10, 2) NOT NULL DEFAULT 0,
      "status" VARCHAR(20) NOT NULL DEFAULT 'RESERVED',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );
  `);

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_promo_balance_usage_promo_code_id"
      ON "${schema}"."promo_balance_usage" ("promo_code_id");
    CREATE INDEX IF NOT EXISTS "idx_promo_balance_usage_voucher_id"
      ON "${schema}"."promo_balance_usage" ("voucher_id");
    CREATE INDEX IF NOT EXISTS "idx_promo_balance_usage_status"
      ON "${schema}"."promo_balance_usage" ("status");
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    DROP TABLE IF EXISTS "${schema}"."promo_balance_usage";
    DROP TABLE IF EXISTS "${schema}"."refund_record";
    DROP INDEX IF EXISTS "${schema}"."idx_promo_code_source_voucher_id_unique";
    ALTER TABLE "${schema}"."promo_code"
      DROP COLUMN IF EXISTS "source_voucher_id",
      DROP COLUMN IF EXISTS "remaining_balance",
      DROP COLUMN IF EXISTS "initial_balance",
      DROP COLUMN IF EXISTS "is_balance_mode";
  `);
};
