/**
 * Sync & Repair Netflix Auto-Reset Tasks (Safe & Idempotent)
 *
 * Memperbaiki akun Netflix yang sudah terisi user (misal dari Redeem Voucher)
 * tetapi status masih 'ready', batch_end_date NULL / tidak sinkron, atau belum
 * terdaftar di master.task_queue + Redis vcscheduler:delayed_jobs.
 *
 * KEAMANAN:
 * - Default mode adalah DRY-RUN (HANYA BACA, tidak mengubah database/Redis).
 * - Tidak pernah menghapus akun, user, transaksi, voucher, maupun sesi cookie.
 * - Jalankan dengan --apply untuk menerapkan perbaikan.
 *
 * Contoh pemakaian:
 *   node sync_netflix_reset_tasks.js                  # Preview semua tenant (read-only)
 *   node sync_netflix_reset_tasks.js --apply          # Terapkan ke DB & Redis
 *   node sync_netflix_reset_tasks.js --tenant=paytronik --apply
 */

require('dotenv').config();
const Redis = require('ioredis');
const { Sequelize, QueryTypes } = require('sequelize');
const { Snowflake } = require('nodejs-snowflake');

const ZSET_KEY = 'vcscheduler:delayed_jobs';
const TASK_REFERENCE_KEY = 'task';
const NETFLIX_RESET_PASSWORD = 'NETFLIX_RESET_PASSWORD';
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const INCLUDE_OLD_OVERDUE = args.includes('--include-old-overdue');
const tenantArg = args.find(a => a.startsWith('--tenant='));
const TARGET_TENANT = tenantArg ? tenantArg.split('=')[1] : null;

const snowflake = new Snowflake({ instance_id: 2 });

function formatWib(date) {
  if (!date) return 'NULL';
  return `${new Date(date).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`;
}

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('❌ DATABASE_URL tidak ditemukan di .env!');
    process.exit(1);
  }

  console.log(`\n=============================================================`);
  console.log(`🔧 SYNC NETFLIX AUTO-RESET TASKS | Mode: ${APPLY ? 'APPLY (MENULIS KE DB & REDIS)' : 'DRY-RUN (READ-ONLY PREVIEW)'}`);
  if (TARGET_TENANT) console.log(`🎯 Target Tenant: ${TARGET_TENANT}`);
  console.log(`🕒 Waktu Server: ${formatWib(new Date())}`);
  console.log(`=============================================================\n`);

  const sequelize = new Sequelize(dbUrl, { logging: false });
  let redisClient = null;

  if (APPLY) {
    redisClient = new Redis({
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT || 6379),
      password: process.env.REDIS_PASSWORD || undefined,
    });
  }

  try {
    const tenants = await sequelize.query(
      `SELECT id FROM master.tenant ORDER BY id`,
      { type: QueryTypes.SELECT },
    );

    const nowMs = Date.now();
    let totalChecked = 0;
    let totalAccountFix = 0;
    let totalTaskCreate = 0;
    let totalTaskUpdate = 0;
    let totalSkippedOldOverdue = 0;

    for (const t of tenants) {
      const schema = t.id;
      if (TARGET_TENANT && schema !== TARGET_TENANT) continue;

      const schemaExists = await sequelize.query(
        `SELECT schema_name FROM information_schema.schemata WHERE schema_name = :schema`,
        { replacements: { schema }, type: QueryTypes.SELECT },
      );
      if (!schemaExists.length) continue;

      const accounts = await sequelize.query(
        `
          SELECT
            a.id,
            e.email,
            a.account_password,
            a.status,
            a.batch_start_date,
            a.batch_end_date,
            a.subscription_expiry,
            pv.name AS variant_name,
            p.name AS product_name,
            COUNT(au.id) AS active_users,
            MIN(au.created_at) AS min_user_created,
            MAX(au.expired_at) AS max_user_expired
          FROM "${schema}".account a
          JOIN "${schema}".email e ON e.id = a.email_id
          JOIN "${schema}".product_variant pv ON pv.id = a.product_variant_id
          JOIN "${schema}".product p ON p.id = pv.product_id
          JOIN "${schema}".account_user au ON au.account_id = a.id AND au.status = 'active'
          WHERE LOWER(p.name) LIKE '%netflix%'
            AND a.status NOT IN ('disable', 'banned')
            AND a.freeze_until IS NULL
          GROUP BY a.id, e.email, a.account_password, a.status, a.batch_start_date, a.batch_end_date, a.subscription_expiry, pv.name, p.name
          ORDER BY MAX(au.expired_at) ASC
        `,
        { type: QueryTypes.SELECT },
      );

      if (!accounts.length) continue;

      const existingTasks = await sequelize.query(
        `
          SELECT id, subject_id, status, execute_at, attempt
          FROM master.task_queue
          WHERE tenant_id = :schema
            AND context = :ctx
            AND status NOT IN ('COMPLETED', 'FAILED')
        `,
        {
          replacements: { schema, ctx: NETFLIX_RESET_PASSWORD },
          type: QueryTypes.SELECT,
        },
      );

      const taskMap = new Map();
      for (const tk of existingTasks) {
        taskMap.set(String(tk.subject_id), tk);
      }

      console.log(`📂 Tenant "${schema}": ditemukan ${accounts.length} akun Netflix dengan user aktif`);

      const redisPipeline = APPLY ? redisClient.pipeline() : null;

      for (const acc of accounts) {
        totalChecked++;
        const maxExpDate = acc.max_user_expired ? new Date(acc.max_user_expired) : null;
        if (!maxExpDate || Number.isNaN(maxExpDate.getTime())) continue;

        const maxExpMs = maxExpDate.getTime();
        const batchEndMs = acc.batch_end_date ? new Date(acc.batch_end_date).getTime() : null;
        const needStatusFix = acc.status === 'ready';
        const needBatchStartFix = !acc.batch_start_date;
        const needBatchEndFix = batchEndMs === null || Math.abs(batchEndMs - maxExpMs) > 60_000;
        const needAccountUpdate = needStatusFix || needBatchStartFix || needBatchEndFix;

        const existingTask = taskMap.get(String(acc.id));
        const existingExecMs = existingTask ? new Date(existingTask.execute_at).getTime() : null;
        const isOldOverdue = maxExpMs < (nowMs - FIVE_HOURS_MS);
        const needTaskCreate = !existingTask;
        const needTaskUpdate = Boolean(
          existingTask
          && (Math.abs(existingExecMs - maxExpMs) > 60_000 || existingTask.status !== 'QUEUED'),
        );

        if (!needAccountUpdate && !needTaskCreate && !needTaskUpdate) {
          continue;
        }

        const changes = [];
        if (needStatusFix) changes.push(`status: ready -> active`);
        if (needBatchEndFix) changes.push(`batch_end: ${formatWib(acc.batch_end_date)} -> ${formatWib(maxExpDate)}`);
        if (needTaskCreate) {
          if (isOldOverdue && !INCLUDE_OLD_OVERDUE) {
            changes.push(`task: SKIP (overdue > 5 jam, cek manual)`);
          } else {
            changes.push(`task: CREATE (${formatWib(maxExpDate)})`);
          }
        } else if (needTaskUpdate) {
          changes.push(`task: UPDATE ${existingTask.id} (${formatWib(existingTask.execute_at)} -> ${formatWib(maxExpDate)})`);
        }

        console.log(`  • [${acc.id}] ${acc.email} (${acc.active_users} user) => ${changes.join(' | ')}`);

        if (needAccountUpdate) totalAccountFix++;

        if (APPLY) {
          const tx = await sequelize.transaction();
          try {
            if (needAccountUpdate) {
              await sequelize.query(
                `
                  UPDATE "${schema}".account
                  SET
                    status = CASE WHEN status = 'ready' THEN 'active' ELSE status END,
                    batch_start_date = COALESCE(batch_start_date, :minCreated),
                    batch_end_date = :maxExp,
                    updated_at = NOW()
                  WHERE id = :accId
                `,
                {
                  replacements: {
                    accId: acc.id,
                    minCreated: acc.min_user_created || new Date(),
                    maxExp: maxExpDate,
                  },
                  type: QueryTypes.UPDATE,
                  transaction: tx,
                },
              );
            }

            const payloadJson = JSON.stringify({
              id: acc.id,
              accountId: acc.id,
              email: acc.email,
              password: acc.account_password,
              newPassword: '',
              subscription_expiry: acc.subscription_expiry
                ? new Date(acc.subscription_expiry).toISOString()
                : '',
              variant_name: acc.variant_name || '',
            });

            let queuedTaskId = null;

            if (needTaskCreate) {
              if (isOldOverdue && !INCLUDE_OLD_OVERDUE) {
                totalSkippedOldOverdue++;
              } else {
                const newId = snowflake.getUniqueID().toString();
                await sequelize.query(
                  `
                    INSERT INTO master.task_queue
                      (id, execute_at, subject_id, context, payload, status, attempt, tenant_id, created_at, updated_at)
                    VALUES
                      (:id, :executeAt, :subjectId, :context, :payload, 'QUEUED', 0, :tenantId, NOW(), NOW())
                  `,
                  {
                    replacements: {
                      id: newId,
                      executeAt: maxExpDate,
                      subjectId: String(acc.id),
                      context: NETFLIX_RESET_PASSWORD,
                      payload: payloadJson,
                      tenantId: schema,
                    },
                    type: QueryTypes.INSERT,
                    transaction: tx,
                  },
                );
                queuedTaskId = newId;
                totalTaskCreate++;
              }
            } else if (needTaskUpdate) {
              if (!isOldOverdue || INCLUDE_OLD_OVERDUE) {
                await sequelize.query(
                  `
                    UPDATE master.task_queue
                    SET
                      execute_at = :executeAt,
                      payload = :payload,
                      status = 'QUEUED',
                      attempt = 0,
                      error_message = NULL,
                      updated_at = NOW()
                    WHERE id = :id
                  `,
                  {
                    replacements: {
                      id: existingTask.id,
                      executeAt: maxExpDate,
                      payload: payloadJson,
                    },
                    type: QueryTypes.UPDATE,
                    transaction: tx,
                  },
                );
                queuedTaskId = existingTask.id;
                totalTaskUpdate++;
              } else {
                totalSkippedOldOverdue++;
              }
            }

            await tx.commit();

            if (queuedTaskId && redisPipeline) {
              redisPipeline.zrem(ZSET_KEY, `${TASK_REFERENCE_KEY}:${queuedTaskId}`);
              redisPipeline.zadd(ZSET_KEY, maxExpMs, `${TASK_REFERENCE_KEY}:${queuedTaskId}`);
            }
          } catch (err) {
            await tx.rollback();
            console.error(`    ❌ Gagal sync akun ${acc.email}: ${err.message}`);
          }
        } else {
          if (needTaskCreate) {
            if (isOldOverdue && !INCLUDE_OLD_OVERDUE) totalSkippedOldOverdue++;
            else totalTaskCreate++;
          } else if (needTaskUpdate) {
            if (isOldOverdue && !INCLUDE_OLD_OVERDUE) totalSkippedOldOverdue++;
            else totalTaskUpdate++;
          }
        }
      }

      if (APPLY && redisPipeline) {
        await redisPipeline.exec();
      }
    }

    console.log(`\n=============================================================`);
    console.log(`📊 RINGKASAN (${APPLY ? 'TERAPKAN SELESAI' : 'DRY-RUN — BELUM ADA YANG DIUBAH'}):`);
    console.log(`  • Total akun Netflix aktif dicek    : ${totalChecked}`);
    console.log(`  • Akun perlu update status/batch_end: ${totalAccountFix}`);
    console.log(`  • Task NETFLIX_RESET_PASSWORD baru  : ${totalTaskCreate}`);
    console.log(`  • Task NETFLIX_RESET_PASSWORD update: ${totalTaskUpdate}`);
    if (totalSkippedOldOverdue > 0) {
      console.log(`  • Dilewati (overdue > 5 jam)        : ${totalSkippedOldOverdue} (tambah --include-old-overdue jika ingin ikut dijalankan)`);
    }
    if (!APPLY) {
      console.log(`\n💡 Jalankan dengan flag --apply untuk menerapkan perubahan di atas.`);
    }
    console.log(`=============================================================\n`);
  } finally {
    if (redisClient) redisClient.disconnect();
    await sequelize.close();
  }
}

main().catch((err) => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});
