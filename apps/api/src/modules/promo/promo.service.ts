import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op } from 'sequelize';
import { PROMO_CODE_REPOSITORY, VOUCHER_REPOSITORY } from 'src/constants/database.const';
import { PromoCode } from 'src/database/models/promo-code.model';
import { Voucher } from 'src/database/models/voucher.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { PaginationProvider } from '../utility/pagination.provider';
import { BaseGetAllUrlQuery } from '../utility/types/base-get-all-url-query.type';
import { CreatePromoCodeDto, UpdatePromoCodeDto } from './dto/create-promo-code.dto';

@Injectable()
export class PromoService {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    private readonly paginationProvider: PaginationProvider,
    @Inject(PROMO_CODE_REPOSITORY)
    private readonly promoCodeRepository: typeof PromoCode,
    @Inject(VOUCHER_REPOSITORY)
    private readonly voucherRepository: typeof Voucher,
  ) {}

  async findAll(tenantId: string, pagination?: BaseGetAllUrlQuery) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const { limit, offset, order }
        = this.paginationProvider.generatePaginationQuery(pagination);

      const promoCodes = await this.promoCodeRepository.findAndCountAll({
        where: { is_active: true },
        order,
        limit,
        offset,
        transaction,
      });

      await transaction.commit();
      return this.paginationProvider.generatePaginationResponse(
        promoCodes.rows,
        promoCodes.count,
        pagination,
      );
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async findOne(tenantId: string, id: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const promoCode = await this.promoCodeRepository.findOne({
        where: { id },
        transaction,
      });
      if (!promoCode)
        throw new NotFoundException('Promo code not found');
      await transaction.commit();
      return promoCode;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(tenantId: string, dto: CreatePromoCodeDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existing = await this.promoCodeRepository.findOne({
        where: { code: dto.code.toUpperCase() },
        transaction,
      });
      if (existing)
        throw new BadRequestException('Code already exists');

      const promoCode = await this.promoCodeRepository.create(
        {
          ...dto,
          code: dto.code.toUpperCase(),
          product_variant_id: dto.product_variant_id || null,
        },
        { transaction },
      );

      await transaction.commit();
      return promoCode;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async update(tenantId: string, id: string, dto: UpdatePromoCodeDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const promoCode = await this.promoCodeRepository.findOne({
        where: { id },
        transaction,
      });
      if (!promoCode)
        throw new NotFoundException('Promo code not found');

      await promoCode.update(
        {
          ...dto,
          code: dto.code.toUpperCase(),
          product_variant_id: dto.product_variant_id || null,
        },
        { transaction },
      );

      await transaction.commit();
      return promoCode;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async remove(tenantId: string, id: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);
      const promoCode = await this.promoCodeRepository.findOne({
        where: { id },
        transaction,
      });
      if (!promoCode)
        throw new NotFoundException('Promo code not found');

      // Check if the promo code is used in any voucher
      const isUsed = await this.voucherRepository.findOne({
        where: { promo_code_id: id },
        transaction,
      });

      if (isUsed) {
        // If used, just deactivate it
        await promoCode.update({ is_active: false }, { transaction });
      }
      else {
        // If not used, we can safely hard delete
        await promoCode.destroy({ transaction });
      }

      await transaction.commit();
      return { success: true };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async validate(tenantId: string, code: string, totalPurchase: number, productVariantId?: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const promoCode = await this.promoCodeRepository.findOne({
        where: {
          code: code.toUpperCase(),
          is_active: true,
        },
        transaction,
      });

      if (!promoCode) {
        throw new BadRequestException('Kode promo tidak valid');
      }

      if (promoCode.product_variant_id && promoCode.product_variant_id !== productVariantId) {
        throw new BadRequestException('Kode promo tidak berlaku untuk produk ini');
      }

      const now = new Date();
      if (promoCode.start_date && now < new Date(promoCode.start_date)) {
        throw new BadRequestException('Promo belum dimulai');
      }
      if (promoCode.end_date && now > new Date(promoCode.end_date)) {
        throw new BadRequestException('Promo sudah berakhir');
      }

      if (promoCode.max_usage > 0 && promoCode.current_usage >= promoCode.max_usage) {
        throw new BadRequestException('Kuota promo sudah habis');
      }

      if (totalPurchase < promoCode.min_purchase) {
        throw new BadRequestException(`Minimal belanja Rp ${Number(promoCode.min_purchase).toLocaleString('id-ID')} untuk menggunakan kode ini`);
      }

      const isBalanceMode = Boolean(promoCode.is_balance_mode);
      let discountAmount = 0;
      let remainingBalance: number | null = null;
      let initialBalance: number | null = null;
      let remainingAfterPurchase: number | null = null;

      if (isBalanceMode) {
        remainingBalance = Math.max(0, Math.round(Number(promoCode.remaining_balance ?? 0)));
        initialBalance = Math.max(0, Math.round(Number(promoCode.initial_balance ?? promoCode.value ?? 0)));
        if (remainingBalance <= 0) {
          throw new BadRequestException('Saldo kode promo sudah habis');
        }
        discountAmount = Math.min(remainingBalance, Math.round(totalPurchase));
        remainingAfterPurchase = Math.max(0, remainingBalance - discountAmount);
      }
      else if (promoCode.type === 'FIXED') {
        discountAmount = Math.round(Number(promoCode.value || 0));
      }
      else {
        discountAmount = Math.round((totalPurchase * Number(promoCode.value || 0)) / 100);
      }

      // Ensure discount is a clean integer and doesn't exceed total
      discountAmount = Math.max(0, Math.min(Math.round(discountAmount), Math.round(totalPurchase)));

      await transaction.commit();
      return {
        id: promoCode.id,
        code: promoCode.code,
        discount_amount: discountAmount,
        type: promoCode.type,
        value: promoCode.value,
        is_balance_mode: isBalanceMode,
        initial_balance: initialBalance,
        remaining_balance: remainingBalance,
        remaining_after_purchase: remainingAfterPurchase,
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
