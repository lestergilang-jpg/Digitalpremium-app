import { Optional } from 'sequelize';
import {
  AllowNull,
  AutoIncrement,
  BelongsToMany,
  Column,
  DataType,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductCategoryMap } from './product-category-map.model';
import { Product, ProductAttributes } from './product.model';

export interface ProductCategoryAttributes {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  products?: ProductAttributes[];
  created_at: Date;
  updated_at: Date;
}

export type ProductCategoryCreationAttributes = Optional<
  ProductCategoryAttributes,
  'id' | 'sort_order' | 'products' | 'created_at' | 'updated_at'
>;

@Table({ tableName: 'product_category' })
export class ProductCategory extends Model<
  ProductCategoryAttributes,
  ProductCategoryCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Column(DataType.STRING(100))
  declare name: string;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(120),
    unique: true,
  })
  declare slug: string;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare sort_order: number;

  @BelongsToMany(() => Product, () => ProductCategoryMap)
  declare products?: Product[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
