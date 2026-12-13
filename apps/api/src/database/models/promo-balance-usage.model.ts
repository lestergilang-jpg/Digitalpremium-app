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
import { PromoCode } from './promo-code.model';
import { Voucher } from './voucher.model';

export type PromoBalanceUsageStatus = 'RESERVED' | 'USED' | 'RELEASED';

export interface PromoBalanceUsageAttributes {
  id: string;
  promo_code_id: string;
  voucher_id: string;
  transaction_id: string;
  amount_used: number;
  status: PromoBalanceUsageStatus;
  created_at: Date;
  updated_at: Date;
}

export type PromoBalanceUsageCreationAttributes = Optional<
  PromoBalanceUsageAttributes,
  'id' | 'status' | 'created_at' | 'updated_at'
>;

@Table({
  tableName: 'promo_balance_usage',
  underscored: true,
  timestamps: true,
})
export class PromoBalanceUsage extends Model<
  PromoBalanceUsageAttributes,
  PromoBalanceUsageCreationAttributes
> {
  @PrimaryKey
  @Column({
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
  })
  declare id: string;

  @ForeignKey(() => PromoCode)
  @AllowNull(false)
  @Column(DataType.UUID)
  declare promo_code_id: string;

  @ForeignKey(() => Voucher)
  @AllowNull(false)
  @Column(DataType.STRING)
  declare voucher_id: string;

  @AllowNull(false)
  @Column(DataType.STRING)
  declare transaction_id: string;

  @AllowNull(false)
  @Column({
    type: DataType.DECIMAL(10, 2),
    defaultValue: 0,
    get() {
      return Number(this.getDataValue('amount_used') || 0);
    },
  })
  declare amount_used: number;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(20),
    defaultValue: 'RESERVED',
  })
  declare status: PromoBalanceUsageStatus;

  @BelongsTo(() => PromoCode, 'promo_code_id')
  declare promo_code?: PromoCode;

  @BelongsTo(() => Voucher, 'voucher_id')
  declare voucher?: Voucher;

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
