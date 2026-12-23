import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'node:crypto';
import { QueryTypes, Transaction as SequelizeTransaction } from 'sequelize';
import { PostgresProvider } from 'src/database/postgres.provider';
import { AccountService } from '../account/account.service';
import {
  fetchNetflixProfilePins,
  fetchNetflixProfilesSummary,
  fetchNetflixSettingsDetail,
  fetchSimpleSetupPage,
  mintSecondaryNetflixSessionViaNftoken,
  NetflixProfileSummary,
  removeNetflixProfileHttp,
  transferNetflixProfileHttp,
} from '../account/netflix-http.helper';
import { fetchNetflixPaymentRetryInfo } from '../account/netflix-retry-payment-http.helper';
import { mergeUpdatedCookiesIntoArray } from '../account/netflix-reset-http.helper';
import { AppLoggerService } from '../logger/logger.service';
import { queryVariantRenewalStockMap } from '../utility/stock-query.util';
import { getCustomerJwtSecret } from './customer-auth.guard';

export interface ValidatedRenewalSource {
  sourceVoucherId: string;
  sourceAccountId: string;
  sourceProfileId: string;
  sourceAccountUserId: string | null;
  sourceProfileName: string;
}

@Injectable()
export class NetflixRenewalService {
  private activeAccountLocks = new Set<string>();
  private runningJobIds = new Set<string>();
  private ensuredSchemas = new Set<string>();

  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly accountService: AccountService,
    private readonly configService: ConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  isNetflixProductName(name?: string | null): boolean {
    return /netflix/i.test(String(name || ''));
  }

  isRenewableVariant(variantName?: string | null): boolean {
    const cleanName = String(variantName || '').trim().toLowerCase();
    if (!cleanName) return false;
    if (
      cleanName.includes('sharing') ||
      cleanName.includes('harian') ||
      cleanName.includes('daily')
    ) {
      return false;
    }
    return (
      cleanName.includes('mingguan') ||
      cleanName.includes('bulanan') ||
      cleanName.includes('weekly') ||
      cleanName.includes('monthly')
    );
  }

  private getPinEncryptionKey(): Buffer {
    const rawSecret = getCustomerJwtSecret(this.configService);
    return crypto.createHash('sha256').update(`netflix-pin-key:${rawSecret}`).digest();
  }

  private encryptTempPin(pin: string): string {
    const key = this.getPinEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  private decryptTempPin(payload?: string | null): string | null {
    if (!payload) return null;
    try {
      const [ivB64, tagB64, encB64] = payload.split('.');
      if (!ivB64 || !tagB64 || !encB64) return null;
      const key = this.getPinEncryptionKey();
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivB64, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(encB64, 'base64')),
        decipher.final(),
      ]);
      const pin = decrypted.toString('utf8').trim();
      return /^\d{4}$/.test(pin) ? pin : null;
    } catch {
      return null;
    }
  }

  private async ensureSchemaInTx(tenantId: string, tx: SequelizeTransaction) {
    if (this.ensuredSchemas.has(tenantId)) return;
    await this.postgresProvider.rawQuery(
      `
        ALTER TABLE "${tenantId}"."account_profile"
          ADD COLUMN IF NOT EXISTS "netflix_profile_guid" VARCHAR(64) NULL,
          ADD COLUMN IF NOT EXISTS "slot_index" SMALLINT NULL,
          ADD COLUMN IF NOT EXISTS "is_owner" BOOLEAN NOT NULL DEFAULT FALSE;

        ALTER TABLE "${tenantId}"."voucher"
          ADD COLUMN IF NOT EXISTS "renewal_mode" VARCHAR(20) NOT NULL DEFAULT 'NEW',
          ADD COLUMN IF NOT EXISTS "renewal_source_voucher_id" VARCHAR(80) NULL,
          ADD COLUMN IF NOT EXISTS "renewal_source_account_id" BIGINT NULL,
          ADD COLUMN IF NOT EXISTS "renewal_source_profile_id" BIGINT NULL;

        CREATE TABLE IF NOT EXISTS "${tenantId}"."netflix_renewal_job" (
          "id"                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          "voucher_id"                   VARCHAR(80) NOT NULL UNIQUE,
          "customer_account_id"          UUID NULL,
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
      `,
      { transaction: tx },
    );
    this.ensuredSchemas.add(tenantId);
  }

  async getCustomerRenewableOrders(
    tenantId: string,
    customerId: string,
    targetVariantId?: string,
  ) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureSchemaInTx(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            v.id AS voucher_id,
            v.used_at,
            v.expired_at AS voucher_expired_at,
            pv.id AS variant_id,
            pv.name AS variant_name,
            pv.duration AS variant_duration,
            p.id AS product_id,
            p.name AS product_name,
            au.id AS account_user_id,
            au.status AS account_user_status,
            au.expired_at AS user_expired_at,
            ap.id AS profile_id,
            ap.name AS profile_name,
            ap.is_owner AS profile_is_owner,
            a.id AS account_id,
            a.status AS account_status,
            e.email AS account_email,
            EXISTS (
              SELECT 1
              FROM voucher v_next
              WHERE v_next.renewal_source_voucher_id = v.id
                AND v_next.renewal_mode = 'RENEW_TRANSFER'
                AND v_next.payment_status = 'PAID'
            ) AS already_renewed
          FROM voucher v
          JOIN product_variant pv ON pv.id = v.product_variant_id
          JOIN product p ON p.id = pv.product_id
          LEFT JOIN transaction_item ti ON ti.id = v.transaction_item_id
          LEFT JOIN account_user au ON au.id = ti.account_user_id
          LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
          LEFT JOIN account a ON a.id = ap.account_id
          LEFT JOIN email e ON e.id = a.email_id
          WHERE v.customer_account_id = :customerId
            AND v.status = 'USED'
            AND v.payment_status = 'PAID'
            AND LOWER(p.name) LIKE '%netflix%'
          ORDER BY COALESCE(au.expired_at, v.expired_at) DESC, v.created_at DESC
          LIMIT 30
        `,
        {
          replacements: { customerId },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      let targetStockByExcludedAccount = new Map<string, number>();
      let targetVariantStockAll = 0;
      if (targetVariantId) {
        const allMap = await queryVariantRenewalStockMap(
          this.postgresProvider,
          tx,
          [targetVariantId],
        );
        targetVariantStockAll = allMap.get(String(targetVariantId)) ?? 0;

        const distinctSourceAccounts = Array.from(
          new Set(rows.map((r) => (r.account_id ? String(r.account_id) : '')).filter(Boolean)),
        );
        const stockEntries = await Promise.all(
          distinctSourceAccounts.map(async (accId) => {
            const m = await queryVariantRenewalStockMap(
              this.postgresProvider,
              tx,
              [targetVariantId],
              accId,
            );
            return [accId, m.get(String(targetVariantId)) ?? 0] as const;
          }),
        );
        targetStockByExcludedAccount = new Map(stockEntries);
      }

      await tx.commit();

      const nowMs = Date.now();
      const items = rows
        .filter((r) => this.isRenewableVariant(r.variant_name))
        .map((r) => {
          const effectiveExpiredAt = r.user_expired_at || r.voucher_expired_at;
          const expMs = effectiveExpiredAt ? new Date(effectiveExpiredAt).getTime() : 0;
          const isExpired = !expMs || expMs <= nowMs;
          const isAccountDisabled =
            !r.account_id || ['disable', 'banned'].includes(String(r.account_status || '').toLowerCase());
          const alreadyRenewed = Boolean(r.already_renewed);

          let renewalStock: number | null = null;
          if (targetVariantId && r.account_id) {
            renewalStock = targetStockByExcludedAccount.get(String(r.account_id)) ?? 0;
          }

          let eligible = true;
          let ineligibleReason: string | null = null;

          if (alreadyRenewed) {
            eligible = false;
            ineligibleReason = 'Order ini sudah pernah diperpanjang ke akun baru';
          } else if (isExpired) {
            eligible = false;
            ineligibleReason = 'Masa aktif sudah lewat jatuh tempo (wajib perpanjang sebelum expired)';
          } else if (isAccountDisabled || !r.profile_id) {
            eligible = false;
            ineligibleReason = 'Akun lama sudah tidak aktif atau profil tidak ditemukan';
          } else if (targetVariantId && (renewalStock ?? 0) <= 0) {
            eligible = false;
            ineligibleReason =
              'Stok slot Perpanjang (non-Owner) sedang habis — silakan hubungi admin untuk restock akun baru';
          }

          return {
            voucher_id: r.voucher_id,
            product_id: String(r.product_id),
            product_name: r.product_name,
            variant_id: String(r.variant_id),
            variant_name: r.variant_name,
            account_id: r.account_id ? String(r.account_id) : null,
            account_email: r.account_email || '-',
            profile_id: r.profile_id ? String(r.profile_id) : null,
            profile_name: r.profile_name || '-',
            expired_at: effectiveExpiredAt,
            ms_remaining: Math.max(0, expMs - nowMs),
            already_renewed: alreadyRenewed,
            renewal_stock: renewalStock,
            eligible,
            ineligible_reason: ineligibleReason,
          };
        });

      return {
        target_variant_renewal_stock: targetVariantId ? targetVariantStockAll : null,
        items,
      };
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async validateRenewalCheckoutInTx(
    tx: SequelizeTransaction,
    params: {
      tenantId: string;
      customerId?: string;
      targetVariantId: string;
      targetProductName?: string | null;
      targetVariantName?: string | null;
      targetVariantDurationMs?: number | null;
      renewalSourceVoucherId?: string | null;
    },
  ): Promise<ValidatedRenewalSource> {
    const {
      tenantId,
      customerId,
      targetVariantId,
      targetProductName,
      targetVariantName,
      targetVariantDurationMs,
      renewalSourceVoucherId,
    } = params;

    if (!customerId) {
      throw new UnauthorizedException(
        'Fitur Perpanjang & Bawa Profil hanya tersedia untuk member yang login Google.',
      );
    }
    if (!this.isNetflixProductName(targetProductName)) {
      throw new BadRequestException('Fitur Perpanjang otomatis hanya tersedia untuk produk Netflix.');
    }
    if (!this.isRenewableVariant(targetVariantName)) {
      throw new BadRequestException(
        'Fitur Perpanjang otomatis hanya tersedia untuk varian Mingguan dan Bulanan (Harian & Sharing Bulanan tidak tersedia).',
      );
    }

    const cleanSourceVoucher = String(renewalSourceVoucherId || '').trim();
    if (!cleanSourceVoucher) {
      throw new BadRequestException('Pilih akun/order Netflix lama yang ingin diperpanjang.');
    }

    await this.ensureSchemaInTx(tenantId, tx);

    const rows = (await this.postgresProvider.rawQuery(
      `
        SELECT
          v.id AS voucher_id,
          v.status,
          v.payment_status,
          v.customer_account_id,
          v.expired_at AS voucher_expired_at,
          pv.name AS variant_name,
          pv.duration AS variant_duration,
          p.name AS product_name,
          au.id AS account_user_id,
          au.expired_at AS user_expired_at,
          ap.id AS profile_id,
          ap.name AS profile_name,
          a.id AS account_id,
          a.status AS account_status
        FROM voucher v
        JOIN product_variant pv ON pv.id = v.product_variant_id
        JOIN product p ON p.id = pv.product_id
        LEFT JOIN transaction_item ti ON ti.id = v.transaction_item_id
        LEFT JOIN account_user au ON au.id = ti.account_user_id
        LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
        LEFT JOIN account a ON a.id = ap.account_id
        WHERE UPPER(v.id) = UPPER(:voucherId)
        LIMIT 1
        FOR UPDATE OF v
      `,
      {
        replacements: { voucherId: cleanSourceVoucher },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    const src = rows?.[0];
    if (!src) {
      throw new NotFoundException('Order sumber perpanjangan tidak ditemukan.');
    }
    if (String(src.customer_account_id || '') !== String(customerId)) {
      throw new UnauthorizedException('Order sumber bukan milik akun Google Anda.');
    }
    if (src.status !== 'USED' || src.payment_status !== 'PAID') {
      throw new BadRequestException('Hanya order yang sudah lunas dan diredeem yang bisa diperpanjang.');
    }
    if (!this.isNetflixProductName(src.product_name)) {
      throw new BadRequestException('Order sumber bukan produk Netflix.');
    }
    if (!this.isRenewableVariant(src.variant_name)) {
      throw new BadRequestException('Hanya order varian Mingguan dan Bulanan yang dapat diperpanjang otomatis.');
    }
    if (!src.account_id || !src.profile_id) {
      throw new BadRequestException('Data akun/profil pada order sumber tidak ditemukan.');
    }
    if (['disable', 'banned'].includes(String(src.account_status || '').toLowerCase())) {
      throw new BadRequestException(
        'Akun Netflix pada order lama sedang nonaktif/banned sehingga profil tidak bisa ditransfer.',
      );
    }

    const effectiveExpiredAt = src.user_expired_at || src.voucher_expired_at;
    if (!effectiveExpiredAt || new Date(effectiveExpiredAt).getTime() <= Date.now()) {
      throw new BadRequestException(
        'Masa aktif order lama sudah melewati jatuh tempo. Silakan pilih mode Beli Akun Baru.',
      );
    }

    const duplicateRows = (await this.postgresProvider.rawQuery(
      `
        SELECT id FROM voucher
        WHERE renewal_source_voucher_id = :sourceVoucherId
          AND renewal_mode = 'RENEW_TRANSFER'
          AND payment_status = 'PAID'
        LIMIT 1
      `,
      {
        replacements: { sourceVoucherId: src.voucher_id },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    if (duplicateRows?.[0]) {
      throw new BadRequestException(
        'Order tersebut sudah pernah diperpanjang sebelumnya. Pilih order terbaru Anda jika ingin memperpanjang lagi.',
      );
    }

    const renewalStockMap = await queryVariantRenewalStockMap(
      this.postgresProvider,
      tx,
      [String(targetVariantId)],
      String(src.account_id),
    );
    const availableRenewalStock = renewalStockMap.get(String(targetVariantId)) ?? 0;
    if (availableRenewalStock <= 0) {
      throw new ServiceUnavailableException(
        'Stok slot khusus Perpanjang (non-Owner) sedang habis — sisa slot hanya profil utama. Silakan hubungi admin untuk restock akun baru terlebih dahulu.',
      );
    }

    return {
      sourceVoucherId: String(src.voucher_id),
      sourceAccountId: String(src.account_id),
      sourceProfileId: String(src.profile_id),
      sourceAccountUserId: src.account_user_id ? String(src.account_user_id) : null,
      sourceProfileName: String(src.profile_name || 'Profil'),
    };
  }

  async enqueueRenewalJobInTx(
    tx: SequelizeTransaction,
    tenantId: string,
    params: {
      voucherId: string;
      customerAccountId?: string | null;
      sourceAccountId: string;
      sourceProfileId: string;
      sourceAccountUserId?: string | null;
      sourceProfileName?: string | null;
      targetAccountId: string;
      targetProfileId: string;
    },
  ): Promise<string | null> {
    await this.ensureSchemaInTx(tenantId, tx);

    const existing = (await this.postgresProvider.rawQuery(
      `SELECT id FROM netflix_renewal_job WHERE voucher_id = :voucherId LIMIT 1`,
      {
        replacements: { voucherId: params.voucherId },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];
    if (existing?.[0]) {
      return String(existing[0].id);
    }

    const profRows = (await this.postgresProvider.rawQuery(
      `SELECT id, netflix_profile_guid FROM account_profile WHERE id IN (:srcId, :tgtId)`,
      {
        replacements: { srcId: params.sourceProfileId, tgtId: params.targetProfileId },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    const srcProf = profRows?.find((p) => String(p.id) === String(params.sourceProfileId));
    const tgtProf = profRows?.find((p) => String(p.id) === String(params.targetProfileId));

    const inserted = (await this.postgresProvider.rawQuery(
      `
        INSERT INTO netflix_renewal_job (
          voucher_id, customer_account_id,
          source_account_id, source_profile_id, source_profile_guid, source_profile_name, source_account_user_id,
          target_account_id, target_profile_id, target_profile_guid,
          status, current_step
        )
        VALUES (
          :voucherId, :customerId,
          :srcAccId, :srcProfId, :srcGuid, :srcName, :srcUserId,
          :tgtAccId, :tgtProfId, :tgtGuid,
          'QUEUED', 'ALLOCATED'
        )
        RETURNING id
      `,
      {
        replacements: {
          voucherId: params.voucherId,
          customerId: params.customerAccountId || null,
          srcAccId: params.sourceAccountId,
          srcProfId: params.sourceProfileId,
          srcGuid: srcProf?.netflix_profile_guid || null,
          srcName: params.sourceProfileName || null,
          srcUserId: params.sourceAccountUserId || null,
          tgtAccId: params.targetAccountId,
          tgtProfId: params.targetProfileId,
          tgtGuid: tgtProf?.netflix_profile_guid || null,
        },
        type: QueryTypes.SELECT,
        transaction: tx,
      },
    )) as unknown as any[];

    return inserted?.[0]?.id ? String(inserted[0].id) : null;
  }

  triggerJobAsync(tenantId: string, jobId: string) {
    setImmediate(() => {
      this.processJob(tenantId, jobId).catch((err) => {
        this.logger.error(
          `[NetflixRenewal] Unhandled job error (tenant=${tenantId}, job=${jobId}): ${err?.message || err}`,
          err?.stack,
          'NetflixRenewalService',
        );
      });
    });
  }

  private async updateJobFields(
    tenantId: string,
    jobId: string,
    fields: Record<string, any>,
  ) {
    const sets: string[] = ['updated_at = NOW()'];
    const replacements: Record<string, any> = { jobId };
    let idx = 0;
    for (const [col, val] of Object.entries(fields)) {
      const key = `f_${idx++}`;
      sets.push(`"${col}" = :${key}`);
      replacements[key] = val;
    }

    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.postgresProvider.rawQuery(
        `UPDATE netflix_renewal_job SET ${sets.join(', ')} WHERE id = :jobId`,
        { replacements, transaction: tx },
      );
      await tx.commit();
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  private async acquireAccountLocks(keys: string[], timeoutMs = 45_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const conflict = keys.some((k) => this.activeAccountLocks.has(k));
      if (!conflict) {
        keys.forEach((k) => this.activeAccountLocks.add(k));
        return true;
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    return false;
  }

  private releaseAccountLocks(keys: string[]) {
    keys.forEach((k) => this.activeAccountLocks.delete(k));
  }

  private async resolveProfileGuidForAccount(
    tenantId: string,
    accountId: string,
    profileId: string,
    savedGuid: string | null,
    summaryProfiles: NetflixProfileSummary[],
    setupGuids: Record<string, string>,
  ): Promise<{ guid: string | null; name: string | null; isOwner: boolean }> {
    if (savedGuid) {
      const exact = summaryProfiles.find((p) => p.guid === savedGuid);
      if (exact) {
        return { guid: exact.guid, name: exact.name, isOwner: Boolean(exact.isOwner) };
      }
    }

    const tx = await this.postgresProvider.transaction();
    let profilesInDb: any[] = [];
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      profilesInDb = (await this.postgresProvider.rawQuery(
        `SELECT id, name, slot_index, is_owner, netflix_profile_guid FROM account_profile WHERE account_id = :accountId ORDER BY id ASC`,
        { replacements: { accountId }, type: QueryTypes.SELECT, transaction: tx },
      )) as unknown as any[];
      await tx.commit();
    } catch {
      if (!(tx as any).finished) await tx.rollback();
    }

    const dbRowIndex = profilesInDb.findIndex((p) => String(p.id) === String(profileId));
    const dbRow = dbRowIndex >= 0 ? profilesInDb[dbRowIndex] : null;
    if (!dbRow) return { guid: null, name: null, isOwner: false };

    const slotOrderKeys = ['ownerGuid', 'profile1Guid', 'profile2Guid', 'profile3Guid', 'profile4Guid'];
    const explicitSlot =
      dbRow.slot_index !== null && dbRow.slot_index !== undefined
        ? Number(dbRow.slot_index)
        : dbRowIndex;

    // 1. Try matching by DB profile name first (common before buyer renames)
    const dbNameLower = String(dbRow.name || '').trim().toLowerCase();
    if (dbNameLower) {
      const byName = summaryProfiles.find(
        (p) => String(p.name || '').trim().toLowerCase() === dbNameLower,
      );
      if (byName) {
        return { guid: byName.guid, name: byName.name, isOwner: Boolean(byName.isOwner) };
      }
    }

    // 2. Fallback to slot index in setupGuids (survives user renaming their profile in Netflix!)
    const mappedKey = slotOrderKeys[explicitSlot];
    const guidFromSlot = mappedKey ? setupGuids[mappedKey] : null;
    if (guidFromSlot) {
      const found = summaryProfiles.find((p) => p.guid === guidFromSlot);
      if (found) {
        return { guid: found.guid, name: found.name, isOwner: Boolean(found.isOwner) };
      }
    }

    // 3. Fallback by index in summaryProfiles
    if (summaryProfiles[explicitSlot]) {
      const p = summaryProfiles[explicitSlot];
      return { guid: p.guid, name: p.name, isOwner: Boolean(p.isOwner) };
    }

    return { guid: null, name: dbRow.name || null, isOwner: false };
  }

  async processJob(tenantId: string, jobId: string): Promise<void> {
    if (this.runningJobIds.has(jobId)) return;
    this.runningJobIds.add(jobId);

    let lockKeys: string[] = [];
    try {
      const loadTx = await this.postgresProvider.transaction();
      let job: any = null;
      try {
        await this.postgresProvider.setSchema(tenantId, loadTx);
        await this.ensureSchemaInTx(tenantId, loadTx);
        const rows = (await this.postgresProvider.rawQuery(
          `SELECT * FROM netflix_renewal_job WHERE id = :jobId LIMIT 1`,
          { replacements: { jobId }, type: QueryTypes.SELECT, transaction: loadTx },
        )) as unknown as any[];
        job = rows?.[0];
        await loadTx.commit();
      } catch (err) {
        if (!(loadTx as any).finished) await loadTx.rollback();
        throw err;
      }

      if (!job || job.status === 'COMPLETED') {
        return;
      }

      lockKeys = Array.from(
        new Set([
          `${tenantId}:${job.source_account_id}`,
          `${tenantId}:${job.target_account_id}`,
        ]),
      );
      const acquired = await this.acquireAccountLocks(lockKeys);
      if (!acquired) {
        await this.updateJobFields(tenantId, jobId, {
          status: 'FAILED',
          error_message:
            'Antrean akun Netflix sedang sibuk. Klik "Coba Transfer Ulang" beberapa saat lagi.',
        });
        return;
      }

      await this.updateJobFields(tenantId, jobId, {
        status: 'RUNNING',
        current_step: 'CHECKING_SOURCE',
        error_message: null,
        attempts: Number(job.attempts || 0) + 1,
      });

      const [sourceCtx, targetCtx] = await Promise.all([
        this.accountService.getNetflixSessionContext(tenantId, String(job.source_account_id)),
        this.accountService.getNetflixSessionContext(tenantId, String(job.target_account_id)),
      ]);

      if (!sourceCtx.cookieHeader) {
        throw new Error(
          `Cookie sesi akun lama (${sourceCtx.email}) belum tersedia/kedaluwarsa. Admin perlu memperbarui cookie lalu klik Retry Transfer.`,
        );
      }
      if (!targetCtx.password.trim()) {
        throw new Error(`Password akun baru (${targetCtx.email}) kosong di database.`);
      }
      if (!targetCtx.cookieHeader) {
        throw new Error(
          `Cookie sesi akun baru (${targetCtx.email}) belum tersedia. Admin perlu memperbarui cookie lalu klik Retry Transfer.`,
        );
      }

      // STEP 1: Check Source Account & Resolve Profile GUID + PIN
      const [sourceSetup, sourceSummary] = await Promise.all([
        fetchSimpleSetupPage(sourceCtx.cookieHeader),
        fetchNetflixProfilesSummary(sourceCtx.cookieHeader),
      ]);

      if (!sourceSetup.ok || sourceSetup.expired || !sourceSummary.ok || sourceSummary.expired) {
        throw new Error(
          `Cookie sesi akun lama (${sourceCtx.email}) sudah kedaluwarsa. Admin perlu Import Cookie lalu Retry Transfer.`,
        );
      }
      if (sourceSetup.rateLimited || sourceSummary.rateLimited) {
        throw new Error('Netflix sedang membatasi akses akun lama (403/429). Silakan coba ulang sebentar lagi.');
      }

      const resolvedSource = await this.resolveProfileGuidForAccount(
        tenantId,
        String(job.source_account_id),
        String(job.source_profile_id),
        job.source_profile_guid,
        sourceSummary.profiles,
        sourceSetup.guids,
      );

      if (!resolvedSource.guid) {
        throw new Error(
          `Profil lama (${job.source_profile_name || 'terpilih'}) tidak ditemukan di akun sumber (${sourceCtx.email}).`,
        );
      }

      const sourceProfileGuid = resolvedSource.guid;
      const sourceProfileName = resolvedSource.name || job.source_profile_name || 'Profil';

      await this.updateJobFields(tenantId, jobId, {
        source_profile_guid: sourceProfileGuid,
        source_profile_name: sourceProfileName,
      });

      // Check existing PIN on source profile or recover saved PIN from previous partial attempt
      let oldPinToRestore = this.decryptTempPin(job.temp_encrypted_pin);
      const sourcePins = await fetchNetflixProfilePins(
        sourceCtx.cookieHeader,
        sourceSetup.guids.ownerGuid,
      );
      const liveSourcePin = sourcePins.get(sourceProfileGuid) ?? null;

      if (liveSourcePin) {
        oldPinToRestore = liveSourcePin;
        await this.updateJobFields(tenantId, jobId, {
          current_step: 'REMOVING_PIN',
          temp_encrypted_pin: this.encryptTempPin(liveSourcePin),
        });

        await this.accountService.updateNetflixProfilePin(
          tenantId,
          String(job.source_account_id),
          { profileGuid: sourceProfileGuid, pin: '' },
        );

        await this.updateJobFields(tenantId, jobId, { pin_removed: true });
        await new Promise((r) => setTimeout(r, 1200));
      }

      // STEP 2: Prepare Target Account (never delete Owner Slot 1!)
      await this.updateJobFields(tenantId, jobId, { current_step: 'PREPARING_TARGET' });

      const [targetSetup, targetSummary, targetSettings, targetPaymentRetry] = await Promise.all([
        fetchSimpleSetupPage(targetCtx.cookieHeader),
        fetchNetflixProfilesSummary(targetCtx.cookieHeader),
        fetchNetflixSettingsDetail(targetCtx.cookieHeader),
        fetchNetflixPaymentRetryInfo(targetCtx.cookieHeader, (msg) =>
          this.logger.log(`[NetflixRenewal][${targetCtx.email}] ${msg}`, 'NetflixRenewalService'),
        ),
      ]);

      if (targetSummary.rateLimited || targetSettings.rateLimited || targetSetup.rateLimited) {
        throw new Error('Netflix sedang membatasi akses akun baru (403/429). Silakan coba ulang sebentar lagi.');
      }
      if (!targetSummary.ok || targetSummary.expired) {
        throw new Error(
          `Cookie sesi akun baru (${targetCtx.email}) sudah kedaluwarsa. Admin perlu perbarui cookie lalu Retry.`,
        );
      }
      if ((targetSettings.ok && !targetSettings.isMembershipActive) || targetPaymentRetry.available) {
        throw new Error(
          `Akun baru (${targetCtx.email}) sedang ditangguhkan (On Hold) di Netflix. Hubungi admin untuk pemindahan akun.`,
        );
      }

      const beforeTargetGuids = new Set(targetSummary.profiles.map((p) => p.guid));
      const resolvedTarget = await this.resolveProfileGuidForAccount(
        tenantId,
        String(job.target_account_id),
        String(job.target_profile_id),
        job.target_profile_guid,
        targetSummary.profiles,
        targetSetup.guids || {},
      );

      let deletedTargetName: string | null = job.deleted_target_profile_name || null;

      if (targetSummary.profiles.length >= 5) {
        let guidToDelete: string | null = null;
        let nameToDelete: string | null = null;

        if (
          resolvedTarget.guid &&
          !resolvedTarget.isOwner &&
          resolvedTarget.guid !== targetSummary.ownerGuid
        ) {
          guidToDelete = resolvedTarget.guid;
          nameToDelete = resolvedTarget.name;
        } else {
          // Fallback: find a non-Owner slot on target account that has 0 active DB users
          const nonOwnerCandidates = targetSummary.profiles.filter(
            (p, idx) => !p.isOwner && idx > 0 && p.guid !== targetSummary.ownerGuid,
          );
          const candidateLast = nonOwnerCandidates[nonOwnerCandidates.length - 1];
          if (candidateLast) {
            guidToDelete = candidateLast.guid;
            nameToDelete = candidateLast.name;
          }
        }

        if (!guidToDelete || guidToDelete === targetSummary.ownerGuid) {
          throw new Error(
            'Slot non-Owner di akun baru tidak dapat disiapkan untuk dihapus (hanya tersisa profil Owner). Hubungi admin untuk restock akun baru.',
          );
        }

        const delRes = await removeNetflixProfileHttp(targetCtx.cookieHeader, guidToDelete);
        if (delRes.rateLimited) {
          throw new Error('Netflix membatasi request saat menyiapkan slot akun baru (403/429). Coba lagi sebentar.');
        }
        if (delRes.expired) {
          throw new Error(`Sesi akun baru (${targetCtx.email}) ditolak saat menghapus slot profil kosong.`);
        }
        if (!delRes.ok) {
          throw new Error(
            `Gagal menyiapkan slot di akun baru (${nameToDelete || guidToDelete}): ${delRes.error || 'error tidak diketahui'}.`,
          );
        }

        beforeTargetGuids.delete(guidToDelete);
        deletedTargetName = nameToDelete || 'Slot Profil';
        await this.updateJobFields(tenantId, jobId, {
          target_profile_guid: guidToDelete,
          deleted_target_profile_name: deletedTargetName,
        });
        await new Promise((r) => setTimeout(r, 1200));
      }

      // STEP 3: Mint secondary session on source + Transfer/Copy Profile via HTTP
      await this.updateJobFields(tenantId, jobId, { current_step: 'TRANSFERRING' });

      const sourceBackupSessionData = sourceCtx.sessionData
        ? JSON.parse(JSON.stringify(sourceCtx.sessionData))
        : { cookies: [...sourceCtx.rawCookies] };

      const secondarySession = await mintSecondaryNetflixSessionViaNftoken(
        sourceCtx.rawCookies,
        sourceSetup.guids.ownerGuid,
      );
      const transferCookie =
        secondarySession.ok && secondarySession.cookieHeader
          ? secondarySession.cookieHeader
          : sourceCtx.cookieHeader;

      const transferRes = await transferNetflixProfileHttp(
        transferCookie,
        sourceProfileGuid,
        targetCtx.email,
        targetCtx.password,
      );

      // Preserve/restore source session cookies right away
      try {
        const origCheck = await fetchNetflixProfilesSummary(sourceCtx.cookieHeader);
        if (origCheck.ok && !origCheck.expired) {
          await this.accountService.importNetflixCookies(
            tenantId,
            String(job.source_account_id),
            sourceBackupSessionData,
          );
        } else if (secondarySession.ok && secondarySession.cookiesMap) {
          const restoredCookies = mergeUpdatedCookiesIntoArray(
            sourceCtx.rawCookies,
            secondarySession.cookiesMap,
          );
          await this.accountService.importNetflixCookies(
            tenantId,
            String(job.source_account_id),
            { ...sourceBackupSessionData, cookies: restoredCookies },
          );
        }
      } catch {
        // non-fatal cookie preservation error
      }

      if (!transferRes.ok) {
        throw new Error(transferRes.errorMessage || 'Transfer profil ditolak oleh Netflix.');
      }

      // STEP 4: Identify newly arrived profile GUID on Target + Auto-Restore PIN
      await new Promise((r) => setTimeout(r, 1500));
      let newTransferredGuid: string | null = null;
      try {
        const afterTargetSummary = await fetchNetflixProfilesSummary(targetCtx.cookieHeader);
        if (afterTargetSummary.ok && !afterTargetSummary.expired) {
          const newlyAdded = afterTargetSummary.profiles.find(
            (p) => !p.isOwner && !beforeTargetGuids.has(p.guid),
          );
          const matchedByName = afterTargetSummary.profiles.find(
            (p) =>
              !p.isOwner &&
              String(p.name || '').trim().toLowerCase() === sourceProfileName.trim().toLowerCase(),
          );
          newTransferredGuid = newlyAdded?.guid || matchedByName?.guid || null;
        }
      } catch {
        // continue gracefully
      }

      if (newTransferredGuid) {
        const dbUpdateTx = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(tenantId, dbUpdateTx);
          await this.postgresProvider.rawQuery(
            `
              UPDATE account_profile
              SET netflix_profile_guid = :guid,
                  name = :profName,
                  updated_at = NOW()
              WHERE id = :profileId
            `,
            {
              replacements: {
                guid: newTransferredGuid,
                profName: sourceProfileName,
                profileId: job.target_profile_id,
              },
              transaction: dbUpdateTx,
            },
          );
          await dbUpdateTx.commit();
        } catch {
          if (!(dbUpdateTx as any).finished) await dbUpdateTx.rollback();
        }
      }

      let pinRestored = false;
      if (oldPinToRestore && newTransferredGuid) {
        await this.updateJobFields(tenantId, jobId, {
          current_step: 'RESTORING_PIN',
          target_profile_guid: newTransferredGuid,
        });
        try {
          await this.accountService.updateNetflixProfilePin(
            tenantId,
            String(job.target_account_id),
            { profileGuid: newTransferredGuid, pin: oldPinToRestore },
          );
          pinRestored = true;
        } catch (pinErr: any) {
          this.logger.warn(
            `[NetflixRenewal] Gagal pasang ulang PIN di akun baru (${targetCtx.email}): ${pinErr?.message}`,
            'NetflixRenewalService',
          );
        }
      }

      // Always clear temporary PIN after attempt
      await this.updateJobFields(tenantId, jobId, {
        status: 'COMPLETED',
        current_step: 'DONE',
        target_profile_guid: newTransferredGuid || job.target_profile_guid,
        pin_restored: pinRestored,
        temp_encrypted_pin: null,
        error_message:
          oldPinToRestore && !pinRestored
            ? 'Profil berhasil dipindah, namun pemasangan ulang PIN otomatis gagal sementara. Silakan atur PIN ulang di Netflix.'
            : null,
        completed_at: new Date(),
      });

      this.accountService.invalidateNetflixDetailsCache(tenantId, String(job.source_account_id));
      this.accountService.invalidateNetflixDetailsCache(tenantId, String(job.target_account_id));
    } catch (err: any) {
      const msg = err?.message || 'Proses transfer profil gagal.';
      this.logger.error(
        `[NetflixRenewal] Job ${jobId} failed: ${msg}`,
        err?.stack,
        'NetflixRenewalService',
      );
      await this.updateJobFields(tenantId, jobId, {
        status: 'FAILED',
        error_message: msg,
      }).catch(() => {});
    } finally {
      this.releaseAccountLocks(lockKeys);
      this.runningJobIds.delete(jobId);
    }
  }

  async getRenewalStatusByVoucherCode(tenantId: string, voucherCode: string) {
    const cleanCode = String(voucherCode || '').trim();
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureSchemaInTx(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            j.id, j.voucher_id, j.status, j.current_step,
            j.source_profile_name, j.pin_removed, j.pin_restored,
            j.deleted_target_profile_name, j.error_message,
            j.attempts, j.created_at, j.updated_at, j.completed_at,
            v.renewal_mode,
            e_src.email AS source_email,
            e_tgt.email AS target_email
          FROM voucher v
          LEFT JOIN netflix_renewal_job j ON UPPER(j.voucher_id) = UPPER(v.id)
          LEFT JOIN account a_src ON a_src.id = j.source_account_id
          LEFT JOIN email e_src ON e_src.id = a_src.email_id
          LEFT JOIN account a_tgt ON a_tgt.id = j.target_account_id
          LEFT JOIN email e_tgt ON e_tgt.id = a_tgt.email_id
          WHERE UPPER(v.id) = UPPER(:code)
          LIMIT 1
        `,
        {
          replacements: { code: cleanCode },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      const row = rows?.[0];
      if (!row || row.renewal_mode !== 'RENEW_TRANSFER') {
        return { is_renewal: false, job: null };
      }

      return {
        is_renewal: true,
        job: row.id
          ? {
              id: row.id,
              voucher_id: row.voucher_id,
              status: row.status,
              current_step: row.current_step,
              source_email: row.source_email || null,
              source_profile_name: row.source_profile_name || null,
              target_email: row.target_email || null,
              pin_removed: Boolean(row.pin_removed),
              pin_restored: Boolean(row.pin_restored),
              deleted_target_profile_name: row.deleted_target_profile_name || null,
              error_message: row.error_message || null,
              attempts: Number(row.attempts || 0),
              created_at: row.created_at,
              updated_at: row.updated_at,
              completed_at: row.completed_at,
            }
          : null,
      };
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async retryRenewalJobByVoucher(
    tenantId: string,
    voucherCode: string,
    customerId?: string,
  ) {
    const cleanCode = String(voucherCode || '').trim();
    const tx = await this.postgresProvider.transaction();
    let jobId = '';
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureSchemaInTx(tenantId, tx);

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT j.*
          FROM netflix_renewal_job j
          WHERE UPPER(j.voucher_id) = UPPER(:code)
          LIMIT 1
          FOR UPDATE
        `,
        {
          replacements: { code: cleanCode },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      const job = rows?.[0];
      if (!job) throw new NotFoundException('Job perpanjangan tidak ditemukan.');
      if (customerId && String(job.customer_account_id || '') !== String(customerId)) {
        throw new UnauthorizedException('Anda tidak berhak mengulang job perpanjangan ini.');
      }
      if (job.status === 'COMPLETED') {
        await tx.commit();
        return { message: 'Transfer profil sudah selesai.', job_id: String(job.id), status: 'COMPLETED' };
      }
      if (job.status === 'RUNNING' && this.runningJobIds.has(String(job.id))) {
        await tx.commit();
        return { message: 'Proses transfer masih berjalan.', job_id: String(job.id), status: 'RUNNING' };
      }

      await this.postgresProvider.rawQuery(
        `UPDATE netflix_renewal_job SET status = 'QUEUED', error_message = NULL, updated_at = NOW() WHERE id = :id`,
        { replacements: { id: job.id }, transaction: tx },
      );
      jobId = String(job.id);
      await tx.commit();
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }

    this.triggerJobAsync(tenantId, jobId);
    return { message: 'Transfer profil dijadwalkan ulang.', job_id: jobId, status: 'QUEUED' };
  }

  async listAdminRenewalJobs(tenantId: string, status?: string, limit = 50) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit || 50)));
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      await this.ensureSchemaInTx(tenantId, tx);

      const cleanStatus = status && ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'].includes(status.toUpperCase())
        ? status.toUpperCase()
        : null;

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            j.id, j.voucher_id, j.status, j.current_step,
            j.source_profile_name, j.pin_removed, j.pin_restored,
            j.deleted_target_profile_name, j.error_message,
            j.attempts, j.created_at, j.updated_at, j.completed_at,
            ca.email AS customer_email,
            ca.full_name AS customer_name,
            e_src.email AS source_email,
            e_tgt.email AS target_email
          FROM netflix_renewal_job j
          LEFT JOIN customer_account ca ON ca.id = j.customer_account_id
          LEFT JOIN account a_src ON a_src.id = j.source_account_id
          LEFT JOIN email e_src ON e_src.id = a_src.email_id
          LEFT JOIN account a_tgt ON a_tgt.id = j.target_account_id
          LEFT JOIN email e_tgt ON e_tgt.id = a_tgt.email_id
          ${cleanStatus ? 'WHERE j.status = :status' : ''}
          ORDER BY j.created_at DESC
          LIMIT :limit
        `,
        {
          replacements: { ...(cleanStatus ? { status: cleanStatus } : {}), limit: safeLimit },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();
      return rows;
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }
}
