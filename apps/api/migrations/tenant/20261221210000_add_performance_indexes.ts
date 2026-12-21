import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_voucher_pending_created"
      ON "${schema}"."voucher" ("created_at")
      WHERE "payment_status" = 'PENDING';

    CREATE INDEX IF NOT EXISTS "idx_voucher_status_expired_at"
      ON "${schema}"."voucher" ("expired_at")
      WHERE "status" IN ('UNUSED', 'PENDING');

    CREATE INDEX IF NOT EXISTS "idx_voucher_unclaimed_paid_email_lower"
      ON "${schema}"."voucher" (LOWER("buyer_email"))
      WHERE "customer_account_id" IS NULL AND "payment_status" = 'PAID' AND "buyer_email" IS NOT NULL;

    CREATE INDEX IF NOT EXISTS "idx_voucher_unclaimed_paid_wa"
      ON "${schema}"."voucher" ("buyer_whatsapp")
      WHERE "customer_account_id" IS NULL AND "payment_status" = 'PAID' AND "buyer_whatsapp" IS NOT NULL;

    CREATE INDEX IF NOT EXISTS "idx_voucher_payment_id"
      ON "${schema}"."voucher" ("payment_id")
      WHERE "payment_id" IS NOT NULL;

    CREATE INDEX IF NOT EXISTS "idx_bundle_order_pending_created"
      ON "${schema}"."bundle_order" ("created_at")
      WHERE "payment_status" = 'PENDING';

    CREATE INDEX IF NOT EXISTS "idx_bundle_order_status_expired_at"
      ON "${schema}"."bundle_order" ("expired_at")
      WHERE "status" IN ('UNUSED', 'PENDING');

    CREATE INDEX IF NOT EXISTS "idx_storefront_order_pending_created"
      ON "${schema}"."storefront_order" ("created_at")
      WHERE "payment_status" = 'PENDING';

    CREATE INDEX IF NOT EXISTS "idx_${schema}_point_lot_active_expires"
      ON "${schema}"."point_lot" ("expires_at")
      WHERE "status" = 'ACTIVE' AND "amount_remaining" > 0 AND "expires_at" IS NOT NULL;

    CREATE INDEX IF NOT EXISTS "idx_account_user_active_profile"
      ON "${schema}"."account_user" ("account_profile_id")
      WHERE "status" = 'active';

    CREATE INDEX IF NOT EXISTS "idx_account_profile_allow_gen_account"
      ON "${schema}"."account_profile" ("account_id")
      WHERE "allow_generate" = TRUE;

    CREATE INDEX IF NOT EXISTS "idx_account_variant_active_sub"
      ON "${schema}"."account" ("product_variant_id", "subscription_expiry")
      WHERE "freeze_until" IS NULL AND "status" NOT IN ('disable', 'banned');

    CREATE INDEX IF NOT EXISTS "idx_account_capital_account_id"
      ON "${schema}"."account_capital" ("account_id");
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    DROP INDEX IF EXISTS "${schema}"."idx_account_capital_account_id";
    DROP INDEX IF EXISTS "${schema}"."idx_account_variant_active_sub";
    DROP INDEX IF EXISTS "${schema}"."idx_account_profile_allow_gen_account";
    DROP INDEX IF EXISTS "${schema}"."idx_account_user_active_profile";
    DROP INDEX IF EXISTS "${schema}"."idx_${schema}_point_lot_active_expires";
    DROP INDEX IF EXISTS "${schema}"."idx_storefront_order_pending_created";
    DROP INDEX IF EXISTS "${schema}"."idx_bundle_order_status_expired_at";
    DROP INDEX IF EXISTS "${schema}"."idx_bundle_order_pending_created";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_payment_id";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_unclaimed_paid_wa";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_unclaimed_paid_email_lower";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_status_expired_at";
    DROP INDEX IF EXISTS "${schema}"."idx_voucher_pending_created";
  `);
};
