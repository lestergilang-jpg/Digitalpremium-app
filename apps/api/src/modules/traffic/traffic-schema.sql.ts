export const TRAFFIC_DDL_STATEMENTS = (schema: string) => `
  CREATE TABLE IF NOT EXISTS "${schema}"."traffic_session" (
    "id"                  UUID PRIMARY KEY,
    "visitor_id"          VARCHAR(64) NOT NULL,
    "customer_account_id" UUID NULL,
    "source_channel"      VARCHAR(40) NOT NULL DEFAULT 'DIRECT',
    "referrer_url"        TEXT NULL,
    "referrer_domain"     VARCHAR(255) NULL,
    "utm_source"          VARCHAR(100) NULL,
    "utm_medium"          VARCHAR(100) NULL,
    "utm_campaign"        VARCHAR(150) NULL,
    "utm_content"         VARCHAR(150) NULL,
    "landing_path"        VARCHAR(255) NOT NULL DEFAULT '/',
    "entry_product_slug"  VARCHAR(120) NULL,
    "pageviews_count"     INTEGER NOT NULL DEFAULT 1,
    "viewed_product"      BOOLEAN NOT NULL DEFAULT FALSE,
    "started_checkout"    BOOLEAN NOT NULL DEFAULT FALSE,
    "converted_orders"    INTEGER NOT NULL DEFAULT 0,
    "converted_revenue"   BIGINT NOT NULL DEFAULT 0,
    "device_type"         VARCHAR(20) NOT NULL DEFAULT 'desktop',
    "os_name"             VARCHAR(40) NOT NULL DEFAULT 'Other',
    "browser_name"        VARCHAR(40) NOT NULL DEFAULT 'Other',
    "is_in_app_browser"   BOOLEAN NOT NULL DEFAULT FALSE,
    "country_code"        VARCHAR(8) NULL,
    "started_at"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "last_seen_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_started"
    ON "${schema}"."traffic_session" ("started_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_channel_started"
    ON "${schema}"."traffic_session" ("source_channel", "started_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_session_visitor_started"
    ON "${schema}"."traffic_session" ("visitor_id", "started_at" DESC);

  CREATE TABLE IF NOT EXISTS "${schema}"."traffic_event" (
    "id"           BIGSERIAL PRIMARY KEY,
    "session_id"   UUID NOT NULL REFERENCES "${schema}"."traffic_session"("id") ON DELETE CASCADE,
    "visitor_id"   VARCHAR(64) NOT NULL,
    "event_type"   VARCHAR(30) NOT NULL DEFAULT 'PAGEVIEW',
    "path"         VARCHAR(255) NOT NULL,
    "product_slug" VARCHAR(120) NULL,
    "created_at"   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_event_type_created"
    ON "${schema}"."traffic_event" ("event_type", "created_at" DESC);
  CREATE INDEX IF NOT EXISTS "idx_${schema}_traffic_event_path_created"
    ON "${schema}"."traffic_event" ("path", "created_at" DESC);

  ALTER TABLE "${schema}"."transaction"
    ADD COLUMN IF NOT EXISTS "traffic_session_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "traffic_attributed" BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE "${schema}"."storefront_order"
    ADD COLUMN IF NOT EXISTS "traffic_session_id" UUID NULL,
    ADD COLUMN IF NOT EXISTS "traffic_attributed" BOOLEAN NOT NULL DEFAULT FALSE;
`;
