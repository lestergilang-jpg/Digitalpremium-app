import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op } from 'sequelize';
import {
  PRODUCT_CATEGORY_MAP_REPOSITORY,
  PRODUCT_CATEGORY_REPOSITORY,
  PRODUCT_REPOSITORY,
} from 'src/constants/database.const';
import { ProductCategoryMap } from 'src/database/models/product-category-map.model';
import { ProductCategory } from 'src/database/models/product-category.model';
import { Product } from 'src/database/models/product.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import {
  CreateProductCategoryDto,
  UpdateProductCategoryDto,
} from './dto/product-category.dto';

@Injectable()
export class ProductCategoryService {
  constructor(
    private readonly postgresProvider: PostgresProvider,
    @Inject(PRODUCT_CATEGORY_REPOSITORY)
    private readonly productCategoryRepository: typeof ProductCategory,
    @Inject(PRODUCT_CATEGORY_MAP_REPOSITORY)
    private readonly productCategoryMapRepository: typeof ProductCategoryMap,
    @Inject(PRODUCT_REPOSITORY)
    private readonly productRepository: typeof Product,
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

  async findAll(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const categories = await this.productCategoryRepository.findAll({
        include: [
          {
            model: Product,
            as: 'products',
            attributes: ['id', 'name', 'slug'],
            through: { attributes: [] },
          },
        ],
        order: [
          ['sort_order', 'ASC'],
          ['name', 'ASC'],
        ],
        transaction,
      });

      const items = categories.map((cat) => {
        const plain = cat.toJSON() as any;
        const products = Array.isArray(plain.products) ? plain.products : [];
        return {
          ...plain,
          products,
          product_count: products.length,
        };
      });

      await transaction.commit();
      return { items, total: items.length };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async create(tenantId: string, dto: CreateProductCategoryDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const trimmedName = dto.name.trim();
      const slug = this.slugify(trimmedName);
      if (!slug) {
        throw new BadRequestException('Nama kategori tidak valid');
      }

      const existing = await this.productCategoryRepository.findOne({
        where: {
          [Op.or]: [{ slug }, { name: { [Op.iLike]: trimmedName } }],
        },
        transaction,
      });

      if (existing) {
        throw new BadRequestException(`Kategori "${trimmedName}" sudah ada`);
      }

      let nextSortOrder = dto.sort_order;
      if (nextSortOrder === undefined || nextSortOrder === null) {
        const maxSort = await this.productCategoryRepository.max('sort_order', {
          transaction,
        });
        nextSortOrder = Number.isFinite(Number(maxSort)) ? Number(maxSort) + 1 : 1;
      }

      const created = await this.productCategoryRepository.create(
        {
          name: trimmedName,
          slug,
          sort_order: nextSortOrder,
        },
        { transaction },
      );

      await transaction.commit();
      return created;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async update(tenantId: string, id: string, dto: UpdateProductCategoryDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const category = await this.productCategoryRepository.findByPk(id, {
        transaction,
      });
      if (!category) {
        throw new NotFoundException('Kategori tidak ditemukan');
      }

      const updateFields: any = {};
      if (dto.name !== undefined) {
        const trimmedName = dto.name.trim();
        const slug = this.slugify(trimmedName);
        if (!slug) {
          throw new BadRequestException('Nama kategori tidak valid');
        }
        const collision = await this.productCategoryRepository.findOne({
          where: {
            id: { [Op.ne]: id },
            [Op.or]: [{ slug }, { name: { [Op.iLike]: trimmedName } }],
          },
          transaction,
        });
        if (collision) {
          throw new BadRequestException(`Kategori "${trimmedName}" sudah digunakan`);
        }
        updateFields.name = trimmedName;
        updateFields.slug = slug;
      }

      if (dto.sort_order !== undefined) {
        updateFields.sort_order = dto.sort_order;
      }

      await category.update(updateFields, { transaction });
      await transaction.commit();
      return category;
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

      const category = await this.productCategoryRepository.findByPk(id, {
        transaction,
      });
      if (!category) {
        throw new NotFoundException('Kategori tidak ditemukan');
      }

      await category.destroy({ transaction });
      await transaction.commit();
      return { success: true };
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
        await this.productCategoryRepository.update(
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

  async assignProducts(tenantId: string, categoryId: string, productIds: string[]) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const category = await this.productCategoryRepository.findByPk(categoryId, {
        transaction,
      });
      if (!category) {
        throw new NotFoundException('Kategori tidak ditemukan');
      }

      const uniqueIds = Array.from(
        new Set((productIds || []).map(id => String(id).trim()).filter(Boolean)),
      );

      let validProductIds: string[] = [];
      if (uniqueIds.length > 0) {
        const validProducts = await this.productRepository.findAll({
          attributes: ['id'],
          where: { id: { [Op.in]: uniqueIds } },
          raw: true,
          transaction,
        });
        validProductIds = validProducts.map(p => String(p.id));
      }

      await this.productCategoryMapRepository.destroy({
        where: { category_id: categoryId },
        transaction,
      });

      if (validProductIds.length > 0) {
        await this.productCategoryMapRepository.bulkCreate(
          validProductIds.map(productId => ({
            product_id: productId,
            category_id: categoryId,
          })),
          { ignoreDuplicates: true, transaction },
        );
      }

      const updated = await this.productCategoryRepository.findByPk(categoryId, {
        include: [
          {
            model: Product,
            as: 'products',
            attributes: ['id', 'name', 'slug'],
            through: { attributes: [] },
          },
        ],
        transaction,
      });

      await transaction.commit();
      const plain = updated?.toJSON() as any;
      return {
        ...plain,
        product_count: Array.isArray(plain?.products) ? plain.products.length : 0,
      };
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
