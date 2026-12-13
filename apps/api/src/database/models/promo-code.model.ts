import { Optional } from 'sequelize';
import { BelongsTo, Column, DataType, ForeignKey, Model, Table } from 'sequelize-typescript';
import { ProductVariant } from './product-variant.model';

export interface PromoCodeAttributes {
  id: string;
  code: string;
  type: 'FIXED' | 'PERCENTAGE';
  value: number;
  max_usage: number;
  current_usage: number;
  min_purchase: number;
  start_date: Date | string | null;
  end_date: Date | string | null;
  is_active: boolean;
  product_variant_id: string | null;
  is_balance_mode?: boolean;
  initial_balance?: number | null;
  remaining_balance?: number | null;
  source_voucher_id?: string | null;
}

export type PromoCodeCreationAttributes = Optional<
  PromoCodeAttributes,
  | 'id'
  | 'current_usage'
  | 'is_active'
  | 'product_variant_id'
  | 'is_balance_mode'
  | 'initial_balance'
  | 'remaining_balance'
  | 'source_voucher_id'
>;

@Table({
  tableName: 'promo_code',
  underscored: true,
  timestamps: true,
})
export class PromoCode extends Model<PromoCodeAttributes, PromoCodeCreationAttributes> {
  @Column({
    primaryKey: true,
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
  })
  declare id: string;

  @Column({
    allowNull: false,
    type: DataType.STRING,
  })
  declare code: string;

  @Column({
    allowNull: false,
    type: DataType.ENUM('FIXED', 'PERCENTAGE'),
  })
  declare type: 'FIXED' | 'PERCENTAGE';

  @Column({
    allowNull: false,
    type: DataType.DECIMAL(10, 2),
    get() {
      return Number(this.getDataValue('value'));
    },
  })
  declare value: number;

  @Column({
    allowNull: false,
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare max_usage: number;

  @Column({
    allowNull: false,
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare current_usage: number;

  @Column({
    allowNull: false,
    type: DataType.DECIMAL(10, 2),
    defaultValue: 0,
    get() {
      return Number(this.getDataValue('min_purchase'));
    },
  })
  declare min_purchase: number;

  @Column({
    type: DataType.DATE,
  })
  declare start_date: Date | string | null;

  @Column({
    type: DataType.DATE,
  })
  declare end_date: Date | string | null;

  @Column({
    allowNull: false,
    type: DataType.BOOLEAN,
    defaultValue: true,
  })
  declare is_active: boolean;

  @ForeignKey(() => ProductVariant)
  @Column({
    type: DataType.BIGINT,
    allowNull: true,
  })
  declare product_variant_id: string | null;

  @BelongsTo(() => ProductVariant)
  declare product_variant: ProductVariant;

  @Column({
    allowNull: false,
    type: DataType.BOOLEAN,
    defaultValue: false,
  })
  declare is_balance_mode: boolean;

  @Column({
    type: DataType.DECIMAL(10, 2),
    allowNull: true,
    get() {
      const val = this.getDataValue('initial_balance');
      return val === null || val === undefined ? null : Number(val);
    },
  })
  declare initial_balance: number | null;

  @Column({
    type: DataType.DECIMAL(10, 2),
    allowNull: true,
    get() {
      const val = this.getDataValue('remaining_balance');
      return val === null || val === undefined ? null : Number(val);
    },
  })
  declare remaining_balance: number | null;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  declare source_voucher_id: string | null;
}
