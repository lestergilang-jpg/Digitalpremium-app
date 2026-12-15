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
import { FlashSale } from './flash-sale.model';
import { ProductBundle } from './product-bundle.model';
import { ProductVariant } from './product-variant.model';

export type FlashSaleItemType = 'VARIANT' | 'BUNDLE';
export type FlashSaleDiscountType = 'FIXED_PRICE' | 'PERCENT' | 'FIXED_AMOUNT';

export interface FlashSaleItemAttributes {
  id: string;
  flash_sale_id: string;
  item_type: FlashSaleItemType;
  product_variant_id?: string | null;
  product_bundle_id?: string | null;
  discount_type: FlashSaleDiscountType;
  discount_value: number;
  flash_price: number;
  quota: number;
  sold_count: number;
  sort_order: number;
}

export type FlashSaleItemCreationAttributes = Optional<
  FlashSaleItemAttributes,
  | 'id'
  | 'product_variant_id'
  | 'product_bundle_id'
  | 'quota'
  | 'sold_count'
  | 'sort_order'
>;

@Table({
  tableName: 'flash_sale_item',
  timestamps: false,
})
export class FlashSaleItem extends Model<
  FlashSaleItemAttributes,
  FlashSaleItemCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @ForeignKey(() => FlashSale)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare flash_sale_id: string;

  @AllowNull(false)
  @Column(DataType.STRING(20))
  declare item_type: FlashSaleItemType;

  @ForeignKey(() => ProductVariant)
  @Column(DataType.BIGINT)
  declare product_variant_id?: string | null;

  @ForeignKey(() => ProductBundle)
  @Column(DataType.BIGINT)
  declare product_bundle_id?: string | null;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(20),
    defaultValue: 'FIXED_PRICE',
  })
  declare discount_type: FlashSaleDiscountType;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare discount_value: number;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare flash_price: number;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare quota: number;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare sold_count: number;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare sort_order: number;

  @BelongsTo(() => FlashSale, 'flash_sale_id')
  declare flash_sale?: FlashSale;

  @BelongsTo(() => ProductVariant, 'product_variant_id')
  declare product_variant?: ProductVariant;

  @BelongsTo(() => ProductBundle, 'product_bundle_id')
  declare product_bundle?: ProductBundle;
}
