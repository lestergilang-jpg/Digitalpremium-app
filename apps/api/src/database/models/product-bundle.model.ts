import { Optional } from 'sequelize';
import {
  AllowNull,
  AutoIncrement,
  Column,
  DataType,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductBundleItem, ProductBundleItemAttributes } from './product-bundle-item.model';

export interface ProductBundleAttributes {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  bundle_price: number;
  is_active: boolean;
  allow_promo: boolean;
  badge_text?: string | null;
  sort_order: number;
  start_date?: Date | null;
  end_date?: Date | null;
  items?: ProductBundleItemAttributes[];
  created_at: Date;
  updated_at: Date;
}

export type ProductBundleCreationAttributes = Optional<
  ProductBundleAttributes,
  | 'id'
  | 'description'
  | 'is_active'
  | 'allow_promo'
  | 'badge_text'
  | 'sort_order'
  | 'start_date'
  | 'end_date'
  | 'items'
  | 'created_at'
  | 'updated_at'
>;

@Table({ tableName: 'product_bundle' })
export class ProductBundle extends Model<
  ProductBundleAttributes,
  ProductBundleCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Column(DataType.STRING(150))
  declare name: string;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(160),
    unique: true,
  })
  declare slug: string;

  @Column(DataType.TEXT)
  declare description?: string | null;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare bundle_price: number;

  @AllowNull(false)
  @Column({
    type: DataType.BOOLEAN,
    defaultValue: true,
  })
  declare is_active: boolean;

  @AllowNull(false)
  @Column({
    type: DataType.BOOLEAN,
    defaultValue: false,
  })
  declare allow_promo: boolean;

  @Column(DataType.STRING(50))
  declare badge_text?: string | null;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare sort_order: number;

  @Column(DataType.DATE)
  declare start_date?: Date | null;

  @Column(DataType.DATE)
  declare end_date?: Date | null;

  @HasMany(() => ProductBundleItem, 'bundle_id')
  declare items?: ProductBundleItem[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
