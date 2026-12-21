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

  ALTER TABLE "${schema}"."voucher"
    ADD COLUMN IF NOT EXISTS "customer_account_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "storefront_order_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "payment_method" VARCHAR(20) NOT NULL DEFAULT 'GATEWAY';

  CREATE INDEX IF NOT EXISTS "idx_voucher_customer_account"
    ON "${schema}"."voucher" ("customer_account_id")
    WHERE "customer_account_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_storefront_order"
    ON "${schema}"."voucher" ("storefront_order_id")
    WHERE "storefront_order_id" IS NOT NULL;
`;
