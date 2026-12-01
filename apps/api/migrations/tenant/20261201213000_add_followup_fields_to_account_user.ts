import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."account_user"
      ADD COLUMN IF NOT EXISTS "followup_sent_at" TIMESTAMP WITH TIME ZONE NULL,
      ADD COLUMN IF NOT EXISTS "followup_count" INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS "followup_channel" VARCHAR(50) NULL,
      ADD COLUMN IF NOT EXISTS "followup_note" TEXT NULL;
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  await queryInterface.sequelize.query(`
    ALTER TABLE "${schema}"."account_user"
      DROP COLUMN IF EXISTS "followup_note",
      DROP COLUMN IF EXISTS "followup_channel",
      DROP COLUMN IF EXISTS "followup_count",
      DROP COLUMN IF EXISTS "followup_sent_at";
  `);
};
