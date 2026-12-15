import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Op, QueryTypes } from 'sequelize';
import { ACCOUNT_REPOSITORY, PRODUCT_VARIANT_REPOSITORY } from 'src/constants/database.const';
import { NETFLIX_REQ_RESET_PASSWORD } from 'src/constants/email-subject.const';
import { Account } from 'src/database/models/account.model';
import { Email } from 'src/database/models/email.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { AccountService } from '../account/account.service';
import { buildNetflixWebCookieHeader } from '../account/netflix-http.helper';
import {
  calculatePostResetAccountState,
  changeNetflixPasswordViaAccount,
  generateRandomNetflixPassword,
  mergeUpdatedCookiesIntoArray,
} from '../account/netflix-reset-http.helper';
import { AppLoggerService } from '../logger/logger.service';
import { SyslogService } from '../logger/syslog.service';
import { SocketGateway } from '../socket/socket.gateway';
import { EmailParser } from '../utility/email-parser.provider';
import { AccountSubsEndNotifyPayload, AccountUnfreezePayload, NetflixAutoDowngradePayload, NetflixAutoReloadPayload, NetflixAutoUpgradePayload, NetflixResetPasswordPayload } from './types/task-context.type';

@Injectable()
export class TaskHelperService {
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly logger: AppLoggerService,
    private readonly emailParser: EmailParser,
    private readonly sysLogService: SyslogService,
    private readonly socketGateway: SocketGateway,
    private readonly postgresProvider: PostgresProvider,
    @Inject(ACCOUNT_REPOSITORY) private readonly accountRepository: typeof Account,
    @Inject(PRODUCT_VARIANT_REPOSITORY) private readonly productVariantRepository: typeof ProductVariant,
  ) {}

  async unfreezeAccount(tenantId: string, payload: AccountUnfreezePayload) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const account = await this.accountRepository.findOne({
        where: { id: payload.accountId },
        transaction,
      });
      if (!account)
        return;
      await account.update({ freeze_until: null }, { transaction });
      await transaction.commit();
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async accountSubsEndNotify(tenantId: string, payload: AccountSubsEndNotifyPayload) {
    this.sysLogService.logToDb(tenantId, { level: 'REMINDER', context: 'AccountSubsEnd', message: payload.message });
  }

  async netflixResetPassword(
    taskId: string,
    tenantId: string,
    payload: NetflixResetPasswordPayload,
  ): Promise<'HTTP_COMPLETED' | 'DISPATCHED_TO_BOT'> {
    const transaction = await this.postgresProvider.transaction();
    let account: Account | null = null;
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      // Fetch akun terkini untuk mendapatkan password & variant_name yang up-to-date
      // (payload di task queue mungkin stale jika varian berubah setelah task didaftarkan)
      account = await this.accountRepository.findOne({
        where: { id: payload.accountId },
        include: [
          {
            model: Email,
            as: 'email',
            required: true,
          },
          {
            model: ProductVariant,
            as: 'product_variant',
          },
        ],
        transaction,
      });

      if (!account) {
        throw new NotFoundException(`Account with email: ${payload.email} not found`);
      }
      await transaction.commit();
    }
    catch (error) {
      await transaction.rollback();
      this.logger.error(error.message, error.stack, 'TaskProcessorNetflixResetPassword');
      throw error;
    }

    const email = account.email?.email || payload.email;
    const currentPassword = account.account_password;
    const variantName = account.product_variant?.name || payload.variant_name || '';

    // === JALUR UTAMA: Coba Reset Password via HTTP dulu (< 1 detik, tanpa browser) ===
    if (!payload.skipHttp && currentPassword) {
      try {
        const emailFileName = this.emailParser.sanitizeEmail(email);
        let existingSessionData: any = null;
        const sessTx = await this.postgresProvider.transaction();
        try {
          await this.postgresProvider.setSchema(tenantId, sessTx);
          const rows: any[] = await this.postgresProvider.rawQuery(
            `SELECT session_data FROM account_session WHERE platform = 'netflix' AND identifier = :identifier LIMIT 1`,
            {
              replacements: { identifier: emailFileName },
              transaction: sessTx,
              type: QueryTypes.SELECT,
            },
          );
          existingSessionData = rows?.[0]?.session_data || null;
          await sessTx.commit();
        }
        catch (sessErr: any) {
          await sessTx.rollback();
          this.logger.warn(`[AutoResetHTTP][${email}] Gagal baca session: ${sessErr.message}`, 'TaskHelperService');
        }

        const cookieHeader = buildNetflixWebCookieHeader(existingSessionData?.cookies || []);
        if (cookieHeader) {
          const newPassword =
            payload.newPassword && payload.newPassword.trim().length >= 6
              ? payload.newPassword.trim()
              : generateRandomNetflixPassword();

          this.logger.log(
            `[AutoResetHTTP] Task ${taskId} | Mencoba reset via HTTP untuk ${email}...`,
            'TaskHelperService',
          );

          const httpRes = await changeNetflixPasswordViaAccount(
            cookieHeader,
            currentPassword,
            newPassword,
          );

          if (httpRes.ok) {
            // 1. Update cookie bila Netflix melakukan rotasi Set-Cookie
            if (httpRes.updatedCookies && Object.keys(httpRes.updatedCookies).length > 0) {
              const mergedCookies = mergeUpdatedCookiesIntoArray(
                existingSessionData?.cookies || [],
                httpRes.updatedCookies,
              );
              const saveTx = await this.postgresProvider.transaction();
              try {
                await this.postgresProvider.setSchema(tenantId, saveTx);
                await this.postgresProvider.rawQuery(
                  `UPDATE account_session SET session_data = :sessionData::jsonb, updated_at = NOW()
                   WHERE platform = 'netflix' AND identifier = :identifier`,
                  {
                    replacements: {
                      sessionData: JSON.stringify({ ...(existingSessionData || {}), cookies: mergedCookies }),
                      identifier: emailFileName,
                    },
                    transaction: saveTx,
                    type: QueryTypes.UPDATE,
                  },
                );
                await saveTx.commit();
              }
              catch {
                await saveTx.rollback();
              }
            }

            // 2. Hitung status baru & switch_to_harian (identik dengan Bot2 V3)
            const nextState = calculatePostResetAccountState(account.subscription_expiry);
            const shouldSwitch = variantName.toLowerCase() !== 'harian' && variantName !== '';

            const updateTx = await this.postgresProvider.transaction();
            try {
              await this.postgresProvider.setSchema(tenantId, updateTx);

              // Expire semua user aktif (clear slot)
              await this.postgresProvider.rawQuery(
                `UPDATE account_user SET status = 'expired', expired_at = :now
                 WHERE account_id = :accountId AND status = 'active'`,
                {
                  replacements: { accountId: account.id, now: new Date() },
                  transaction: updateTx,
                  type: QueryTypes.UPDATE,
                },
              );

              const updateFields: Record<string, any> = {
                account_password: newPassword,
                status: nextState.status,
                batch_start_date: null,
                batch_end_date: null,
                freeze_until: null,
              };

              if (shouldSwitch && account.product_variant?.product_id) {
                const harianVariant = await this.productVariantRepository.findOne({
                  where: {
                    product_id: account.product_variant.product_id,
                    name: { [Op.iLike]: '%Harian%' },
                  },
                  transaction: updateTx,
                });
                if (harianVariant) {
                  updateFields.product_variant_id = harianVariant.id;
                }
              }

              await this.accountRepository.update(updateFields, {
                where: { id: account.id },
                transaction: updateTx,
              });

              await updateTx.commit();
            }
            catch (dbErr) {
              await updateTx.rollback();
              throw dbErr;
            }

            const variantLog = shouldSwitch ? `SWITCHED (${variantName} -> Harian)` : `TETAP (${variantName || 'Harian'})`;
            this.logger.log(
              `[AutoResetHTTP] SUKSES | Task ${taskId} | Email: ${email} | Pass: ${newPassword} | Status: ${nextState.status.toUpperCase()} (${nextState.reason}) | Variant: ${variantLog}`,
              'TaskHelperService',
            );
            this.sysLogService.logToDb(tenantId, {
              level: 'INFO',
              context: 'NetflixAutoResetHTTP',
              message: `Reset otomatis via HTTP berhasil untuk ${email} (Sandi baru: ${newPassword}, Status: ${nextState.status})`,
            });

            return 'HTTP_COMPLETED';
          }

          this.logger.warn(
            `[AutoResetHTTP][${email}] Gagal (${httpRes.reason}: ${httpRes.message}) — fallback ke Bot Playwright...`,
            'TaskHelperService',
          );
        }
        else {
          this.logger.log(
            `[AutoResetHTTP][${email}] Belum ada cookie sesi — fallback ke Bot Playwright...`,
            'TaskHelperService',
          );
        }
      }
      catch (httpErr: any) {
        this.logger.warn(
          `[AutoResetHTTP][${email}] Exception (${httpErr.message}) — fallback ke Bot Playwright...`,
          'TaskHelperService',
        );
      }
    }

    // === FALLBACK: Dispatch ke Bot Playwright (jika tidak punya sesi / sandi lama salah / skipHttp) ===
    try {
      const enrichedPayload: NetflixResetPasswordPayload = {
        ...payload,
        password: account.account_password,
        variant_name: variantName,
        subscription_expiry: account.subscription_expiry?.toISOString() || payload.subscription_expiry,
      };

      this.logger.log(
        `[NetflixReset] Dispatch task ${taskId} ke Bot | email: ${email} | targetBot: ${payload.target_bot}`,
        'TaskHelperService',
      );

      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'netflix',
        type: 'resetPassword',
        payload: enrichedPayload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }

      const eventName = `${this.emailParser.sanitizeEmail(email)}:${NETFLIX_REQ_RESET_PASSWORD}`;
      this.socketGateway.subscribeClientToEvent(clientId, eventName);
      return 'DISPATCHED_TO_BOT';
    }
    catch (error) {
      this.logger.error(error.message, error.stack, 'TaskProcessorNetflixResetPassword');
      throw error;
    }
  }

  async netflixAutoReload(
    taskId: string,
    tenantId: string,
    payload: NetflixAutoReloadPayload,
  ): Promise<'HTTP_PREPARED' | 'DISPATCHED_TO_BOT'> {
    const skipHttp = Boolean((payload as any)?.skipHttp);
    if (!skipHttp) {
      // === JALUR UTAMA: Coba Prepare Reload via HTTP dulu (tanpa browser/bot) ===
      try {
        const accountService = this.moduleRef.get(AccountService, { strict: false });
        if (accountService) {
          this.logger.log(
            `[AutoReloadHTTP] Task ${taskId} | Mencoba prepare reload via HTTP untuk ${payload.email}...`,
            'TaskHelperService',
          );
          const prepRes = await accountService.prepareHttpReload(tenantId, payload.accountId);
          this.logger.log(
            `[AutoReloadHTTP] SIAP BAYAR | Task ${taskId} | Email: ${payload.email} | Paket: ${prepRes.planName} (${prepRes.planPrice}) | Billing: ${prepRes.billing}`,
            'TaskHelperService',
          );
          return 'HTTP_PREPARED';
        }
      }
      catch (httpErr: any) {
        this.logger.warn(
          `[AutoReloadHTTP][${payload.email}] Gagal prepare via HTTP (${httpErr.message}) — fallback ke Bot Playwright...`,
          'TaskHelperService',
        );
      }
    }

    // === FALLBACK: Dispatch ke Bot Playwright jika cookie mati / tidak ada sesi / gagal HTTP ===
    try {
      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'netflix',
        type: 'autoReload',
        payload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }

      // Subscribe bot ke event konfirmasi top-up dari dashboard
      const topupEventName = `${payload.accountId}:NETFLIX_TOPUP_CONFIRM`;
      this.socketGateway.subscribeClientToEvent(clientId, topupEventName);
      return 'DISPATCHED_TO_BOT';
    }
    catch (error) {
      this.logger.error(error.message, error.stack, 'TaskProcessorNetflixAutoReload');
      throw error;
    }
  }

  private async netflixAutoPlanChange(
    taskId: string,
    tenantId: string,
    payload: NetflixAutoUpgradePayload,
    direction: 'upgrade' | 'downgrade',
  ): Promise<'HTTP_UPGRADED' | 'DISPATCHED_TO_BOT'> {
    const isDowngrade = direction === 'downgrade';
    const logPrefix = isDowngrade ? '[AutoDowngradeHTTP]' : '[AutoUpgradeHTTP]';
    const skipHttp = Boolean((payload as any)?.skipHttp);
    if (!skipHttp && payload?.accountId) {
      // === HTTP-FIRST: Coba ubah paket langsung via HTTP ===
      try {
        const accountService = this.moduleRef.get(AccountService, { strict: false });
        if (accountService) {
          this.logger.log(
            `${logPrefix}[${payload.email}] Mencoba ${isDowngrade ? 'downgrade ke Ponsel' : 'upgrade ke Premium'} via HTTP terlebih dahulu...`,
            'TaskHelperService',
          );
          const httpRes = isDowngrade
            ? await accountService.downgradeToMobileViaHttp(tenantId, payload.accountId, {
                auto_fallback_bot: false,
              })
            : await accountService.upgradeToPremiumViaHttp(tenantId, payload.accountId, {
                auto_fallback_bot: false,
              });
          if (httpRes?.success) {
            this.logger.log(
              `${logPrefix}[${payload.email}] Berhasil via HTTP (${httpRes.status}): ${httpRes.message}`,
              'TaskHelperService',
            );
            return 'HTTP_UPGRADED';
          }
        }
      }
      catch (httpErr: any) {
        this.logger.warn(
          `${logPrefix}[${payload.email}] Gagal via HTTP (${httpErr.message}) — fallback ke Bot Playwright...`,
          'TaskHelperService',
        );
      }
    }

    try {
      const botMethod = isDowngrade ? 'autoDowngradePlan' : 'autoUpgradePlan';
      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'netflix',
        type: botMethod,
        payload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }
      return 'DISPATCHED_TO_BOT';
    }
    catch (error) {
      this.logger.error(
        error.message,
        error.stack,
        isDowngrade ? 'TaskProcessorNetflixAutoDowngrade' : 'TaskProcessorNetflixAutoUpgrade',
      );
      throw error;
    }
  }

  async netflixAutoUpgrade(
    taskId: string,
    tenantId: string,
    payload: NetflixAutoUpgradePayload,
  ): Promise<'HTTP_UPGRADED' | 'DISPATCHED_TO_BOT'> {
    return this.netflixAutoPlanChange(taskId, tenantId, payload, 'upgrade');
  }

  async netflixAutoDowngrade(
    taskId: string,
    tenantId: string,
    payload: NetflixAutoDowngradePayload,
  ): Promise<'HTTP_UPGRADED' | 'DISPATCHED_TO_BOT'> {
    return this.netflixAutoPlanChange(taskId, tenantId, payload, 'downgrade');
  }

  async netflixLoginTv(taskId: string, tenantId: string, payload: any) {
    try {
      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'netflix',
        type: 'loginTvFlow',
        payload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }

      // Subscribe bot to the email reset link event (since it uses loginhelp flow)
      const eventName = `${this.emailParser.sanitizeEmail(payload.email)}:${NETFLIX_REQ_RESET_PASSWORD}`;
      this.socketGateway.subscribeClientToEvent(clientId, eventName);
    }
    catch (error) {
      this.logger.error(error.message, error.stack, 'TaskProcessorNetflixLoginTv');
      throw error;
    }
  }

  async sendWaMessage(taskId: string, tenantId: string, payload: any) {
    try {
      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'whatsapp',
        type: 'send_wa_message',
        payload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }
    }
    catch (error) {
      this.logger.error(error.message, error.stack, 'TaskProcessorSendWaMessage');
      throw error;
    }
  }

  async netflixGetToken(taskId: string, tenantId: string, payload: { email: string; target_bot?: string }) {
    try {
      const clientId = await this.socketGateway.dispatchTask(taskId, tenantId, {
        module: 'netflix',
        type: 'getToken',
        payload,
      }, payload.target_bot);

      if (!clientId) {
        throw new Error('No bot available to handle the task');
      }
    }
    catch (error) {
      this.logger.error(error.message, error.stack, 'TaskProcessorNetflixGetToken');
      throw error;
    }
  }
}
