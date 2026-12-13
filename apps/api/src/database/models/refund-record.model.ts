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

export type RefundMethod = 'PROMO_CODE' | 'DANA';
export type RefundStatus = 'PENDING' | 'COMPLETED' | 'REJECTED';

export interface RefundRecordAttributes {
  id: string;
  voucher_id: string;
  method: RefundMethod;
  status: RefundStatus;
  refund_amount: number;
  promo_code_id?: string | null;
  note?: string | null;
  created_at: Date;
  updated_at: Date;
}

export type RefundRecordCreationAttributes = Optional<
  RefundRecordAttributes,
  'id' | 'status' | 'promo_code_id' | 'note' | 'created_at' | 'updated_at'
>;

@Table({
  tableName: 'refund_record',
  underscored: true,
  timestamps: true,
})
export class RefundRecord extends Model<
  RefundRecordAttributes,
  RefundRecordCreationAttributes
> {
  @PrimaryKey
  @Column({
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
  })
  declare id: string;

  @ForeignKey(() => Voucher)
  @AllowNull(false)
  @Column({
    type: DataType.STRING,
    unique: true,
  })
  declare voucher_id: string;

  @AllowNull(false)
  @Column(DataType.STRING(20))
  declare method: RefundMethod;

  @AllowNull(false)
  @Column({
    type: DataType.STRING(20),
    defaultValue: 'COMPLETED',
  })
  declare status: RefundStatus;

  @AllowNull(false)
  @Column({
    type: DataType.INTEGER,
    defaultValue: 0,
  })
  declare refund_amount: number;

  @ForeignKey(() => PromoCode)
  @Column({
    type: DataType.UUID,
    allowNull: true,
  })
  declare promo_code_id?: string | null;

  @Column({
    type: DataType.TEXT,
    allowNull: true,
  })
  declare note?: string | null;

  @BelongsTo(() => Voucher, 'voucher_id')
  declare voucher?: Voucher;

  @BelongsTo(() => PromoCode, 'promo_code_id')
  declare promo_code?: PromoCode;

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
