import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op } from 'sequelize';
import {
  ACCOUNT_PROFILE_REPOSITORY,
  ACCOUNT_REPOSITORY,
  ACCOUNT_USER_REPOSITORY,
  BUNDLE_ORDER_REPOSITORY,
  PRODUCT_BUNDLE_ITEM_REPOSITORY,
  PRODUCT_BUNDLE_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
} from 'src/constants/database.const';
import { AccountProfile } from 'src/database/models/account-profile.model';
import { AccountUser } from 'src/database/models/account-user.model';
import { Account } from 'src/database/models/account.model';
import { BundleOrder } from 'src/database/models/bundle-order.model';
import { ProductBundleItem } from 'src/database/models/product-bundle-item.model';
import { ProductBundle } from 'src/database/models/product-bundle.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  calculateBundlePricing,
  computeBundleStock,
} from './bundle-pricing.util';
import {
  CreateProductBundleDto,
  ProductBundleItemDto,
  UpdateProductBundleDto,
} from './dto/product-bundle.dto';

@Injectable()
export class ProductBundleService {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(PRODUCT_BUNDLE_REPOSITORY)
    private readonly productBundleRepository: typeof ProductBundle,
    @Inject(PRODUCT_BUNDLE_ITEM_REPOSITORY)
    private readonly productBundleItemRepository: typeof ProductBundleItem,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant,
    @Inject(BUNDLE_ORDER_REPOSITORY)
    private readonly bundleOrderRepository: typeof BundleOrder,
    @Inject(ACCOUNT_REPOSITORY)
    private readonly accountRepository: typeof Account,
    @Inject(ACCOUNT_USER_REPOSITORY)
    private readonly accountUserRepository: typeof AccountUser,
    @Inject(ACCOUNT_PROFILE_REPOSITORY)
    private readonly accountProfileRepository: typeof AccountProfile,
  ) {}

  private slugify(text: string): string {
    return text
      .toString()
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^\w-]+/g, '')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private async getVariantStockMap(
    variantIds: string[],
    transaction: any,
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

  private validateTotalItems(items: ProductBundleItemDto[]) {
    const totalQty = items.reduce(
      (sum, item) => sum + Math.max(1, Number(item.quantity || 1)),
      0,
    );
    if (totalQty < 2) {
      throw new BadRequestException(
        'Paket bundle harus berisi minimal 2 item layanan.',
      );
    }
  }

  private formatBundleResponse(
    bundle: ProductBundle,
    stockMap: Map<string, number>,
    orderCount = 0,
  ) {
    const plain = bundle.toJSON() as any;
    const rawItems: any[] = Array.isArray(plain.items) ? plain.items : [];
    const sortedItems = [...rawItems].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
    );

    const formattedItems = sortedItems.map((item) => {
      const variant = item.product_variant;
      const vId = String(item.product_variant_id);
      const stock = stockMap.get(vId) ?? 0;
      return {
        id: item.id,
        product_variant_id: vId,
        quantity: Number(item.quantity || 1),
        sort_order: Number(item.sort_order || 0),
        unit_price: Number(variant?.price || 0),
        variant_name: variant?.name || 'Varian',
        duration: Number(variant?.duration || 0),
        product_id: variant?.product?.id ? String(variant.product.id) : null,
        product_name: variant?.product?.name || 'Produk',
        product_slug: variant?.product?.slug || '',
        stock,
      };
    });

    const pricing = calculateBundlePricing(
      formattedItems.map(i => ({
        product_variant_id: i.product_variant_id,
        unit_price: i.unit_price,
        quantity: i.quantity,
      })),
      Number(plain.bundle_price || 0),
    );

    const stock = computeBundleStock(
      formattedItems.map(i => ({
        product_variant_id: i.product_variant_id,
        unit_price: i.unit_price,
        quantity: i.quantity,
        available_stock: i.stock,
      })),
    );

    return {
      ...plain,
      ...pricing,
      stock,
      order_count: orderCount,
      items: formattedItems,
    };
  }

  async findAll(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const bundles = await this.productBundleRepository.findAll({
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
        order: [
          ['sort_order', 'ASC'],
          ['name', 'ASC'],
        ],
        transaction,
      });

      const variantIds: string[] = [];
      for (const b of bundles) {
        for (const item of b.items || []) {
          variantIds.push(String(item.product_variant_id));
        }
      }
      const stockMap = await this.getVariantStockMap(variantIds, transaction);

      const items = await Promise.all(
        bundles.map(async (bundle) => {
          const orderCount = await this.bundleOrderRepository.count({
            where: { bundle_id: bundle.id, payment_status: 'PAID' },
            transaction,
          });
          return this.formatBundleResponse(bundle, stockMap, orderCount);
        }),
      );

      await transaction.commit();
      return { items, total: items.length };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(tenantId: string, dto: CreateProductBundleDto) {
    this.validateTotalItems(dto.items);

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const trimmedName = dto.name.trim();
      const baseSlug = this.slugify(dto.slug || trimmedName) || `bundle-${Date.now()}`;

      let slug = baseSlug;
      const slugCollision = await this.productBundleRepository.findOne({
        where: { slug },
        transaction,
      });
      if (slugCollision) {
        slug = `${baseSlug}-${Date.now().toString(36)}`;
      }

      // Validate all variants exist
      const variantIds = Array.from(
        new Set(dto.items.map(i => String(i.product_variant_id))),
      );
      const validVariants = await this.productVariantRepository.findAll({
        where: { id: { [Op.in]: variantIds } },
        transaction,
      });
      if (validVariants.length !== variantIds.length) {
        throw new BadRequestException('Sebagian varian produk tidak ditemukan');
      }

      let nextSortOrder = dto.sort_order;
      if (nextSortOrder === undefined || nextSortOrder === null) {
        const maxSort = await this.productBundleRepository.max('sort_order', {
          transaction,
        });
        nextSortOrder = Number.isFinite(Number(maxSort)) ? Number(maxSort) + 1 : 1;
      }

      const created = await this.productBundleRepository.create(
        {
          name: trimmedName,
          slug,
          description: dto.description?.trim() || null,
          bundle_price: Math.max(0, Math.round(dto.bundle_price)),
          is_active: dto.is_active ?? true,
          allow_promo: dto.allow_promo ?? false,
          badge_text: dto.badge_text?.trim() || null,
          sort_order: nextSortOrder,
          start_date: dto.start_date ? new Date(dto.start_date) : null,
          end_date: dto.end_date ? new Date(dto.end_date) : null,
        },
        { transaction },
      );

      await this.productBundleItemRepository.bulkCreate(
        dto.items.map((item, idx) => ({
          bundle_id: created.id,
          product_variant_id: String(item.product_variant_id),
          quantity: Math.max(1, Number(item.quantity || 1)),
          sort_order: idx + 1,
        })),
        { transaction },
      );

      const loaded = await this.productBundleRepository.findByPk(created.id, {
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
        transaction,
      });

      const stockMap = await this.getVariantStockMap(variantIds, transaction);
      await transaction.commit();
      return this.formatBundleResponse(loaded!, stockMap, 0);
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async update(tenantId: string, id: string, dto: UpdateProductBundleDto) {
    if (dto.items) {
      this.validateTotalItems(dto.items);
    }

    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const bundle = await this.productBundleRepository.findByPk(id, {
        transaction,
      });
      if (!bundle) {
        throw new NotFoundException('Paket bundle tidak ditemukan');
      }

      const updateFields: any = {};
      if (dto.name !== undefined) {
        updateFields.name = dto.name.trim();
      }
      if (dto.description !== undefined) {
        updateFields.description = dto.description ? dto.description.trim() : null;
      }
      if (dto.bundle_price !== undefined) {
        updateFields.bundle_price = Math.max(0, Math.round(dto.bundle_price));
      }
      if (dto.is_active !== undefined) {
        updateFields.is_active = dto.is_active;
      }
      if (dto.allow_promo !== undefined) {
        updateFields.allow_promo = dto.allow_promo;
      }
      if (dto.badge_text !== undefined) {
        updateFields.badge_text = dto.badge_text ? dto.badge_text.trim() : null;
      }
      if (dto.sort_order !== undefined) {
        updateFields.sort_order = dto.sort_order;
      }
      if (dto.start_date !== undefined) {
        updateFields.start_date = dto.start_date ? new Date(dto.start_date) : null;
      }
      if (dto.end_date !== undefined) {
        updateFields.end_date = dto.end_date ? new Date(dto.end_date) : null;
      }

      if (Object.keys(updateFields).length > 0) {
        await bundle.update(updateFields, { transaction });
      }

      if (dto.items) {
        const variantIds = Array.from(
          new Set(dto.items.map(i => String(i.product_variant_id))),
        );
        const validVariants = await this.productVariantRepository.findAll({
          where: { id: { [Op.in]: variantIds } },
          transaction,
        });
        if (validVariants.length !== variantIds.length) {
          throw new BadRequestException('Sebagian varian produk tidak ditemukan');
        }

        await this.productBundleItemRepository.destroy({
          where: { bundle_id: bundle.id },
          transaction,
        });

        await this.productBundleItemRepository.bulkCreate(
          dto.items.map((item, idx) => ({
            bundle_id: bundle.id,
            product_variant_id: String(item.product_variant_id),
            quantity: Math.max(1, Number(item.quantity || 1)),
            sort_order: idx + 1,
          })),
          { transaction },
        );
      }

      const loaded = await this.productBundleRepository.findByPk(bundle.id, {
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
        transaction,
      });

      const vIds = (loaded?.items || []).map(i => String(i.product_variant_id));
      const stockMap = await this.getVariantStockMap(vIds, transaction);
      const orderCount = await this.bundleOrderRepository.count({
        where: { bundle_id: bundle.id, payment_status: 'PAID' },
        transaction,
      });

      await transaction.commit();
      return this.formatBundleResponse(loaded!, stockMap, orderCount);
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async reorder(tenantId: string, orderedIds: string[]) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const uniqueIds = Array.from(
        new Set((orderedIds || []).map(id => String(id).trim()).filter(Boolean)),
      );

      for (let idx = 0; idx < uniqueIds.length; idx++) {
        await this.productBundleRepository.update(
          { sort_order: idx + 1 },
          {
            where: { id: uniqueIds[idx] },
            transaction,
          },
        );
      }

      await transaction.commit();
      return { success: true, count: uniqueIds.length };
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

      const bundle = await this.productBundleRepository.findByPk(id, {
        transaction,
      });
      if (!bundle) {
        throw new NotFoundException('Paket bundle tidak ditemukan');
      }

      const hasOrders = await this.bundleOrderRepository.findOne({
        where: { bundle_id: id },
        transaction,
      });

      if (hasOrders) {
        await bundle.update({ is_active: false }, { transaction });
        await transaction.commit();
        return {
          success: true,
          deactivated: true,
          message: 'Paket bundle memiliki riwayat pesanan sehingga dinonaktifkan.',
        };
      }

      await bundle.destroy({ transaction });
      await transaction.commit();
      return { success: true, deactivated: false };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
