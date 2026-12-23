import { Optional } from 'sequelize';
import {
  AllowNull,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { BundleOrder } from './bundle-order.model';
import { ProductVariant, ProductVariantAttributes } from './product-variant.model';
import { PromoCode } from './promo-code.model';
import { TransactionItem } from './transaction-item.model';
import { Transaction, TransactionAttributes } from './transaction.model';

export type VoucherStatus = 'PENDING' | 'UNUSED' | 'USED' | 'EXPIRED' | 'REFUNDED';
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';

export interface VoucherAttributes {
  id: string;
  product_variant_id: string;
  status: VoucherStatus;
  buyer_name: string;
  buyer_email: string;
  buyer_whatsapp: string;
  expired_at: Date;
  transaction_id?: string | null;
  transaction_item_id?: string | null;
  payment_id?: string | null;
  payment_status: PaymentStatus;
  promo_code_id?: string | null;
  discount_amount?: number | null;
  bundle_order_id?: string | null;
  allocated_price?: number | null;
  flash_sale_item_id?: string | null;
  customer_account_id?: string | null;
  storefront_order_id?: string | null;
  payment_method?: string;
  points_used?: number;
  points_hold_snapshot?: any;
  member_level_id?: string | null;
  member_level_name?: string | null;
  member_discount_amount?: number;
  renewal_mode?: 'NEW' | 'RENEW_TRANSFER';
  renewal_source_voucher_id?: string | null;
  renewal_source_account_id?: string | null;
  renewal_source_profile_id?: string | null;
  product_variant?: ProductVariantAttributes;
  transaction?: TransactionAttributes;
  used_at?: Date | null;
  access_token?: string | null;
  access_count_today: number;
  last_access_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface VoucherCreationAttributes
  extends Optional<
    VoucherAttributes,
    | 'status'
    | 'payment_status'
    | 'access_token'
    | 'access_count_today'
    | 'last_access_at'
    | 'transaction_id'
    | 'transaction_item_id'
    | 'payment_id'
    | 'product_variant'
    | 'transaction'
    | 'bundle_order_id'
    | 'allocated_price'
    | 'flash_sale_item_id'
    | 'customer_account_id'
    | 'storefront_order_id'
    | 'payment_method'
    | 'used_at'
    | 'created_at'
    | 'updated_at'
  > {}

@Table({ tableName: 'voucher' })
export class Voucher extends Model<VoucherAttributes, VoucherCreationAttributes> {
  @PrimaryKey
  @Column(DataType.STRING)
  declare id: string;

  @ForeignKey(() => ProductVariant)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare product_variant_id: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare status: VoucherStatus;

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
  @Column(DataType.DATE)
  declare expired_at: Date;

  @ForeignKey(() => Transaction)
  @Column(DataType.STRING)
  declare transaction_id?: string | null;

  @ForeignKey(() => TransactionItem)
  @Column(DataType.BIGINT)
  declare transaction_item_id?: string | null;

  @Column(DataType.STRING)
  declare payment_id?: string | null;

  @Column(DataType.DATE)
  declare used_at?: Date | null;

  @Column(DataType.STRING)
  declare access_token?: string | null;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare access_count_today: number;

  @Column(DataType.DATE)
  declare last_access_at?: Date | null;

  @Column(DataType.STRING)
  declare payment_status: PaymentStatus;

  @BelongsTo(() => ProductVariant, 'product_variant_id')
  declare product_variant?: ProductVariant;

  @BelongsTo(() => Transaction, 'transaction_id')
  declare transaction?: Transaction;

  @BelongsTo(() => TransactionItem, 'transaction_item_id')
  declare transaction_item?: TransactionItem;

  @ForeignKey(() => PromoCode)
  @Column(DataType.UUID)
  declare promo_code_id?: string | null;

  @Column({
    type: DataType.DECIMAL(10, 2),
    get() {
      return this.getDataValue('discount_amount') ? Number(this.getDataValue('discount_amount')) : 0;
    },
  })
  declare discount_amount?: number | null;

  @ForeignKey(() => BundleOrder)
  @Column(DataType.STRING(64))
  declare bundle_order_id?: string | null;

  @BelongsTo(() => BundleOrder, 'bundle_order_id')
  declare bundle_order?: BundleOrder;

  @Column(DataType.INTEGER)
  declare allocated_price?: number | null;

  @Column(DataType.BIGINT)
  declare flash_sale_item_id?: string | null;

  @Column(DataType.UUID)
  declare customer_account_id?: string | null;

  @Column(DataType.UUID)
  declare storefront_order_id?: string | null;

  @Column({
    type: DataType.STRING(20),
    defaultValue: 'GATEWAY',
  })
  declare payment_method?: string;

  @Column({
    type: DataType.BIGINT,
    allowNull: false,
    defaultValue: 0,
  })
  declare points_used?: number;

  @Column({
    type: DataType.JSONB,
    allowNull: false,
    defaultValue: [],
  })
  declare points_hold_snapshot?: any;

  @Column(DataType.UUID)
  declare member_level_id?: string | null;

  @Column(DataType.STRING(80))
  declare member_level_name?: string | null;

  @Column({
    type: DataType.BIGINT,
    allowNull: false,
    defaultValue: 0,
  })
  declare member_discount_amount?: number;

  @Column({
    type: DataType.STRING(20),
    allowNull: false,
    defaultValue: 'NEW',
  })
  declare renewal_mode?: 'NEW' | 'RENEW_TRANSFER';

  @Column(DataType.STRING(80))
  declare renewal_source_voucher_id?: string | null;

  @Column(DataType.BIGINT)
  declare renewal_source_account_id?: string | null;

  @Column(DataType.BIGINT)
  declare renewal_source_profile_id?: string | null;
}
