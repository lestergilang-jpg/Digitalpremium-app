import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Transaction as DbTransaction,
  Op,
  QueryTypes,
  WhereOptions,
} from 'sequelize';
import {
  ACCOUNT_PROFILE_REPOSITORY,
  ACCOUNT_REPOSITORY,
  ACCOUNT_USER_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
  TRANSACTION_ITEM_REPOSITORY,
  TRANSACTION_REPOSITORY,
} from 'src/constants/database.const';
import { NETFLIX_RESET_PASSWORD } from 'src/constants/task.const';
import { AccountProfile } from 'src/database/models/account-profile.model';
import { AccountUser } from 'src/database/models/account-user.model';
import { Account } from 'src/database/models/account.model';
import { Email } from 'src/database/models/email.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { TransactionItem } from 'src/database/models/transaction-item.model';
import { Transaction } from 'src/database/models/transaction.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { AccountService } from '../account/account.service';
import { NetflixResetPasswordMetadata } from '../account/types/netflix-reset-password-metadata.type';
import { AppLoggerService } from '../logger/logger.service';
import { TaskQueueService } from '../task-queue/task-queue.service';
import { NetflixResetPasswordPayload } from '../task-queue/types/task-context.type';
import { PaginationProvider } from '../utility/pagination.provider';
import { SnowflakeIdProvider } from '../utility/snowflake-id.provider';
import { BaseGetAllUrlQuery } from '../utility/types/base-get-all-url-query.type';
import { CreateAccountUserDto } from './dto/create-account-user.dto';
import { UpdateAccountUserDto } from './dto/update-account-user.dto';
import { IAccountUserGetFilter } from './filter/account-user-get.filter';

export interface ExpiringFollowupsQuery {
  within_hours?: number | string;
  include_expired_hours?: number | string;
  platform?: string;
  product_slug?: string;
  product_id?: string;
  has_whatsapp?: boolean | string;
  only_unfollowed?: boolean | string;
  search?: string;
  page?: number | string;
  limit?: number | string;
}

export interface MarkFollowupBody {
  channel?: string;
  note?: string;
  reset?: boolean;
}

@Injectable()
export class AccountUserService implements OnModuleInit {
  private readonly ensuredFollowupSchemas = new Set<string>();

  constructor(
    private readonly logger: AppLoggerService,
    private readonly paginationProvider: PaginationProvider,
    private readonly snowflakeIdProvider: SnowflakeIdProvider,
    private readonly postgresProvider: PostgresProvider,
    private readonly taskQueueService: TaskQueueService,
    private readonly accountService: AccountService,
    @Inject(ACCOUNT_REPOSITORY)
    private readonly accountRepository: typeof Account,
    @Inject(ACCOUNT_USER_REPOSITORY)
    private readonly accountUserRepository: typeof AccountUser,
    @Inject(ACCOUNT_PROFILE_REPOSITORY)
    private readonly accountProfileRepository: typeof AccountProfile,
    @Inject(TRANSACTION_REPOSITORY)
    private readonly transactionRepository: typeof Transaction,
    @Inject(TRANSACTION_ITEM_REPOSITORY)
    private readonly transactionItemRepository: typeof TransactionItem,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant
  ) {}

  private async syncAccountBatchEndDate(accountId: string, transaction: DbTransaction) {
    const query = `
      WITH max_expiry AS (
        SELECT MAX(au.expired_at) as max_expired_at
        FROM account_user au
        JOIN account_profile ap ON ap.id = au.account_profile_id
        WHERE ap.account_id = :accountId AND au.status = 'active'
      )
      UPDATE account a
      SET batch_end_date = (SELECT max_expired_at FROM max_expiry)
      WHERE a.id = :accountId;
    `;

    await this.postgresProvider.rawQuery(query, {
      type: QueryTypes.UPDATE,
      replacements: { accountId },
      transaction,
    });
  }

  async findAll(
    tenantId: string,
    pagination?: BaseGetAllUrlQuery,
    filter?: IAccountUserGetFilter,
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const { limit, offset, order }
        = this.paginationProvider.generatePaginationQuery(pagination);

      const whereOptions: WhereOptions = {};
      if (filter?.name) {
        whereOptions.name = { [Op.iLike]: `%${filter.name}%` };
      }
      if (filter?.account_id) {
        whereOptions.account_id = filter.account_id;
      }

      const accountUsers = await this.accountUserRepository.findAndCountAll({
        where: whereOptions,
        order,
        limit,
        offset,
        include: [
          { model: AccountProfile, as: 'profile' },
          {
            model: Account,
            as: 'account',
            include: [
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        transaction,
      });

      await transaction.commit();
      return this.paginationProvider.generatePaginationResponse(
        accountUsers.rows,
        accountUsers.count,
        pagination,
      );
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async findOne(tenantId: string, accountUserId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const accountUser = await this.accountUserRepository.findOne({
        where: { id: accountUserId },
        include: [
          { model: AccountProfile, as: 'profile' },
          {
            model: Account,
            as: 'account',
            include: [
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        transaction,
      });

      if (!accountUser) {
        throw new NotFoundException(
          `accountUser dengan id: ${accountUserId} tidak ditemukan`,
        );
      }

      await transaction.commit();
      return accountUser;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(
    tenantId: string,
    createAccountUserDto: CreateAccountUserDto,
    dbTransaction?: DbTransaction,
  ) {
    let accountUser: AccountUser | null;
    const {
      transaction: userTransaction,
      product_variant_id,
      account_profile_id,
      ...accountUserData
    } = createAccountUserDto;
    const transaction = dbTransaction || await this.postgresProvider.transaction();
    try {
      if (!dbTransaction) {
        await this.postgresProvider.setSchema(tenantId, transaction);
      }

      const userProfile: {
        account_id: string | null;
        account_profile_id: string | null;
      } = {
        account_id: null,
        account_profile_id: null,
      };

      const accountTable = 'account';
      const accountProfileTable = 'account_profile';
      const accountUserTable = 'account_user';
      const productVariantTable = 'product_variant';

      if (account_profile_id) {
        const accountProfile = await this.accountProfileRepository.findOne({
          where: { id: account_profile_id },
          include: [{ model: Account, as: 'account' }],
          transaction,
        });

        if (!accountProfile) {
          throw new NotFoundException('Account Profile not found');
        }

        if (accountProfile.account.status === 'disable' || accountProfile.account.status === 'banned') {
          throw new UnprocessableEntityException('Akun sedang dinonaktifkan/banned');
        }

        const userCount = await this.accountUserRepository.count({
          where: { account_profile_id, status: 'active' },
          transaction,
        });

        if (userCount >= accountProfile.dataValues.max_user) {
          throw new UnprocessableEntityException(
            `Profil sudah penuh. maksimal: ${accountProfile.dataValues.max_user} user`,
          );
        }

        userProfile.account_id = accountProfile.dataValues.account_id;
        userProfile.account_profile_id = accountProfile.id;
      }
      else {
        // GENERATE PROFILE
        const sqlQuery = `WITH now_ts AS (
            SELECT NOW() AS current_time
          ),
          candidate_stats AS (
            SELECT
              ap.id AS profile_id,
              ap.account_id,
              pv.cooldown,
              ap.max_user,
              a.subscription_expiry,
              a.updated_at AS account_updated_at,
              COUNT(au.id) AS current_user_count,
              MAX(au.created_at) AS last_user_created_at
            FROM
              ${accountProfileTable} AS ap
              JOIN ${accountTable} AS a ON ap.account_id = a.id
              JOIN ${productVariantTable} AS pv ON a.product_variant_id = pv.id
              LEFT JOIN ${accountUserTable} AS au
                ON ap.id = au.account_profile_id
                AND au.status = 'active'
              WHERE
                a.product_variant_id = ?
                AND ap.allow_generate = true
                AND a.status NOT IN ('disable', 'banned')
                AND a.freeze_until IS NULL
            GROUP BY
              ap.id, pv.cooldown, ap.max_user, ap.account_id, a.subscription_expiry, a.updated_at
          )
          SELECT
            cs.profile_id AS "candidateProfileId",
            cs.account_id AS "accountId",
            CASE
              WHEN (
                cs.last_user_created_at IS NULL OR
                n.current_time - cs.last_user_created_at > (cs.cooldown / 1000) * INTERVAL '1 second'
              ) THEN 'available'
              ELSE 'cooldown'
            END AS status
          FROM
            candidate_stats AS cs
            CROSS JOIN now_ts n
          WHERE
            cs.current_user_count < cs.max_user
          ORDER BY
            -- 1. Utamakan yang tidak sedang cooldown
            CASE
              WHEN (
                cs.last_user_created_at IS NULL OR
                n.current_time - cs.last_user_created_at > (cs.cooldown / 1000) * INTERVAL '1 second'
              ) THEN 1
              ELSE 2
            END ASC,
            -- 2. Smart Expiry Priority - H-1, H-2 didahulukan
            CASE
              WHEN cs.subscription_expiry <= n.current_time + INTERVAL '2 days' THEN 1
              ELSE 2
            END ASC,
            -- 3. FIFO Anti-Spam (Siapa yang lebih lama stand-by/ready/enabled)
            cs.account_updated_at ASC,
            -- 4. Expiry Secondary (Tie-breaker)
            cs.subscription_expiry ASC,
            -- 4. Jika semua sama, prioritaskan profile yang sudah mulai terisi (opsional, tetap dipertahankan)
            CASE
              WHEN cs.current_user_count > 0 THEN 0
              ELSE 1
            END ASC,
            cs.profile_id ASC
          LIMIT 1;`;
        const results = (await this.postgresProvider.rawQuery(sqlQuery, {
          transaction,
          raw: true,
          type: QueryTypes.SELECT,
          replacements: [product_variant_id],
        })) as {
          candidateProfileId: string;
          accountId: string;
          status: string;
        }[];

        if (!results.length) {
          throw new NotFoundException('NOT_AVAILABLE');
        }

        if (results[0].status === 'cooldown') {
          throw new UnprocessableEntityException('COOLDOWN');
        }

        userProfile.account_id = String(results[0].accountId);
        userProfile.account_profile_id = String(results[0].candidateProfileId);
      }

      if (!userProfile.account_id || !userProfile.account_profile_id) {
        throw new NotFoundException('NOT_AVAILABLE');
      }

      const productVariant = await this.productVariantRepository.findOne({ where: { id: product_variant_id }, transaction });

      if (!productVariant) {
        throw new NotFoundException('NOT_AVAILABLE');
      }

      const expired_at = createAccountUserDto.expired_at
        ? createAccountUserDto.expired_at
        : new Date(Date.now() + Number.parseInt(productVariant.dataValues.duration as unknown as string));

      const newUser = await this.accountUserRepository.create(
        {
          name: accountUserData.name,
          status: accountUserData.status ? accountUserData.status : 'active',
          account_id: userProfile.account_id,
          account_profile_id: userProfile.account_profile_id,
          expired_at,
        },
        { transaction },
      );

      accountUser = await this.accountUserRepository.findOne({
        where: { id: newUser.id },
        attributes: ['id'],
        transaction,
      });

      if (!accountUser) {
        throw new NotFoundException('Account user not found');
      }

      if (userTransaction) {
        const accountWithProduct = await this.accountRepository.findOne({
          where: { id: userProfile.account_id },
          attributes: ['id'],
          include: [
            {
              model: ProductVariant,
              as: 'product_variant',
              required: true,
              attributes: ['id', 'name'],
              include: [
                {
                  model: Product,
                  as: 'product',
                  required: true,
                  attributes: ['id', 'name'],
                },
              ],
            },
          ],
          raw: true,
          nest: true,
          transaction,
        });

        if (!accountWithProduct) {
          throw new BadRequestException(
            'Gagal membuat transaksi: Product not found',
          );
        }

        const transactionId = this.snowflakeIdProvider.generateId();
        const newUserTransaction = await this.transactionRepository.create(
          {
            id: transactionId,
            customer: accountUserData.name,
            ...userTransaction,
            mdr_fee: 0,
            platform_fee: 0,
            net_profit: userTransaction.total_price || 0,
          },
          { transaction },
        );

        const productName = `${accountWithProduct.product_variant.product.name} ${accountWithProduct.product_variant.name}`;
        await this.transactionItemRepository.create(
          {
            transaction_id: newUserTransaction.id,
            name: productName,
            account_user_id: accountUser.id,
          },
          { transaction },
        );
      }

      const accountUpdateQuery = `
          UPDATE ${accountTable}
          SET
              status = 'active',
              batch_start_date = COALESCE(${accountTable}.batch_start_date, NOW())
          FROM
              ${productVariantTable} AS pv
          WHERE
              ${accountTable}.product_variant_id = pv.id
              AND ${accountTable}.id = :accountId
              AND pv.id = :pvId;
      `;

      await this.postgresProvider.rawQuery(accountUpdateQuery, {
        transaction,
        type: QueryTypes.UPDATE,
        replacements: {
          accountId: userProfile.account_id,
          pvId: product_variant_id,
        },
      });

      await this.syncAccountBatchEndDate(userProfile.account_id, transaction);

      accountUser = await this.accountUserRepository.findOne({
        where: { id: newUser.id },
        include: [
          { model: AccountProfile, as: 'profile' },
          {
            model: Account,
            as: 'account',
            include: [
              { model: Email, as: 'email' },
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        transaction,
      });

      if (!accountUser) {
        throw new NotFoundException('Account user not found');
      }

      if (!dbTransaction) {
        await transaction.commit();
      }
    }
    catch (error) {
      if (!dbTransaction) {
        await transaction.rollback();
      }
      throw error;
    }

    if (accountUser) {
      this.accountService.registerAutomaticTasks(
        tenantId,
        accountUser.account,
      ).catch(err => this.logger.error(`Failed to register tasks: ${err.message}`, err.stack, 'AccountUserService'));
    }

    return accountUser;
  }

  async update(
    tenantId: string,
    accountUserId: string,
    updateAccountUserDto: UpdateAccountUserDto,
  ) {
    const { account_profile_id, ...accountUserData } = updateAccountUserDto;

    const transaction = await this.postgresProvider.transaction();
    let accountUserUpdate: AccountUser | null = null;
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const accountUser = await this.accountUserRepository.findOne({
        where: { id: accountUserId },
        transaction,
      });

      if (!accountUser) {
        throw new NotFoundException(
          `accountUser dengan id: ${accountUserId} tidak ditemukan`,
        );
      }

      const updateData: {
        name?: string;
        status?: string;
        account_id?: string;
        account_profile_id?: string;
        expired_at?: Date;
      } = { ...accountUserData };

      if (account_profile_id) {
        const accountProfile = await this.accountProfileRepository.findOne({
          where: { id: account_profile_id },
          transaction,
        });

        if (!accountProfile) {
          throw new NotFoundException('Account Profile not found');
        }

        const userCount = await this.accountUserRepository.count({
          where: { account_profile_id, status: 'active' },
          transaction,
        });

        if (userCount >= accountProfile.dataValues.max_user) {
          throw new UnprocessableEntityException(
            `Profil sudah penuh. maksimal: ${accountProfile.dataValues.max_user} user`,
          );
        }

        updateData.account_id = accountProfile.account_id;
        updateData.account_profile_id = account_profile_id;
      }

      await accountUser.update(updateData, { transaction });

      await this.syncAccountBatchEndDate(accountUser.dataValues.account_id, transaction);

      accountUserUpdate = await this.accountUserRepository.findOne({
        where: { id: accountUserId },
        include: [
          { model: AccountProfile, as: 'profile' },
          {
            model: Account,
            as: 'account',
            include: [
              { model: Email, as: 'email' },
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              },
            ],
          },
        ],
        transaction,
      });

      await transaction.commit();
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }

    if (accountUserUpdate) {
      this.accountService.registerAutomaticTasks(
        tenantId,
        accountUserUpdate.account,
      ).catch(err => this.logger.error(`Failed to register tasks: ${err.message}`, err.stack, 'AccountUserService'));
    }

    return accountUserUpdate;
  }

  async remove(tenantId: string, accountUserId: string) {
    const transaction = await this.postgresProvider.transaction();
    let accountId: string | null = null;
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const accountUser = await this.accountUserRepository.findOne({
        where: { id: accountUserId },
        transaction,
      });

      if (!accountUser) {
        throw new NotFoundException(
          `accountUser dengan id: ${accountUserId} tidak ditemukan`,
        );
      }

      accountId = accountUser.dataValues.account_id;
      await accountUser.destroy({ transaction });
      await this.syncAccountBatchEndDate(accountId, transaction);
      await transaction.commit();
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }

    if (!accountId)
      return;

    const accountUpdate = await this.accountRepository.findOne({
      where: { id: accountId },
      include: [
        { model: Email, as: 'email' },
        {
          model: ProductVariant,
          as: 'product_variant',
          include: [{ model: Product, as: 'product' }],
        },
      ],
    });

    if (accountUpdate) {
      this.accountService.registerAutomaticTasks(
        tenantId,
        accountUpdate,
      ).catch(err => this.logger.error(`Failed to register tasks: ${err.message}`, err.stack, 'AccountUserService'));
    }
  }

  async onModuleInit() {
    // Pastikan kolom follow-up tersedia di semua schema tenant (metadata-only, aman & idempoten)
    try {
      const tenants = (await this.postgresProvider.rawQuery(
        `SELECT id FROM master.tenant`,
        { type: QueryTypes.SELECT },
      )) as unknown as Array<{ id: string }>;
      for (const t of tenants) {
        if (t?.id) {
          await this.ensureFollowupColumns(t.id).catch(() => {});
        }
      }
    }
    catch (err: any) {
      this.logger.warn(
        `Skip auto-ensure followup columns on init: ${err.message}`,
        'AccountUserService',
      );
    }
  }

  private async ensureFollowupColumns(tenantId: string): Promise<void> {
    if (this.ensuredFollowupSchemas.has(tenantId)) return;
    if (!/^[\w-]+$/.test(tenantId)) return;

    const schemaCheck: any[] = await this.postgresProvider.rawQuery(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = :schema AND table_name = 'account_user' LIMIT 1`,
      { replacements: { schema: tenantId }, type: QueryTypes.SELECT },
    );
    if (!schemaCheck.length) return;

    await this.postgresProvider.rawQuery(
      `
        ALTER TABLE "${tenantId}"."account_user"
          ADD COLUMN IF NOT EXISTS "followup_sent_at" TIMESTAMP WITH TIME ZONE NULL,
          ADD COLUMN IF NOT EXISTS "followup_count" INTEGER NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS "followup_channel" VARCHAR(50) NULL,
          ADD COLUMN IF NOT EXISTS "followup_note" TEXT NULL;
      `,
      { type: QueryTypes.RAW },
    );
    this.ensuredFollowupSchemas.add(tenantId);
  }

  private normalizeWhatsAppNumber(raw?: string | null): string | null {
    if (!raw) return null;
    const digits = String(raw).replace(/\D/g, '');
    if (digits.length < 8) return null;
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    if (digits.startsWith('62')) return digits;
    if (digits.startsWith('8')) return `62${digits}`;
    return digits;
  }

  private formatWibDateTime(date?: Date | string | null): string {
    if (!date) return '-';
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '-';
    const formatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    return `${formatted.replace(' pukul', '')} WIB`;
  }

  private resolveSourceChannel(platform?: string | null, voucherId?: string | null): {
    channel: 'landing_voucher' | 'shopee_voucher' | 'shopee_direct' | 'dashboard_voucher' | 'whatsapp' | 'manual';
    label: string;
  } {
    const plat = (platform || '').trim().toLowerCase();
    if (plat === 'landing') {
      return { channel: 'landing_voucher', label: 'Landing Page' };
    }
    if (plat.includes('shopee')) {
      return voucherId
        ? { channel: 'shopee_voucher', label: 'Shopee (Voucher)' }
        : { channel: 'shopee_direct', label: 'Shopee (Direct Account)' };
    }
    if (voucherId) {
      return { channel: 'dashboard_voucher', label: 'Dashboard (Voucher)' };
    }
    if (plat.includes('whatsapp') || plat === 'wa') {
      return { channel: 'whatsapp', label: 'WhatsApp' };
    }
    return {
      channel: 'manual',
      label: platform ? platform : 'Manual / Dashboard',
    };
  }

  private parseMovedUserName(rawName?: string | null): {
    displayName: string;
    movedFromNote: string | null;
  } {
    const name = (rawName || '').trim();
    const marker = ' | Pindahan dari ';
    const idx = name.indexOf(marker);
    if (idx >= 0) {
      return {
        displayName: name.slice(0, idx).trim(),
        movedFromNote: name.slice(idx + marker.length).trim(),
      };
    }
    return { displayName: name, movedFromNote: null };
  }

  private buildDefaultFollowupMessage(params: {
    buyerName: string;
    productLabel: string;
    expiredAt?: Date | string | null;
    isExpired: boolean;
  }): string {
    const expiredText = this.formatWibDateTime(params.expiredAt);
    const statusLine = params.isExpired
      ? `Masa aktif langganan *${params.productLabel}* Kakak telah berakhir pada *${expiredText}*.`
      : `Masa aktif langganan *${params.productLabel}* Kakak akan segera berakhir pada *${expiredText}*.`;

    return `Halo Kak ${params.buyerName},\n\n${statusLine}\n\nApakah Kakak ingin memperpanjang langganannya? Balas pesan ini ya Kak biar langsung kami bantu proses 😊\n\nTerima kasih!`;
  }

  private mapOrderDetailRow(row: any) {
    const { displayName, movedFromNote } = this.parseMovedUserName(row.user_name);
    const source = this.resolveSourceChannel(row.txn_platform, row.voucher_id);

    const rawEmail = row.voucher_email ? String(row.voucher_email).trim() : '';
    const buyerEmail = rawEmail && rawEmail !== '-' && rawEmail.includes('@') ? rawEmail : null;
    const buyerName =
      (row.voucher_buyer_name && String(row.voucher_buyer_name).trim())
      || (row.txn_customer && String(row.txn_customer).trim())
      || displayName
      || '-';

    const rawWhatsapp =
      (row.voucher_whatsapp && String(row.voucher_whatsapp).trim())
      || (row.txn_whatsapp && String(row.txn_whatsapp).trim())
      || null;
    const whatsappE164 = this.normalizeWhatsAppNumber(rawWhatsapp);

    const nowMs = Date.now();
    const expiredMs = row.expired_at ? new Date(row.expired_at).getTime() : null;
    const remainingHours = expiredMs !== null ? Number(((expiredMs - nowMs) / (1000 * 60 * 60)).toFixed(2)) : null;
    const isExpired = expiredMs !== null ? expiredMs <= nowMs : false;
    const isExpiringSoon = remainingHours !== null && remainingHours > 0 && remainingHours <= 24;

    const productName = row.product_name || '';
    const variantName = row.variant_name || '';
    const productLabel = [productName, variantName].filter(Boolean).join(' - ') || 'Langganan';
    const durationDays = row.variant_duration
      ? Math.max(1, Math.round(Number(row.variant_duration) / (1000 * 60 * 60 * 24)))
      : null;

    const defaultMessage = this.buildDefaultFollowupMessage({
      buyerName,
      productLabel,
      expiredAt: row.expired_at,
      isExpired,
    });
    const waUrl = whatsappE164
      ? `https://wa.me/${whatsappE164}?text=${encodeURIComponent(defaultMessage)}`
      : null;

    return {
      user: {
        id: String(row.user_id),
        name: row.user_name,
        display_name: displayName,
        moved_from_note: movedFromNote,
        status: row.user_status,
        created_at: row.user_created_at,
        expired_at: row.expired_at,
        remaining_hours: remainingHours,
        is_expiring_soon: isExpiringSoon,
        is_expired: isExpired,
        is_reminder_sent: Boolean(row.is_reminder_sent),
        followup_sent_at: row.followup_sent_at || null,
        followup_count: Number(row.followup_count || 0),
        followup_channel: row.followup_channel || null,
        followup_note: row.followup_note || null,
      },
      account: {
        id: String(row.account_id),
        email: row.account_email || null,
        profile_id: row.profile_id ? String(row.profile_id) : null,
        profile_name: row.profile_name || null,
        product_id: row.product_id ? String(row.product_id) : null,
        product_name: productName || null,
        product_slug: row.product_slug || null,
        variant_id: row.variant_id ? String(row.variant_id) : null,
        variant_name: variantName || null,
        duration_days: durationDays,
      },
      order: {
        source_channel: source.channel,
        source_label: source.label,
        platform: row.txn_platform || null,
        transaction_id: row.txn_id || null,
        shop_id: row.shop_id ? String(row.shop_id) : null,
        shop_name: row.shop_name || null,
        total_price: row.total_price !== null && row.total_price !== undefined ? Number(row.total_price) : null,
        ordered_at: row.txn_created_at || row.user_created_at || null,
      },
      voucher: row.voucher_id
        ? {
            id: row.voucher_id,
            status: row.voucher_status,
            created_at: row.voucher_created_at,
            used_at: row.voucher_used_at,
            expired_at: row.voucher_expired_at,
          }
        : null,
      buyer: {
        name: buyerName,
        email: buyerEmail,
        whatsapp: rawWhatsapp,
        whatsapp_e164: whatsappE164,
      },
      followup: {
        can_whatsapp: Boolean(whatsappE164),
        default_message: defaultMessage,
        wa_url: waUrl,
      },
    };
  }

  async getOrderDetail(tenantId: string, accountUserId: string) {
    await this.ensureFollowupColumns(tenantId);

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const rows: any[] = await this.postgresProvider.rawQuery(
        `
          SELECT
            au.id AS user_id,
            au.name AS user_name,
            au.status AS user_status,
            au.created_at AS user_created_at,
            au.expired_at AS expired_at,
            au.is_reminder_sent AS is_reminder_sent,
            au.followup_sent_at AS followup_sent_at,
            au.followup_count AS followup_count,
            au.followup_channel AS followup_channel,
            au.followup_note AS followup_note,
            a.id AS account_id,
            e.email AS account_email,
            ap.id AS profile_id,
            ap.name AS profile_name,
            p.id AS product_id,
            p.name AS product_name,
            p.slug AS product_slug,
            pv.id AS variant_id,
            pv.name AS variant_name,
            pv.duration AS variant_duration,
            t.id AS txn_id,
            t.customer AS txn_customer,
            t.platform AS txn_platform,
            t.buyer_whatsapp AS txn_whatsapp,
            t.total_price AS total_price,
            t.created_at AS txn_created_at,
            s.id AS shop_id,
            s.name AS shop_name,
            v.id AS voucher_id,
            v.status AS voucher_status,
            v.buyer_name AS voucher_buyer_name,
            v.buyer_email AS voucher_email,
            v.buyer_whatsapp AS voucher_whatsapp,
            v.created_at AS voucher_created_at,
            v.used_at AS voucher_used_at,
            v.expired_at AS voucher_expired_at
          FROM account_user au
          JOIN account a ON a.id = au.account_id
          LEFT JOIN email e ON e.id = a.email_id
          LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
          LEFT JOIN product_variant pv ON pv.id = a.product_variant_id
          LEFT JOIN product p ON p.id = pv.product_id
          LEFT JOIN LATERAL (
            SELECT ti.*
            FROM transaction_item ti
            WHERE ti.account_user_id = au.id
            ORDER BY ti.id DESC
            LIMIT 1
          ) ti ON true
          LEFT JOIN transaction t ON t.id = ti.transaction_id
          LEFT JOIN shop s ON s.id = t.shop_id
          LEFT JOIN LATERAL (
            SELECT v.*
            FROM voucher v
            WHERE v.transaction_item_id = ti.id
            ORDER BY v.created_at DESC
            LIMIT 1
          ) v ON true
          WHERE au.id = :accountUserId
          LIMIT 1
        `,
        {
          replacements: { accountUserId },
          type: QueryTypes.SELECT,
          transaction,
        },
      );

      await transaction.commit();

      if (!rows.length) {
        throw new NotFoundException(`Account user dengan id: ${accountUserId} tidak ditemukan`);
      }

      return this.mapOrderDetailRow(rows[0]);
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async getExpiringFollowups(tenantId: string, query: ExpiringFollowupsQuery = {}) {
    await this.ensureFollowupColumns(tenantId);

    const parseBool = (val: boolean | string | undefined, fallback: boolean): boolean => {
      if (val === undefined || val === null || val === '') return fallback;
      if (typeof val === 'boolean') return val;
      const lowered = String(val).trim().toLowerCase();
      if (lowered === 'false' || lowered === '0' || lowered === 'no') return false;
      if (lowered === 'true' || lowered === '1' || lowered === 'yes') return true;
      return fallback;
    };

    const withinHoursRaw = Number(query.within_hours ?? 24);
    const withinHours = Number.isFinite(withinHoursRaw)
      ? Math.min(Math.max(withinHoursRaw, 1), 720)
      : 24;

    const includeExpiredRaw = Number(query.include_expired_hours ?? 0);
    const includeExpiredHours = Number.isFinite(includeExpiredRaw)
      ? Math.min(Math.max(includeExpiredRaw, 0), 168)
      : 0;

    const pageRaw = Number(query.page ?? 1);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;

    const limitRaw = Number(query.limit ?? 50);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 200)
      : 50;
    const offset = (page - 1) * limit;

    const hasWhatsapp = parseBool(query.has_whatsapp, true);
    const onlyUnfollowed = parseBool(query.only_unfollowed, true);
    const platform = (query.platform || 'all').trim().toLowerCase();
    const productSlug = query.product_slug?.trim() || '';
    const productId = query.product_id?.trim() || '';
    const search = query.search?.trim() || '';

    const whereClauses: string[] = [
      `LOWER(au.status) = 'active'`,
      `au.expired_at IS NOT NULL`,
      `au.expired_at <= NOW() + (:withinHours * INTERVAL '1 hour')`,
      `au.expired_at >= NOW() - (:includeExpiredHours * INTERVAL '1 hour')`,
    ];

    const replacements: Record<string, any> = {
      withinHours,
      includeExpiredHours,
      limit,
      offset,
    };

    if (onlyUnfollowed) {
      whereClauses.push(`au.followup_sent_at IS NULL`);
    }

    if (hasWhatsapp) {
      whereClauses.push(
        `LENGTH(REGEXP_REPLACE(COALESCE(NULLIF(TRIM(v.buyer_whatsapp), ''), NULLIF(TRIM(t.buyer_whatsapp), ''), ''), '[^0-9]', '', 'g')) >= 8`,
      );
    }

    if (platform && platform !== 'all') {
      if (platform === 'landing' || platform === 'landing_voucher') {
        whereClauses.push(`LOWER(COALESCE(t.platform, '')) = 'landing'`);
      }
      else if (platform === 'shopee') {
        whereClauses.push(`LOWER(COALESCE(t.platform, '')) LIKE '%shopee%'`);
      }
      else if (platform === 'shopee_voucher') {
        whereClauses.push(`LOWER(COALESCE(t.platform, '')) LIKE '%shopee%' AND v.id IS NOT NULL`);
      }
      else if (platform === 'shopee_direct') {
        whereClauses.push(`LOWER(COALESCE(t.platform, '')) LIKE '%shopee%' AND v.id IS NULL`);
      }
      else if (platform === 'manual' || platform === 'dashboard') {
        whereClauses.push(`LOWER(COALESCE(t.platform, '')) NOT IN ('landing', 'shopee')`);
      }
    }

    if (productSlug) {
      whereClauses.push(`(LOWER(COALESCE(p.slug, '')) = LOWER(:productSlug) OR LOWER(COALESCE(p.name, '')) ILIKE :productNameLike)`);
      replacements.productSlug = productSlug;
      replacements.productNameLike = `%${productSlug}%`;
    }

    if (productId) {
      whereClauses.push(`p.id = :productId`);
      replacements.productId = productId;
    }

    if (search) {
      whereClauses.push(`(
        au.name ILIKE :searchLike
        OR COALESCE(v.buyer_name, '') ILIKE :searchLike
        OR COALESCE(t.customer, '') ILIKE :searchLike
        OR COALESCE(v.buyer_whatsapp, '') ILIKE :searchLike
        OR COALESCE(t.buyer_whatsapp, '') ILIKE :searchLike
        OR COALESCE(v.id, '') ILIKE :searchLike
        OR COALESCE(e.email, '') ILIKE :searchLike
      )`);
      replacements.searchLike = `%${search}%`;
    }

    const baseFromSql = `
      FROM account_user au
      JOIN account a ON a.id = au.account_id
      LEFT JOIN email e ON e.id = a.email_id
      LEFT JOIN account_profile ap ON ap.id = au.account_profile_id
      LEFT JOIN product_variant pv ON pv.id = a.product_variant_id
      LEFT JOIN product p ON p.id = pv.product_id
      LEFT JOIN LATERAL (
        SELECT ti.*
        FROM transaction_item ti
        WHERE ti.account_user_id = au.id
        ORDER BY ti.id DESC
        LIMIT 1
      ) ti ON true
      LEFT JOIN transaction t ON t.id = ti.transaction_id
      LEFT JOIN shop s ON s.id = t.shop_id
      LEFT JOIN LATERAL (
        SELECT v.*
        FROM voucher v
        WHERE v.transaction_item_id = ti.id
        ORDER BY v.created_at DESC
        LIMIT 1
      ) v ON true
      WHERE ${whereClauses.join(' AND ')}
    `;

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const countRows: any[] = await this.postgresProvider.rawQuery(
        `SELECT COUNT(*) AS total ${baseFromSql}`,
        { replacements, type: QueryTypes.SELECT, transaction },
      );
      const total = Number(countRows?.[0]?.total || 0);

      const rows: any[] = await this.postgresProvider.rawQuery(
        `
          SELECT
            au.id AS user_id,
            au.name AS user_name,
            au.status AS user_status,
            au.created_at AS user_created_at,
            au.expired_at AS expired_at,
            au.is_reminder_sent AS is_reminder_sent,
            au.followup_sent_at AS followup_sent_at,
            au.followup_count AS followup_count,
            au.followup_channel AS followup_channel,
            au.followup_note AS followup_note,
            a.id AS account_id,
            e.email AS account_email,
            ap.id AS profile_id,
            ap.name AS profile_name,
            p.id AS product_id,
            p.name AS product_name,
            p.slug AS product_slug,
            pv.id AS variant_id,
            pv.name AS variant_name,
            pv.duration AS variant_duration,
            t.id AS txn_id,
            t.customer AS txn_customer,
            t.platform AS txn_platform,
            t.buyer_whatsapp AS txn_whatsapp,
            t.total_price AS total_price,
            t.created_at AS txn_created_at,
            s.id AS shop_id,
            s.name AS shop_name,
            v.id AS voucher_id,
            v.status AS voucher_status,
            v.buyer_name AS voucher_buyer_name,
            v.buyer_email AS voucher_email,
            v.buyer_whatsapp AS voucher_whatsapp,
            v.created_at AS voucher_created_at,
            v.used_at AS voucher_used_at,
            v.expired_at AS voucher_expired_at
          ${baseFromSql}
          ORDER BY au.expired_at ASC
          LIMIT :limit OFFSET :offset
        `,
        { replacements, type: QueryTypes.SELECT, transaction },
      );

      await transaction.commit();

      const items = rows.map((row) => {
        const detail = this.mapOrderDetailRow(row);
        return {
          user_id: detail.user.id,
          buyer_name: detail.buyer.name,
          buyer_email: detail.buyer.email,
          buyer_whatsapp: detail.buyer.whatsapp_e164 || detail.buyer.whatsapp,
          buyer_whatsapp_raw: detail.buyer.whatsapp,
          source_channel: detail.order.source_channel,
          source_label: detail.order.source_label,
          platform: detail.order.platform,
          shop_name: detail.order.shop_name,
          transaction_id: detail.order.transaction_id,
          total_price: detail.order.total_price,
          voucher_code: detail.voucher?.id || null,
          product_id: detail.account.product_id,
          product_name: detail.account.product_name,
          product_slug: detail.account.product_slug,
          variant_name: detail.account.variant_name,
          duration_days: detail.account.duration_days,
          account_id: detail.account.id,
          account_email: detail.account.email,
          profile_name: detail.account.profile_name,
          expired_at: detail.user.expired_at,
          remaining_hours: detail.user.remaining_hours,
          is_expired: detail.user.is_expired,
          followup_sent_at: detail.user.followup_sent_at,
          followup_count: detail.user.followup_count,
          followup_channel: detail.user.followup_channel,
          followup_note: detail.user.followup_note,
          wa_url: detail.followup.wa_url,
          suggested_message: detail.followup.default_message,
        };
      });

      return {
        summary: {
          total,
          within_hours: withinHours,
          include_expired_hours: includeExpiredHours,
          platform,
          product_slug: productSlug || null,
          has_whatsapp: hasWhatsapp,
          only_unfollowed: onlyUnfollowed,
        },
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
        },
        items,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async markFollowedUp(tenantId: string, accountUserId: string, body: MarkFollowupBody = {}) {
    await this.ensureFollowupColumns(tenantId);

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existing = await this.accountUserRepository.findByPk(accountUserId, { transaction });
      if (!existing) {
        throw new NotFoundException(`Account user dengan id: ${accountUserId} tidak ditemukan`);
      }

      if (body.reset) {
        await existing.update(
          {
            followup_sent_at: null,
            followup_channel: null,
            followup_note: null,
          },
          { transaction },
        );
      }
      else {
        const nextCount = Number(existing.dataValues.followup_count || 0) + 1;
        await existing.update(
          {
            followup_sent_at: new Date(),
            followup_count: nextCount,
            followup_channel: body.channel?.trim() || 'wa_manual',
            followup_note: body.note !== undefined ? body.note : existing.dataValues.followup_note,
          },
          { transaction },
        );
      }

      await transaction.commit();

      return {
        success: true,
        user_id: String(existing.id),
        followup_sent_at: existing.followup_sent_at || null,
        followup_count: Number(existing.followup_count || 0),
        followup_channel: existing.followup_channel || null,
        followup_note: existing.followup_note || null,
      };
    }
    catch (error) {
      if (!(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  // TODO: move to other account
}
