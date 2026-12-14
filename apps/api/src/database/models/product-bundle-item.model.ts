import { Optional } from 'sequelize';
import {
  AllowNull,
  AutoIncrement,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductBundle } from './product-bundle.model';
import { ProductVariant, ProductVariantAttributes } from './product-variant.model';

export interface ProductBundleItemAttributes {
  id: string;
  bundle_id: string;
  product_variant_id: string;
  quantity: number;
  sort_order: number;
  product_variant?: ProductVariantAttributes;
}

export type ProductBundleItemCreationAttributes = Optional<
  ProductBundleItemAttributes,
  'id' | 'quantity' | 'sort_order' | 'product_variant'
>;

@Table({ tableName: 'product_bundle_item', timestamps: false })
export class ProductBundleItem extends Model<
  ProductBundleItemAttributes,
  ProductBundleItemCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @ForeignKey(() => ProductBundle)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare bundle_id: string;

  @ForeignKey(() => ProductVariant)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare product_variant_id: string;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 1,
  })
  declare quantity: number;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare sort_order: number;

  @BelongsTo(() => ProductBundle, 'bundle_id')
  declare bundle?: ProductBundle;

  @BelongsTo(() => ProductVariant, 'product_variant_id')
  declare product_variant?: ProductVariant;
}
