import { Optional } from 'sequelize';
import {
  AllowNull,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { ProductBundle } from './product-bundle.model';
import { PromoCode } from './promo-code.model';
import { Transaction } from './transaction.model';
import { Voucher } from './voucher.model';

export type BundleOrderStatus = 'PENDING' | 'UNUSED' | 'PARTIAL' | 'USED' | 'EXPIRED';
export type BundlePaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';

export interface BundleOrderAttributes {
  id: string;
  bundle_id: string;
  transaction_id: string;
  payment_id: string;
  buyer_name: string;
  buyer_email: string;
  buyer_whatsapp: string;
  status: BundleOrderStatus;
  payment_status: BundlePaymentStatus;
  promo_code_id?: string | null;
  discount_amount?: number | null;
  flash_sale_item_id?: string | null;
  expired_at: Date;
  created_at: Date;
  updated_at: Date;
}

export type BundleOrderCreationAttributes = Optional<
  BundleOrderAttributes,
  'status' | 'payment_status' | 'promo_code_id' | 'discount_amount' | 'flash_sale_item_id' | 'created_at' | 'updated_at'
>;

@Table({ tableName: 'bundle_order' })
export class BundleOrder extends Model<
  BundleOrderAttributes,
  BundleOrderCreationAttributes
> {
  @PrimaryKey
  @Column(DataType.STRING(64))
  declare id: string;

  @ForeignKey(() => ProductBundle)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare bundle_id: string;

  @ForeignKey(() => Transaction)
  @AllowNull(false)
  @Column(DataType.STRING)
  declare transaction_id: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare payment_id: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare buyer_name: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare buyer_email: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare buyer_whatsapp: string;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(20),
    defaultValue: 'PENDING',
  })
  declare status: BundleOrderStatus;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(20),
    defaultValue: 'PENDING',
  })
  declare payment_status: BundlePaymentStatus;

  @ForeignKey(() => PromoCode)
  @Column(DataType.UUID)
  declare promo_code_id?: string | null;

  @Column({
    type: DataType.DECIMAL(10, 2),
    get() {
      return this.getDataValue('discount_amount')
        ? Number(this.getDataValue('discount_amount'))
        : 0;
    },
  })
  declare discount_amount?: number | null;

  @Column(DataType.BIGINT)
  declare flash_sale_item_id?: string | null;

  @AllowNull(false)
  @Column(DataType.DATE)
  declare expired_at: Date;

  @BelongsTo(() => ProductBundle, 'bundle_id')
  declare bundle?: ProductBundle;

  @BelongsTo(() => Transaction, 'transaction_id')
  declare transaction?: Transaction;

  @HasMany(() => Voucher, 'bundle_order_id')
  declare vouchers?: Voucher[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
