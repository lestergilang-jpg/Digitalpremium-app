export const CRM_DDL_STATEMENTS = (schema: string) => `
  CREATE TABLE IF NOT EXISTS "${schema}"."customer" (
    "id"                    BIGSERIAL PRIMARY KEY,
    "wa_e164"               VARCHAR(32) NOT NULL UNIQUE,
    "wa_raw_latest"         VARCHAR(64) NULL,
    "display_name"          VARCHAR(255) NOT NULL DEFAULT '-',
    "email"                 VARCHAR(255) NULL,
    "shopee_usernames"      JSONB NOT NULL DEFAULT '[]'::jsonb,
    "loyalty_tier"          VARCHAR(20) NOT NULL DEFAULT 'ONE_TIME',
    "lifecycle_status"      VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "channel_profile"       VARCHAR(30) NOT NULL DEFAULT 'manual_only',
    "bought_shopee"         BOOLEAN NOT NULL DEFAULT FALSE,
    "bought_landing"        BOOLEAN NOT NULL DEFAULT FALSE,
    "bought_manual"         BOOLEAN NOT NULL DEFAULT FALSE,
    "total_orders"          INTEGER NOT NULL DEFAULT 0,
    "total_spent"           BIGINT NOT NULL DEFAULT 0,
    "avg_order_value"       INTEGER NOT NULL DEFAULT 0,
    "avg_repeat_days"       NUMERIC(8,2) NULL,
    "is_vip_churn_risk"     BOOLEAN NOT NULL DEFAULT FALSE,
    "first_order_at"        TIMESTAMP WITH TIME ZONE NULL,
    "last_order_at"         TIMESTAMP WITH TIME ZONE NULL,
    "last_product_id"       BIGINT NULL,
    "last_product_name"     VARCHAR(120) NULL,
    "last_variant_name"     VARCHAR(120) NULL,
    "purchased_products"    JSONB NOT NULL DEFAULT '[]'::jsonb,
    "has_pending_checkout"  BOOLEAN NOT NULL DEFAULT FALSE,
    "last_pending_at"       TIMESTAMP WITH TIME ZONE NULL,
    "last_contacted_at"     TIMESTAMP WITH TIME ZONE NULL,
    "last_contact_channel"  VARCHAR(50) NULL,
    "last_contact_actor"    VARCHAR(50) NULL,
    "total_touchpoints"     INTEGER NOT NULL DEFAULT 0,
    "total_converted"       INTEGER NOT NULL DEFAULT 0,
    "total_converted_rev"   BIGINT NOT NULL DEFAULT 0,
    "do_not_contact"        BOOLEAN NOT NULL DEFAULT FALSE,
    "do_not_contact_reason" TEXT NULL,
    "tags"                  JSONB NOT NULL DEFAULT '[]'::jsonb,
    "notes"                 TEXT NULL,
    "created_at"            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"            TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_customer_tier_lifecycle"
    ON "${schema}"."customer" ("loyalty_tier", "lifecycle_status");
  CREATE INDEX IF NOT EXISTS "idx_customer_channel_recency"
    ON "${schema}"."customer" ("channel_profile", "last_order_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_customer_followup_guard"
    ON "${schema}"."customer" ("do_not_contact", "last_contacted_at", "last_order_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_customer_vip_churn"
    ON "${schema}"."customer" ("is_vip_churn_risk", "total_spent" DESC)
    WHERE "is_vip_churn_risk" = TRUE;
  CREATE INDEX IF NOT EXISTS "idx_customer_email_lower"
    ON "${schema}"."customer" (LOWER("email"))
    WHERE "email" IS NOT NULL;

  CREATE TABLE IF NOT EXISTS "${schema}"."crm_campaign" (
    "id"                BIGSERIAL PRIMARY KEY,
    "name"              VARCHAR(180) NOT NULL,
    "goal"              VARCHAR(40) NOT NULL,
    "description"       TEXT NULL,
    "status"            VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "segment_filter"    JSONB NOT NULL DEFAULT '{}'::jsonb,
    "promo_code_id"     UUID NULL REFERENCES "${schema}"."promo_code"("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "message_template"  TEXT NOT NULL,
    "cooldown_days"     INTEGER NOT NULL DEFAULT 7,
    "total_sent"        INTEGER NOT NULL DEFAULT 0,
    "total_replied"     INTEGER NOT NULL DEFAULT 0,
    "total_converted"   INTEGER NOT NULL DEFAULT 0,
    "total_revenue"     BIGINT NOT NULL DEFAULT 0,
    "created_by"        VARCHAR(120) NULL,
    "created_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS "${schema}"."crm_touchpoint" (
    "id"                        BIGSERIAL PRIMARY KEY,
    "customer_id"               BIGINT NOT NULL REFERENCES "${schema}"."customer"("id") ON DELETE CASCADE,
    "campaign_id"               BIGINT NULL REFERENCES "${schema}"."crm_campaign"("id") ON DELETE SET NULL,
    "account_user_id"           BIGINT NULL,
    "goal"                      VARCHAR(40) NOT NULL DEFAULT 'manual',
    "actor"                     VARCHAR(40) NOT NULL DEFAULT 'admin',
    "actor_name"                VARCHAR(120) NULL,
    "channel"                   VARCHAR(40) NOT NULL DEFAULT 'wa_manual',
    "message_preview"           TEXT NULL,
    "promo_code_used"           VARCHAR(80) NULL,
    "status"                    VARCHAR(20) NOT NULL DEFAULT 'SENT',
    "converted_transaction_id"  VARCHAR(255) NULL,
    "converted_revenue"         BIGINT NOT NULL DEFAULT 0,
    "converted_at"              TIMESTAMP WITH TIME ZONE NULL,
    "created_at"                TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updated_at"                TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_crm_touchpoint_customer_created"
    ON "${schema}"."crm_touchpoint" ("customer_id", "created_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_crm_touchpoint_campaign_status"
    ON "${schema}"."crm_touchpoint" ("campaign_id", "status");
  CREATE INDEX IF NOT EXISTS "idx_crm_touchpoint_attribution"
    ON "${schema}"."crm_touchpoint" ("customer_id", "status", "created_at" DESC)
    WHERE "converted_transaction_id" IS NULL;

  -- Index pendukung performa join & lookup WhatsApp pada tabel eksisting (aman & idempoten)
  CREATE INDEX IF NOT EXISTS "idx_transaction_item_transaction_id"
    ON "${schema}"."transaction_item" ("transaction_id");
  CREATE INDEX IF NOT EXISTS "idx_transaction_item_account_user_id"
    ON "${schema}"."transaction_item" ("account_user_id")
    WHERE "account_user_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_transaction_item_id"
    ON "${schema}"."voucher" ("transaction_item_id")
    WHERE "transaction_item_id" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_transaction_wa_digits"
    ON "${schema}"."transaction" (REGEXP_REPLACE("buyer_whatsapp", '[^0-9]', '', 'g'))
    WHERE "buyer_whatsapp" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_voucher_wa_digits"
    ON "${schema}"."voucher" (REGEXP_REPLACE("buyer_whatsapp", '[^0-9]', '', 'g'))
    WHERE "buyer_whatsapp" IS NOT NULL;
  CREATE INDEX IF NOT EXISTS "idx_account_user_active_expired"
    ON "${schema}"."account_user" ("expired_at" ASC)
    WHERE LOWER("status") = 'active' AND "expired_at" IS NOT NULL;
`;
