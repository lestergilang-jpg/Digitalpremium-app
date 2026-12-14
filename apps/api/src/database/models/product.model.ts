import { Optional } from 'sequelize';
import {
  AllowNull,
  AutoIncrement,
  BelongsToMany,
  Column,
  DataType,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductCategoryMap } from './product-category-map.model';
import { ProductCategory, ProductCategoryAttributes } from './product-category.model';
import {
  ProductVariant,
  ProductVariantAttributes,
} from './product-variant.model';

export interface ProductAttributes {
  id: string;
  name: string;
  slug: string;
  variants?: ProductVariantAttributes[];
  categories?: ProductCategoryAttributes[];
  created_at: Date;
  updated_at: Date;
}

interface ProductCreationAttributes
  extends Optional<
    ProductAttributes,
    'id' | 'created_at' | 'updated_at' | 'variants' | 'categories'
  > {}

@Table({ tableName: 'product' })
export class Product extends Model<
  ProductAttributes,
  ProductCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare name: string;

  @AllowNull(false)
  @Column({
    type: DataType.STRING,
    unique: true,
  })
  declare slug: string;

  @HasMany(() => ProductVariant)
  declare variants?: ProductVariant[];

  @BelongsToMany(() => ProductCategory, () => ProductCategoryMap)
  declare categories?: ProductCategory[];
}
