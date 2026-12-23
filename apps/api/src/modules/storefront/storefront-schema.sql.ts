export const STOREFRONT_DDL_STATEMENTS = (schema: string) => `
  CREATE TABLE IF NOT EXISTS "${schema}"."customer_account" (
    "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "google_sub"      VARCHAR(128) NOT NULL UNIQUE,
    "email"           VARCHAR(255) NOT NULL,
    "full_name"       VARCHAR(255) NOT NULL DEFAULT '-',
    "avatar_url"      TEXT NULL,
    "whatsapp"        VARCHAR(32) NULL,
    "crm_customer_id" BIGINT NULL,
    "wallet_balance"  BIGINT NOT NULL DEFAULT 0 CHECK ("wallet_balance" >= 0),
    "status"          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "last_login_at"   TIMESTAMP WITH TIME ZONE NULL,
    "created_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE UNIQUE INDEX IF NOT EXISTS "idx_customer_account_email_lower"
    ON "${schema}"."customer_account" (LOWER("email"));
  CREATE INDEX IF NOT EXISTS "idx_customer_account_whatsapp"
    ON "${schema}"."customer_account" ("whatsapp")
    WHERE "whatsapp" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "${schema}"."wallet_ledger" (
    "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "type"                VARCHAR(30) NOT NULL,
    "direction"           VARCHAR(10) NOT NULL,
    "amount"              BIGINT NOT NULL CHECK ("amount" > 0),
    "balance_before"      BIGINT NOT NULL,
    "balance_after"       BIGINT NOT NULL CHECK ("balance_after" >= 0),
    "reference_type"      VARCHAR(40) NULL,
    "reference_id"        VARCHAR(128) NULL,
    "idempotency_key"     VARCHAR(160) NOT NULL UNIQUE,
    "description"         TEXT NULL,
    "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_wallet_ledger_customer_created"
    ON "${schema}"."wallet_ledger" ("customer_account_id", "created_at" DESC);

  CREATE TABLE IF NOT EXISTS "${schema}"."wallet_topup" (
    "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "payment_id"          VARCHAR(128) NOT NULL UNIQUE,
    "amount"              BIGINT NOT NULL CHECK ("amount" > 0),
    "status"              VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "payment_method"      VARCHAR(30) NOT NULL DEFAULT 'DOKU',
    "payment_url"         TEXT NULL,
    "qris_string"         TEXT NULL,
    "paid_at"             TIMESTAMP WITH TIME ZONE NULL,
    "expired_at"          TIMESTAMP WITH TIME ZONE NULL,
    "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_wallet_topup_customer_created"
    ON "${schema}"."wallet_topup" ("customer_account_id", "created_at" DESC);

  CREATE TABLE IF NOT EXISTS "${schema}"."cart_item" (
    "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "item_type"           VARCHAR(20) NOT NULL DEFAULT 'VARIANT',
    "product_variant_id"  BIGINT NULL,
    "product_bundle_id"   UUID NULL,
    "quantity"            INTEGER NOT NULL DEFAULT 1 CHECK ("quantity" >= 1 AND "quantity" <= 20),
    "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE UNIQUE INDEX IF NOT EXISTS "idx_cart_item_unique_per_customer"
    ON "${schema}"."cart_item" (
      "customer_account_id",
      "item_type",
      COALESCE("product_variant_id", -1),
      COALESCE("product_bundle_id", '00000000-0000-0000-0000-000000000000'::uuid)
    );

  CREATE TABLE IF NOT EXISTS "${schema}"."storefront_order" (
    "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "order_number"        VARCHAR(128) NOT NULL UNIQUE,
    "customer_account_id" UUID NULL REFERENCES "${schema}"."customer_account"("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "buyer_name"          VARCHAR(255) NOT NULL,
    "buyer_email"         VARCHAR(255) NOT NULL,
    "buyer_whatsapp"      VARCHAR(32) NOT NULL,
    "total_amount"        BIGINT NOT NULL DEFAULT 0,
    "wallet_amount_used"  BIGINT NOT NULL DEFAULT 0,
    "gateway_amount_due"  BIGINT NOT NULL DEFAULT 0,
    "payment_method"      VARCHAR(20) NOT NULL DEFAULT 'GATEWAY',
    "payment_status"      VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "payment_url"         TEXT NULL,
    "items_snapshot"      JSONB NOT NULL DEFAULT '[]'::jsonb,
    "paid_at"             TIMESTAMP WITH TIME ZONE NULL,
    "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_storefront_order_customer"
    ON "${schema}"."storefront_order" ("customer_account_id", "created_at" DESC);

  CREATE TABLE IF NOT EXISTS "${schema}"."product_review" (
    "id"                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "product_id"          BIGINT NOT NULL,
    "product_variant_id"  BIGINT NULL,
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "voucher_id"          VARCHAR(255) NOT NULL UNIQUE,
    "rating"              SMALLINT NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
    "comment"             TEXT NULL,
    "quick_tags"          JSONB NOT NULL DEFAULT '[]'::jsonb,
    "is_anonymous"        BOOLEAN NOT NULL DEFAULT FALSE,
    "is_hidden"           BOOLEAN NOT NULL DEFAULT FALSE,
    "admin_reply"         TEXT NULL,
    "replied_at"          TIMESTAMP WITH TIME ZONE NULL,
    "created_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_product_review_product_visible"
    ON "${schema}"."product_review" ("product_id", "is_hidden", "created_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_product_review_customer"
    ON "${schema}"."product_review" ("customer_account_id", "created_at" DESC);

  ALTER TABLE "${schema}"."product_review"
    ADD COLUMN IF NOT EXISTS "reward_amount" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "reward_granted_at" TIMESTAMP WITH TIME ZONE NULL,
    ADD COLUMN IF NOT EXISTS "reward_duration_choice" VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS "reward_expires_at" TIMESTAMP WITH TIME ZONE NULL;

  ALTER TABLE "${schema}"."customer_account"
    ADD COLUMN IF NOT EXISTS "whatsapp_locked" BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS "synced_via_email" BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE "${schema}"."storefront_order"
    ADD COLUMN IF NOT EXISTS "points_used" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "points_hold_snapshot" JSONB NOT NULL DEFAULT '[]'::jsonb;

  ALTER TABLE "${schema}"."voucher"
    ADD COLUMN IF NOT EXISTS "customer_account_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "storefront_order_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "payment_method" VARCHAR(20) NOT NULL DEFAULT 'GATEWAY',
    ADD COLUMN IF NOT EXISTS "points_used" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "points_hold_snapshot" JSONB NOT NULL DEFAULT '[]'::jsonb;

  CREATE TABLE IF NOT EXISTS "${schema}"."point_lot" (
    "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
    "source_type" VARCHAR(50) NOT NULL,
    "source_reference_id" VARCHAR(120) NULL,
    "multiplier_choice" VARCHAR(20) NOT NULL DEFAULT 'LIFETIME',
    "amount_initial" BIGINT NOT NULL CHECK ("amount_initial" > 0),
    "amount_remaining" BIGINT NOT NULL CHECK ("amount_remaining" >= 0),
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP WITH TIME ZONE NULL,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE UNIQUE INDEX IF NOT EXISTS "idx_${schema}_point_lot_source_unique"
    ON "${schema}"."point_lot" ("source_type", "source_reference_id")
    WHERE "source_reference_id" IS NOT NULL;

  CREATE INDEX IF NOT EXISTS "idx_${schema}_point_lot_fefo"
    ON "${schema}"."point_lot" ("customer_account_id", "status", "expires_at", "created_at");

  CREATE TABLE IF NOT EXISTS "${schema}"."point_ledger" (
    "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "customer_account_id" UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
    "point_lot_id" UUID NULL REFERENCES "${schema}"."point_lot"("id") ON DELETE SET NULL,
    "type" VARCHAR(40) NOT NULL,
    "direction" VARCHAR(10) NOT NULL CHECK ("direction" IN ('CREDIT', 'DEBIT')),
    "amount" BIGINT NOT NULL CHECK ("amount" > 0),
    "balance_before" BIGINT NOT NULL DEFAULT 0,
    "balance_after" BIGINT NOT NULL DEFAULT 0,
    "reference_type" VARCHAR(40) NULL,
    "reference_id" VARCHAR(120) NULL,
    "idempotency_key" VARCHAR(150) UNIQUE NULL,
    "description" TEXT NULL,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_${schema}_point_ledger_customer"
    ON "${schema}"."point_ledger" ("customer_account_id", "created_at" DESC);

  CREATE TABLE IF NOT EXISTS "${schema}"."member_level" (
    "id"                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "code"                   VARCHAR(40) NOT NULL UNIQUE,
    "name"                   VARCHAR(80) NOT NULL,
    "description"            TEXT NULL,
    "min_orders"             INTEGER NOT NULL DEFAULT 0,
    "max_orders"             INTEGER NULL,
    "discount_percent"       NUMERIC(5,2) NOT NULL DEFAULT 0,
    "max_discount_amount"    BIGINT NULL,
    "review_bonus_percent"   INTEGER NOT NULL DEFAULT 0,
    "allow_stack_promo"      BOOLEAN NOT NULL DEFAULT TRUE,
    "allow_stack_flash_sale" BOOLEAN NOT NULL DEFAULT FALSE,
    "badge_theme"            VARCHAR(30) NOT NULL DEFAULT 'slate',
    "custom_benefits"        JSONB NOT NULL DEFAULT '[]'::jsonb,
    "sort_order"             INTEGER NOT NULL DEFAULT 1,
    "is_active"              BOOLEAN NOT NULL DEFAULT TRUE,
    "created_at"             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  ALTER TABLE "${schema}"."customer_account"
    ADD COLUMN IF NOT EXISTS "manual_member_level_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "manual_level_exempt_downgrade" BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS "level_penalty_orders" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "level_last_evaluated_order_at" TIMESTAMP WITH TIME ZONE NULL;

  ALTER TABLE "${schema}"."storefront_order"
    ADD COLUMN IF NOT EXISTS "member_level_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "member_level_name" VARCHAR(80) NULL,
    ADD COLUMN IF NOT EXISTS "member_discount_amount" BIGINT NOT NULL DEFAULT 0;

  ALTER TABLE "${schema}"."voucher"
    ADD COLUMN IF NOT EXISTS "member_level_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "member_level_name" VARCHAR(80) NULL,
    ADD COLUMN IF NOT EXISTS "member_discount_amount" BIGINT NOT NULL DEFAULT 0;

  CREATE INDEX IF NOT EXISTS "idx_voucher_customer_account"
    ON "${schema}"."voucher" ("customer_account_id")
    WHERE "customer_account_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_buyer_whatsapp"
    ON "${schema}"."voucher" ("buyer_whatsapp")
    WHERE "buyer_whatsapp" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_storefront_order"
    ON "${schema}"."voucher" ("storefront_order_id")
    WHERE "storefront_order_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_pending_created"
    ON "${schema}"."voucher" ("created_at")
    WHERE "payment_status" = 'PENDING';
  CREATE INDEX IF NOT EXISTS "idx_voucher_unclaimed_paid_email_lower"
    ON "${schema}"."voucher" (LOWER("buyer_email"))
    WHERE "customer_account_id" IS NULL AND "payment_status" = 'PAID' AND "buyer_email" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_unclaimed_paid_wa"
    ON "${schema}"."voucher" ("buyer_whatsapp")
    WHERE "customer_account_id" IS NULL AND "payment_status" = 'PAID' AND "buyer_whatsapp" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_storefront_order_pending_created"
    ON "${schema}"."storefront_order" ("created_at")
    WHERE "payment_status" = 'PENDING';
  CREATE INDEX IF NOT EXISTS "idx_${schema}_point_lot_active_expires"
    ON "${schema}"."point_lot" ("expires_at")
    WHERE "status" = 'ACTIVE' AND "amount_remaining" > 0 AND "expires_at" IS NOT NULL;

  ALTER TABLE "${schema}"."account_profile"
    ADD COLUMN IF NOT EXISTS "netflix_profile_guid" VARCHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS "slot_index" SMALLINT NULL,
    ADD COLUMN IF NOT EXISTS "is_owner" BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE "${schema}"."voucher"
    ADD COLUMN IF NOT EXISTS "renewal_mode" VARCHAR(20) NOT NULL DEFAULT 'NEW',
    ADD COLUMN IF NOT EXISTS "renewal_source_voucher_id" VARCHAR(80) NULL,
    ADD COLUMN IF NOT EXISTS "renewal_source_account_id" BIGINT NULL,
    ADD COLUMN IF NOT EXISTS "renewal_source_profile_id" BIGINT NULL;

  CREATE TABLE IF NOT EXISTS "${schema}"."netflix_renewal_job" (
    "id"                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "voucher_id"                   VARCHAR(80) NOT NULL UNIQUE,
    "customer_account_id"          UUID NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE SET NULL,
    "source_account_id"            BIGINT NOT NULL,
    "source_profile_id"            BIGINT NOT NULL,
    "source_profile_guid"          VARCHAR(64) NULL,
    "source_profile_name"          VARCHAR(120) NULL,
    "source_account_user_id"       BIGINT NULL,
    "target_account_id"            BIGINT NOT NULL,
    "target_profile_id"            BIGINT NOT NULL,
    "target_profile_guid"          VARCHAR(64) NULL,
    "status"                       VARCHAR(30) NOT NULL DEFAULT 'QUEUED',
    "current_step"                 VARCHAR(60) NOT NULL DEFAULT 'ALLOCATED',
    "pin_removed"                  BOOLEAN NOT NULL DEFAULT FALSE,
    "pin_restored"                 BOOLEAN NOT NULL DEFAULT FALSE,
    "temp_encrypted_pin"           TEXT NULL,
    "deleted_target_profile_name"  VARCHAR(120) NULL,
    "error_message"                TEXT NULL,
    "attempts"                     INTEGER NOT NULL DEFAULT 0,
    "created_at"                   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"                   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "completed_at"                 TIMESTAMP WITH TIME ZONE NULL
  );

  CREATE INDEX IF NOT EXISTS "idx_${schema}_netflix_renewal_job_status"
    ON "${schema}"."netflix_renewal_job" ("status", "created_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_${schema}_netflix_renewal_job_customer"
    ON "${schema}"."netflix_renewal_job" ("customer_account_id", "created_at" DESC)
    WHERE "customer_account_id" IS NOT NULL;
`;
