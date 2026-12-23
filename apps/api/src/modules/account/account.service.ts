import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op, Order, QueryTypes, WhereOptions, Sequelize } from 'sequelize';
import {
  ACCOUNT_REPOSITORY,
  ACCOUNT_PROFILE_REPOSITORY,
  ACCOUNT_USER_REPOSITORY,
  ACCOUNT_CAPITAL_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
  EMAIL_REPOSITORY,
  ACCOUNT_LABEL_REPOSITORY,
  ACCOUNT_USER_MOVE_HISTORY_REPOSITORY,
  SHORT_URL_REPOSITORY,
  ACCOUNT_SESSION_REPOSITORY,
} from 'src/constants/database.const';
import * as crypto from 'node:crypto';
import { AccountSession } from 'src/database/models/account-session.model';
import {
  NETFLIX_RESET_PASSWORD,
  NETFLIX_AUTO_RELOAD,
  NETFLIX_AUTO_UPGRADE,
  NETFLIX_AUTO_DOWNGRADE,
  NETFLIX_LOGIN_TV,
  UNFREEZE_ACCOUNT,
  SUBS_END_NOTIFY,
} from 'src/constants/task.const';
import { AccountProfile } from 'src/database/models/account-profile.model';
import { AccountUser } from 'src/database/models/account-user.model';
import {
  Account,
  AccountCreationAttributes,
} from 'src/database/models/account.model';
import { AccountCapital } from 'src/database/models/account-capital.model';
import { Email } from 'src/database/models/email.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { Label } from 'src/database/models/label.model';
import { AccountLabel } from 'src/database/models/account-label.model';
import { AccountUserMoveHistory } from 'src/database/models/account-user-move-history.model';
import { ShortUrl } from 'src/database/models/short-url.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { UpsertTaskQueueDto } from '../task-queue/dto/upsert-task-queue.dto';
import { TaskQueueService } from '../task-queue/task-queue.service';
import { AccountSubsEndNotifyPayload, NetflixAutoReloadPayload, NetflixResetPasswordPayload } from '../task-queue/types/task-context.type';
import { DateConverterProvider } from '../utility/date-converter.provider';
import { PaginationProvider } from '../utility/pagination.provider';
import { BaseGetAllUrlQuery } from '../utility/types/base-get-all-url-query.type';
import { CreateAccountDto } from './dto/create-account.dto';
import { BulkCreateAccountDto } from './dto/bulk-create-account.dto';
import { FreezeAccountDto } from './dto/freeze-account.dto';
import { TransferNetflixProfileDto } from './dto/transfer-netflix-profile.dto';
import { UpdateNetflixProfileLanguageDto } from './dto/update-netflix-profile-language.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { IAccountGetFilter } from './filter/account-get.filter';
import { NetflixResetPasswordMetadata } from './types/netflix-reset-password-metadata.type';
import { SubsEndNotifyMetadata } from './types/subs-end-notify-metadata.type';
import { AppLoggerService } from '../logger/logger.service';
import { SocketGateway } from '../socket/socket.gateway';
import {
  addNetflixProfile,
  buildNetflixWebCookieHeader,
  fetchNetflixProfileLanguages,
  fetchNetflixProfilePins,
  fetchNetflixProfilesSummary,
  fetchNetflixSettingsDetail,
  fetchSimpleSetupPage,
  mintSecondaryNetflixSessionViaNftoken,
  NetflixDeleteProfileResult,
  NetflixLiveDetailsResult,
  NetflixProfileSummary,
  NetflixTransferProfileResult,
  NetflixUpdateProfileLanguageResult,
  NetflixUpdateProfilesResult,
  removeNetflixProfileHttp,
  resolveNetflixPlanName,
  submitSimpleSetupProfiles,
  transferNetflixProfileHttp,
  updateNetflixProfileLanguageHttp,
} from './netflix-http.helper';
import {
  calculateReloadExpiryDate,
  executeNetflixHttpReloadPayment,
  HttpReloadPreparedState,
  prepareNetflixHttpReload,
  resolveReloadPlanIdFromVariant,
} from './netflix-reload-http.helper';
import {
  calculatePostResetAccountState,
  changeNetflixPasswordViaAccount,
  changeNetflixPasswordViaResetLink,
  generateRandomNetflixPassword,
  mergeUpdatedCookiesIntoArray,
} from './netflix-reset-http.helper';
import { submitNetflixTvPinHttp } from './netflix-tv-http.helper';
import {
  downgradeNetflixToMobileHttp,
  NetflixPlanDirection,
  upgradeNetflixToPremiumHttp,
} from './netflix-upgrade-http.helper';
import { updateNetflixProfilePinHttp } from './netflix-pin-http.helper';
import {
  executeNetflixRetryPaymentHttp,
  fetchNetflixPaymentRetryInfo,
} from './netflix-retry-payment-http.helper';

@Injectable()
export class AccountService {
  // In-memory store for pending topup requests (auto-cleared after 15 min)
  private pendingTopupStore: Map<
    string,
    {
      accountId: string;
      email: string;
      billing: string;
      taskId: string;
      tenantId: string;
      createdAt: Date;
      mode?: 'bot' | 'http';
      planName?: string;
      planPrice?: string;
      maskedPayment?: string;
    }
  > = new Map();
  // In-memory store for stateful 2-phase HTTP reload sessions (TTL 15 min)
  private httpReloadSessions: Map<
    string,
    {
      tenantId: string;
      accountId: string;
      email: string;
      variantName: string;
      billing: string;
      prepared: HttpReloadPreparedState;
      isConfirming: boolean;
      createdAt: Date;
    }
  > = new Map();
  private readonly HTTP_RELOAD_SESSION_TTL_MS = 15 * 60 * 1000;
  // In-memory cache for Netflix live details (anti-spam + fast reopen)
  private netflixDetailsCache: Map<string, { data: NetflixLiveDetailsResult; cachedAt: number }> = new Map();
  private readonly NETFLIX_DETAILS_CACHE_TTL_MS = 3 * 60 * 1000;
  private readonly NETFLIX_DETAILS_REFRESH_COOLDOWN_MS = 15 * 1000;
  private netflixProfileMutateCooldown: Map<string, number> = new Map();
  private readonly NETFLIX_PROFILE_MUTATE_COOLDOWN_MS = 30 * 1000;
  private netflixResetHttpCooldown: Map<string, number> = new Map();
  private readonly NETFLIX_RESET_HTTP_COOLDOWN_MS = 30 * 1000;
  private netflixPinInFlight: Set<string> = new Set();
  private netflixLanguageInFlight: Set<string> = new Set();
  private netflixRetryPayInFlight: Set<string> = new Set();
  private netflixTransferInFlight: Set<string> = new Set();
  private netflixOnHoldCache: Map<string, number> = new Map();
  private readonly NETFLIX_ON_HOLD_CACHE_TTL_MS = 30 * 60 * 1000;

  private isKnownNetflixOnHold(key: string): boolean {
    const detectedAt = this.netflixOnHoldCache.get(key);
    if (!detectedAt) return false;
    if (Date.now() - detectedAt > this.NETFLIX_ON_HOLD_CACHE_TTL_MS) {
      this.netflixOnHoldCache.delete(key);
      return false;
    }
    return true;
  }

  private markNetflixOnHold(key: string, onHold: boolean): void {
    if (onHold) {
      this.netflixOnHoldCache.set(key, Date.now());
    } else {
      this.netflixOnHoldCache.delete(key);
    }
  }

  constructor(
    private readonly paginationProvider: PaginationProvider,
    private readonly dateConverterProvider: DateConverterProvider,
    private readonly postgresProvider: PostgresProvider,
    private readonly taskQueueService: TaskQueueService,
    private readonly socketGateway: SocketGateway,
    @Inject(ACCOUNT_REPOSITORY)
    private readonly accountRepository: typeof Account,
    @Inject(ACCOUNT_PROFILE_REPOSITORY)
    private readonly accountProfileRepository: typeof AccountProfile,
    @Inject(ACCOUNT_USER_REPOSITORY)
    private readonly accountUserRepository: typeof AccountUser,
    @Inject(ACCOUNT_CAPITAL_REPOSITORY)
    private readonly accountCapitalRepository: typeof AccountCapital,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant,
    @Inject(EMAIL_REPOSITORY)
    private readonly emailRepository: typeof Email,
    @Inject(ACCOUNT_LABEL_REPOSITORY)
    private readonly accountLabelRepository: typeof AccountLabel,
    @Inject(ACCOUNT_USER_MOVE_HISTORY_REPOSITORY)
    private readonly accountUserMoveHistoryRepository: typeof AccountUserMoveHistory,
    private readonly logger: AppLoggerService,
    @Inject(SHORT_URL_REPOSITORY)
    private readonly shortUrlRepository: typeof ShortUrl,
    @Inject(ACCOUNT_SESSION_REPOSITORY)
    private readonly accountSessionRepository: typeof AccountSession,
  ) {}

  async findAll(
    tenantId: string,
    pagination?: BaseGetAllUrlQuery,
    filter?: IAccountGetFilter,
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const { limit, offset, order }
        = this.paginationProvider.generatePaginationQuery(pagination);

      const whereOptions: WhereOptions = {};
      const variantInclude: any = {
        model: ProductVariant,
        as: 'product_variant',
        include: [{ 
          model: Product, 
          as: 'product',
          required: false,
          where: undefined as any
        }],
        required: false,
        where: undefined as any
      };

      if (filter?.email_id) {
        whereOptions.email_id = filter.email_id;
      }
      if (filter?.product_variant_id) {
        whereOptions.product_variant_id = filter.product_variant_id;
      }
      
      if (filter?.product_id) {
        variantInclude.where = { product_id: filter.product_id };
        variantInclude.required = true;
      }
      
      if (filter?.product_slug) {
        variantInclude.include[0].where = { slug: filter.product_slug };
        variantInclude.include[0].required = true;
        variantInclude.required = true;
      }

      if (filter?.billing) {
        whereOptions.billing = { [Op.iLike]: `%${filter.billing}%` };
      }

      // Email and User search will be handled within the include blocks to ensure correct joining


      if (filter?.status) {
        if (filter.status === 'freeze') {
          whereOptions.freeze_until = { [Op.ne]: null };
        }
        else if (filter.status === 'disable') {
          whereOptions.status = 'disable';
          whereOptions.freeze_until = null;
        }
        else if (filter.status === 'banned') {
          whereOptions.status = 'banned';
          whereOptions.freeze_until = null;
        }
        else if (filter.status === 'active') {
          whereOptions.freeze_until = null;
          whereOptions.status = { [Op.notIn]: ['disable', 'banned'] };
          whereOptions.id = {
            [Op.in]: Sequelize.literal(
              '(SELECT account_id FROM account_user WHERE status = \'active\')',
            ),
          };
        }
        else if (filter.status === 'ready') {
          whereOptions.freeze_until = null;
          whereOptions.status = { [Op.notIn]: ['disable', 'banned'] };
          whereOptions.id = {
            [Op.notIn]: Sequelize.literal(
              '(SELECT account_id FROM account_user WHERE status = \'active\')',
            ),
          };
        }
        else if (filter.status === 'expiring_today') {
           whereOptions.freeze_until = null;
           whereOptions.status = { [Op.notIn]: ['disable', 'banned'] };
           whereOptions.subscription_expiry = {
              [Op.ne]: null,
           };
           whereOptions.id = {
             [Op.in]: Sequelize.literal(`
                (SELECT a.id FROM account a
                 WHERE DATE(a.subscription_expiry AT TIME ZONE 'Asia/Jakarta') = DATE(NOW() AT TIME ZONE 'Asia/Jakarta')
                )
             `)
           }
        }
        else if (filter.status === 'reset_today') {
           whereOptions.freeze_until = null;
           whereOptions.status = { [Op.notIn]: ['disable', 'banned'] };
           whereOptions.id = {
             [Op.in]: Sequelize.literal(`
                (SELECT a.id FROM account a
                 WHERE DATE(
                   COALESCE((
                     SELECT MAX(au.expired_at)
                     FROM account_user au
                     JOIN account_profile ap ON ap.id = au.account_profile_id
                     WHERE ap.account_id = a.id AND au.status = 'active'
                   ), a.batch_end_date) AT TIME ZONE 'Asia/Jakarta'
                 ) = DATE(NOW() AT TIME ZONE 'Asia/Jakarta')
                )
             `)
           };
        }
      }

      // Process order: handle nested models if necessary (e.g. email.email)
      const finalOrder: any[] = [['pinned', 'DESC']];
      
      if (order && order.length > 0) {
        for (const o of order) {
          const [col, dir] = o as [string, string];
          if (col.includes('.')) {
            const parts = col.split('.');
            if (parts[0] === 'email') {
              finalOrder.push([{ model: Email, as: 'email' }, parts[1], dir]);
            }
            // Add other nested sorts here if needed
          } else {
            // Replace default fallback sorting by 'id' with 'updated_at' to sort recently edited/created first
            if (col === 'id') {
              finalOrder.push(['updated_at', 'DESC']);
            } else if (col === 'batch_end_date') {
              finalOrder.push([
                Sequelize.literal(`COALESCE((
                  SELECT MAX(au.expired_at)
                  FROM account_user au
                  JOIN account_profile ap ON ap.id = au.account_profile_id
                  WHERE ap.account_id = "Account".id AND au.status = 'active'
                ), "Account".batch_end_date)`),
                dir,
                'NULLS LAST'
              ]);
            } else if (col === 'subscription_expiry') {
              finalOrder.push([col, dir, 'NULLS LAST']);
            } else {
              finalOrder.push([col, dir]);
            }
          }
        }
      }

      // Add default secondary sorts
      finalOrder.push(['updated_at', 'DESC']);
      finalOrder.push([{ model: AccountProfile, as: 'profile' }, 'name', 'ASC']);

      const accounts = await this.accountRepository.findAndCountAll({
        where: whereOptions,
        order: finalOrder,
        limit,
        offset,
        distinct: true,
        include: [
          { 
            model: Email, 
            as: 'email',
            where: filter?.email ? { email: { [Op.iLike]: `%${filter.email}%` } } : undefined,
            required: !!filter?.email 
          },
          variantInclude,
          {
            model: AccountProfile,
            as: 'profile',
            required: !!filter?.user,
            include: [{ 
              model: AccountUser, 
              as: 'user',
              where: filter?.user 
                ? { name: { [Op.iLike]: `%${filter.user}%` }, status: 'active' } 
                : { status: 'active' },
              required: !!filter?.user
            }],
          },
          {
            model: Label,
            as: 'labels',
            where: filter?.label_ids ? { id: { [Op.in]: filter.label_ids.split(',') } } : undefined,
            required: !!filter?.label_ids,
          },
        ],
        transaction,
      });

      const accountIds = accounts.rows.map((a) => a.id);
      
      const financialStats: Record<string, { total_capital: number; total_revenue: number }> = {};
      
      if (accountIds.length > 0) {
        const capitals = await this.postgresProvider.rawQuery(
          `SELECT account_id, COALESCE(SUM(amount), 0) as total_capital 
           FROM account_capital 
           WHERE account_id IN (:accountIds)
           GROUP BY account_id`,
          {
            replacements: { accountIds },
            type: QueryTypes.SELECT,
            transaction,
          }
        );
        
        const revenues = await this.postgresProvider.rawQuery(
          `SELECT au.account_id, COALESCE(SUM(t.total_price), 0) as total_revenue
           FROM account_user au
           JOIN transaction_item ti ON ti.account_user_id = au.id
           JOIN transaction t ON t.id = ti.transaction_id
           WHERE au.account_id IN (:accountIds)
           GROUP BY au.account_id`,
          {
            replacements: { accountIds },
            type: QueryTypes.SELECT,
            transaction,
          }
        );
        
        for (const id of accountIds) {
          financialStats[id] = { total_capital: 0, total_revenue: 0 };
        }
        for (const cap of capitals as any[]) {
          financialStats[cap.account_id].total_capital = Number(cap.total_capital);
        }
        for (const rev of revenues as any[]) {
          financialStats[rev.account_id].total_revenue = Number(rev.total_revenue);
        }
      }

      const rowsWithStats = accounts.rows.map((acc) => {
        const stats = financialStats[acc.id] || { total_capital: 0, total_revenue: 0 };
        const total_capital = Number(acc.capital_price || 0) + stats.total_capital;
        const total_revenue = stats.total_revenue;
        const profit = total_revenue - total_capital;
        const roi = total_capital > 0 ? Math.round((profit / total_capital) * 100) : 0;
        
        const plainAcc = acc.get({ plain: true });
        return {
          ...plainAcc,
          total_capital,
          total_revenue,
          profit,
          roi
        };
      });

      await transaction.commit();
      return this.paginationProvider.generatePaginationResponse(
        rowsWithStats,
        accounts.count,
        pagination,
      );
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async findOne(tenantId: string, accountId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
          {
            model: AccountProfile,
            as: 'profile',
            include: [{ 
              model: AccountUser, 
              as: 'user',
              where: { status: 'active' },
              required: false 
            }],
          },
          { model: Label, as: 'labels' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException(
          `account dengan id: ${accountId} tidak ditemukan`,
        );
      }

      await transaction.commit();
      return account;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async countStatusAccount(
    tenantId: string,
    filter: { product_variant_id?: string; product_id?: string; product_slug?: string },
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const where: any = {};
      if (filter.product_variant_id) {
        where.product_variant_id = filter.product_variant_id;
      }

      const include: any[] = [];
      if (filter.product_id || filter.product_slug) {
        const variantWhere: any = {};
        if (filter.product_id) variantWhere.product_id = filter.product_id;
        
        const productInclude: any = { model: Product, as: 'product', attributes: [] };
        if (filter.product_slug) productInclude.where = { slug: filter.product_slug };

        include.push({
          model: ProductVariant,
          as: 'product_variant',
          attributes: [],
          where: variantWhere,
          include: [productInclude],
        });
      }

      const accounts = await this.accountRepository.findAll({
        where,
        attributes: ['id', 'status', 'freeze_until', 'subscription_expiry', 'batch_end_date'],
        include: [
          ...include,
          {
            model: AccountProfile,
            as: 'profile',
            attributes: ['id', 'max_user', 'allow_generate'],
            include: [{ 
              model: AccountUser, 
              as: 'user',
              attributes: ['id', 'expired_at'],
              where: { status: 'active' },
              required: false 
            }],
          }
        ],
        transaction,
      });

      const stats = {
        accounts_with_slots: 0,
        profiles_available: 0,
        accounts_full: 0,
        accounts_disabled_or_frozen: 0,
        profiles_locked_but_has_slot: 0,
        accounts_expiring_today: 0,
        accounts_reset_today: 0,
      };

      const getWibDateStr = (date: Date | string | number) => {
        const d = new Date(date);
        const wibTime = d.getTime() + (7 * 60 * 60 * 1000);
        const wibDate = new Date(wibTime);
        return `${wibDate.getUTCFullYear()}-${wibDate.getUTCMonth()}-${wibDate.getUTCDate()}`;
      };

      const todayStr = getWibDateStr(new Date());

      for (const acc of accounts) {
        // Check disabled/frozen/banned
        if (acc.status === 'disable' || acc.status === 'banned' || acc.freeze_until) {
          stats.accounts_disabled_or_frozen++;
          continue;
        }

        // Check expiring today
        if (acc.subscription_expiry) {
          const expDateStr = getWibDateStr(acc.subscription_expiry);
          if (expDateStr === todayStr) {
            stats.accounts_expiring_today++;
          }
        }

        // Check reset today
        let latestUserExpiry: Date | null = null;
        if (acc.profile && acc.profile.length > 0) {
          for (const prof of acc.profile) {
            prof.user?.forEach(u => {
              if (u.expired_at) {
                const uDate = new Date(u.expired_at);
                if (!latestUserExpiry || uDate > latestUserExpiry) {
                   latestUserExpiry = uDate;
                }
              }
            });
          }
        }
        const resetDate = latestUserExpiry || acc.batch_end_date;
        if (resetDate) {
          const resetDateStr = getWibDateStr(resetDate);
          if (resetDateStr === todayStr) {
            stats.accounts_reset_today++;
          }
        }

        let accountHasSlot = false;
        let accountIsFull = true;

        if (acc.profile && acc.profile.length > 0) {
          for (const prof of acc.profile) {
            const activeCount = prof.user?.length || 0;
            const available = Math.max(0, prof.max_user - activeCount);

            if (prof.allow_generate) {
              if (available > 0) {
                accountHasSlot = true;
                stats.profiles_available += available;
              }
              if (available > 0) {
                accountIsFull = false;
              }
            } else {
              if (available > 0) {
                stats.profiles_locked_but_has_slot++;
              }
            }
          }
        } else {
          // If no profiles, consider it full or not ready for generate
          accountIsFull = true;
        }

        if (accountHasSlot) {
          stats.accounts_with_slots++;
        } else if (accountIsFull) {
          stats.accounts_full++;
        }
      }

      await transaction.commit();
      return stats;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(tenantId: string, createAccountDto: CreateAccountDto) {
    const { profile, ...accountData } = createAccountDto;

    let account: Account | null;
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existingAccount = await this.accountRepository.count({
        where: {
          email_id: accountData.email_id,
          product_variant_id: accountData.product_variant_id,
        },
        transaction,
      });

      if (existingAccount) {
        throw new BadRequestException(
          'Akun dengan email dan varian produk sudah ada',
        );
      }

      if (accountData.status === 'freeze') {
        const freezeUntil = new Date();
        freezeUntil.setDate(freezeUntil.getDate() + 7);
        (accountData as any).freeze_until = freezeUntil;
      }

      const newAccount = await this.accountRepository.create(accountData, {
        transaction,
      });

      const profileData = profile.map(p => ({
        ...p,
        account_id: newAccount.id,
      }));
      await this.accountProfileRepository.bulkCreate(profileData, {
        transaction,
      });

      account = await this.accountRepository.findOne({
        where: { id: newAccount.id },
        include: [
          { model: Email, as: 'email' },
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
          {
            model: AccountProfile,
            as: 'profile',
            include: [{ model: AccountUser, as: 'user' }],
          },
        ],
        transaction,
      });

      await transaction.commit();
      
      if (account) {
        this.registerAutomaticTasks(tenantId, account).catch(err => {
          this.logger.error(`Failed to register automatic tasks for account ${account?.id}: ${err.message}`);
        });
      }
      return account;
    }
    catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async bulkCreate(tenantId: string, bulkCreateAccountDto: BulkCreateAccountDto) {
    const transaction = await this.postgresProvider.transaction();
    let createdAccountsCount = 0;
    let createdProfilesCount = 0;
    const skippedEmails: string[] = [];
    
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      for (const accountItem of bulkCreateAccountDto.accounts) {
        const { profile, email, ...accountData } = accountItem;

        // 1. Find or create the email
        const [emailRecord] = await this.emailRepository.findOrCreate({
          where: { email },
          defaults: { email },
          transaction,
        });

        // 2. Check if account already exists
        const existingAccount = await this.accountRepository.count({
          where: {
            email_id: emailRecord.id,
            product_variant_id: accountData.product_variant_id,
          },
          transaction,
        });

        // Skip if account already exists to prevent failing the entire batch
        if (existingAccount) {
          skippedEmails.push(email);
          continue;
        }

        if (accountData.status === 'freeze') {
          const freezeUntil = new Date();
          freezeUntil.setDate(freezeUntil.getDate() + 7);
          (accountData as any).freeze_until = freezeUntil;
        }

        // 3. Create the account
        const newAccount = await this.accountRepository.create({
          ...accountData,
          email_id: emailRecord.id,
        }, {
          transaction,
        });

        createdAccountsCount++;

        // 4. Create profiles
        if (profile && profile.length > 0) {
          const profileData = profile.map(p => ({
            ...p,
            account_id: newAccount.id,
          }));
          
          await this.accountProfileRepository.bulkCreate(profileData, {
            transaction,
          });
          
          createdProfilesCount += profileData.length;
        }
      }

      await transaction.commit();
      
      const skippedInfo = skippedEmails.length > 0
        ? ` ${skippedEmails.length} akun dilewati karena sudah ada: ${skippedEmails.join(', ')}.`
        : '';

      return {
        success: true,
        message: `Berhasil membuat ${createdAccountsCount} akun dan ${createdProfilesCount} profil.${skippedInfo}`,
        created_accounts: createdAccountsCount,
        created_profiles: createdProfilesCount,
        skipped_accounts: skippedEmails,
      };
    } catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }


  async update(
    tenantId: string,
    accountId: string,
    updateAccountDto: UpdateAccountDto,
  ) {
    let accountUpdateData: Partial<AccountCreationAttributes>;
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      let account = await this.accountRepository.findOne({
        where: { id: accountId },
        transaction,
      });

      if (!account) {
        throw new NotFoundException(
          `account dengan id: ${accountId} tidak ditemukan`,
        );
      }

      accountUpdateData = {
        ...updateAccountDto,
      };
       if (updateAccountDto.status && updateAccountDto.status !== 'active') {
        // Raw SQL for robustness
        await this.postgresProvider.rawQuery(
          'UPDATE account_user SET status = \'expired\', expired_at = :now WHERE account_id = :accountId AND status = \'active\'',
          {
            replacements: { accountId, now: new Date() },
            transaction,
            type: QueryTypes.UPDATE,
          },
        );
        accountUpdateData.batch_start_date = null;
        accountUpdateData.batch_end_date = null;
      }

      if (updateAccountDto.status === 'freeze') {
        if (!account.freeze_until) {
          const freezeUntil = new Date();
          freezeUntil.setDate(freezeUntil.getDate() + 7);
          (accountUpdateData as any).freeze_until = freezeUntil;
        }
      }
      else if (updateAccountDto.status && updateAccountDto.status !== 'freeze') {
        (accountUpdateData as any).freeze_until = null;
      }

      if (updateAccountDto.switch_to_harian) {
        const currentAccount = await this.accountRepository.findOne({
          where: { id: accountId },
          include: [{ model: ProductVariant, as: 'product_variant' }],
          transaction,
        });

        if (currentAccount?.product_variant?.product_id) {
          const harianVariant = await this.productVariantRepository.findOne({
            where: {
              product_id: currentAccount.product_variant.product_id,
              name: { [Op.iLike]: '%Harian%' },
            },
            transaction,
          });

          if (harianVariant) {
            accountUpdateData.product_variant_id = harianVariant.id;
          }
        }
      }

      await account.update(accountUpdateData, { transaction });

      // Refetch account with includes INSIDE transaction for task registration and response
      account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
        ],
        transaction,
      });

      await transaction.commit();

      if (
        account
        && (accountUpdateData.batch_end_date
          || accountUpdateData.subscription_expiry
          || accountUpdateData.product_variant_id
          || (updateAccountDto.status === 'ready' || updateAccountDto.status === 'active'))
      ) {
        this.registerAutomaticTasks(
          tenantId,
          account,
        ).catch(err => {
          this.logger.error(`Failed to register automatic tasks for account ${accountId}: ${err.message}`);
        });
      }

      // Handle task removal if disabled/frozen/banned or ready (cleared) in background
      if (updateAccountDto.status && updateAccountDto.status !== 'active') {
        const contexts = [NETFLIX_RESET_PASSWORD, SUBS_END_NOTIFY];
        if (updateAccountDto.status !== 'freeze') {
          contexts.push(UNFREEZE_ACCOUNT);
        }
        this.taskQueueService.removeByAccount(tenantId, accountId, contexts).catch(err => {
          this.logger.error(`Failed to remove tasks for account ${accountId}: ${err.message}`);
        });
      }

      return account;
    }
    catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async remove(tenantId: string, accountId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        transaction,
      });

      if (!account) {
        throw new NotFoundException(
          `account dengan id: ${accountId} tidak ditemukan`,
        );
      }

      await account.destroy({ transaction });
      await transaction.commit();

      // Cleanup tasks in background
      this.taskQueueService.removeByAccount(tenantId, accountId, [NETFLIX_RESET_PASSWORD, SUBS_END_NOTIFY, UNFREEZE_ACCOUNT]).catch(err => {
        this.logger.error(`Failed to cleanup tasks for deleted account ${accountId}: ${err.message}`);
      });

    }
    catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async freezeAccount(tenantId: string, accountId: string, freezeAccountDto: FreezeAccountDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        transaction,
      });

      if (!account) {
        throw new NotFoundException(
          `account dengan id: ${accountId} tidak ditemukan`,
        );
      }

      // Calculate freeze_until from duration (milliseconds)
      // Default to 7 days if duration is not provided: 7 * 24 * 60 * 60 * 1000
      const durationMs = freezeAccountDto.duration || (7 * 24 * 60 * 60 * 1000);
      const freezeUntil = new Date(Date.now() + durationMs);

      // 1. Expire users
      await this.postgresProvider.rawQuery(
        'UPDATE account_user SET status = \'expired\' WHERE account_id = :accountId AND status = \'active\'',
        {
          replacements: { accountId },
          transaction,
          type: QueryTypes.UPDATE,
        },
      );

      // 2. Set freeze until & status
      await account.update(
        {
          status: 'freeze',
          freeze_until: freezeUntil,
          batch_start_date: null,
          batch_end_date: null,
        },
        { transaction },
      );

      await transaction.commit();

      // Register unfreeze task in background
      const payload: any = { accountId };
      this.taskQueueService.upsert([{
        execute_at: freezeUntil,
        subject_id: accountId,
        context: UNFREEZE_ACCOUNT,
        payload: JSON.stringify(payload),
        status: 'QUEUED',
        tenant_id: tenantId,
      }]).catch(err => {
        this.logger.error(`Failed to register unfreeze task for account ${accountId}: ${err.message}`);
      });

      // Cleanup existing automation tasks
      this.taskQueueService.removeByAccount(tenantId, accountId, [NETFLIX_RESET_PASSWORD, SUBS_END_NOTIFY]).catch(err => {
        this.logger.error(`Failed to cleanup automation tasks for frozen account ${accountId}: ${err.message}`);
      });

      return account;
    }
    catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async clearFreezeAccount(tenantId: string, accountId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        transaction,
      });

      if (!account) {
        throw new NotFoundException(
          `account dengan id: ${accountId} tidak ditemukan`,
        );
      }

      await account.update(
        { status: 'ready', freeze_until: null, batch_start_date: null, batch_end_date: null },
        { transaction },
      );

      // Refetch for task registration INSIDE transaction
      const updatedAccount = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
        ],
        transaction,
      });

      await transaction.commit();

      if (updatedAccount) {
        this.registerAutomaticTasks(tenantId, updatedAccount).catch(err => {
          this.logger.error(`Failed to register automatic tasks for unfrozen account ${accountId}: ${err.message}`);
        });
      }

      // Cleanup unfreeze task
      this.taskQueueService.removeByAccount(tenantId, accountId, [UNFREEZE_ACCOUNT]).catch(err => {
        this.logger.error(`Failed to remove unfreeze task for account ${accountId}: ${err.message}`);
      });

      return updatedAccount;
    }
    catch (error) {
      if (transaction && !(transaction as any).finished) {
        await transaction.rollback();
      }
      throw error;
    }
  }

  async registerAutomaticTasks(
    tenantId: string,
    account: Account,
  ) {
    // Check if it's a Netflix product
    const productName = account.product_variant?.product?.name?.toLowerCase() || '';
    const isNetflix = productName.includes('netflix');

    if (isNetflix) {
      await this.registerNetflixResetTask(tenantId, account);
    }
    
    // Add default SUBS_END_NOTIFY if needed (e.g. 1 day before)
    await this.registerDefaultSubsNotifyTask(tenantId, account);
  }

  async registerNetflixResetTask(tenantId: string, account: Account) {
    if (!account.batch_end_date) return;

    await this.taskQueueService.upsert([{
      context: NETFLIX_RESET_PASSWORD,
      execute_at: account.batch_end_date,
      subject_id: account.id,
      tenant_id: tenantId,
      status: 'QUEUED',
      payload: JSON.stringify({
        id: account.id,
        accountId: account.id,
        email: account.email?.email || '',
        password: account.account_password,
        newPassword: '', // Bot will generate its own password
        subscription_expiry: account.subscription_expiry?.toISOString() || '',
        variant_name: account.product_variant?.name || '',
      } as NetflixResetPasswordPayload),
    }]);
  }

  async registerDefaultSubsNotifyTask(tenantId: string, account: Account) {
    if (!account.subscription_expiry) return;

    const dday = new Date(account.subscription_expiry);
    dday.setHours(7, 0, 0, 0);

    const minDDay = new Date(account.subscription_expiry);
    minDDay.setHours(7, 0, 0, 0);
    minDDay.setDate(minDDay.getDate() - 1); // Default notify 1 day before

    const dDayFormatted = this.dateConverterProvider.formatDateIdStandard(
      account.subscription_expiry,
      { hideTime: true },
    );

    await this.taskQueueService.upsert([
      {
        context: SUBS_END_NOTIFY,
        execute_at: dday,
        subject_id: account.id,
        tenant_id: tenantId,
        status: 'QUEUED',
        payload: JSON.stringify({
          context: 'NEED_ACTION',
          tenant_id: tenantId,
          message: `Langganan (Subscription) akun ${account.email.email} [${account.product_variant.product.name}] telah berakhir hari ini ${dDayFormatted}.\n\nSilahkan lakukan tindakan`,
        } as AccountSubsEndNotifyPayload),
      },
      {
        context: SUBS_END_NOTIFY,
        execute_at: minDDay,
        subject_id: account.id,
        tenant_id: tenantId,
        status: 'QUEUED',
        payload: JSON.stringify({
          context: 'NEED_ACTION',
          tenant_id: tenantId,
          message: `Langganan (Subscription) akun ${account.email.email} [${account.product_variant.product.name}] akan berakhir 1 hari lagi pada ${dDayFormatted}.\n\nSilahkan lakukan tindakan`,
        } as AccountSubsEndNotifyPayload),
      }
    ]);
  }

  async triggerReset(tenantId: string, accountId: string, targetBot?: string, skipHttp = false) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException('Account not found');
      }

      if (account.status === 'banned') {
        throw new BadRequestException('Cannot trigger task for banned account');
      }

      const payload: NetflixResetPasswordPayload = {
        id: account.id,
        accountId: account.id,
        email: account.email?.email || account.email_id,
        password: account.account_password,
        newPassword: '',
        subscription_expiry: account.subscription_expiry?.toISOString() || '',
        variant_name: account.product_variant?.name || '',
        target_bot: targetBot,
        skipHttp,
      };

      await transaction.commit();

      const taskId = await this.taskQueueService.enqueueImmediate(
        tenantId,
        account.id,
        NETFLIX_RESET_PASSWORD,
        payload
      );

      return { message: 'Reset password task triggered successfully', taskId };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async triggerReload(tenantId: string, accountId: string, targetBot?: string, skipHttp = false) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException('Account not found');
      }

      if (account.status === 'banned') {
        throw new BadRequestException('Cannot trigger task for banned account');
      }

      const payload: any = {
        accountId: account.id,
        email: account.email?.email || account.email_id,
        password: account.account_password,
        billing: account.billing || '',
        variant_name: account.product_variant?.name || '',
        target_bot: targetBot,
        skipHttp,
      };

      await transaction.commit();

      const taskId = await this.taskQueueService.enqueueImmediate(
        tenantId,
        account.id,
        NETFLIX_AUTO_RELOAD,
        payload
      );

      return { message: 'Auto reload task triggered successfully', taskId };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private async triggerPlanChangeTask(
    tenantId: string,
    accountId: string,
    direction: NetflixPlanDirection,
    targetBot?: string,
    skipHttp = false,
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException('Account not found');
      }

      if (account.status === 'banned') {
        throw new BadRequestException('Cannot trigger task for banned account');
      }

      const payload: any = {
        accountId: account.id,
        email: account.email?.email || account.email_id,
        password: account.account_password,
        subscription_expiry: account.subscription_expiry?.toISOString() || '',
        variant_name: account.product_variant?.name || '',
        target_bot: targetBot,
        skipHttp,
      };

      await transaction.commit();

      const taskContext =
        direction === 'downgrade' ? NETFLIX_AUTO_DOWNGRADE : NETFLIX_AUTO_UPGRADE;
      const taskId = await this.taskQueueService.enqueueImmediate(
        tenantId,
        account.id,
        taskContext,
        payload,
      );

      return {
        message:
          direction === 'downgrade'
            ? 'Auto downgrade task triggered successfully'
            : 'Auto upgrade task triggered successfully',
        taskId,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async triggerUpgrade(tenantId: string, accountId: string, targetBot?: string, skipHttp = false) {
    return this.triggerPlanChangeTask(tenantId, accountId, 'upgrade', targetBot, skipHttp);
  }

  async triggerDowngrade(tenantId: string, accountId: string, targetBot?: string, skipHttp = false) {
    return this.triggerPlanChangeTask(tenantId, accountId, 'downgrade', targetBot, skipHttp);
  }

  async triggerLoginTv(tenantId: string, accountId: string, targetBot?: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException('Account not found');
      }

      if (account.status === 'banned') {
        throw new BadRequestException('Cannot trigger task for banned account');
      }

      const payload = {
        accountId: account.id,
        email: account.email?.email || account.email_id,
        password: account.account_password,
        variant_name: account.product_variant?.name || '',
        target_bot: targetBot,
      };

      await transaction.commit();

      const taskId = await this.taskQueueService.enqueueImmediate(
        tenantId,
        account.id,
        NETFLIX_LOGIN_TV,
        payload
      );

      return { message: 'Login TV task triggered successfully', taskId };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getFinancialDetails(tenantId: string, accountId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const account = await this.accountRepository.findOne({
        where: { id: accountId },
        include: [
          { model: AccountCapital, as: 'capitals' },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException(`Account with ID ${accountId} not found`);
      }

      // Calculate totals
      const totalCapital = account.dataValues.capitals?.reduce((acc, cap) => acc + Number(cap.amount), 0) || 0;
      
      // Get revenue from account_user by joining transaction
      const revenueData = await this.postgresProvider.rawQuery(
        `SELECT COALESCE(SUM(t.total_price), 0) as total_revenue
         FROM account_user au
         JOIN transaction_item ti ON ti.account_user_id = au.id
         JOIN transaction t ON t.id = ti.transaction_id
         WHERE au.account_id = :accountId`,
        {
          replacements: { accountId },
          type: QueryTypes.SELECT,
          transaction,
        }
      );
      const totalRevenue = Number((revenueData[0] as any).total_revenue) || 0;

      // Get revenue history
      const revenueHistory = await this.postgresProvider.rawQuery(
        `SELECT t.id as transaction_id, t.total_price as amount, t.created_at as date, au.name as user_name
         FROM account_user au
         JOIN transaction_item ti ON ti.account_user_id = au.id
         JOIN transaction t ON t.id = ti.transaction_id
         WHERE au.account_id = :accountId
         ORDER BY t.created_at DESC`,
        {
          replacements: { accountId },
          type: QueryTypes.SELECT,
          transaction,
        }
      );

      await transaction.commit();
      return {
        total_capital: totalCapital,
        total_revenue: totalRevenue,
        profit: totalRevenue - totalCapital,
        capitals: account.dataValues.capitals || [],
        revenues: revenueHistory || [],
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async addCapital(tenantId: string, accountId: string, dto: any) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      let expense_coa_id = dto.expense_coa_id;
      if (!expense_coa_id) {
        const accForCoa = await this.accountRepository.findOne({
          where: { id: accountId },
          include: [{ model: ProductVariant, as: 'product_variant' }],
          transaction
        });
        if (accForCoa?.product_variant) {
          expense_coa_id = (accForCoa.product_variant as any).inventory_coa_id || (accForCoa.product_variant as any).expense_coa_id;
        }
      }

      const capital = await this.accountCapitalRepository.create({
        account_id: accountId,
        amount: dto.amount,
        note: dto.description || dto.note || 'Manual Add',
        payment_coa_id: dto.payment_coa_id,
        expense_coa_id: expense_coa_id,
        created_at: dto.date ? new Date(dto.date) : new Date(),
      }, { transaction });

      await transaction.commit();
      return capital;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async editCapital(tenantId: string, accountId: string, capitalId: string, dto: any) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const capital = await this.accountCapitalRepository.findOne({
        where: { id: capitalId, account_id: accountId },
        transaction,
      });

      if (!capital) {
        throw new NotFoundException(`Capital entry with ID ${capitalId} not found`);
      }

      let updateSql = `UPDATE account_capital SET amount = :amount, note = :note`;
      const replacements: any = {
        amount: dto.amount !== undefined ? dto.amount : capital.amount,
        note: dto.note !== undefined ? dto.note : capital.note,
        capitalId
      };

      if (dto.date) {
        updateSql += `, created_at = :created_at`;
        replacements.created_at = new Date(dto.date);
      }
      if (dto.payment_coa_id !== undefined) {
        updateSql += `, payment_coa_id = :payment_coa_id`;
        replacements.payment_coa_id = dto.payment_coa_id;
      }
      if (dto.expense_coa_id !== undefined) {
        updateSql += `, expense_coa_id = :expense_coa_id`;
        replacements.expense_coa_id = dto.expense_coa_id;
      }
      
      updateSql += ` WHERE id = :capitalId`;

      await this.postgresProvider.rawQuery(updateSql, {
        replacements,
        transaction,
        type: QueryTypes.UPDATE,
      });

      await transaction.commit();
      return capital;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async deleteCapital(tenantId: string, accountId: string, capitalId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const capital = await this.accountCapitalRepository.findOne({
        where: { id: capitalId, account_id: accountId },
        transaction,
      });

      if (!capital) {
        throw new NotFoundException(`Capital entry with ID ${capitalId} not found`);
      }

      await capital.destroy({ transaction });

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  clearPendingTopup(tenantId: string, accountId: string) {
    const key = `${tenantId}:${accountId}`;
    this.pendingTopupStore.delete(key);
  }
  async bulkAction(
    tenantId: string,
    ids: string[],
    action: string,
    payload?: any
  ) {
    this.logger.log(`[bulkAction] action: ${action} | ids: ${ids.length} | payload: ${JSON.stringify(payload)}`, 'AccountService');
    const transaction = await this.postgresProvider.transaction();
    let isCommitted = false;
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      switch (action) {
        case 'add_modal':
          for (const id of ids) {
            const payment_coa_id = payload.payment_coas?.[id];
            const amount = payload.amounts?.[id] || payload.amount;
            if (!amount) throw new BadRequestException('Nominal modal (amount) wajib diisi untuk semua akun');
            await this.addCapital(tenantId, id, { 
              amount: amount, 
              description: payload.note, 
              payment_coa_id 
            });
          }
          break;
        case 'enable':
          await this.accountRepository.update(
            { status: 'ready', freeze_until: null, batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          await this.postgresProvider.rawQuery(
            'UPDATE account_user SET status = \'expired\', expired_at = :now WHERE account_id IN (:ids) AND status = \'active\'',
            {
              replacements: { ids, now: new Date() },
              transaction,
              type: QueryTypes.UPDATE,
            },
          );
          break;
        case 'disable':
          await this.accountRepository.update(
            { status: 'disable', batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          await this.postgresProvider.rawQuery(
            'UPDATE account_user SET status = \'expired\', expired_at = :now WHERE account_id IN (:ids) AND status = \'active\'',
            {
              replacements: { ids, now: new Date() },
              transaction,
              type: QueryTypes.UPDATE,
            },
          );
          break;
        case 'banned':
          await this.accountRepository.update(
            { status: 'banned', batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          await this.postgresProvider.rawQuery(
            'UPDATE account_user SET status = \'expired\', expired_at = :now WHERE account_id IN (:ids) AND status = \'active\'',
            {
              replacements: { ids, now: new Date() },
              transaction,
              type: QueryTypes.UPDATE,
            },
          );
          break;
        case 'pin':
          await this.accountRepository.update(
            { pinned: true },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          break;
        case 'unpin':
          await this.accountRepository.update(
            { pinned: false },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          break;
        case 'freeze':
          const freezeUntil = new Date();
          freezeUntil.setDate(freezeUntil.getDate() + 7); // Default 7 hari
          await this.accountRepository.update(
            { status: 'freeze', freeze_until: freezeUntil, batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          await this.postgresProvider.rawQuery(
            'UPDATE account_user SET status = \'expired\' WHERE account_id IN (:ids) AND status = \'active\'',
            {
              replacements: { ids },
              transaction,
              type: QueryTypes.UPDATE,
            },
          );
          break;
        case 'unfreeze':
          await this.accountRepository.update(
            { status: 'ready', freeze_until: null, batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          break;
        case 'edit':
          if (payload) {
            const updatePayload: any = {};
            if (payload.account_password !== undefined) updatePayload.account_password = payload.account_password;
            if (payload.subscription_expiry !== undefined) updatePayload.subscription_expiry = payload.subscription_expiry;
            if (payload.status !== undefined) {
              updatePayload.status = payload.status;
              if (payload.status === 'freeze') {
                const freezeUntil = new Date();
                freezeUntil.setDate(freezeUntil.getDate() + 7);
                updatePayload.freeze_until = freezeUntil;
                updatePayload.batch_start_date = null;
                updatePayload.batch_end_date = null;
              } else {
                updatePayload.freeze_until = null;
              }
            }
            if (payload.billing !== undefined) updatePayload.billing = payload.billing;
            if (payload.product_variant_id !== undefined) updatePayload.product_variant_id = payload.product_variant_id;

            if (payload.label_id !== undefined) {
              const validAccounts = await this.accountRepository.findAll({
                where: { id: { [Op.in]: ids }, status: { [Op.ne]: 'banned' } },
                attributes: ['id'],
                transaction
              });
              for (const acc of validAccounts) {
                const existing = await this.accountLabelRepository.findOne({
                  where: { account_id: acc.id, label_id: payload.label_id },
                  transaction
                });
                if (!existing) {
                  await this.accountLabelRepository.create({
                    account_id: acc.id,
                    label_id: payload.label_id,
                  }, { transaction });
                }
              }
            }

            if (Object.keys(updatePayload).length > 0) {
              await this.accountRepository.update(
                updatePayload,
                { where: { id: { [Op.in]: ids }, status: { [Op.ne]: 'banned' } }, transaction }
              );
            }
          }
          break;
        case 'delete':
          await this.accountRepository.destroy({
            where: { id: { [Op.in]: ids } },
            transaction
          });
          break;
        case 'clear':
          // 1. Expire semua user yang terhubung ke akun-akun ini
          await this.postgresProvider.rawQuery(
            'UPDATE account_user SET status = \'expired\', expired_at = :now WHERE account_id IN (:ids) AND status = \'active\'',
            {
              replacements: { ids, now: new Date() },
              transaction,
              type: QueryTypes.UPDATE,
            },
          );
          // 2. Kosongkan metadata di profil akun
          await this.accountProfileRepository.update(
            { metadata: JSON.stringify([]) },
            { where: { account_id: { [Op.in]: ids } }, transaction }
          );
          // 3. Kembalikan status akun menjadi 'ready' dan hapus tanggal batch
          await this.accountRepository.update(
            { status: 'ready', batch_start_date: null, batch_end_date: null },
            { where: { id: { [Op.in]: ids } }, transaction }
          );
          break;
        case 'reset_now':
        case 'auto_reload':
        case 'auto_upgrade':
        case 'auto_downgrade':
        case 'login_tv':
          // Trigger bot tasks for all selected IDs
          const tasks: UpsertTaskQueueDto[] = [];
          const accounts = await this.accountRepository.findAll({
            where: { 
              id: { [Op.in]: ids },
              status: { [Op.ne]: 'banned' }
            },
            include: [
              { model: Email, as: 'email' },
              { model: ProductVariant, as: 'product_variant' }
            ],
            transaction
          });

          for (const account of accounts) {
            let taskPayload: any;
            let taskType: string;

            if (action === 'reset_now') {
              taskType = NETFLIX_RESET_PASSWORD;
              taskPayload = {
                id: `${Date.now()}-${account.id}-${Math.random().toString(36).substring(2, 7)}`,
                accountId: account.id,
                email: account.email?.email || account.email_id,
                password: account.account_password,
                newPassword: '',
                subscription_expiry: account.subscription_expiry?.toISOString() || '',
                variant_name: account.product_variant?.name || '',
                target_bot: payload?.target_bot,
              };
            } else if (action === 'auto_reload') {
              taskType = NETFLIX_AUTO_RELOAD;
              taskPayload = {
                accountId: account.id,
                email: account.email?.email || account.email_id,
                password: account.account_password,
                billing: account.billing,
                variant_name: account.product_variant?.name || '',
                target_bot: payload?.target_bot,
              };
            } else if (action === 'login_tv') {
              taskType = NETFLIX_LOGIN_TV;
              taskPayload = {
                accountId: account.id,
                email: account.email?.email || account.email_id,
                password: account.account_password,
                target_bot: payload?.target_bot,
              };
            } else {
              taskType =
                action === 'auto_downgrade' ? NETFLIX_AUTO_DOWNGRADE : NETFLIX_AUTO_UPGRADE;
              taskPayload = {
                accountId: account.id,
                email: account.email?.email || account.email_id,
                password: account.account_password,
                subscription_expiry: account.subscription_expiry?.toISOString() || '',
                variant_name: account.product_variant?.name || '',
                target_bot: payload?.target_bot,
              };
            }

            tasks.push({
              execute_at: action === 'login_tv' ? new Date(Date.now() - 60000) : new Date(),
              subject_id: account.id,
              context: taskType,
              payload: JSON.stringify(taskPayload),
              status: 'QUEUED',
              tenant_id: tenantId,
            });
          }
          if (tasks.length > 0) {
            await this.taskQueueService.upsert(tasks);
          }
          break;
      }

      await transaction.commit();
      isCommitted = true;

      try {
        // Post-bulk action cleanup/registration
        if (['disable', 'freeze', 'banned', 'delete', 'clear', 'enable', 'unfreeze'].includes(action)) {
          const contexts = [NETFLIX_RESET_PASSWORD, SUBS_END_NOTIFY];
          if (['enable', 'unfreeze', 'clear'].includes(action)) {
            contexts.push(UNFREEZE_ACCOUNT);
          }
          // Batched remove for all IDs at once
          await this.taskQueueService.removeByAccount(tenantId, ids, contexts);
        }

        if (action === 'enable' || action === 'unfreeze') {
          const accounts = await this.accountRepository.findAll({
            where: { id: { [Op.in]: ids } },
            include: [
              { model: Email, as: 'email' },
              {
                model: ProductVariant,
                as: 'product_variant',
                include: [{ model: Product, as: 'product' }],
              }
            ],
          });
          for (const account of accounts) {
            this.registerAutomaticTasks(tenantId, account).catch(err => {
              this.logger.error(`Failed to register automatic tasks for account ${account.id} in bulk action: ${err.message}`);
            });
          }
        }
      }
      catch (postActionError) {
        this.logger.error(`Error in post-bulk-action cleanup: ${postActionError.message}`, postActionError.stack);
      }

      return { message: `Bulk ${action} completed for ${ids.length} accounts` };
    }
    catch (error) {
      if (transaction && !isCommitted) {
        await transaction.rollback();
      }
      throw error;
    }
  }
  async getPendingTopups(tenantId: string) {
    const now = new Date();
    const result: any[] = [];
    for (const [key, val] of this.pendingTopupStore.entries()) {
      if (val.tenantId !== tenantId) continue;
      const age = now.getTime() - val.createdAt.getTime();
      if (age > 15 * 60 * 1000) {
        this.pendingTopupStore.delete(key);
      } else {
        result.push(val);
      }
    }
    return result;
  }

  async registerPendingTopup(tenantId: string, accountId: string, payload: { email: string; billing: string; taskId: string }) {
    const now = new Date();
    for (const [key, val] of this.pendingTopupStore.entries()) {
      const age = now.getTime() - val.createdAt.getTime();
      if (age > 15 * 60 * 1000) {
        this.pendingTopupStore.delete(key);
      }
    }

    const key = `${tenantId}:${accountId}`;
    this.pendingTopupStore.set(key, {
      ...payload,
      accountId,
      tenantId,
      createdAt: new Date()
    });
    return { success: true, message: 'Topup request registered' };
  }

  async assignLabel(tenantId: string, accountId: string, labelId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existing = await this.accountLabelRepository.findOne({
        where: { account_id: accountId, label_id: labelId },
        transaction,
      });

      if (!existing) {
        await this.accountLabelRepository.create({
          account_id: accountId,
          label_id: labelId,
        }, { transaction });
      }

      await transaction.commit();
      return { success: true };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async unassignLabel(tenantId: string, accountId: string, labelId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      await this.accountLabelRepository.destroy({
        where: { account_id: accountId, label_id: labelId },
        transaction,
      });

      await transaction.commit();
      return { success: true };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async moveAccountUser(tenantId: string, accountUserId: string, payload: { to_account_id: string; to_profile_id: string; reason: string; allow_old_profile_generate?: boolean }) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const accountUser = await this.accountUserRepository.findByPk(accountUserId, { transaction });
      if (!accountUser) {
        throw new NotFoundException('Account User tidak ditemukan');
      }

      const fromAccountId = accountUser.account_id;
      const fromProfileId = accountUser.account_profile_id;

      const targetAccount = await this.accountRepository.findByPk(payload.to_account_id, { transaction });
      if (!targetAccount) {
        throw new NotFoundException('Akun tujuan tidak ditemukan');
      }

      const targetProfile = await this.accountProfileRepository.findByPk(payload.to_profile_id, { transaction });
      if (!targetProfile) {
        throw new NotFoundException('Profil tujuan tidak ditemukan');
      }

      let newExpiredAt = accountUser.expired_at;

      if (fromAccountId !== payload.to_account_id) {
        const targetProfiles = await this.accountProfileRepository.findAll({
          where: { account_id: payload.to_account_id },
          include: [{
            model: AccountUser,
            as: 'user',
            where: { status: 'active' },
            required: false,
          }],
          transaction
        });

        let totalMaxUsers = 0;
        let totalActiveUsers = 0;
        let maxTargetExpiredAt: Date | null = targetAccount.batch_end_date ? new Date(targetAccount.batch_end_date) : null;

        for (const p of targetProfiles) {
          totalMaxUsers += p.max_user || 0;
          totalActiveUsers += p.user?.length || 0;
          
          if (p.user) {
            for (const u of p.user) {
              if (u.expired_at) {
                const uExp = new Date(u.expired_at);
                if (!maxTargetExpiredAt || uExp > maxTargetExpiredAt) {
                  maxTargetExpiredAt = uExp;
                }
              }
            }
          }
        }

        if (totalActiveUsers >= totalMaxUsers + 2) {
          throw new BadRequestException('Screenlimit Prevention: Akun tujuan sudah mencapai batas maksimal 2 user selipan.');
        }

        if (maxTargetExpiredAt && accountUser.expired_at) {
          const currentExp = new Date(accountUser.expired_at);
          if (currentExp > maxTargetExpiredAt) {
            newExpiredAt = maxTargetExpiredAt;
          }
        }
      }

      let originalEmailStr = '-';
      if (fromAccountId) {
        const fromAccount = await this.accountRepository.findByPk(fromAccountId, { include: ['email'], transaction });
        if (fromAccount && (fromAccount as any).email) {
            originalEmailStr = (fromAccount as any).email.email || (fromAccount as any).email_id || '-';
        } else if (fromAccount) {
            originalEmailStr = (fromAccount as any).email_id || '-';
        }
      }

      const originalExpText = accountUser.expired_at 
        ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long', timeStyle: 'short' }).format(new Date(accountUser.expired_at)).replace(' pukul', '') + ' WIB'
        : '-';

      const cleanName = accountUser.name.split(' | Pindahan dari')[0].trim();
      const newName = `${cleanName} | Pindahan dari ${originalEmailStr} original berakhir ${originalExpText}`;

      await this.accountUserMoveHistoryRepository.create({
        account_user_id: accountUserId,
        from_account_id: fromAccountId,
        from_profile_id: fromProfileId,
        to_account_id: payload.to_account_id,
        to_profile_id: payload.to_profile_id,
        reason: payload.reason,
      }, { transaction });

      await accountUser.update({
        account_id: payload.to_account_id,
        account_profile_id: payload.to_profile_id,
        expired_at: newExpiredAt,
        name: newName,
      }, { transaction });

      // Update old profile's allow_generate flag
      const allowOldProfileGenerate = payload.allow_old_profile_generate ?? false;
      await this.accountProfileRepository.update(
        { allow_generate: allowOldProfileGenerate },
        { where: { id: fromProfileId }, transaction }
      );

      // Sinkronkan batch_end_date akun asal & akun tujuan (serta status akun tujuan -> active)
      const affectedAccountIds = Array.from(
        new Set([fromAccountId, payload.to_account_id].filter(Boolean)),
      );
      for (const accId of affectedAccountIds) {
        const isTarget = accId === payload.to_account_id && accountUser.status === 'active';
        await this.postgresProvider.rawQuery(
          `
            WITH max_expiry AS (
              SELECT MAX(au.expired_at) AS max_expired_at
              FROM account_user au
              JOIN account_profile ap ON ap.id = au.account_profile_id
              WHERE ap.account_id = :accountId AND au.status = 'active'
            )
            UPDATE account
            SET
              ${isTarget ? `status = CASE WHEN status = 'ready' THEN 'active' ELSE status END, batch_start_date = COALESCE(batch_start_date, NOW()),` : ''}
              batch_end_date = (SELECT max_expired_at FROM max_expiry)
            WHERE id = :accountId;
          `,
          {
            type: QueryTypes.UPDATE,
            replacements: { accountId: accId },
            transaction,
          },
        );
      }

      const affectedAccounts = await this.accountRepository.findAll({
        where: { id: { [Op.in]: affectedAccountIds } },
        include: [
          { model: Email, as: 'email' },
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
        ],
        transaction,
      });

      await transaction.commit();

      // Re-register atau bersihkan task NETFLIX_RESET_PASSWORD sesuai batch_end_date terbaru
      for (const acc of affectedAccounts) {
        if (acc.batch_end_date) {
          this.registerAutomaticTasks(tenantId, acc).catch(err => {
            this.logger.error(
              `Failed to register automatic tasks after moveAccountUser for account ${acc.id}: ${err.message}`,
            );
          });
        } else {
          this.taskQueueService
            .removeByAccount(tenantId, acc.id, [NETFLIX_RESET_PASSWORD])
            .catch(err => {
              this.logger.error(
                `Failed to remove stale reset task after moveAccountUser for account ${acc.id}: ${err.message}`,
              );
            });
        }
      }

      return accountUser;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getAccountUserMoveRecommendations(tenantId: string, accountUserId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const accountUser = await this.accountUserRepository.findByPk(accountUserId, { 
        include: [{ model: Account, as: 'account', include: [{ model: ProductVariant, as: 'product_variant' }] }],
        transaction 
      });

      if (!accountUser) throw new NotFoundException('Account User tidak ditemukan');

      if (accountUser.status === 'expired' || (accountUser.expired_at && new Date(accountUser.expired_at).getTime() < Date.now())) {
        throw new BadRequestException(`durasi ${accountUser.name} sudah habis`);
      }

      const originalVariant = accountUser.account?.product_variant;
      if (!originalVariant) throw new BadRequestException('Produk Varian asal tidak ditemukan');

      const isDaily = originalVariant.name?.toLowerCase().includes('harian') || originalVariant.duration <= 1;

      let recommendations: Account[] = [];

      // Helper function to check if account is valid based on max 2 extra users limit
      const isAccountValid = (acc: Account) => {
        let totalMaxUsers = 0;
        let totalActiveUsers = 0;
        acc.profile?.forEach(p => {
          totalMaxUsers += p.max_user || 0;
          const activeUsers = p.user?.filter(u => u.status === 'active') || [];
          totalActiveUsers += activeUsers.length;
        });
        return totalActiveUsers < totalMaxUsers + 2;
      };

      if (isDaily) {
        // Menggunakan created_at dari accountUser asal (atau fallback ke Date.now jika null)
        const userCreatedAtTime = accountUser.getDataValue('created_at') || (accountUser as any).createdAt
          ? new Date(accountUser.getDataValue('created_at') || (accountUser as any).createdAt).getTime() 
          : Date.now();

        const accounts = await this.accountRepository.findAll({
          where: {
            id: { [Op.ne]: accountUser.account_id },
            product_variant_id: originalVariant.id, // Tidak boleh lintas varian
            status: { [Op.ne]: 'enable' }, // Tidak muncul jika enable (user kosong)
            batch_start_date: { [Op.lte]: new Date(userCreatedAtTime - 5 * 60 * 60 * 1000) }, // Dipakai minimal 5 jam sebelum transaksi user asal
          },
          include: [
            {
              model: ProductVariant,
              as: 'product_variant',
              include: [{ model: Product, as: 'product' }]
            },
            {
              model: AccountProfile,
              as: 'profile',
              include: [{ model: AccountUser, as: 'user' }]
            },
            { model: Email, as: 'email' }
          ],
          transaction,
          order: [['batch_start_date', 'DESC']],
        });

        const validAccounts = accounts.filter(isAccountValid);
        recommendations = validAccounts.slice(0, 5);
      } else {
        const targetDate = accountUser.expired_at || accountUser.account?.batch_end_date;
        if (!targetDate) {
           throw new BadRequestException('Akun asal tidak memiliki tanggal kedaluwarsa yang valid');
        }

        const accounts = await this.accountRepository.findAll({
          where: {
            id: { [Op.ne]: accountUser.account_id },
            status: { [Op.ne]: 'enable' }, // Tidak muncul jika enable
          },
          include: [
             { 
               model: ProductVariant, 
               as: 'product_variant',
               where: { product_id: originalVariant.product_id },
               include: [{ model: Product, as: 'product' }]
             },
             { model: AccountProfile, as: 'profile', include: [{ model: AccountUser, as: 'user' }] },
             { model: Email, as: 'email' }
          ],
          transaction,
        });

        const validAccounts = accounts.filter(isAccountValid);

        const targetTime = targetDate.getTime();
        const sorted = validAccounts.sort((a, b) => {
           const timeA = a.batch_end_date ? a.batch_end_date.getTime() : 0;
           const timeB = b.batch_end_date ? b.batch_end_date.getTime() : 0;
           return Math.abs(timeA - targetTime) - Math.abs(timeB - targetTime);
        });

        recommendations = sorted.slice(0, 5);
      }

      await transaction.commit();
      return recommendations;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
  async getMoveHistory(tenantId: string, accountId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const history = await this.accountUserMoveHistoryRepository.findAll({
        where: {
          [Op.or]: [
            { from_account_id: accountId },
            { to_account_id: accountId }
          ]
        },
        include: [
          { model: AccountUser, as: 'account_user' },
          { model: Account, as: 'from_account', include: [{ model: Email, as: 'email' }] },
          { model: AccountProfile, as: 'from_profile' },
          { model: Account, as: 'to_account', include: [{ model: Email, as: 'email' }] },
          { model: AccountProfile, as: 'to_profile' }
        ],
        order: [['created_at', 'DESC']],
        transaction,
      });

      await transaction.commit();
      return history;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
  async getNetflixToken(tenantId: string, accountId: string) {
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: accountTx,
      });

      if (!account) {
        throw new NotFoundException('Account not found');
      }

      email = account.email.email;
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    
    // Check if session exists in the database (Read-only, commit early)
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: {
          platform: 'netflix',
          identifier: emailFileName,
        },
        transaction: sessionTx,
      });
      if (session) {
        sessionData = session.session_data;
      }
      await sessionTx.commit();
    } catch (e: any) {
      await sessionTx.rollback();
      this.logger.error(`[NetflixTokenDirect] Failed to get session: ${e.message}`, e.stack, 'AccountService');
    }

    if (sessionData) {
      const cookies = sessionData.cookies || [];
      const netflixIdCookie = cookies.find((c: any) => c.name === 'NetflixId');
      const secureNetflixIdCookie = cookies.find((c: any) => c.name === 'SecureNetflixId');
      const nfvdidCookie = cookies.find((c: any) => c.name === 'nfvdid');

      if (netflixIdCookie) {
        const cookieStrings: string[] = [];
        cookieStrings.push(`NetflixId=${netflixIdCookie.value}`);
        if (secureNetflixIdCookie) cookieStrings.push(`SecureNetflixId=${secureNetflixIdCookie.value}`);
        if (nfvdidCookie) cookieStrings.push(`nfvdid=${nfvdidCookie.value}`);
        const cookieHeader = cookieStrings.join('; ');

        const QUERY_PARAMS: Record<string, string> = {
          "appVersion": "15.48.1",
          "config": '{"gamesInTrailersEnabled":"false","isTrailersEvidenceEnabled":"false","cdsMyListSortEnabled":"true","kidsBillboardEnabled":"true","addHorizontalBoxArtToVideoSummariesEnabled":"false","skOverlayTestEnabled":"false","homeFeedTestTVMovieListsEnabled":"false","baselineOnIpadEnabled":"true","trailersVideoIdLoggingFixEnabled":"true","postPlayPreviewsEnabled":"false","bypassContextualAssetsEnabled":"false","roarEnabled":"false","useSeason1AltLabelEnabled":"false","disableCDSSearchPaginationSectionKinds":["searchVideoCarousel"],"cdsSearchHorizontalPaginationEnabled":"true","searchPreQueryGamesEnabled":"true","kidsMyListEnabled":"true","billboardEnabled":"true","useCDSGalleryEnabled":"true","contentWarningEnabled":"true","videosInPopularGamesEnabled":"true","avifFormatEnabled":"false","sharksEnabled":"true"}',
          "device_type": "NFAPPL-02-",
          "esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
          "idiom": "phone",
          "iosVersion": "15.8.5",
          "isTablet": "false",
          "languages": "en-US",
          "locale": "en-US",
          "maxDeviceWidth": "375",
          "model": "saget",
          "modelType": "IPHONE8-1",
          "odpAware": "true",
          "path": '["account","token","default"]',
          "pathFormat": "graph",
          "pixelDensity": "2.0",
          "progressive": "false",
          "responseFormat": "json"
        };

        const urlObj = new URL("https://ios.prod.ftl.netflix.com/iosui/user/15.48");
        for (const [k, v] of Object.entries(QUERY_PARAMS)) {
          urlObj.searchParams.set(k, v);
        }

        const headers = {
          "User-Agent": "Argo/15.48.1 (iPhone; iOS 15.8.5; Scale/2.00)",
          "x-netflix.request.attempt": "1",
          "x-netflix.request.client.user.guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
          "x-netflix.context.profile-guid": "A4CS633D7VCBPE2GPK2HL4EKOE",
          "x-netflix.request.routing": '{"path":"/nq/mobile/nqios/~15.48.0/user","control_tag":"iosui_argo"}',
          "x-netflix.context.app-version": "15.48.1",
          "x-netflix.argo.translated": "true",
          "x-netflix.context.form-factor": "phone",
          "x-netflix.context.sdk-version": "2012.4",
          "x-netflix.client.appversion": "15.48.1",
          "x-netflix.context.max-device-width": "375",
          "x-netflix.context.ab-tests": "",
          "x-netflix.tracing.cl.useractionid": "4DC655F2-9C3C-4343-8229-CA1B003C3053",
          "x-netflix.client.type": "argo",
          "x-netflix.client.ftl.esn": "NFAPPL-02-IPHONE8=1-PXA-02026U9VV5O8AUKEAEO8PUJETCGDD4PQRI9DEB3MDLEMD0EACM4CS78LMD334MN3MQ3NMJ8SU9O9MVGS6BJCURM1PH1MUTGDPF4S4200",
          "x-netflix.context.locales": "en-US",
          "x-netflix.context.top-level-uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
          "x-netflix.client.iosversion": "15.8.5",
          "accept-language": "en-US;q=1",
          "x-netflix.argo.abtests": "",
          "x-netflix.context.os-version": "15.8.5",
          "x-netflix.request.client.context": '{"appState":"foreground"}',
          "x-netflix.context.ui-flavor": "argo",
          "x-netflix.argo.nfnsm": "9",
          "x-netflix.context.pixel-density": "2.0",
          "x-netflix.request.toplevel.uuid": "90AFE39F-ADF1-4D8A-B33E-528730990FE3",
          "x-netflix.request.client.timezoneid": "Asia/Dhaka",
          "Cookie": cookieHeader
        };

        this.logger.log(`[NetflixTokenDirect] Fetching token directly for ${email} in tenant ${tenantId}`, 'AccountService');
        
        try {
          const fetchResponse = await fetch(urlObj.toString(), {
            method: "GET",
            headers: headers
          });

          if (fetchResponse.ok) {
            const resJson = await fetchResponse.json() as any;
            const nftoken = resJson?.value?.account?.token?.default?.token;

            if (nftoken) {
              const pcUrl = `https://www.netflix.com/login?nftoken=${nftoken}`;
              const mobileUrl = `https://www.netflix.com/unsupported?nftoken=${nftoken}`;
              const tvUrl = `https://www.netflix.com/tv9?nftoken=${nftoken}`;
              const generalUrl = `https://www.netflix.com/account?nftoken=${nftoken}`;

              // Create short urls inside master schema
              const masterTx = await this.postgresProvider.transaction();
              try {
                await this.postgresProvider.setSchema('master', masterTx);

                const generateShort = async (url: string) => {
                  const code = crypto.randomBytes(4).toString('hex');
                  const expiresAt = new Date();
                  expiresAt.setHours(expiresAt.getHours() + 24);
                  await this.shortUrlRepository.create(
                    { id: code, target_url: url, expires_at: expiresAt },
                    { transaction: masterTx }
                  );
                  return code;
                };

                const [pcCode, mobileCode, tvCode, generalCode] = await Promise.all([
                  generateShort(pcUrl),
                  generateShort(mobileUrl),
                  generateShort(tvUrl),
                  generateShort(generalUrl)
                ]);

                let landingUrl = process.env.LANDING_URL || 'digitalpremium.id';
                if (!landingUrl.startsWith('http')) {
                  landingUrl = `https://${landingUrl}`;
                }
                let baseUrl = landingUrl;
                try {
                  const url = new URL(landingUrl);
                  if (!url.hostname.startsWith(`${tenantId}.`)) {
                    url.hostname = `${tenantId}.${url.hostname}`;
                  }
                  baseUrl = url.toString().replace(/\/$/, '');
                } catch (e) {
                  const cleanBase = landingUrl.replace('https://', '').replace('http://', '');
                  baseUrl = `https://${tenantId}.${cleanBase}`;
                }

                const tenantObj = await (this.postgresProvider as any).sequelize.models.Tenant.findByPk(tenantId, { transaction: masterTx });
                if (tenantObj && tenantObj.custom_domain) {
                  baseUrl = `https://${tenantObj.custom_domain.toLowerCase()}`;
                }

                await masterTx.commit();

                return {
                  status: 'completed',
                  token: nftoken,
                  pcLink: `${baseUrl}/l/${pcCode}`,
                  mobileLink: `${baseUrl}/l/${mobileCode}`,
                  tvLink: `${baseUrl}/l/${tvCode}`,
                  generalLink: `${baseUrl}/l/${generalCode}`
                };
              } catch (masterErr: any) {
                await masterTx.rollback();
                throw masterErr;
              }
            }
          } else {
            const errText = await fetchResponse.text();
            this.logger.error(`[NetflixTokenDirect] FTL API Error for ${email}: ${fetchResponse.status} - ${errText}`, '', 'AccountService');
          }
        } catch (fetchErr: any) {
          this.logger.error(`[NetflixTokenDirect] Fetch failed or master schema error: ${fetchErr.message}`, fetchErr.stack, 'AccountService');
        }
      }
    }

    // Fallback: Enqueue async task — returns taskId immediately without blocking
    const taskId = await this.taskQueueService.enqueueNetflixGetToken(tenantId, email);
    return { status: 'processing', taskId };
  }

  async importNetflixCookies(tenantId: string, accountId: string, cookies: any) {
    try {
      const account = await this.findOne(tenantId, accountId);
      if (!account) {
        throw new NotFoundException('Account not found');
      }

      const email = account.email?.email;
      if (!email) {
        throw new Error('Account does not have an email assigned');
      }

      // Also save to database
      const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
      const transaction = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, transaction);
        
        const existing = await this.accountSessionRepository.findOne({
          where: {
            platform: 'netflix',
            identifier: emailFileName,
          },
          transaction,
        });

        let parsedCookies = Array.isArray(cookies) ? cookies : (cookies.cookies || []);
        if (Array.isArray(parsedCookies)) {
          parsedCookies = parsedCookies.map((c: any) => {
            let sameSite = c.sameSite;
            if (typeof sameSite === 'string') {
              const lower = sameSite.toLowerCase();
              if (lower === 'lax') sameSite = 'Lax';
              else if (lower === 'strict') sameSite = 'Strict';
              else if (lower === 'none' || lower === 'no_restriction') sameSite = 'None';
              else sameSite = 'Lax';
            } else if (!sameSite) {
               // Playwright sometimes expects None for cross-site cookies, but Lax is a safe default
               sameSite = 'Lax'; 
            }
            return { ...c, sameSite };
          });
        }
        
        const cookiesToSave = { 
          ...(Array.isArray(cookies) ? {} : cookies), 
          cookies: parsedCookies 
        };

        if (existing) {
          await existing.update({ session_data: cookiesToSave }, { transaction });
        } else {
          await this.accountSessionRepository.create({
            platform: 'netflix',
            identifier: emailFileName,
            session_data: cookiesToSave,
          }, { transaction });
        }
        await transaction.commit();
      } catch (err: any) {
        await transaction.rollback();
        this.logger.error(`Failed to save imported cookies to DB: ${err.message}`, err.stack, 'AccountServiceImportCookies');
      }

      this.netflixDetailsCache.delete(`${tenantId}:${accountId}`);
      return { success: true, message: 'Cookies berhasil disimpan ke database' };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new Error(`Failed to import Netflix cookies: ${error.message}`);
    }
  }

  async getNetflixLiveDetails(
    tenantId: string,
    accountId: string,
    forceRefresh = false,
  ): Promise<NetflixLiveDetailsResult> {
    const cacheKey = `${tenantId}:${accountId}`;
    const cached = this.netflixDetailsCache.get(cacheKey);
    const now = Date.now();

    if (cached) {
      const age = now - cached.cachedAt;
      if (!forceRefresh && age < this.NETFLIX_DETAILS_CACHE_TTL_MS) {
        return { ...cached.data, source: 'cache' };
      }
      if (forceRefresh && age < this.NETFLIX_DETAILS_REFRESH_COOLDOWN_MS) {
        const waitSec = Math.ceil((this.NETFLIX_DETAILS_REFRESH_COOLDOWN_MS - age) / 1000);
        return {
          ...cached.data,
          source: 'cache',
          message: `Tunggu ${waitSec} detik sebelum refresh ulang agar tidak kena rate-limit Netflix.`,
        };
      }
    }

    // 1. Ambil akun + email (read-only transaction, commit cepat)
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    let dbSubscriptionExpiry: Date | null = null;
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: accountTx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      email = account.email?.email || '';
      dbSubscriptionExpiry = account.subscription_expiry || null;
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    // 2. Ambil cookie sesi dari tabel account_session
    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      sessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(`[NetflixLiveDetails] Failed to get session: ${error.message}`, error.stack, 'AccountService');
    }

    const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
    if (!cookieHeader) {
      return {
        status: 'NO_SESSION',
        message: 'Cookie sesi Netflix belum tersimpan untuk akun ini. Silakan Import Cookies terlebih dahulu.',
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }

    try {
      // 3. Langkah 1: Ambil daftar profil & GUID_OWNER via GraphQL
      const profileRes = await fetchNetflixProfilesSummary(cookieHeader);
      if (profileRes.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          message: 'Netflix membatasi request sementara (403/429). Tunggu beberapa menit sebelum mencoba lagi.',
          email,
          dbSubscriptionExpiry,
          fetchedAt: new Date().toISOString(),
        };
      }
      if (profileRes.expired) {
        return {
          status: 'SESSION_EXPIRED',
          message: 'Cookie sesi Netflix sudah kedaluwarsa/logout. Silakan login ulang di bot atau import cookie baru.',
          email,
          dbSubscriptionExpiry,
          fetchedAt: new Date().toISOString(),
        };
      }

      // 4. Langkah 2: GET /settings/{GUID_OWNER} + ambil lockPin + bahasa profil + cek gagal bayar paralel
      const [initialSettingsRes, pinMap, languageMap, paymentRetryInfo] = await Promise.all([
        fetchNetflixSettingsDetail(cookieHeader, profileRes.ownerGuid),
        fetchNetflixProfilePins(cookieHeader, profileRes.ownerGuid),
        fetchNetflixProfileLanguages(cookieHeader, profileRes.ownerGuid),
        fetchNetflixPaymentRetryInfo(cookieHeader, (msg) =>
          this.logger.log(`[${email}] ${msg}`, 'AccountService'),
        ),
      ]);
      let settingsRes = initialSettingsRes;

      if (!settingsRes.ok && !settingsRes.expired && !settingsRes.rateLimited && settingsRes.detectedOwnerGuid) {
        settingsRes = await fetchNetflixSettingsDetail(cookieHeader, settingsRes.detectedOwnerGuid);
      }

      if (settingsRes.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          message: 'Netflix membatasi akses halaman settings (403/429). Tunggu beberapa menit.',
          email,
          dbSubscriptionExpiry,
          fetchedAt: new Date().toISOString(),
        };
      }

      if (settingsRes.expired) {
        return {
          status: 'SESSION_EXPIRED',
          message: 'Cookie sesi Netflix sudah mati (diarahkan ke halaman login). Silakan perbarui cookie akun ini.',
          email,
          dbSubscriptionExpiry,
          fetchedAt: new Date().toISOString(),
        };
      }

      const result: NetflixLiveDetailsResult = {
        status: settingsRes.ok ? 'OK' : 'ERROR',
        message: settingsRes.ok
          ? undefined
          : 'Berhasil terhubung, namun detail paket tidak ditemukan di halaman settings (kemungkinan akun belum aktif/paused).',
        email,
        ownerGuid: profileRes.ownerGuid || settingsRes.detectedOwnerGuid || null,
        planName:
          settingsRes.localizedPlanName ||
          resolveNetflixPlanName(
            settingsRes.planId,
            settingsRes.planPrice,
            settingsRes.videoQuality,
          ),
        planId: settingsRes.planId,
        planPrice: settingsRes.planPrice,
        videoQuality: settingsRes.videoQuality,
        nextBillingDate: settingsRes.nextBillingDate,
        pendingPlanChange: settingsRes.pendingPlanChange || null,
        isMembershipActive: settingsRes.isMembershipActive,
        profiles: profileRes.profiles.map((p) => {
          const pin = pinMap.has(p.guid) ? (pinMap.get(p.guid) ?? null) : null;
          const lang = languageMap.get(p.guid);
          return {
            ...p,
            isPinLocked: pin ? true : p.isPinLocked,
            pin,
            primaryLanguage: lang?.primaryLanguage ?? null,
            secondaryLanguages: lang?.secondaryLanguages ?? [],
          };
        }),
        paymentRetry: paymentRetryInfo.available
          ? {
              available: true,
              title: paymentRetryInfo.title,
              description: paymentRetryInfo.description,
              buttonLabel: paymentRetryInfo.buttonLabel,
            }
          : null,
        dbSubscriptionExpiry,
        source: 'live',
        fetchedAt: new Date().toISOString(),
      };

      if (result.status === 'OK') {
        this.netflixDetailsCache.set(cacheKey, { data: result, cachedAt: now });
        const detectedOnHold =
          result.isMembershipActive === false || Boolean(result.paymentRetry?.available);
        this.markNetflixOnHold(cacheKey, detectedOnHold);
      }

      return result;
    } catch (err: any) {
      this.logger.error(
        `[NetflixLiveDetails] Error fetching details for ${email}: ${err.message}`,
        err.stack,
        'AccountService',
      );
      return {
        status: 'ERROR',
        message: `Gagal menghubungi Netflix: ${err.message}`,
        email,
        dbSubscriptionExpiry,
        fetchedAt: new Date().toISOString(),
      };
    }
  }

  async updateNetflixProfiles(
    tenantId: string,
    accountId: string,
    rawNames: string[],
  ): Promise<NetflixUpdateProfilesResult> {
    if (!Array.isArray(rawNames) || rawNames.length !== 5) {
      throw new BadRequestException('Parameter names harus berupa array berisi 5 slot profil.');
    }

    const slotNames = rawNames.map((n) => (typeof n === 'string' ? n.trim() : '')) as [
      string,
      string,
      string,
      string,
      string,
    ];

    if (!slotNames[0]) {
      throw new BadRequestException('Nama Profil 1 (Owner) tidak boleh kosong.');
    }

    const cooldownKey = `${tenantId}:${accountId}`;
    const lastMutate = this.netflixProfileMutateCooldown.get(cooldownKey) || 0;
    const elapsed = Date.now() - lastMutate;
    if (elapsed < this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS) {
      const waitSec = Math.ceil((this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS - elapsed) / 1000);
      return {
        status: 'COOLDOWN',
        message: `Tunggu ${waitSec} detik sebelum mengubah profil akun ini lagi (proteksi anti-spam Netflix).`,
        appliedAt: new Date().toISOString(),
      };
    }

    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: accountTx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      email = account.email?.email || '';
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      sessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(`[NetflixUpdateProfiles] Failed to get session: ${error.message}`, error.stack, 'AccountService');
    }

    const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
    if (!cookieHeader) {
      return {
        status: 'NO_SESSION',
        message: 'Cookie sesi Netflix belum tersedia untuk akun ini.',
        appliedAt: new Date().toISOString(),
      };
    }

    try {
      const setupData = await fetchSimpleSetupPage(cookieHeader);
      if (setupData.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          message: 'Netflix membatasi request sementara (403/429). Tunggu beberapa menit.',
          appliedAt: new Date().toISOString(),
        };
      }
      if (!setupData.ok || setupData.expired) {
        return {
          status: 'SESSION_EXPIRED',
          message: 'Cookie sesi Netflix sudah kedaluwarsa. Silakan perbarui cookie terlebih dahulu.',
          appliedAt: new Date().toISOString(),
        };
      }

      const renamed: string[] = [];
      const deleted: string[] = [];
      const added: string[] = [];

      const guidKeys = ['ownerGuid', 'profile1Guid', 'profile2Guid', 'profile3Guid', 'profile4Guid'];
      const nameKeys = ['ownerName', 'profile1Name', 'profile2Name', 'profile3Name', 'profile4Name'];

      let needsSimpleSetupSubmit = false;
      const slotsToAdd: Array<{ index: number; name: string }> = [];

      for (let i = 0; i < 5; i++) {
        const hasGuid = Boolean(setupData.guids[guidKeys[i]]);
        const oldName = setupData.currentNames[nameKeys[i]] || '';
        const newName = slotNames[i];

        if (hasGuid) {
          if (newName === '' && i > 0) {
            needsSimpleSetupSubmit = true;
            deleted.push(oldName || `Slot ${i + 1}`);
          } else if (newName !== oldName) {
            needsSimpleSetupSubmit = true;
            renamed.push(`${oldName || `Slot ${i + 1}`} → ${newName}`);
          }
        } else if (newName !== '' && i > 0) {
          slotsToAdd.push({ index: i, name: newName });
        }
      }

      if (!needsSimpleSetupSubmit && slotsToAdd.length === 0) {
        return {
          status: 'OK',
          message: 'Tidak ada perubahan nama profil yang perlu dikirim.',
          actions: { renamed: [], deleted: [], added: [] },
          appliedAt: new Date().toISOString(),
        };
      }

      this.netflixProfileMutateCooldown.set(cooldownKey, Date.now());

      if (needsSimpleSetupSubmit) {
        const submitRes = await submitSimpleSetupProfiles(cookieHeader, setupData, slotNames);
        if (submitRes.rateLimited) {
          return {
            status: 'RATE_LIMITED',
            message: 'Netflix membatasi request saat submit perubahan profil (403/429).',
            appliedAt: new Date().toISOString(),
          };
        }
        if (submitRes.unauthorized) {
          return {
            status: 'SESSION_EXPIRED',
            message: 'Netflix menolak sesi (Unauthorized). Cookie kemungkinan kedaluwarsa atau perlu perbarui NETFLIX_WEB_ESN.',
            appliedAt: new Date().toISOString(),
          };
        }
        if (!submitRes.ok) {
          this.logger.warn(
            `[NetflixUpdateProfiles] simpleSetup submit failed for ${email}: ${submitRes.rawPreview}`,
            'AccountService',
          );
          return {
            status: 'ERROR',
            message: 'Perubahan profil tidak diterima oleh server Netflix. Coba cek ulang sesi cookie.',
            appliedAt: new Date().toISOString(),
          };
        }
      }

      let latestProfiles: NetflixProfileSummary[] | undefined;
      for (const item of slotsToAdd) {
        const addRes = await addNetflixProfile(cookieHeader, item.name, item.index);
        if (addRes.rateLimited) {
          return {
            status: 'RATE_LIMITED',
            message: `Sebagian perubahan berhasil, tetapi penambahan profil "${item.name}" kena rate-limit Netflix.`,
            actions: { renamed, deleted, added },
            appliedAt: new Date().toISOString(),
          };
        }
        if (!addRes.ok) {
          this.logger.warn(
            `[NetflixUpdateProfiles] Failed adding profile "${item.name}" for ${email}: ${addRes.error}`,
            'AccountService',
          );
          return {
            status: 'ERROR',
            message: `Gagal menambah profil "${item.name}": ${addRes.error}`,
            actions: { renamed, deleted, added },
            appliedAt: new Date().toISOString(),
          };
        }
        added.push(item.name);
        if (addRes.profiles) latestProfiles = addRes.profiles;

        if (slotsToAdd.length > 1) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }

      this.netflixDetailsCache.delete(cooldownKey);

      const optimisticProfiles: NetflixProfileSummary[] = slotNames
        .map((name, idx) => ({
          guid: setupData.guids[guidKeys[idx]] || `new-${idx}`,
          name,
          isPinLocked: false,
          isOwner: idx === 0,
        }))
        .filter((p) => p.name !== '');

      return {
        status: 'OK',
        message:
          'Perubahan profil berhasil diterima Netflix! Sinkronisasi baca ulang di server Netflix membutuhkan ~1–2 menit.',
        actions: { renamed, deleted, added },
        profiles: latestProfiles || optimisticProfiles,
        appliedAt: new Date().toISOString(),
      };
    } catch (err: any) {
      this.logger.error(
        `[NetflixUpdateProfiles] Error updating profiles for ${email}: ${err.message}`,
        err.stack,
        'AccountService',
      );
      return {
        status: 'ERROR',
        message: `Gagal menghubungi Netflix: ${err.message}`,
        appliedAt: new Date().toISOString(),
      };
    }
  }

  async getNetflixSessionContext(tenantId: string, accountId: string) {
    return this.loadNetflixAccountWithSession(tenantId, accountId);
  }

  invalidateNetflixDetailsCache(tenantId: string, accountId: string) {
    this.netflixDetailsCache.delete(`${tenantId}:${accountId}`);
  }

  private async loadNetflixAccountWithSession(
    tenantId: string,
    accountId: string,
  ): Promise<{
    account: Account;
    email: string;
    password: string;
    status: string;
    cookieHeader: string | null;
    rawCookies: any[];
    sessionData: any;
  }> {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: tx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      const email = account.email?.email || '';
      const emailIdentifier = email.toLowerCase().replace(/[.@]/g, '_');
      const session = emailIdentifier
        ? await this.accountSessionRepository.findOne({
            where: { platform: 'netflix', identifier: emailIdentifier },
            transaction: tx,
          })
        : null;
      await tx.commit();

      const sessionData = session?.session_data || null;
      const rawCookies: any[] = Array.isArray(sessionData?.cookies) ? sessionData.cookies : [];
      const cookieHeader = buildNetflixWebCookieHeader(rawCookies);
      return {
        account,
        email,
        password: account.account_password || '',
        status: account.status || 'active',
        cookieHeader,
        rawCookies,
        sessionData,
      };
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async getNetflixTransferTargets(
    tenantId: string,
    sourceAccountId: string,
    search?: string,
  ) {
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);

      const sourceAccount = await this.accountRepository.findByPk(sourceAccountId, {
        include: [{ model: ProductVariant, as: 'product_variant' }],
        transaction: tx,
      });
      if (!sourceAccount) {
        throw new NotFoundException('Akun sumber tidak ditemukan');
      }
      const productId = sourceAccount.product_variant?.product_id;
      if (!productId) {
        await tx.commit();
        return [];
      }

      const trimmedSearch = search?.trim() || '';
      const searchClause = trimmedSearch
        ? `AND (
            e.email ILIKE :searchLike
            OR COALESCE(a.label, '') ILIKE :searchLike
            OR COALESCE(pv.name, '') ILIKE :searchLike
          )`
        : '';

      const rows = (await this.postgresProvider.rawQuery(
        `
          SELECT
            a.id,
            e.email,
            a.label,
            a.status,
            a.freeze_until,
            a.subscription_expiry,
            pv.name AS variant_name,
            COALESCE((
              SELECT COUNT(*)::integer
              FROM account_user au
              WHERE au.account_id = a.id
                AND LOWER(COALESCE(au.status, '')) = 'active'
            ), 0) AS active_users_count,
            COALESCE((
              SELECT SUM(ap.max_user)::integer
              FROM account_profile ap
              WHERE ap.account_id = a.id
            ), 5) AS max_users_capacity,
            EXISTS (
              SELECT 1
              FROM account_session sess
              WHERE sess.platform = 'netflix'
                AND sess.identifier = REPLACE(REPLACE(LOWER(e.email), '.', '_'), '@', '_')
            ) AS has_session_cookie,
            (LOWER(COALESCE(pv.name, '')) LIKE '%bulanan%') AS is_monthly,
            (a.subscription_expiry >= NOW()) AS is_not_expired
          FROM account a
          JOIN email e ON e.id = a.email_id
          JOIN product_variant pv ON pv.id = a.product_variant_id
          WHERE pv.product_id = :productId
            AND a.id <> :sourceAccountId
            AND LOWER(COALESCE(a.status, 'active')) NOT IN ('disable', 'banned')
            AND NULLIF(TRIM(COALESCE(a.account_password, '')), '') IS NOT NULL
            ${searchClause}
          ORDER BY
            (LOWER(COALESCE(pv.name, '')) LIKE '%bulanan%' AND a.subscription_expiry >= NOW()) DESC,
            (LOWER(COALESCE(pv.name, '')) LIKE '%bulanan%') DESC,
            (a.subscription_expiry >= NOW()) DESC,
            (a.freeze_until IS NULL) DESC,
            active_users_count ASC,
            a.subscription_expiry DESC NULLS LAST,
            a.id DESC
          LIMIT 50
        `,
        {
          replacements: {
            productId,
            sourceAccountId,
            ...(trimmedSearch ? { searchLike: `%${trimmedSearch}%` } : {}),
          },
          type: QueryTypes.SELECT,
          transaction: tx,
        },
      )) as unknown as any[];

      await tx.commit();

      const mappedTargets = rows.map((r) => {
        const key = `${tenantId}:${r.id}`;
        const cached = this.netflixDetailsCache.get(key);
        const cachedOnHold =
          cached?.data?.status === 'OK' &&
          (cached.data.isMembershipActive === false || Boolean(cached.data.paymentRetry?.available));
        const isOnHold = this.isKnownNetflixOnHold(key) || cachedOnHold;
        const isFreeze = Boolean(r.freeze_until) || String(r.status || '').toLowerCase() === 'freeze';
        const activeCount = Number(r.active_users_count || 0);
        const dbStatus: 'active' | 'ready' | 'freeze' = isFreeze
          ? 'freeze'
          : activeCount > 0
            ? 'active'
            : 'ready';
        const isMonthly = Boolean(r.is_monthly);
        const isNotExpired = Boolean(r.is_not_expired);
        return {
          id: String(r.id),
          email: r.email,
          label: r.label || null,
          variantName: r.variant_name || '-',
          isMonthly,
          isNotExpired,
          isOnHold,
          dbStatus,
          subscriptionExpiry: r.subscription_expiry || null,
          freezeUntil: r.freeze_until || null,
          activeUsersCount: activeCount,
          maxUsersCapacity: Number(r.max_users_capacity || 5),
          hasSessionCookie: Boolean(r.has_session_cookie),
          isRecommended: isMonthly && isNotExpired && !isOnHold,
        };
      });

      return mappedTargets.sort((a, b) => Number(a.isOnHold) - Number(b.isOnHold));
    } catch (error) {
      if (!(tx as any).finished) await tx.rollback();
      throw error;
    }
  }

  async deleteNetflixSingleProfile(
    tenantId: string,
    accountId: string,
    profileGuid: string,
  ): Promise<NetflixDeleteProfileResult> {
    const cleanGuid = String(profileGuid || '').trim();
    if (!cleanGuid) {
      throw new BadRequestException('profileGuid wajib diisi.');
    }

    const lockKey = `${tenantId}:${accountId}`;
    const ctx = await this.loadNetflixAccountWithSession(tenantId, accountId);

    if (!ctx.cookieHeader) {
      return {
        status: 'NO_SESSION',
        message: `Cookie sesi Netflix belum tersedia untuk akun ${ctx.email}.`,
        appliedAt: new Date().toISOString(),
      };
    }

    const beforeRes = await fetchNetflixProfilesSummary(ctx.cookieHeader);
    if (beforeRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi request sementara (403/429). Tunggu beberapa menit sebelum mencoba lagi.',
        appliedAt: new Date().toISOString(),
      };
    }
    if (beforeRes.expired) {
      return {
        status: 'SESSION_EXPIRED',
        message: `Cookie sesi Netflix (${ctx.email}) sudah kedaluwarsa. Silakan perbarui cookie terlebih dahulu.`,
        appliedAt: new Date().toISOString(),
      };
    }

    const targetProfile = beforeRes.profiles.find((p) => p.guid === cleanGuid);
    if (!targetProfile) {
      return {
        status: 'ERROR',
        message: 'Profil yang dipilih tidak ditemukan di Netflix (kemungkinan sudah terhapus).',
        profiles: beforeRes.profiles,
        appliedAt: new Date().toISOString(),
      };
    }

    if (targetProfile.isOwner || (beforeRes.ownerGuid && cleanGuid === beforeRes.ownerGuid)) {
      return {
        status: 'INELIGIBLE',
        message: 'Profil utama (Owner) tidak dapat dihapus.',
        profiles: beforeRes.profiles,
        appliedAt: new Date().toISOString(),
      };
    }

    this.logger.log(
      `[NetflixDeleteProfile] Deleting single profile "${targetProfile.name}" (${cleanGuid}) on ${ctx.email} via GraphQL RemoveProfile...`,
      'AccountService',
    );

    const delRes = await removeNetflixProfileHttp(ctx.cookieHeader, cleanGuid);
    if (delRes.rateLimited) {
      return {
        status: 'RATE_LIMITED',
        message: 'Netflix membatasi request saat menghapus profil (403/429).',
        appliedAt: new Date().toISOString(),
      };
    }
    if (delRes.expired) {
      return {
        status: 'SESSION_EXPIRED',
        message: `Cookie sesi akun ${ctx.email} kedaluwarsa saat menghapus profil.`,
        appliedAt: new Date().toISOString(),
      };
    }
    if (!delRes.ok) {
      return {
        status: 'ERROR',
        message: `Gagal menghapus profil "${targetProfile.name}" di Netflix: ${delRes.error || 'error tidak diketahui'}.`,
        appliedAt: new Date().toISOString(),
      };
    }

    this.netflixDetailsCache.delete(lockKey);
    await new Promise((r) => setTimeout(r, 700));

    // Verifikasi live bahwa profil benar-benar terhapus
    const afterRes = await fetchNetflixProfilesSummary(ctx.cookieHeader);
    if (afterRes.ok && !afterRes.expired && !afterRes.rateLimited) {
      const stillExists = afterRes.profiles.some((p) => p.guid === cleanGuid);
      if (stillExists) {
        return {
          status: 'ERROR',
          message: `Permintaan hapus terkirim, tetapi profil "${targetProfile.name}" masih muncul di Netflix. Silakan coba ulang atau cek langsung akun.`,
          profiles: afterRes.profiles,
          appliedAt: new Date().toISOString(),
        };
      }
      return {
        status: 'OK',
        message: `Profil "${targetProfile.name}" di ${ctx.email} berhasil dihapus (${afterRes.profiles.length}/5 profil tersisa).`,
        profiles: afterRes.profiles,
        appliedAt: new Date().toISOString(),
      };
    }

    const optimisticRemaining = beforeRes.profiles.filter((p) => p.guid !== cleanGuid);
    return {
      status: 'OK',
      message: `Profil "${targetProfile.name}" di ${ctx.email} berhasil dihapus (${optimisticRemaining.length}/5 profil tersisa).`,
      profiles: optimisticRemaining,
      appliedAt: new Date().toISOString(),
    };
  }

  async transferNetflixProfile(
    tenantId: string,
    sourceAccountId: string,
    dto: TransferNetflixProfileDto,
  ): Promise<NetflixTransferProfileResult> {
    if (sourceAccountId === dto.targetAccountId) {
      throw new BadRequestException('Akun tujuan tidak boleh sama dengan akun sumber.');
    }

    const lockKey = `${tenantId}:${sourceAccountId}`;
    if (this.netflixTransferInFlight.has(lockKey)) {
      return {
        status: 'COOLDOWN',
        message: 'Proses transfer profil pada akun ini sedang berjalan. Mohon tunggu selesai.',
        appliedAt: new Date().toISOString(),
      };
    }

    const lastMutate = this.netflixProfileMutateCooldown.get(lockKey) || 0;
    const elapsed = Date.now() - lastMutate;
    if (elapsed < this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS) {
      const waitSec = Math.ceil((this.NETFLIX_PROFILE_MUTATE_COOLDOWN_MS - elapsed) / 1000);
      return {
        status: 'COOLDOWN',
        message: `Tunggu ${waitSec} detik sebelum memproses perubahan profil lagi (proteksi anti-spam Netflix).`,
        appliedAt: new Date().toISOString(),
      };
    }

    this.netflixTransferInFlight.add(lockKey);
    try {
      const [sourceCtx, targetCtx] = await Promise.all([
        this.loadNetflixAccountWithSession(tenantId, sourceAccountId),
        this.loadNetflixAccountWithSession(tenantId, dto.targetAccountId),
      ]);

      if (!sourceCtx.cookieHeader) {
        return {
          status: 'NO_SESSION',
          message: `Cookie sesi Netflix belum tersedia untuk akun sumber (${sourceCtx.email}).`,
          appliedAt: new Date().toISOString(),
        };
      }
      if (!targetCtx.password.trim()) {
        return {
          status: 'INVALID_TARGET_CREDENTIALS',
          message: `Password akun tujuan (${targetCtx.email}) kosong di database.`,
          appliedAt: new Date().toISOString(),
        };
      }
      if (['disable', 'banned'].includes(targetCtx.status.toLowerCase())) {
        throw new BadRequestException('Akun tujuan berstatus disable/banned dan tidak dapat menerima transfer.');
      }

      const targetCacheKey = `${tenantId}:${dto.targetAccountId}`;
      if (this.isKnownNetflixOnHold(targetCacheKey)) {
        return {
          status: 'TARGET_ON_HOLD',
          message: `Akun tujuan (${targetCtx.email}) sedang ditangguhkan (On Hold) di Netflix dan tidak dapat menerima profil baru. Silakan cari email lain.`,
          appliedAt: new Date().toISOString(),
        };
      }

      // 1. Validasi sesi akun sumber & cek apakah profil sumber adalah Owner (Salin) serta status PIN
      const sourceSetup = await fetchSimpleSetupPage(sourceCtx.cookieHeader);
      if (sourceSetup.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          message: 'Netflix membatasi akses sementara pada akun sumber (403/429).',
          appliedAt: new Date().toISOString(),
        };
      }
      if (!sourceSetup.ok || sourceSetup.expired) {
        return {
          status: 'SESSION_EXPIRED',
          message: `Cookie sesi akun sumber (${sourceCtx.email}) sudah kedaluwarsa. Silakan perbarui cookie terlebih dahulu.`,
          appliedAt: new Date().toISOString(),
        };
      }

      const isSourceOwner = Boolean(
        sourceSetup.guids.ownerGuid && dto.profileGuid === sourceSetup.guids.ownerGuid,
      );

      const sourcePinMap = await fetchNetflixProfilePins(
        sourceCtx.cookieHeader,
        sourceSetup.guids.ownerGuid,
      );
      const sourceProfilePin = sourcePinMap.get(dto.profileGuid) ?? null;
      if (sourceProfilePin && !dto.removeSourcePinFirst) {
        return {
          status: 'INELIGIBLE',
          message: `Profil "${dto.profileName || 'terpilih'}" masih terkunci PIN (${sourceProfilePin}). Pilih "Hapus PIN & Transfer Profil Sekarang" agar PIN dihapus dulu sebelum ditransfer.`,
          appliedAt: new Date().toISOString(),
        };
      }

      // 2. Cek kapasitas & status keanggotaan live di Akun Tujuan (< 5 slot & tidak On Hold)
      let deletedTargetProfileName: string | null = null;
      if (targetCtx.cookieHeader) {
        const [targetSummary, targetSettings, targetPaymentRetry] = await Promise.all([
          fetchNetflixProfilesSummary(targetCtx.cookieHeader),
          fetchNetflixSettingsDetail(targetCtx.cookieHeader),
          fetchNetflixPaymentRetryInfo(targetCtx.cookieHeader, (msg) =>
            this.logger.log(`[${targetCtx.email}] ${msg}`, 'AccountService'),
          ),
        ]);
        if (targetSummary.rateLimited || targetSettings.rateLimited) {
          return {
            status: 'RATE_LIMITED',
            message: `Netflix membatasi akses sementara pada akun tujuan (${targetCtx.email}).`,
            appliedAt: new Date().toISOString(),
          };
        }

        if (
          (targetSettings.ok && !targetSettings.isMembershipActive) ||
          targetPaymentRetry.available
        ) {
          this.markNetflixOnHold(targetCacheKey, true);
          return {
            status: 'TARGET_ON_HOLD',
            message: `Akun tujuan (${targetCtx.email}) sedang ditangguhkan (On Hold) di Netflix dan tidak dapat menerima profil baru. Silakan cari email lain.`,
            appliedAt: new Date().toISOString(),
          };
        }

        if (targetSettings.ok && targetSettings.isMembershipActive && !targetPaymentRetry.available) {
          this.markNetflixOnHold(targetCacheKey, false);
        }

        if (targetSummary.ok && !targetSummary.expired) {
          const targetProfiles = targetSummary.profiles;
          if (targetProfiles.length >= 5) {
            if (!dto.deleteTargetProfileGuid) {
              return {
                status: 'TARGET_FULL',
                message: `Akun tujuan (${targetCtx.email}) penuh (5/5 profil). Hapus 1 profil (Slot 2–5) terlebih dahulu.`,
                targetProfiles,
                appliedAt: new Date().toISOString(),
              };
            }

            if (
              targetSummary.ownerGuid &&
              dto.deleteTargetProfileGuid === targetSummary.ownerGuid
            ) {
              return {
                status: 'INELIGIBLE',
                message: 'Profil utama (Owner) di akun tujuan tidak boleh dihapus. Pilih profil Slot 2–5.',
                targetProfiles,
                appliedAt: new Date().toISOString(),
              };
            }

            const slotToDelete = targetProfiles.find(
              (p, idx) => !p.isOwner && idx > 0 && p.guid === dto.deleteTargetProfileGuid,
            );
            if (!slotToDelete) {
              return {
                status: 'ERROR',
                message: 'Profil akun tujuan yang dipilih untuk dihapus tidak ditemukan. Silakan refresh detail akun tujuan.',
                targetProfiles,
                appliedAt: new Date().toISOString(),
              };
            }

            const delRes = await removeNetflixProfileHttp(
              targetCtx.cookieHeader,
              slotToDelete.guid,
            );
            if (delRes.rateLimited) {
              return {
                status: 'RATE_LIMITED',
                message: 'Netflix membatasi request saat menghapus profil di akun tujuan (403/429).',
                appliedAt: new Date().toISOString(),
              };
            }
            if (delRes.expired) {
              return {
                status: 'ERROR',
                message: `Gagal menghapus profil di akun tujuan (${targetCtx.email}): sesi ditolak Netflix.`,
                appliedAt: new Date().toISOString(),
              };
            }
            if (!delRes.ok) {
              return {
                status: 'ERROR',
                message: `Gagal menghapus profil "${slotToDelete.name}" di akun tujuan sebelum transfer${delRes.error ? `: ${delRes.error}` : '.'}`,
                appliedAt: new Date().toISOString(),
              };
            }

            deletedTargetProfileName = slotToDelete.name;
            this.netflixProfileMutateCooldown.set(`${tenantId}:${dto.targetAccountId}`, Date.now());
            // Beri jeda singkat agar penghapusan slot tersinkron di server Netflix
            await new Promise((r) => setTimeout(r, 1200));
          }
        } else if (!dto.skipTargetSlotPrecheck) {
          return {
            status: 'ERROR',
            message: `Cookie akun tujuan (${targetCtx.email}) sudah kedaluwarsa sehingga jumlah profil belum bisa dicek. Perbarui cookie atau centang opsi konfirmasi manual.`,
            appliedAt: new Date().toISOString(),
          };
        }
      } else if (!dto.skipTargetSlotPrecheck) {
        return {
          status: 'ERROR',
          message: `Cookie akun tujuan (${targetCtx.email}) belum tersedia sehingga jumlah profil belum bisa dicek. Perbarui cookie atau centang opsi konfirmasi manual.`,
          appliedAt: new Date().toISOString(),
        };
      }

      // 2B. Jika profil sumber masih terkunci PIN & diminta hapus PIN lebih dulu, jalankan RemoveProfileAccessPin
      let deletedSourcePin = false;
      if (sourceProfilePin && dto.removeSourcePinFirst) {
        this.logger.log(
          `[NetflixTransferProfile] Profil sumber "${dto.profileName || dto.profileGuid}" terkunci PIN (${sourceProfilePin}), menghapus PIN terlebih dahulu sebelum transfer...`,
          'AccountService',
        );
        try {
          await this.updateNetflixProfilePin(tenantId, sourceAccountId, {
            profileGuid: dto.profileGuid,
            pin: '',
          });
          deletedSourcePin = true;
          await new Promise((r) => setTimeout(r, 1200));
        } catch (pinErr: any) {
          return {
            status: 'ERROR',
            message: `Gagal menghapus PIN profil sebelum transfer: ${pinErr?.message || 'error tidak diketahui'}.`,
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
      }

      // 2C. Backup cookies akun asal sebelum transfer & buat sesi sekunder terpisah via nftoken
      // agar sesi akun asal di DB tidak ikut ter-logout oleh langkah confirmProfileTransferAction
      const sourceBackupSessionData = sourceCtx.sessionData
        ? JSON.parse(JSON.stringify(sourceCtx.sessionData))
        : { cookies: [...sourceCtx.rawCookies] };

      const secondarySession = await mintSecondaryNetflixSessionViaNftoken(
        sourceCtx.rawCookies,
        sourceSetup.guids.ownerGuid,
      );
      if (secondarySession.ok) {
        this.logger.log(
          `[NetflixTransferProfile] Sesi sekunder via nftoken berhasil disiapkan untuk ${sourceCtx.email} agar sesi utama tetap aman.`,
          'AccountService',
        );
      } else {
        this.logger.warn(
          `[NetflixTransferProfile] Gagal membuat sesi sekunder via nftoken untuk ${sourceCtx.email} (${secondarySession.reason || 'unknown'}), menggunakan sesi utama.`,
          'AccountService',
        );
      }

      // 3. Jalankan flow HTTP Transfer Profil dari Akun Sumber -> Akun Tujuan
      this.netflixProfileMutateCooldown.set(lockKey, Date.now());

      const transferCookieToUse =
        secondarySession.ok && secondarySession.cookieHeader
          ? secondarySession.cookieHeader
          : sourceCtx.cookieHeader;

      const transferRes = await transferNetflixProfileHttp(
        transferCookieToUse,
        dto.profileGuid,
        targetCtx.email,
        targetCtx.password,
      );

      if (!transferRes.ok) {
        if (transferRes.rateLimited) {
          return {
            status: 'RATE_LIMITED',
            message: transferRes.errorMessage || 'Netflix membatasi request sementara (403/429).',
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        if (transferRes.expired) {
          return {
            status: 'SESSION_EXPIRED',
            message: transferRes.errorMessage || 'Cookie sesi akun sumber sudah kedaluwarsa.',
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        if (transferRes.ineligible) {
          return {
            status: 'INELIGIBLE',
            message: transferRes.errorMessage || 'Profil ini tidak memenuhi syarat untuk ditransfer.',
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        if (transferRes.invalidTargetCredentials) {
          return {
            status: 'INVALID_TARGET_CREDENTIALS',
            message: transferRes.errorMessage || 'Kredensial akun tujuan ditolak oleh Netflix.',
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        if (transferRes.targetFull) {
          return {
            status: 'TARGET_FULL',
            message: transferRes.errorMessage || 'Akun tujuan penuh (5 profil). Hapus 1 profil dulu.',
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        if (transferRes.targetOnHold) {
          this.markNetflixOnHold(targetCacheKey, true);
          return {
            status: 'TARGET_ON_HOLD',
            message:
              transferRes.errorMessage ||
              `Akun tujuan (${targetCtx.email}) sedang ditangguhkan (On Hold) di Netflix dan tidak dapat menerima profil baru. Silakan cari email lain.`,
            deletedTargetProfile: deletedTargetProfileName,
            appliedAt: new Date().toISOString(),
          };
        }
        return {
          status: 'ERROR',
          message: transferRes.errorMessage || 'Transfer profil gagal diproses oleh Netflix.',
          deletedTargetProfile: deletedTargetProfileName,
          appliedAt: new Date().toISOString(),
        };
      }

      this.netflixDetailsCache.delete(`${tenantId}:${sourceAccountId}`);
      this.netflixDetailsCache.delete(`${tenantId}:${dto.targetAccountId}`);

      // 4. Verifikasi & auto-restore/import ulang cookies akun asal setelah transfer berhasil
      let sourceSessionRestored = false;
      let sourceSessionExpired = false;
      await new Promise((r) => setTimeout(r, 600));

      const origAliveCheck = await fetchNetflixProfilesSummary(sourceCtx.cookieHeader);
      if (origAliveCheck.ok && !origAliveCheck.expired) {
        try {
          await this.importNetflixCookies(tenantId, sourceAccountId, sourceBackupSessionData);
          sourceSessionRestored = true;
          this.logger.log(
            `[NetflixTransferProfile] Sesi utama ${sourceCtx.email} tetap aktif & backup cookie dipulihkan ke DB.`,
            'AccountService',
          );
        } catch (restoreErr: any) {
          this.logger.warn(
            `[NetflixTransferProfile] Gagal menulis ulang backup cookie untuk ${sourceCtx.email}: ${restoreErr?.message}`,
            'AccountService',
          );
        }
      } else if (
        secondarySession.ok &&
        secondarySession.cookieHeader &&
        secondarySession.cookiesMap &&
        transferCookieToUse !== secondarySession.cookieHeader
      ) {
        const secAliveCheck = await fetchNetflixProfilesSummary(secondarySession.cookieHeader);
        if (secAliveCheck.ok && !secAliveCheck.expired) {
          try {
            const restoredCookies = mergeUpdatedCookiesIntoArray(
              sourceCtx.rawCookies,
              secondarySession.cookiesMap,
            );
            await this.importNetflixCookies(tenantId, sourceAccountId, {
              ...sourceBackupSessionData,
              cookies: restoredCookies,
            });
            sourceSessionRestored = true;
          } catch {
            sourceSessionExpired = true;
          }
        } else {
          sourceSessionExpired = true;
        }
      } else {
        sourceSessionExpired = true;
        this.logger.warn(
          `[NetflixTransferProfile] Sesi akun asal ${sourceCtx.email} tercatat logout di server Netflix setelah transfer/salin.`,
          'AccountService',
        );
      }

      const profileLabel = dto.profileName ? `"${dto.profileName}"` : 'terpilih';
      const notes: string[] = [];
      if (deletedSourcePin) {
        notes.push('PIN profil lama dihapus terlebih dahulu');
      }
      if (deletedTargetProfileName) {
        notes.push(`profil "${deletedTargetProfileName}" di akun tujuan dihapus terlebih dahulu`);
      }
      if (sourceSessionRestored) {
        notes.push('cookies akun asal tetap aktif & dipulihkan');
      } else if (sourceSessionExpired) {
        notes.push('namun sesi akun asal ter-logout oleh Netflix — silakan import cookie baru');
      }
      const deletedNote = notes.length > 0 ? ` (${notes.join(', ')})` : '';

      return {
        status: 'OK',
        message: isSourceOwner
          ? `Profil utama ${profileLabel} berhasil disalin dari ${sourceCtx.email} ke ${targetCtx.email}${deletedNote} (profil utama di akun asal tetap ada).`
          : `Profil ${profileLabel} berhasil ditransfer dari ${sourceCtx.email} ke ${targetCtx.email}${deletedNote}.`,
        deletedSourcePin,
        sourceSessionRestored,
        sourceSessionExpired,
        deletedTargetProfile: deletedTargetProfileName,
        appliedAt: new Date().toISOString(),
      };
    } catch (err: any) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) {
        throw err;
      }
      this.logger.error(
        `[NetflixTransferProfile] Error transferring profile from ${sourceAccountId} to ${dto.targetAccountId}: ${err.message}`,
        err.stack,
        'AccountService',
      );
      return {
        status: 'ERROR',
        message: `Gagal memproses transfer profil: ${err.message}`,
        appliedAt: new Date().toISOString(),
      };
    } finally {
      this.netflixTransferInFlight.delete(lockKey);
    }
  }

  hasActiveHttpReload(tenantId: string, accountId: string): boolean {
    const key = `${tenantId}:${accountId}`;
    const sess = this.httpReloadSessions.get(key);
    if (!sess) return false;
    if (Date.now() - sess.createdAt.getTime() > this.HTTP_RELOAD_SESSION_TTL_MS) {
      this.httpReloadSessions.delete(key);
      this.pendingTopupStore.delete(key);
      return false;
    }
    return true;
  }

  async prepareHttpReload(
    tenantId: string,
    accountId: string,
    overridePlanId?: string,
    options?: { auto_fallback_bot?: boolean; target_bot?: string },
  ) {
    // 1. Ambil data akun + email + varian + billing
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    let billing = '';
    let variantName = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction: accountTx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      email = account.email?.email || '';
      billing = account.billing || '';
      variantName = account.product_variant?.name || '';
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    // 2. Ambil cookie sesi Netflix dari DB
    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      sessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(`[HttpReload] Failed to get session: ${error.message}`, error.stack, 'AccountService');
    }

    const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
    if (!cookieHeader) {
      if (options?.auto_fallback_bot) {
        this.logger.warn(
          `[HttpReload][${email}] Cookie sesi belum ada — fallback otomatis ke Bot Auto Reload`,
          'AccountService',
        );
        await this.triggerReload(tenantId, accountId, options.target_bot, true);
        return {
          status: 'FALLBACK_BOT',
          method: 'bot_fallback',
          message:
            'Cookie sesi belum tersedia. Tugas Auto Reload otomatis dialihkan ke Bot.',
          email,
          billing,
          planId: '',
          planName: '',
          planPrice: '',
        };
      }
      throw new BadRequestException(
        'Cookie sesi Netflix belum tersedia untuk akun ini. Silakan Import Cookies terlebih dahulu.',
      );
    }

    const targetPlanId = resolveReloadPlanIdFromVariant(variantName, overridePlanId);
    this.logger.log(
      `[HttpReload] Preparing HTTP reload for ${email} (variant=${variantName}, targetPlanId=${targetPlanId}, billing=${billing})`,
      'AccountService',
    );

    const prepRes = await prepareNetflixHttpReload(cookieHeader, targetPlanId, (msg) =>
      this.logger.log(`[${email}] ${msg}`, 'AccountService'),
    );

    if (!prepRes.ok || !prepRes.prepared) {
      if (options?.auto_fallback_bot) {
        this.logger.warn(
          `[HttpReload][${email}] Gagal via HTTP (${prepRes.message}) — fallback otomatis ke Bot Auto Reload`,
          'AccountService',
        );
        await this.triggerReload(tenantId, accountId, options.target_bot, true);
        return {
          status: 'FALLBACK_BOT',
          method: 'bot_fallback',
          message: `${prepRes.message} Tugas Auto Reload otomatis dialihkan ke Bot.`,
          email,
          billing,
          planId: '',
          planName: '',
          planPrice: '',
        };
      }
      throw new BadRequestException(prepRes.message);
    }

    const key = `${tenantId}:${accountId}`;
    const now = new Date();
    this.httpReloadSessions.set(key, {
      tenantId,
      accountId,
      email,
      variantName,
      billing,
      prepared: prepRes.prepared,
      isConfirming: false,
      createdAt: now,
    });

    // Daftarkan ke pendingTopupStore agar notifikasi merah + lonceng dashboard langsung muncul!
    this.pendingTopupStore.set(key, {
      accountId,
      email,
      billing: billing || prepRes.prepared.maskedPayment || 'DANA Tersimpan',
      taskId: `http-reload-${Date.now()}`,
      tenantId,
      createdAt: now,
      mode: 'http',
      planName: prepRes.prepared.planName,
      planPrice: prepRes.prepared.planPrice,
      maskedPayment: prepRes.prepared.maskedPayment,
    });

    return {
      status: 'AWAITING_TOPUP',
      message: prepRes.message,
      email,
      billing: billing || prepRes.prepared.maskedPayment || 'DANA Tersimpan',
      planId: prepRes.prepared.planId,
      planName: prepRes.prepared.planName,
      planPrice: prepRes.prepared.planPrice,
      maskedPayment: prepRes.prepared.maskedPayment,
      wasCancelledFirst: prepRes.prepared.wasCancelledFirst,
    };
  }

  async confirmHttpReload(tenantId: string, accountId: string) {
    const key = `${tenantId}:${accountId}`;
    const sess = this.httpReloadSessions.get(key);
    if (!sess) {
      throw new NotFoundException(
        'Sesi Reload via HTTP tidak ditemukan atau sudah kedaluwarsa (>15 menit). Silakan klik Reload via HTTP lagi.',
      );
    }

    if (Date.now() - sess.createdAt.getTime() > this.HTTP_RELOAD_SESSION_TTL_MS) {
      this.httpReloadSessions.delete(key);
      this.pendingTopupStore.delete(key);
      throw new BadRequestException(
        'Sesi Reload via HTTP sudah kedaluwarsa (>15 menit). Silakan ulangi Reload via HTTP.',
      );
    }

    if (sess.isConfirming) {
      throw new BadRequestException('Pembayaran sedang diproses ke Netflix, mohon tunggu...');
    }

    sess.isConfirming = true;
    try {
      this.logger.log(
        `[HttpReload] Executing payment confirmation for ${sess.email} (${sess.prepared.planName} ${sess.prepared.planPrice})`,
        'AccountService',
      );

      const payRes = await executeNetflixHttpReloadPayment(sess.prepared, (msg) =>
        this.logger.log(`[${sess.email}] ${msg}`, 'AccountService'),
      );

      if (!payRes.ok) {
        // Jika ditolak karena saldo kurang / error, bersihkan sesi agar bisa prepare ulang bersih
        this.httpReloadSessions.delete(key);
        this.pendingTopupStore.delete(key);
        throw new BadRequestException(payRes.message);
      }

      // Hitung subscription_expiry baru (aturan identik dengan bot2)
      const newExpiry = calculateReloadExpiryDate(sess.variantName);

      // Update status & subscription_expiry di DB
      const updateTx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, updateTx);
        await this.accountRepository.update(
          {
            status: 'ready',
            subscription_expiry: newExpiry,
          },
          { where: { id: accountId }, transaction: updateTx },
        );
        await updateTx.commit();
      } catch (dbErr) {
        await updateTx.rollback();
        throw dbErr;
      }

      this.netflixDetailsCache.delete(key);
      this.httpReloadSessions.delete(key);
      this.pendingTopupStore.delete(key);

      this.logger.log(
        `[HttpReload] SUCCESS for ${sess.email}! orderId=${payRes.signupOrderId || '-'}, newExpiry=${newExpiry.toISOString()}`,
        'AccountService',
      );

      return {
        success: true,
        mode: 'http',
        message: payRes.message,
        signupOrderId: payRes.signupOrderId,
        planName: payRes.planName,
        planPrice: payRes.planPrice,
        newExpiry: newExpiry.toISOString(),
      };
    } catch (error) {
      sess.isConfirming = false;
      throw error;
    }
  }

  cancelHttpReload(tenantId: string, accountId: string) {
    const key = `${tenantId}:${accountId}`;
    this.httpReloadSessions.delete(key);
    this.pendingTopupStore.delete(key);
    return {
      success: true,
      mode: 'http',
      message: 'Reload via HTTP dibatalkan. Tidak ada pembayaran yang diproses.',
    };
  }

  async resetPasswordViaHttp(
    tenantId: string,
    accountId: string,
    options?: {
      new_password?: string;
      reset_link?: string;
      auto_fallback_bot?: boolean;
      target_bot?: string;
    },
  ) {
    const cooldownKey = `${tenantId}:${accountId}`;
    const lastReset = this.netflixResetHttpCooldown.get(cooldownKey) || 0;
    const elapsed = Date.now() - lastReset;
    if (elapsed < this.NETFLIX_RESET_HTTP_COOLDOWN_MS) {
      const waitSec = Math.ceil((this.NETFLIX_RESET_HTTP_COOLDOWN_MS - elapsed) / 1000);
      throw new BadRequestException(
        `Tunggu ${waitSec} detik sebelum melakukan Reset via HTTP pada akun ini lagi.`,
      );
    }

    const customPassword = options?.new_password?.trim();
    if (customPassword && customPassword.length < 6) {
      throw new BadRequestException('Sandi baru minimal 6 karakter.');
    }
    const newPassword = customPassword || generateRandomNetflixPassword();
    const manualResetLink = options?.reset_link?.trim() || '';
    const autoFallbackBot = options?.auto_fallback_bot !== false;

    // 1. Ambil akun + email + password lama + subscription_expiry + varian
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    let currentPassword = '';
    let subscriptionExpiry: Date | null = null;
    let variantName = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [
          { model: Email, as: 'email' },
          { model: ProductVariant, as: 'product_variant' },
        ],
        transaction: accountTx,
      });
      if (!account) throw new NotFoundException('Account not found');
      email = account.email?.email || '';
      currentPassword = account.account_password || '';
      subscriptionExpiry = account.subscription_expiry || null;
      variantName = account.product_variant?.name || '';
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    // 2. Ambil cookie sesi Netflix dari account_session
    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let existingSessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      existingSessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(`[ResetHTTP] Failed reading session: ${error.message}`, error.stack, 'AccountService');
    }

    const cookieHeader = buildNetflixWebCookieHeader(existingSessionData?.cookies || []);
    let successMethod: 'http_account' | 'http_email_link' | null = null;
    let updatedCookies: Record<string, string> | undefined;
    let lastErrorReason = '';

    this.netflixResetHttpCooldown.set(cooldownKey, Date.now());

    // === JALUR 1: Via Akun HTTP (jika punya cookie + sandi lama & tidak dipaksa pakai manual reset_link) ===
    if (!manualResetLink && cookieHeader && currentPassword) {
      this.logger.log(`[ResetHTTP][${email}] Mencoba Jalur 1 (HTTP via akun /password)...`, 'AccountService');
      const res1 = await changeNetflixPasswordViaAccount(cookieHeader, currentPassword, newPassword);
      if (res1.ok) {
        successMethod = 'http_account';
        updatedCookies = res1.updatedCookies;
      } else {
        lastErrorReason = res1.message;
        this.logger.warn(
          `[ResetHTTP][${email}] Jalur 1 gagal (${res1.reason}): ${res1.message}`,
          'AccountService',
        );
        if (res1.reason === 'RATE_LIMITED') {
          throw new BadRequestException(res1.message);
        }
      }
    } else if (!manualResetLink) {
      lastErrorReason = !cookieHeader
        ? 'Cookie sesi Netflix belum tersedia'
        : 'Sandi lama belum tercatat di database';
      this.logger.log(`[ResetHTTP][${email}] Lewati Jalur 1 (${lastErrorReason}), cek Jalur 2...`, 'AccountService');
    }

    // === JALUR 2: Via Link Reset Email (manual atau otomatis dari tabel email_message GAS < 15 menit) ===
    if (!successMethod) {
      let candidateLink = manualResetLink;
      if (!candidateLink) {
        const mailTx = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(tenantId, mailTx);
          const rows: any[] = await this.postgresProvider.rawQuery(
            `SELECT parsed_data, created_at
             FROM email_message
             WHERE LOWER(recipient_email) = LOWER(:email)
               AND parsed_data ILIKE '%netflix.com/password%'
               AND created_at >= NOW() - INTERVAL '15 minutes'
             ORDER BY id DESC
             LIMIT 1`,
            {
              replacements: { email },
              transaction: mailTx,
              type: QueryTypes.SELECT,
            },
          );
          await mailTx.commit();
          if (rows?.[0]?.parsed_data) {
            const linkMatch = String(rows[0].parsed_data).match(/https:\/\/www\.netflix\.com\/password[^\s>"']+/);
            if (linkMatch) candidateLink = linkMatch[0];
          }
        } catch (err: any) {
          await mailTx.rollback();
          this.logger.warn(`[ResetHTTP][${email}] Gagal cek email_message GAS: ${err.message}`, 'AccountService');
        }
      }

      if (candidateLink) {
        this.logger.log(`[ResetHTTP][${email}] Mencoba Jalur 2 (HTTP via link reset email GAS)...`, 'AccountService');
        const res2 = await changeNetflixPasswordViaResetLink(candidateLink, newPassword);
        if (res2.ok) {
          successMethod = 'http_email_link';
          updatedCookies = res2.updatedCookies;
        } else {
          lastErrorReason = res2.message;
          this.logger.warn(
            `[ResetHTTP][${email}] Jalur 2 gagal (${res2.reason}): ${res2.message}`,
            'AccountService',
          );
        }
      }
    }

    // === JIKA SUKSES VIA JALUR 1 ATAU JALUR 2 ===
    if (successMethod) {
      // 1. Simpan cookie baru / hasil rotasi ke account_session jika ada
      let cookiesRefreshed = false;
      if (updatedCookies && Object.keys(updatedCookies).length > 0) {
        const mergedCookies = mergeUpdatedCookiesIntoArray(
          existingSessionData?.cookies || [],
          updatedCookies,
        );
        const saveCookieTx = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(tenantId, saveCookieTx);
          const existing = await this.accountSessionRepository.findOne({
            where: { platform: 'netflix', identifier: emailFileName },
            transaction: saveCookieTx,
          });
          const nextSessionData = {
            ...(existingSessionData || {}),
            cookies: mergedCookies,
          };
          if (existing) {
            await existing.update({ session_data: nextSessionData }, { transaction: saveCookieTx });
          } else {
            await this.accountSessionRepository.create(
              {
                platform: 'netflix',
                identifier: emailFileName,
                session_data: nextSessionData,
              },
              { transaction: saveCookieTx },
            );
          }
          await saveCookieTx.commit();
          cookiesRefreshed = true;
        } catch (cookieErr: any) {
          await saveCookieTx.rollback();
          this.logger.warn(`[ResetHTTP][${email}] Gagal simpan cookie terbaru: ${cookieErr.message}`, 'AccountService');
        }
      }

      // 2. Hitung status akun pasca-reset (aturan WIB sama persis dengan Bot2) & update DB
      const nextState = calculatePostResetAccountState(subscriptionExpiry);
      const shouldSwitch = variantName.toLowerCase() !== 'harian' && variantName !== '';
      await this.update(tenantId, accountId, {
        account_password: newPassword,
        status: nextState.status,
        switch_to_harian: shouldSwitch,
      } as UpdateAccountDto);

      this.netflixDetailsCache.delete(cooldownKey);

      this.logger.log(
        `[ResetHTTP][${email}] SUCCESS via ${successMethod}! newPassword=${newPassword}, status=${nextState.status} (${nextState.reason}), switchToHarian=${shouldSwitch}`,
        'AccountService',
      );

      return {
        status: 'SUCCESS',
        method: successMethod,
        message:
          successMethod === 'http_account'
            ? `Reset password via HTTP berhasil! Sandi baru: ${newPassword} (Status: ${nextState.status})`
            : `Reset password via link email GAS berhasil! Sandi baru: ${newPassword} (Status: ${nextState.status})`,
        newPassword,
        accountStatus: nextState.status,
        statusReason: nextState.reason,
        cookiesRefreshed,
      };
    }

    // === JALUR 3: Smart Auto-Fallback ke Bot Playwright (untuk /id/loginhelp + reCAPTCHA) ===
    if (autoFallbackBot) {
      this.logger.log(
        `[ResetHTTP][${email}] Fallback otomatis ke Bot Playwright (${lastErrorReason})...`,
        'AccountService',
      );
      await this.triggerReset(tenantId, accountId, options?.target_bot, true);
      return {
        status: 'FALLBACK_BOT',
        method: 'bot_fallback',
        message: `${lastErrorReason}. Tugas otomatis dialihkan ke Bot Reset Password (via email /loginhelp).`,
      };
    }

    throw new BadRequestException(
      `Reset via HTTP gagal (${lastErrorReason}). Aktifkan auto-fallback Bot atau tempelkan link reset dari email GAS.`,
    );
  }

  async loginTvViaHttp(tenantId: string, accountId: string, pin: string) {
    const cleanPin = (pin || '').replace(/\D/g, '');
    if (cleanPin.length !== 8) {
      throw new BadRequestException('Kode TV harus terdiri dari 8 digit angka.');
    }

    // 1. Ambil akun + email
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: accountTx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      email = account.email?.email || '';
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    // 2. Ambil cookie sesi Netflix dari DB
    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      sessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(
        `[LoginTvHttp] Failed to get session for ${email}: ${error.message}`,
        error.stack,
        'AccountService',
      );
    }

    const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
    if (!cookieHeader) {
      throw new BadRequestException(
        'Cookie sesi Netflix belum tersedia untuk akun ini. Silakan Import Cookies terlebih dahulu.',
      );
    }

    this.logger.log(
      `[LoginTvHttp] Submitting TV PIN for ${email} (accountId=${accountId})`,
      'AccountService',
    );

    const res = await submitNetflixTvPinHttp(cookieHeader, cleanPin, (msg) =>
      this.logger.log(`[${email}] ${msg}`, 'AccountService'),
    );

    if (!res.ok) {
      throw new BadRequestException(res.message);
    }

    return {
      success: true,
      status: res.status,
      message: res.message,
      email,
    };
  }

  private async changePlanViaHttp(
    tenantId: string,
    accountId: string,
    direction: NetflixPlanDirection,
    options?: { auto_fallback_bot?: boolean; target_bot?: string; plan_id?: string },
  ) {
    const isDowngrade = direction === 'downgrade';
    const actionName = isDowngrade ? 'Downgrade Ponsel' : 'Upgrade Premium';
    const actionVerb = isDowngrade ? 'downgrade' : 'upgrade';
    const logTag = isDowngrade ? '[DowngradeHttp]' : '[UpgradeHttp]';

    // 1. Ambil akun + email
    const accountTx = await this.postgresProvider.transaction();
    let email = '';
    let accountStatus = '';
    try {
      await this.postgresProvider.setSchema(tenantId, accountTx);
      const account = await this.accountRepository.findByPk(accountId, {
        include: [{ model: Email, as: 'email' }],
        transaction: accountTx,
      });
      if (!account) {
        throw new NotFoundException('Account not found');
      }
      if (account.status === 'banned') {
        throw new BadRequestException(`Tidak bisa ${actionVerb} akun dengan status banned.`);
      }
      email = account.email?.email || '';
      accountStatus = account.status || '';
      await accountTx.commit();
    } catch (error) {
      await accountTx.rollback();
      throw error;
    }

    // 2. Ambil cookie sesi Netflix dari DB
    const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
    let sessionData: any = null;
    const sessionTx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, sessionTx);
      const session = await this.accountSessionRepository.findOne({
        where: { platform: 'netflix', identifier: emailFileName },
        transaction: sessionTx,
      });
      sessionData = session?.session_data || null;
      await sessionTx.commit();
    } catch (error: any) {
      await sessionTx.rollback();
      this.logger.error(
        `${logTag} Failed to get session for ${email}: ${error.message}`,
        error.stack,
        'AccountService',
      );
    }

    const triggerBotFallback = async (reasonPrefix: string) => {
      this.logger.warn(
        `${logTag}[${email}] ${reasonPrefix} — fallback otomatis ke Bot ${actionName}`,
        'AccountService',
      );
      await this.triggerPlanChangeTask(tenantId, accountId, direction, options?.target_bot, true);
    };

    const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
    if (!cookieHeader) {
      if (options?.auto_fallback_bot) {
        await triggerBotFallback('Cookie belum ada');
        return {
          success: true,
          method: 'bot_fallback',
          status: 'FALLBACK_BOT',
          message: `Cookie sesi belum tersedia. Tugas ${actionName} otomatis dialihkan ke Bot.`,
          email,
        };
      }
      throw new BadRequestException(
        'Cookie sesi Netflix belum tersedia untuk akun ini. Silakan Import Cookies terlebih dahulu.',
      );
    }

    this.logger.log(
      `${logTag} Starting HTTP ${actionVerb} for ${email} (accountId=${accountId}, status=${accountStatus})`,
      'AccountService',
    );

    // Catat MAX(id) email_message sebelum mulai agar listener OTP GAS hanya menangkap email BARU
    const baselineEmailId = await this.getLatestEmailMessageId(tenantId, email);

    const httpRunner = isDowngrade ? downgradeNetflixToMobileHttp : upgradeNetflixToPremiumHttp;
    const res = await httpRunner(cookieHeader, {
      targetPlanId: options?.plan_id,
      waitForOtp: () =>
        this.waitForNetflixVerificationOtp(tenantId, email, baselineEmailId, 52_000),
      log: (msg) => this.logger.log(`[${email}] ${msg}`, 'AccountService'),
    });

    if (res.ok) {
      // Clear cached Netflix details so Detail Akun immediately reflects updated plan
      this.netflixDetailsCache.delete(`${tenantId}:${accountId}`);
      return {
        success: true,
        method: 'http',
        status: res.status,
        usedOtpMfa: Boolean(res.usedOtpMfa),
        message: res.message,
        email,
        planId: res.planId,
        planName: res.planName,
        planPrice: res.planPrice,
        videoQuality: res.videoQuality,
        nextBillingDate: res.nextBillingDate,
        previousPlanName: res.previousPlanName,
        isImmediateCharge: res.isImmediateCharge,
      };
    }

    if (
      options?.auto_fallback_bot &&
      (res.status === 'SESSION_EXPIRED' || res.status === 'MFA_REQUIRED')
    ) {
      await triggerBotFallback(res.message);
      return {
        success: true,
        method: 'bot_fallback',
        status: 'FALLBACK_BOT',
        message: `${res.message} Tugas ${actionName} otomatis dialihkan ke Bot (untuk verifikasi OTP/browser).`,
        email,
      };
    }

    throw new BadRequestException(res.message);
  }

  async upgradeToPremiumViaHttp(
    tenantId: string,
    accountId: string,
    options?: { auto_fallback_bot?: boolean; target_bot?: string; plan_id?: string },
  ) {
    return this.changePlanViaHttp(tenantId, accountId, 'upgrade', options);
  }

  async downgradeToMobileViaHttp(
    tenantId: string,
    accountId: string,
    options?: { auto_fallback_bot?: boolean; target_bot?: string; plan_id?: string },
  ) {
    return this.changePlanViaHttp(tenantId, accountId, 'downgrade', options);
  }

  async updateNetflixProfileLanguage(
    tenantId: string,
    accountId: string,
    dto: UpdateNetflixProfileLanguageDto,
  ): Promise<NetflixUpdateProfileLanguageResult> {
    const profileGuid = String(dto?.profileGuid || '').trim();
    const primaryLanguage = String(dto?.primaryLanguage || '').trim();
    const secondaryLanguages = Array.from(
      new Set(
        (Array.isArray(dto?.secondaryLanguages) ? dto.secondaryLanguages : [])
          .map((s) => String(s || '').trim())
          .filter(Boolean),
      ),
    );

    if (!profileGuid || !primaryLanguage) {
      throw new BadRequestException('profileGuid dan primaryLanguage wajib diisi.');
    }

    const lockKey = `${tenantId}:${accountId}`;
    if (this.netflixLanguageInFlight.has(lockKey)) {
      return {
        status: 'COOLDOWN',
        message: 'Proses ubah bahasa profil untuk akun ini masih berjalan. Tunggu sampai selesai.',
        appliedAt: new Date().toISOString(),
      };
    }

    this.netflixLanguageInFlight.add(lockKey);
    try {
      const ctx = await this.loadNetflixAccountWithSession(tenantId, accountId);
      if (!ctx.cookieHeader) {
        return {
          status: 'NO_SESSION',
          message: `Cookie sesi Netflix belum tersedia untuk akun ${ctx.email}.`,
          appliedAt: new Date().toISOString(),
        };
      }

      this.logger.log(
        `[LanguageHttp] Updating language for ${ctx.email} (guid=${profileGuid.slice(0, 8)}..., primary=${primaryLanguage}, secondary=${JSON.stringify(secondaryLanguages)})`,
        'AccountService',
      );

      const res = await updateNetflixProfileLanguageHttp(ctx.cookieHeader, {
        profileGuid,
        primaryLanguage,
        secondaryLanguages,
      });

      if (res.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          message: res.error || 'Netflix membatasi permintaan ubah bahasa (403/429).',
          appliedAt: new Date().toISOString(),
        };
      }
      if (res.expired) {
        return {
          status: 'SESSION_EXPIRED',
          message: `Cookie sesi Netflix (${ctx.email}) kedaluwarsa. Silakan import cookie baru.`,
          appliedAt: new Date().toISOString(),
        };
      }
      if (!res.ok) {
        return {
          status: 'ERROR',
          message: res.error || 'Gagal menyimpan bahasa profil ke Netflix.',
          appliedAt: new Date().toISOString(),
        };
      }

      // Optimistic update cache Detail Akun agar tampilan bahasa langsung konsisten
      const cached = this.netflixDetailsCache.get(lockKey);
      if (cached?.data?.profiles) {
        cached.data.profiles = cached.data.profiles.map((p) =>
          p.guid === profileGuid
            ? { ...p, primaryLanguage, secondaryLanguages }
            : p,
        );
      }

      return {
        status: 'OK',
        message: `Bahasa profil berhasil diubah ke ${primaryLanguage}.`,
        profileGuid,
        primaryLanguage,
        secondaryLanguages,
        appliedAt: new Date().toISOString(),
      };
    } finally {
      this.netflixLanguageInFlight.delete(lockKey);
    }
  }

  private async getLatestEmailMessageId(tenantId: string, email: string): Promise<number> {
    if (!email) return 0;
    const tx = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, tx);
      const rows: any[] = await this.postgresProvider.rawQuery(
        `SELECT COALESCE(MAX(id), 0) AS max_id
         FROM email_message
         WHERE LOWER(recipient_email) = LOWER(:email)`,
        {
          replacements: { email },
          transaction: tx,
          type: QueryTypes.SELECT,
        },
      );
      await tx.commit();
      return Number(rows?.[0]?.max_id || 0);
    } catch {
      await tx.rollback();
      return 0;
    }
  }

  private async waitForNetflixVerificationOtp(
    tenantId: string,
    email: string,
    baselineMaxId: number,
    timeoutMs = 52_000,
  ): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    const pollIntervalMs = 1500;
    this.logger.log(
      `[UpgradeHttp][${email}] Menunggu OTP verifikasi email dari GAS (baselineId=${baselineMaxId}, timeout=${Math.round(timeoutMs / 1000)}s)...`,
      'AccountService',
    );

    while (Date.now() < deadline) {
      const tx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, tx);
        const rows: any[] = await this.postgresProvider.rawQuery(
          `SELECT id, subject, parsed_context, parsed_data, created_at
           FROM email_message
           WHERE LOWER(recipient_email) = LOWER(:email)
             AND id > :baselineMaxId
           ORDER BY id DESC
           LIMIT 5`,
          {
            replacements: { email, baselineMaxId },
            transaction: tx,
            type: QueryTypes.SELECT,
          },
        );
        await tx.commit();

        for (const row of rows || []) {
          const subject = String(row.subject || '').toLowerCase();
          const parsedData = String(row.parsed_data || '').trim();
          const parsedContext = String(row.parsed_context || '');

          // Abaikan email login code (4 digit)
          if (subject.includes('kode masukmu') || subject.includes('login code')) {
            continue;
          }

          const isVerificationSubject =
            subject.includes('your verification code') ||
            subject.includes('kode verifikasimu') ||
            subject.includes('verification code') ||
            subject.includes('kode verifikasi');

          const sixDigitMatch = parsedData.match(/\b(\d{6})\b/);
          const fourToSixMatch = parsedData.match(/\b(\d{4,6})\b/);

          if (isVerificationSubject && fourToSixMatch) {
            const code = sixDigitMatch ? sixDigitMatch[1] : fourToSixMatch[1];
            this.logger.log(
              `[UpgradeHttp][${email}] OTP verifikasi diterima dari GAS (id=${row.id}, subject="${row.subject}", code=${code.slice(0, 2)}****)`,
              'AccountService',
            );
            return code;
          }

          if (parsedContext === 'NETFLIX_OTP' && sixDigitMatch) {
            const code = sixDigitMatch[1];
            this.logger.log(
              `[UpgradeHttp][${email}] OTP 6-digit diterima dari GAS (id=${row.id}, subject="${row.subject}", code=${code.slice(0, 2)}****)`,
              'AccountService',
            );
            return code;
          }
        }
      } catch (err: any) {
        await tx.rollback();
        this.logger.warn(
          `[UpgradeHttp][${email}] Gagal polling email_message GAS: ${err?.message || err}`,
          'AccountService',
        );
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
    }

    this.logger.warn(
      `[UpgradeHttp][${email}] Timeout menunggu OTP verifikasi dari GAS.`,
      'AccountService',
    );
    return null;
  }

  async updateNetflixProfilePin(
    tenantId: string,
    accountId: string,
    payload: { profileGuid: string; pin: string; requirePinToCreateProfiles?: boolean },
  ) {
    const profileGuid = String(payload?.profileGuid || '').trim();
    const cleanPin = String(payload?.pin ?? '').trim();

    if (!profileGuid) {
      throw new BadRequestException('profileGuid wajib diisi.');
    }
    if (cleanPin !== '' && !/^\d{4}$/.test(cleanPin)) {
      throw new BadRequestException(
        'PIN harus tepat 4 digit angka, atau kosongkan untuk menghapus PIN.',
      );
    }

    const lockKey = `${tenantId}:${accountId}`;
    if (this.netflixPinInFlight.has(lockKey)) {
      throw new BadRequestException(
        'Proses ubah PIN untuk akun ini masih berjalan. Tunggu sampai selesai.',
      );
    }

    this.netflixPinInFlight.add(lockKey);
    try {
      // 1. Ambil akun + email + password DB
      const accountTx = await this.postgresProvider.transaction();
      let email = '';
      let accountPassword = '';
      try {
        await this.postgresProvider.setSchema(tenantId, accountTx);
        const account = await this.accountRepository.findByPk(accountId, {
          include: [{ model: Email, as: 'email' }],
          transaction: accountTx,
        });
        if (!account) {
          throw new NotFoundException('Account not found');
        }
        email = account.email?.email || '';
        accountPassword = account.account_password || '';
        await accountTx.commit();
      } catch (error) {
        await accountTx.rollback();
        throw error;
      }

      // 2. Ambil cookie sesi Netflix dari DB
      const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
      let sessionData: any = null;
      const sessionTx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, sessionTx);
        const session = await this.accountSessionRepository.findOne({
          where: { platform: 'netflix', identifier: emailFileName },
          transaction: sessionTx,
        });
        sessionData = session?.session_data || null;
        await sessionTx.commit();
      } catch (error: any) {
        await sessionTx.rollback();
        this.logger.error(
          `[PinHttp] Failed to get session for ${email}: ${error.message}`,
          error.stack,
          'AccountService',
        );
      }

      const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
      if (!cookieHeader) {
        throw new BadRequestException(
          'Cookie sesi Netflix belum tersedia untuk akun ini. Silakan Import Cookies terlebih dahulu.',
        );
      }

      const baselineEmailId = await this.getLatestEmailMessageId(tenantId, email);

      this.logger.log(
        `[PinHttp] Updating profile PIN for ${email} (guid=${profileGuid.slice(0, 8)}..., action=${cleanPin ? 'SET' : 'DELETE'})`,
        'AccountService',
      );

      const res = await updateNetflixProfilePinHttp(cookieHeader, {
        profileGuid,
        pin: cleanPin,
        password: accountPassword,
        requirePinToCreateProfiles: Boolean(payload?.requirePinToCreateProfiles),
        waitForOtp: () =>
          this.waitForNetflixVerificationOtp(tenantId, email, baselineEmailId, 52_000),
        log: (msg) => this.logger.log(`[${email}] ${msg}`, 'AccountService'),
      });

      if (!res.ok) {
        throw new BadRequestException(res.message);
      }

      // Optimistic update cache Detail Akun agar status & angka PIN langsung konsisten
      const nextPin = res.isPinLocked ? cleanPin : null;
      const cached = this.netflixDetailsCache.get(lockKey);
      if (cached?.data?.profiles) {
        cached.data.profiles = cached.data.profiles.map((p) =>
          p.guid === profileGuid
            ? { ...p, isPinLocked: Boolean(res.isPinLocked), pin: nextPin }
            : p,
        );
      }

      return {
        status: 'OK',
        message: res.message,
        profileGuid,
        isPinLocked: Boolean(res.isPinLocked),
        pin: nextPin,
        mfaMethod: res.mfaMethod,
      };
    } finally {
      this.netflixPinInFlight.delete(lockKey);
    }
  }

  async retryNetflixPayment(tenantId: string, accountId: string) {
    const lockKey = `${tenantId}:${accountId}`;
    if (this.netflixRetryPayInFlight.has(lockKey)) {
      throw new BadRequestException(
        'Proses Coba Lagi Pembayaran untuk akun ini sedang berjalan. Mohon tunggu selesai.',
      );
    }

    this.netflixRetryPayInFlight.add(lockKey);
    try {
      // 1. Ambil akun + email
      const accountTx = await this.postgresProvider.transaction();
      let email = '';
      try {
        await this.postgresProvider.setSchema(tenantId, accountTx);
        const account = await this.accountRepository.findByPk(accountId, {
          include: [{ model: Email, as: 'email' }],
          transaction: accountTx,
        });
        if (!account) {
          throw new NotFoundException('Account not found');
        }
        email = account.email?.email || '';
        await accountTx.commit();
      } catch (error) {
        await accountTx.rollback();
        throw error;
      }

      // 2. Ambil cookie sesi Netflix dari DB
      const emailFileName = email.toLowerCase().replace(/[.@]/g, '_');
      let sessionData: any = null;
      const sessionTx = await this.postgresProvider.transaction();
      try {
        await this.postgresProvider.setSchema(tenantId, sessionTx);
        const session = await this.accountSessionRepository.findOne({
          where: { platform: 'netflix', identifier: emailFileName },
          transaction: sessionTx,
        });
        sessionData = session?.session_data || null;
        await sessionTx.commit();
      } catch (error: any) {
        await sessionTx.rollback();
        this.logger.error(
          `[RetryPayHttp] Failed to get session for ${email}: ${error.message}`,
          error.stack,
          'AccountService',
        );
      }

      const cookieHeader = buildNetflixWebCookieHeader(sessionData?.cookies || []);
      if (!cookieHeader) {
        throw new BadRequestException(
          'Cookie sesi Netflix belum tersedia untuk akun ini. Silakan Import Cookies terlebih dahulu.',
        );
      }

      this.logger.log(
        `[RetryPayHttp] Executing retry payment for ${email} (accountId=${accountId})`,
        'AccountService',
      );

      const res = await executeNetflixRetryPaymentHttp(cookieHeader, (msg) =>
        this.logger.log(`[${email}] ${msg}`, 'AccountService'),
      );

      if (!res.ok) {
        throw new BadRequestException(res.message);
      }

      // Hapus cache Detail Akun agar auto-refresh langsung mengambil tanggal tagihan terbaru tanpa cooldown
      this.netflixDetailsCache.delete(lockKey);
      this.markNetflixOnHold(lockKey, false);

      return {
        status: 'OK',
        message: res.message,
        email,
        polls: res.polls,
      };
    } finally {
      this.netflixRetryPayInFlight.delete(lockKey);
    }
  }

  async syncCookiesFromBot(tenantId: string, email: string, botName: string, accountId: string) {
    // Deprecated: Bot no longer stores local state. Cookies are always fetched from DB.
    return { success: true, message: 'Sync tidak diperlukan (State tersimpan di Database)' };
  }

  async getMoveHistoryByProduct(tenantId: string, productId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const history = await this.accountUserMoveHistoryRepository.findAll({
        include: [
          { model: AccountUser, as: 'account_user' },
          { 
            model: Account, 
            as: 'from_account', 
            include: [
              { model: Email, as: 'email' },
              { model: ProductVariant, as: 'product_variant', where: { product_id: productId }, required: true }
            ],
            required: true
          },
          { model: AccountProfile, as: 'from_profile' },
          { model: Account, as: 'to_account', include: [{ model: Email, as: 'email' }] },
          { model: AccountProfile, as: 'to_profile' }
        ],
        order: [['created_at', 'DESC']],
        limit: 100,
        transaction,
      });

      await transaction.commit();
      return history;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
