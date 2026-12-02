import * as crypto from 'node:crypto';
import type { MigrationContext } from 'migrations/migrator';
import type { MigrationFn } from 'umzug';
import { ALL_PERMISSIONS } from '../../src/constants/permissions.const';
import { CRM_DDL_STATEMENTS } from '../../src/modules/crm/crm-schema.sql';

export const up: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(CRM_DDL_STATEMENTS(schema));

  // Seed missing permissions (termasuk crm.*) ke tabel permissions & role Super Admin/Admin
  const [existingPerms] = (await queryInterface.sequelize.query(
    `SELECT id, name FROM "${schema}"."permissions"`,
  )) as any[];
  const existingNames = new Set(existingPerms.map((p: any) => p.name));
  const missingPerms = ALL_PERMISSIONS.filter(p => !existingNames.has(p.name));

  if (missingPerms.length > 0) {
    const nowIso = new Date().toISOString();
    const values = missingPerms
      .map((p) => {
        const safeDesc = p.description.replace(/'/g, "''");
        return `('${crypto.randomUUID()}', '${p.name}', '${safeDesc}', '${nowIso}', '${nowIso}')`;
      })
      .join(', ');

    await queryInterface.sequelize.query(`
      INSERT INTO "${schema}"."permissions" (id, name, description, created_at, updated_at)
      VALUES ${values}
      ON CONFLICT DO NOTHING;
    `);
  }

  const [crmPerms] = (await queryInterface.sequelize.query(
    `SELECT id, name FROM "${schema}"."permissions" WHERE name LIKE 'crm.%'`,
  )) as any[];

  const [roles] = (await queryInterface.sequelize.query(
    `SELECT id, name FROM "${schema}"."roles" WHERE name IN ('Super Admin', 'Admin', 'Viewer')`,
  )) as any[];

  const nowIso = new Date().toISOString();
  for (const role of roles) {
    const allowedPerms = crmPerms.filter((p: any) => {
      if (role.name === 'Super Admin') return true;
      if (role.name === 'Admin') return p.name !== 'crm.export';
      if (role.name === 'Viewer') return p.name === 'crm.view';
      return false;
    });

    for (const perm of allowedPerms) {
      await queryInterface.sequelize.query(`
        INSERT INTO "${schema}"."role_permissions" (role_id, permission_id, created_at, updated_at)
        SELECT '${role.id}', '${perm.id}', '${nowIso}', '${nowIso}'
        WHERE NOT EXISTS (
          SELECT 1 FROM "${schema}"."role_permissions"
          WHERE role_id = '${role.id}' AND permission_id = '${perm.id}'
        );
      `);
    }
  }
};

export const down: MigrationFn<MigrationContext> = async ({ context }) => {
  const { queryInterface, schema } = context;

  if (['public', 'master', 'information_schema', 'pg_catalog'].includes(schema)) {
    return;
  }

  await queryInterface.sequelize.query(`
    DROP TABLE IF EXISTS "${schema}"."crm_touchpoint";
    DROP TABLE IF EXISTS "${schema}"."crm_campaign";
    DROP TABLE IF EXISTS "${schema}"."customer";
  `);
};
