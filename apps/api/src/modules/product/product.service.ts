import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Op, QueryTypes, WhereOptions } from 'sequelize';
import {
  PRODUCT_CATEGORY_MAP_REPOSITORY,
  PRODUCT_REPOSITORY,
  PRODUCT_VARIANT_REPOSITORY,
  VOUCHER_REPOSITORY,
} from 'src/constants/database.const';
import { ProductCategoryMap } from 'src/database/models/product-category-map.model';
import { ProductCategory } from 'src/database/models/product-category.model';
import { ProductVariant } from 'src/database/models/product-variant.model';
import { Product } from 'src/database/models/product.model';
import { Voucher } from 'src/database/models/voucher.model';
import { PostgresProvider } from 'src/database/postgres.provider';
import { PaginationProvider } from '../utility/pagination.provider';
import { BaseGetAllUrlQuery } from '../utility/types/base-get-all-url-query.type';
import { CreateProductWithVariantDto } from './dto/create-product-with-variant.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { IProductGetFilter } from './filter/product-get.filter';

@Injectable()
export class ProductService {
  constructor(
    private readonly paginationProvider: PaginationProvider,
    private readonly postgresProvider: PostgresProvider,
    @Inject(PRODUCT_REPOSITORY)
    private readonly productRepository: typeof Product,
    @Inject(PRODUCT_VARIANT_REPOSITORY)
    private readonly productVariantRepository: typeof ProductVariant,
    @Inject(PRODUCT_CATEGORY_MAP_REPOSITORY)
    private readonly productCategoryMapRepository: typeof ProductCategoryMap,
    @Inject(VOUCHER_REPOSITORY)
    private readonly voucherRepository: typeof Voucher,
  ) {}

  private async syncProductCategories(
    productId: string,
    categoryIds: string[] | undefined,
    transaction: any,
  ) {
    if (!Array.isArray(categoryIds)) return;
    const uniqueIds = Array.from(
      new Set(categoryIds.map(id => String(id).trim()).filter(Boolean)),
    );
    await this.productCategoryMapRepository.destroy({
      where: { product_id: productId },
      transaction,
    });
    if (uniqueIds.length > 0) {
      await this.productCategoryMapRepository.bulkCreate(
        uniqueIds.map(categoryId => ({
          product_id: productId,
          category_id: categoryId,
        })),
        { ignoreDuplicates: true, transaction },
      );
    }
  }

  async findAll(
    tenantId: string,
    pagination?: BaseGetAllUrlQuery,
    filter?: IProductGetFilter,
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
      if (filter?.slug) {
        whereOptions.slug = filter.slug;
      }

      const products = await this.productRepository.findAndCountAll({
        where: whereOptions,
        order: [
          ...order,
          [{ model: ProductVariant, as: 'variants' }, 'name', 'ASC'],
          [{ model: ProductCategory, as: 'categories' }, 'sort_order', 'ASC'],
        ],
        limit,
        offset,
        distinct: true,
        include: [
          { model: ProductVariant, as: 'variants' },
          {
            model: ProductCategory,
            as: 'categories',
            attributes: ['id', 'name', 'slug', 'sort_order'],
            through: { attributes: [] },
          },
        ],
        transaction,
      });

      await transaction.commit();
      return this.paginationProvider.generatePaginationResponse(
        products.rows,
        products.count,
        pagination,
      );
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async findOne(tenantId: string, productId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const where: WhereOptions = /^\d+$/.test(productId)
        ? { [Op.or]: [{ id: productId }, { slug: productId }] }
        : { slug: productId };

      const product = await this.productRepository.findOne({
        where,
        include: [
          { model: ProductVariant, as: 'variants' },
          {
            model: ProductCategory,
            as: 'categories',
            attributes: ['id', 'name', 'slug', 'sort_order'],
            through: { attributes: [] },
          },
        ],
        transaction,
      });

      if (!product) {
        throw new NotFoundException(
          `product dengan id atau slug: ${productId} tidak ditemukan`,
        );
      }

      await transaction.commit();
      return product;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private slugify(text: string): string {
    return text
      .toString()
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^\w-]+/g, '')
      .replace(/-{2,}/g, '-');
  }

  async create(tenantId: string, createProductDto: CreateProductDto) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existingProduct = await this.productRepository.count({
        where: {
          [Op.or]: [
            { name: createProductDto.name },
            { slug: createProductDto.slug || this.slugify(createProductDto.name) },
          ],
        },
        transaction,
      });

      if (existingProduct) {
        throw new BadRequestException('Produk atau slug sudah ada');
      }

      const { category_ids, ...productData } = createProductDto;
      const newProduct = await this.productRepository.create(
        {
          ...productData,
          slug: createProductDto.slug || this.slugify(createProductDto.name),
        },
        { transaction },
      );
      await this.syncProductCategories(newProduct.id, category_ids, transaction);
      await transaction.commit();
      return newProduct;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async createWithVariant(
    tenantId: string,
    createProductWithVariantDto: CreateProductWithVariantDto,
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const existingProduct = await this.productRepository.count({
        where: {
          [Op.or]: [
            { name: createProductWithVariantDto.name },
            { slug: createProductWithVariantDto.slug || this.slugify(createProductWithVariantDto.name) },
          ],
        },
        transaction,
      });

      if (existingProduct) {
        throw new BadRequestException('Produk atau slug sudah ada');
      }

      const product = await this.productRepository.create(
        {
          name: createProductWithVariantDto.name,
          slug: createProductWithVariantDto.slug || this.slugify(createProductWithVariantDto.name),
        },
        { transaction },
      );

      const variantData = createProductWithVariantDto.variants.map(
        variant => ({
          name: variant.name,
          duration: variant.duration,
          interval: variant.interval,
          cooldown: variant.cooldown,
          price: variant.price,
          copy_template: variant.copy_template,
          description: variant.description,
          product_id: product.id,
        }),
      );
      await this.productVariantRepository.bulkCreate(variantData as any, {
        transaction,
      });
      await this.syncProductCategories(
        product.id,
        createProductWithVariantDto.category_ids,
        transaction,
      );
      const newProduct = await this.productRepository.findOne({
        where: { id: product.id },
        include: [
          { model: ProductVariant, as: 'variants' },
          {
            model: ProductCategory,
            as: 'categories',
            attributes: ['id', 'name', 'slug', 'sort_order'],
            through: { attributes: [] },
          },
        ],
        transaction,
      });
      await transaction.commit();
      return newProduct;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getPoolingStats(tenantId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const stats = await this.postgresProvider.rawQuery(
        `
        SELECT 
          p.id, 
          p.name, 
          p.slug,
          CAST(COUNT(a.id) AS INTEGER) as total,
          CAST(COUNT(CASE WHEN (a.status IN ('ready', 'active') AND a.subscription_expiry > NOW()) THEN 1 END) AS INTEGER) as active,
          CAST(COUNT(CASE WHEN (a.status = 'disable' OR a.subscription_expiry <= NOW()) THEN 1 END) AS INTEGER) as expired
        FROM product p
        LEFT JOIN product_variant pv ON pv.product_id = p.id
        LEFT JOIN account a ON a.product_variant_id = pv.id
        GROUP BY p.id, p.name, p.slug
        ORDER BY p.name ASC
        `,
        {
          type: QueryTypes.SELECT,
          transaction,
        },
      );

      await transaction.commit();
      return stats;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async update(
    tenantId: string,
    productId: string,
    updateProductDto: UpdateProductDto,
  ) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const product = await this.productRepository.findOne({
        where: { id: productId },
        transaction,
      });

      if (!product) {
        throw new NotFoundException(
          `product dengan id: ${productId} tidak ditemukan`,
        );
      }

      const { category_ids, ...productUpdateData } = updateProductDto;
      if (Object.keys(productUpdateData).length > 0) {
        await product.update(productUpdateData, { transaction });
      }
      await this.syncProductCategories(product.id, category_ids, transaction);

      const updatedProduct = await this.productRepository.findByPk(product.id, {
        include: [
          { model: ProductVariant, as: 'variants' },
          {
            model: ProductCategory,
            as: 'categories',
            attributes: ['id', 'name', 'slug', 'sort_order'],
            through: { attributes: [] },
          },
        ],
        transaction,
      });
      await transaction.commit();
      return updatedProduct;
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async remove(tenantId: string, productId: string) {
    const transaction = await this.postgresProvider.transaction();
    try {
      await this.postgresProvider.setSchema(tenantId, transaction);

      const product = await this.productRepository.findOne({
        where: { id: productId },
        include: [{ model: ProductVariant, as: 'variants' }],
        transaction,
      });

      if (!product) {
        throw new NotFoundException(
          `product dengan id: ${productId} tidak ditemukan`,
        );
      }

      const variants = (product as any).variants as ProductVariant[];

      if (variants && variants.length > 0) {
        const variantIds = variants.map(v => v.id);

        // 1. Hapus semua voucher yang terkait variant terlebih dahulu
        await this.voucherRepository.destroy({
          where: { product_variant_id: variantIds },
          transaction,
        });

        // 2. Hapus semua variant
        await this.productVariantRepository.destroy({
          where: { product_id: productId },
          transaction,
        });
      }

      // 3. Baru hapus produknya
      await product.destroy({ transaction });
      await transaction.commit();
    }
    catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
}
