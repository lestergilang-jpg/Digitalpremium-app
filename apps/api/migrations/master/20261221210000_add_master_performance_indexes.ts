import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface } = context;

  await queryInterface.sequelize.query(`
    CREATE INDEX IF NOT EXISTS "idx_task_queue_queued_id"
      ON "master"."task_queue" ("id")
      WHERE "status" = 'QUEUED';

    CREATE INDEX IF NOT EXISTS "idx_task_queue_status_execute_at"
      ON "master"."task_queue" ("status", "execute_at");
  `);
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface } = context;

  await queryInterface.sequelize.query(`
    DROP INDEX IF EXISTS "master"."idx_task_queue_status_execute_at";
    DROP INDEX IF EXISTS "master"."idx_task_queue_queued_id";
  `);
};
