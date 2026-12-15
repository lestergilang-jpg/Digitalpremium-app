import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op, QueryTypes, Transaction } from 'sequelize';
import {
  ACCOUNT_REPOSITORY,
  ACCOUNT_USER_REPOSITORY,
  FLASH_SALE_ITEM_REPOSITORY,
  FLASH_SALE_REPOSITORY,
  PRODUCT_BUNDLE_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
} from 'src/constants/database.const';
import { AccountProfile } from 'src/database/models/account-profile.model';
import { AccountUser } from 'src/database/models/account-user.model';
import { Account } from 'src/database/models/account.model';
import {
  FlashSaleItem,
  FlashSaleItemType,
} from 'src/database/models/flash-sale-item.model';
import { FlashSale } from 'src/database/models/flash-sale.model';
import { ProductBundleItem } from 'src/database/models/product-bundle-item.model';
import { ProductBundle } from 'src/database/models/product-bundle.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  calculateBundlePricing,
  computeBundleStock,
} from '../product-bundle/bundle-pricing.util';
import {
  CreateFlashSaleDto,
  FlashSaleItemDto,
  UpdateFlashSaleDto,
} from './dto/flash-sale.dto';
import {
  computeFlashSalePricing,
  computeFlashSaleRemainingQuota,
  resolveFlashSaleStatus,
} from './flash-sale-pricing.util';

export interface ActiveFlashSaleMeta {
  flash_sale_id: string;
  flash_sale_item_id: string;
  title: string;
  end_at: string;
  allow_promo: boolean;
  normal_price: number;
  flash_price: number;
  savings_amount: number;
  savings_percent: number;
  quota: number;
  sold_count: number;
  remaining_quota: number | null;
}

@Injectable()
export class FlashSaleService {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(FLASH_SALE_REPOSITORY)
    private readonly flashSaleRepository: typeof FlashSale,
    @Inject(FLASH_SALE_ITEM_REPOSITORY)
    private readonly flashSaleItemRepository: typeof FlashSaleItem,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant,
    @Inject(PRODUCT_BUNDLE_REPOSITORY)
    private readonly productBundleRepository: typeof ProductBundle,
    @Inject(ACCOUNT_REPOSITORY)
    private readonly accountRepository: typeof Account,
    @Inject(ACCOUNT_USER_REPOSITORY)
    private readonly accountUserRepository: typeof AccountUser,
  ) {}

  private getStandardIncludes() {
    return [
      {
        model: FlashSaleItem,
        as: 'items',
        include: [
          {
            model: ProductVariant,
            as: 'product_variant',
            include: [{ model: Product, as: 'product' }],
          },
          {
            model: ProductBundle,
            as: 'product_bundle',
            include: [
              {
                model: ProductBundleItem,
                as: 'items',
                include: [
                  {
                    model: ProductVariant,
                    as: 'product_variant',
                    include: [{ model: Product, as: 'product' }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
  }

  private async getVariantStockMap(
    variantIds: string[],
    transaction: Transaction,
  ): Promise<Map<string, number>> {
    const stockMap = new Map<string, number>();
    const uniqueIds = Array.from(new Set(variantIds.map(String).filter(Boolean)));
    if (uniqueIds.length === 0) return stockMap;

    for (const vId of uniqueIds) {
      const accounts = await this.accountRepository.findAll({
        where: {
          product_variant_id: vId,
          status: { [Op.notIn]: ['disable', 'banned'] },
          subscription_expiry: { [Op.gt]: new Date() },
          freeze_until: null,
        },
        include: [
          {
            model: AccountProfile,
            as: 'profile',
            where: { allow_generate: true },
            required: false,
          },
        ],
        transaction,
      });

      let availableSlots = 0;
      for (const acc of accounts) {
        const profiles: AccountProfile[] = (acc as any).profile ?? [];
        for (const prof of profiles) {
          const activeUsers = await this.accountUserRepository.count({
            where: { account_profile_id: prof.id, status: 'active' },
            transaction,
          });
          availableSlots += Math.max(0, prof.max_user - Number(activeUsers));
        }
      }
      stockMap.set(vId, availableSlots);
    }

    return stockMap;
  }

  private collectVariantIdsFromCampaigns(campaigns: FlashSale[]): string[] {
    const ids: string[] = [];
    for (const c of campaigns) {
      const rawItems = ((c.toJSON() as any).items || []) as any[];
      for (const item of rawItems) {
        if (item.item_type === 'VARIANT' && item.product_variant_id) {
          ids.push(String(item.product_variant_id));
        }
        else if (item.item_type === 'BUNDLE' && item.product_bundle?.items) {
          for (const bi of item.product_bundle.items) {
            if (bi.product_variant_id) ids.push(String(bi.product_variant_id));
          }
        }
      }
    }
    return ids;
  }

  private formatCampaign(
    campaign: FlashSale,
    stockMap: Map<string, number>,
    now: Date = new Date(),
    pendingMap?: Map<string, number>,
  ) {
    const plain = campaign.toJSON() as any;
    const rawItems: any[] = Array.isArray(plain.items) ? plain.items : [];
    const sortedItems = [...rawItems].sort(
      (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0),
    );

    const formattedItems = sortedItems
      .map((item) => {
        if (item.item_type === 'VARIANT' && item.product_variant) {
          const variant = item.product_variant;
          const vId = String(variant.id);
          const stock = stockMap.get(vId) ?? 0;
          const pendingCount = pendingMap?.get(String(item.id)) ?? 0;
          const pricing = computeFlashSalePricing(
            Number(variant.price || 0),
            item.discount_type,
            Number(item.discount_value || 0),
          );
          const quotaInfo = computeFlashSaleRemainingQuota(
            Number(item.quota || 0),
            Number(item.sold_count || 0),
            stock,
            pendingCount,
          );

          return {
            id: String(item.id),
            flash_sale_id: String(plain.id),
            item_type: 'VARIANT' as const,
            product_variant_id: vId,
            product_bundle_id: null,
            discount_type: item.discount_type,
            discount_value: Number(item.discount_value || 0),
            quota: Number(item.quota || 0),
            sold_count: Number(item.sold_count || 0),
            pending_count: pendingCount,
            sort_order: Number(item.sort_order || 0),
            ...pricing,
            stock,
            ...quotaInfo,
            product_id: variant.product?.id ? String(variant.product.id) : null,
            product_name: variant.product?.name || 'Produk',
            product_slug: variant.product?.slug || '',
            variant_name: variant.name || 'Varian',
            duration: Number(variant.duration || 0),
            description: variant.description || null,
            bundle_items: [],
          };
        }

        if (item.item_type === 'BUNDLE' && item.product_bundle) {
          const bundle = item.product_bundle;
          const bId = String(bundle.id);
          const bundleRawItems: any[] = Array.isArray(bundle.items) ? bundle.items : [];
          const sortedBundleItems = [...bundleRawItems].sort(
            (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0),
          );
          const mappedBundleItems = sortedBundleItems.map((bi) => {
            const v = bi.product_variant;
            const vId = String(bi.product_variant_id);
            return {
              id: String(bi.id),
              product_variant_id: vId,
              quantity: Number(bi.quantity || 1),
              unit_price: Number(v?.price || 0),
              variant_name: v?.name || 'Varian',
              duration: Number(v?.duration || 0),
              product_id: v?.product?.id ? String(v.product.id) : null,
              product_name: v?.product?.name || 'Produk',
              product_slug: v?.product?.slug || '',
              stock: stockMap.get(vId) ?? 0,
            };
          });

          const bundleStock = computeBundleStock(
            mappedBundleItems.map(bi => ({
              product_variant_id: bi.product_variant_id,
              unit_price: bi.unit_price,
              quantity: bi.quantity,
              available_stock: bi.stock,
            })),
          );
          const bundlePricing = calculateBundlePricing(
            mappedBundleItems.map(bi => ({
              product_variant_id: bi.product_variant_id,
              unit_price: bi.unit_price,
              quantity: bi.quantity,
            })),
            Number(bundle.bundle_price || 0),
          );
          const pricing = computeFlashSalePricing(
            bundlePricing.bundle_price,
            item.discount_type,
            Number(item.discount_value || 0),
          );
          const pendingCount = pendingMap?.get(String(item.id)) ?? 0;
          const quotaInfo = computeFlashSaleRemainingQuota(
            Number(item.quota || 0),
            Number(item.sold_count || 0),
            bundleStock,
            pendingCount,
          );

          return {
            id: String(item.id),
            flash_sale_id: String(plain.id),
            item_type: 'BUNDLE' as const,
            product_variant_id: null,
            product_bundle_id: bId,
            discount_type: item.discount_type,
            discount_value: Number(item.discount_value || 0),
            quota: Number(item.quota || 0),
            sold_count: Number(item.sold_count || 0),
            pending_count: pendingCount,
            sort_order: Number(item.sort_order || 0),
            ...pricing,
            bundle_normal_price: bundlePricing.normal_price,
            stock: bundleStock,
            ...quotaInfo,
            product_id: null,
            product_name: bundle.name,
            product_slug: bundle.slug,
            variant_name: `${mappedBundleItems.length} Layanan Bundling`,
            duration: 0,
            description: bundle.description || null,
            bundle_items: mappedBundleItems,
          };
        }

        return null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const totalSold = formattedItems.reduce((sum, i) => sum + i.sold_count, 0);

    return {
      id: String(plain.id),
      title: plain.title,
      description: plain.description || null,
      start_at: plain.start_at,
      end_at: plain.end_at,
      is_active: Boolean(plain.is_active),
      allow_promo: Boolean(plain.allow_promo),
      status: resolveFlashSaleStatus(
        Boolean(plain.is_active),
        plain.start_at,
        plain.end_at,
        now,
      ),
      total_sold: totalSold,
      items: formattedItems,
      created_at: plain.created_at,
      updated_at: plain.updated_at,
    };
  }

  private resolveTimeWindow(dto: {
    start_now?: boolean;
    start_at?: string;
    end_at?: string;
    duration_hours?: number;
  }, existingStart?: Date): { startAt: Date; endAt: Date } {
    const startAt = dto.start_now
      ? new Date()
      : dto.start_at
        ? new Date(dto.start_at)
        : existingStart
          ? new Date(existingStart)
          : new Date();

    if (Number.isNaN(startAt.getTime())) {
      throw new BadRequestException('Format waktu mulai flash sale tidak valid.');
    }

    let endAt: Date;
    if (dto.start_now && dto.duration_hours && Number(dto.duration_hours) > 0) {
      endAt = new Date(startAt.getTime() + Number(dto.duration_hours) * 60 * 60 * 1000);
    }
    else if (dto.end_at) {
      endAt = new Date(dto.end_at);
    }
    else if (dto.duration_hours && Number(dto.duration_hours) > 0) {
      endAt = new Date(startAt.getTime() + Number(dto.duration_hours) * 60 * 60 * 1000);
    }
    else {
      throw new BadRequestException('Tentukan durasi jam atau waktu berakhir flash sale.');
    }

    if (Number.isNaN(endAt.getTime()) || endAt.getTime() <= startAt.getTime()) {
      throw new BadRequestException('Waktu berakhir flash sale harus lebih besar dari waktu mulai.');
    }

    return { startAt, endAt };
  }

  private async validateAndPrepareItems(
    items: FlashSaleItemDto[],
    transaction: Transaction,
  ) {
    const seenKeys = new Set<string>();
    const prepared: Array<{
      item_type: FlashSaleItemType;
      product_variant_id: string | null;
      product_bundle_id: string | null;
      discount_type: FlashSaleItemDto['discount_type'];
      discount_value: number;
      flash_price: number;
      quota: number;
      sort_order: number;
    }> = [];

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      let basePrice = 0;
      let targetKey = '';
      let variantId: string | null = null;
      let bundleId: string | null = null;

      if (item.item_type === 'VARIANT') {
        if (!item.product_variant_id) {
          throw new BadRequestException('product_variant_id wajib diisi untuk item varian.');
        }
        variantId = String(item.product_variant_id);
        targetKey = `VARIANT:${variantId}`;
        const variant = await this.productVariantRepository.findByPk(variantId, { transaction });
        if (!variant) {
          throw new NotFoundException(`Varian produk #${variantId} tidak ditemukan.`);
        }
        basePrice = Number(variant.price || 0);
      }
      else {
        if (!item.product_bundle_id) {
          throw new BadRequestException('product_bundle_id wajib diisi untuk item bundle.');
        }
        bundleId = String(item.product_bundle_id);
        targetKey = `BUNDLE:${bundleId}`;
        const bundle = await this.productBundleRepository.findByPk(bundleId, { transaction });
        if (!bundle) {
          throw new NotFoundException(`Paket bundle #${bundleId} tidak ditemukan.`);
        }
        basePrice = Number(bundle.bundle_price || 0);
      }

      if (seenKeys.has(targetKey)) {
        throw new BadRequestException('Produk/bundle yang sama tidak boleh ditambahkan lebih dari sekali dalam satu flash sale.');
      }
      seenKeys.add(targetKey);

      if (item.discount_type === 'PERCENT' && Number(item.discount_value) > 100) {
        throw new BadRequestException('Diskon persentase maksimal 100%.');
      }

      const pricing = computeFlashSalePricing(
        basePrice,
        item.discount_type,
        Number(item.discount_value || 0),
      );

      if (pricing.flash_price >= basePrice) {
        throw new BadRequestException(
          'Harga flash sale harus lebih rendah daripada harga normal produk/bundle.',
        );
      }

      prepared.push({
        item_type: item.item_type,
        product_variant_id: variantId,
        product_bundle_id: bundleId,
        discount_type: item.discount_type,
        discount_value: Math.round(Number(item.discount_value || 0)),
        flash_price: pricing.flash_price,
        quota: Math.max(0, Math.round(Number(item.quota || 0))),
        sort_order: item.sort_order ?? idx,
      });
    }

    return prepared;
  }

  async findAll(tenantId: string) {
    if (!tenantId) return [];

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const campaigns = await this.flashSaleRepository.findAll({
        include: this.getStandardIncludes(),
        order: [['created_at', 'DESC'], ['id', 'DESC']],
        transaction,
      });

      const variantIds = this.collectVariantIdsFromCampaigns(campaigns);
      const stockMap = await this.getVariantStockMap(variantIds, transaction);
      const now = new Date();
      const formatted = campaigns.map(c => this.formatCampaign(c, stockMap, now));

      await transaction.commit();
      return formatted;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(tenantId: string, dto: CreateFlashSaleDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const { startAt, endAt } = this.resolveTimeWindow(dto);
      const preparedItems = await this.validateAndPrepareItems(dto.items, transaction);

      const created = await this.flashSaleRepository.create(
        {
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          start_at: startAt,
          end_at: endAt,
          is_active: dto.is_active ?? true,
          allow_promo: dto.allow_promo ?? false,
        },
        { transaction },
      );

      for (const item of preparedItems) {
        await this.flashSaleItemRepository.create(
          {
            flash_sale_id: created.id,
            ...item,
          },
          { transaction },
        );
      }

      const full = await this.flashSaleRepository.findByPk(created.id, {
        include: this.getStandardIncludes(),
        transaction,
      });
      const stockMap = await this.getVariantStockMap(
        full ? this.collectVariantIdsFromCampaigns([full]) : [],
        transaction,
      );

      await transaction.commit();
      return full ? this.formatCampaign(full, stockMap) : created;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async update(tenantId: string, id: string, dto: UpdateFlashSaleDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existing = await this.flashSaleRepository.findByPk(id, { transaction });
      if (!existing) {
        throw new NotFoundException('Flash sale tidak ditemukan.');
      }

      let startAt = existing.start_at;
      let endAt = existing.end_at;
      if (dto.start_now || dto.start_at || dto.end_at || dto.duration_hours) {
        const resolved = this.resolveTimeWindow(
          {
            start_now: dto.start_now,
            start_at: dto.start_at,
            end_at: dto.end_at,
            duration_hours: dto.duration_hours,
          },
          existing.start_at,
        );
        startAt = resolved.startAt;
        endAt = resolved.endAt;
      }

      await existing.update(
        {
          title: dto.title !== undefined ? dto.title.trim() : existing.title,
          description:
            dto.description !== undefined
              ? dto.description?.trim() || null
              : existing.description,
          start_at: startAt,
          end_at: endAt,
          is_active: dto.is_active !== undefined ? dto.is_active : existing.is_active,
          allow_promo:
            dto.allow_promo !== undefined ? dto.allow_promo : existing.allow_promo,
        },
        { transaction },
      );

      if (dto.items) {
        const preparedItems = await this.validateAndPrepareItems(dto.items, transaction);
        const existingItems = await this.flashSaleItemRepository.findAll({
          where: { flash_sale_id: id },
          transaction,
        });
        const existingByKey = new Map<string, FlashSaleItem>();
        for (const ei of existingItems) {
          const k =
            ei.item_type === 'VARIANT'
              ? `VARIANT:${ei.product_variant_id}`
              : `BUNDLE:${ei.product_bundle_id}`;
          existingByKey.set(k, ei);
        }

        const retainedKeys = new Set<string>();
        for (const item of preparedItems) {
          const k =
            item.item_type === 'VARIANT'
              ? `VARIANT:${item.product_variant_id}`
              : `BUNDLE:${item.product_bundle_id}`;
          retainedKeys.add(k);

          const matched = existingByKey.get(k);
          if (matched) {
            await matched.update(
              {
                ...item,
              },
              { transaction },
            );
          }
          else {
            await this.flashSaleItemRepository.create(
              {
                flash_sale_id: id,
                ...item,
                sold_count: 0,
              },
              { transaction },
            );
          }
        }

        for (const [k, ei] of existingByKey.entries()) {
          if (!retainedKeys.has(k)) {
            await ei.destroy({ transaction });
          }
        }
      }

      const full = await this.flashSaleRepository.findByPk(id, {
        include: this.getStandardIncludes(),
        transaction,
      });
      const stockMap = await this.getVariantStockMap(
        full ? this.collectVariantIdsFromCampaigns([full]) : [],
        transaction,
      );

      await transaction.commit();
      return full ? this.formatCampaign(full, stockMap) : existing;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async toggle(tenantId: string, id: string, isActive: boolean) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existing = await this.flashSaleRepository.findByPk(id, { transaction });
      if (!existing) {
        throw new NotFoundException('Flash sale tidak ditemukan.');
      }

      await existing.update({ is_active: isActive }, { transaction });
      await transaction.commit();
      return { id: String(existing.id), is_active: existing.is_active };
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

      const existing = await this.flashSaleRepository.findByPk(id, { transaction });
      if (!existing) {
        throw new NotFoundException('Flash sale tidak ditemukan.');
      }

      await existing.destroy({ transaction });
      await transaction.commit();
      return { success: true };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getActiveFlashSaleMap(
    tenantId: string,
    transaction: Transaction,
    providedStockMap?: Map<string, number>,
  ): Promise<{
    campaigns: ReturnType<FlashSaleService['formatCampaign']>[];
    itemMap: Map<string, ActiveFlashSaleMeta>;
  }> {
    const now = new Date();
    const activeCampaigns = await this.flashSaleRepository.findAll({
      where: {
        is_active: true,
        start_at: { [Op.lte]: now },
        end_at: { [Op.gte]: now },
      },
      include: this.getStandardIncludes(),
      order: [['end_at', 'ASC'], ['id', 'DESC']],
      transaction,
    });

    const itemMap = new Map<string, ActiveFlashSaleMeta>();
    if (activeCampaigns.length === 0) {
      return { campaigns: [], itemMap };
    }

    const stockMap =
      providedStockMap ??
      (await this.getVariantStockMap(
        this.collectVariantIdsFromCampaigns(activeCampaigns),
        transaction,
      ));

    const formattedCampaigns = activeCampaigns.map(c =>
      this.formatCampaign(c, stockMap, now),
    );

    for (const c of formattedCampaigns) {
      for (const item of c.items) {
        if (!item.is_available) continue;
        const key =
          item.item_type === 'VARIANT'
            ? `VARIANT:${item.product_variant_id}`
            : `BUNDLE:${item.product_bundle_id}`;
        if (!itemMap.has(key)) {
          itemMap.set(key, {
            flash_sale_id: c.id,
            flash_sale_item_id: item.id,
            title: c.title,
            end_at: new Date(c.end_at).toISOString(),
            allow_promo: c.allow_promo,
            normal_price: item.normal_price,
            flash_price: item.flash_price,
            savings_amount: item.savings_amount,
            savings_percent: item.savings_percent,
            quota: item.quota,
            sold_count: item.sold_count,
            remaining_quota: item.remaining_quota,
          });
        }
      }
    }

    return { campaigns: formattedCampaigns, itemMap };
  }

  private async getPendingReservationMap(
    campaigns: FlashSale[],
    transaction: Transaction,
  ): Promise<Map<string, number>> {
    const variantItemIds: string[] = [];
    const bundleItemIds: string[] = [];
    for (const c of campaigns) {
      const rawItems = ((c.toJSON() as any).items || []) as any[];
      for (const it of rawItems) {
        if (it.item_type === 'VARIANT') variantItemIds.push(String(it.id));
        else if (it.item_type === 'BUNDLE') bundleItemIds.push(String(it.id));
      }
    }

    const pendingMap = new Map<string, number>();

    if (variantItemIds.length > 0) {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT flash_sale_item_id, COUNT(*)::int AS pending_count
         FROM voucher
         WHERE flash_sale_item_id IN (:ids)
           AND bundle_order_id IS NULL
           AND payment_status = 'PENDING'
           AND created_at >= NOW() - INTERVAL '10 minutes'
         GROUP BY flash_sale_item_id`,
        {
          replacements: { ids: variantItemIds },
          type: QueryTypes.SELECT,
          transaction,
        },
      )) as Array<{ flash_sale_item_id: string; pending_count: number }>;
      for (const r of rows) {
        pendingMap.set(String(r.flash_sale_item_id), Number(r.pending_count || 0));
      }
    }

    if (bundleItemIds.length > 0) {
      const rows = (await this.postgresProvider.rawQuery(
        `SELECT flash_sale_item_id, COUNT(*)::int AS pending_count
         FROM bundle_order
         WHERE flash_sale_item_id IN (:ids)
           AND payment_status = 'PENDING'
           AND created_at >= NOW() - INTERVAL '10 minutes'
         GROUP BY flash_sale_item_id`,
        {
          replacements: { ids: bundleItemIds },
          type: QueryTypes.SELECT,
          transaction,
        },
      )) as Array<{ flash_sale_item_id: string; pending_count: number }>;
      for (const r of rows) {
        pendingMap.set(String(r.flash_sale_item_id), Number(r.pending_count || 0));
      }
    }

    return pendingMap;
  }

  async getPopupCampaigns(
    tenantId: string,
    transaction: Transaction,
    providedStockMap?: Map<string, number>,
  ) {
    const now = new Date();
    const campaigns = await this.flashSaleRepository.findAll({
      where: {
        is_active: true,
        end_at: { [Op.gte]: now },
      },
      include: this.getStandardIncludes(),
      order: [['start_at', 'ASC'], ['end_at', 'ASC'], ['id', 'DESC']],
      transaction,
    });

    if (campaigns.length === 0) {
      return [];
    }

    const stockMap =
      providedStockMap ??
      (await this.getVariantStockMap(
        this.collectVariantIdsFromCampaigns(campaigns),
        transaction,
      ));
    const pendingMap = await this.getPendingReservationMap(campaigns, transaction);

    const formatted = campaigns.map(c =>
      this.formatCampaign(c, stockMap, now, pendingMap),
    );
    // Active campaigns come first, followed by upcoming scheduled campaigns.
    return formatted.sort((a, b) => {
      if (a.status === b.status) return 0;
      return a.status === 'ACTIVE' ? -1 : 1;
    });
  }

  async resolveCheckoutFlashSaleItem(
    itemType: FlashSaleItemType,
    targetId: string,
    basePrice: number,
    transaction: Transaction,
    options?: {
      expectedFlashSaleItemId?: string;
      availableStock?: number;
    },
  ): Promise<{
    flashSaleItemId: string;
    flashPrice: number;
    allowPromo: boolean;
  } | null> {
    const now = new Date();
    const targetWhere =
      itemType === 'VARIANT'
        ? { item_type: 'VARIANT', product_variant_id: targetId }
        : { item_type: 'BUNDLE', product_bundle_id: targetId };

    const matchingItem = await this.flashSaleItemRepository.findOne({
      where: targetWhere,
      include: [
        {
          model: FlashSale,
          as: 'flash_sale',
          required: true,
          where: {
            is_active: true,
            start_at: { [Op.lte]: now },
            end_at: { [Op.gte]: now },
          },
        },
      ],
      order: [[{ model: FlashSale, as: 'flash_sale' }, 'end_at', 'ASC']],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!matchingItem || !matchingItem.flash_sale) {
      if (options?.expectedFlashSaleItemId) {
        throw new ConflictException(
          'Promo Flash Sale sudah berakhir atau belum dimulai.',
        );
      }
      return null;
    }

    const reservationTable = itemType === 'VARIANT' ? 'voucher' : 'bundle_order';
    const extraFilter = itemType === 'VARIANT' ? 'AND bundle_order_id IS NULL' : '';
    const pendingRows = (await this.postgresProvider.rawQuery(
      `SELECT COUNT(*)::int AS pending_count
       FROM ${reservationTable}
       WHERE flash_sale_item_id = :itemId
         ${extraFilter}
         AND payment_status = 'PENDING'
         AND created_at >= NOW() - INTERVAL '10 minutes'`,
      {
        replacements: { itemId: String(matchingItem.id) },
        type: QueryTypes.SELECT,
        transaction,
      },
    )) as Array<{ pending_count: number }>;
    const activePendingCount = Number(pendingRows?.[0]?.pending_count || 0);

    const quota = Number(matchingItem.quota || 0);
    const soldCount = Number(matchingItem.sold_count || 0);
    const effectiveStock =
      typeof options?.availableStock === 'number'
        ? options.availableStock
        : Number.MAX_SAFE_INTEGER;

    const availability = computeFlashSaleRemainingQuota(
      quota,
      soldCount,
      effectiveStock,
      activePendingCount,
    );

    if (!availability.is_available) {
      if (options?.expectedFlashSaleItemId) {
        throw new ConflictException(
          'Yah, kalah cepat! Kuota Flash Sale sedang diamankan pembeli lain atau baru saja habis.',
        );
      }
      return null;
    }

    const pricing = computeFlashSalePricing(
      basePrice,
      matchingItem.discount_type,
      Number(matchingItem.discount_value || 0),
    );

    if (pricing.flash_price >= basePrice) {
      return null;
    }

    return {
      flashSaleItemId: String(matchingItem.id),
      flashPrice: pricing.flash_price,
      allowPromo: Boolean(matchingItem.flash_sale.allow_promo),
    };
  }

  async incrementSoldCount(
    flashSaleItemId: string | null | undefined,
    transaction: Transaction,
  ): Promise<void> {
    if (!flashSaleItemId) return;
    await this.postgresProvider.rawQuery(
      `UPDATE flash_sale_item SET sold_count = sold_count + 1 WHERE id = :id`,
      {
        replacements: { id: flashSaleItemId },
        transaction,
      },
    );
  }
}
