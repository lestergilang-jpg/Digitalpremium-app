export const AFFILIATE_DDL_STATEMENTS = (schema: string) => `
  ALTER TABLE "${schema}"."customer_account"
    ADD COLUMN IF NOT EXISTS "referral_code" VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS "referred_by_customer_id" UUID NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "referred_at" TIMESTAMP WITH TIME ZONE NULL,
    ADD COLUMN IF NOT EXISTS "referral_code_customized" BOOLEAN NOT NULL DEFAULT FALSE;

  CREATE UNIQUE INDEX IF NOT EXISTS "idx_${schema}_customer_referral_code_upper"
    ON "${schema}"."customer_account" (UPPER("referral_code"))
    WHERE "referral_code" IS NOT NULL;

  CREATE INDEX IF NOT EXISTS "idx_${schema}_customer_referred_by"
    ON "${schema}"."customer_account" ("referred_by_customer_id")
    WHERE "referred_by_customer_id" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "${schema}"."affiliate_commission" (
    "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "referrer_customer_id"  UUID NOT NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE CASCADE,
    "referee_customer_id"   UUID NULL REFERENCES "${schema}"."customer_account"("id") ON DELETE SET NULL,
    "referee_email"         VARCHAR(255) NOT NULL,
    "order_id"              VARCHAR(128) NOT NULL UNIQUE,
    "order_amount"          BIGINT NOT NULL DEFAULT 0,
    "commission_percent"    NUMERIC(5,2) NOT NULL DEFAULT 0,
    "commission_points"     BIGINT NOT NULL DEFAULT 0,
    "status"                VARCHAR(20) NOT NULL DEFAULT 'CREDITED',
    "rejection_reason"      VARCHAR(160) NULL,
    "point_lot_id"          UUID NULL REFERENCES "${schema}"."point_lot"("id") ON DELETE SET NULL,
    "visitor_id"            VARCHAR(64) NULL,
    "created_at"            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_${schema}_affiliate_referrer_created"
    ON "${schema}"."affiliate_commission" ("referrer_customer_id", "created_at" DESC);

  ALTER TABLE "${schema}"."transaction"
    ADD COLUMN IF NOT EXISTS "referral_code" VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS "visitor_id" VARCHAR(64) NULL;

  ALTER TABLE "${schema}"."storefront_order"
    ADD COLUMN IF NOT EXISTS "referral_code" VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS "visitor_id" VARCHAR(64) NULL;
`;
