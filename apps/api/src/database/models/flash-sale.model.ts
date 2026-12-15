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
import { FlashSaleItem } from './flash-sale-item.model';

export interface FlashSaleAttributes {
  id: string;
  title: string;
  description?: string | null;
  start_at: Date;
  end_at: Date;
  is_active: boolean;
  allow_promo: boolean;
  created_at: Date;
  updated_at: Date;
}

export type FlashSaleCreationAttributes = Optional<
  FlashSaleAttributes,
  'id' | 'description' | 'is_active' | 'allow_promo' | 'created_at' | 'updated_at'
>;

@Table({ tableName: 'flash_sale' })
export class FlashSale extends Model<
  FlashSaleAttributes,
  FlashSaleCreationAttributes
> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Column(DataType.STRING(150))
  declare title: string;

  @Column(DataType.TEXT)
  declare description?: string | null;

  @AllowNull(false)
  @Column(DataType.DATE)
  declare start_at: Date;

  @AllowNull(false)
  @Column(DataType.DATE)
  declare end_at: Date;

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

  @HasMany(() => FlashSaleItem, 'flash_sale_id')
  declare items?: FlashSaleItem[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
