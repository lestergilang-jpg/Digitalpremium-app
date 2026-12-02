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
  Unique,
} from 'sequelize-typescript';
import { CrmTouchpoint } from './crm-touchpoint.model';

export interface CustomerPurchasedProduct {
  id: string;
  name: string;
  slug?: string | null;
  orders: number;
  last_at: string;
}

export interface CustomerAttributes {
  id: string;
  wa_e164: string;
  wa_raw_latest?: string | null;
  display_name: string;
  email?: string | null;
  shopee_usernames: string[];
  loyalty_tier: 'ONE_TIME' | 'REPEAT' | 'LOYAL' | 'VIP';
  lifecycle_status: 'ACTIVE' | 'WARM' | 'DORMANT' | 'LOST';
  channel_profile: 'shopee_only' | 'landing_only' | 'migrated' | 'manual_only';
  bought_shopee: boolean;
  bought_landing: boolean;
  bought_manual: boolean;
  total_orders: number;
  total_spent: number;
  avg_order_value: number;
  avg_repeat_days?: number | null;
  is_vip_churn_risk: boolean;
  first_order_at?: Date | null;
  last_order_at?: Date | null;
  last_product_id?: string | null;
  last_product_name?: string | null;
  last_variant_name?: string | null;
  purchased_products: CustomerPurchasedProduct[];
  has_pending_checkout: boolean;
  last_pending_at?: Date | null;
  last_contacted_at?: Date | null;
  last_contact_channel?: string | null;
  last_contact_actor?: string | null;
  total_touchpoints: number;
  total_converted: number;
  total_converted_rev: number;
  do_not_contact: boolean;
  do_not_contact_reason?: string | null;
  tags: string[];
  notes?: string | null;
  touchpoints?: CrmTouchpoint[];
  created_at: Date;
  updated_at: Date;
}

export interface CustomerCreationAttributes
  extends Optional<
    CustomerAttributes,
    | 'id'
    | 'wa_raw_latest'
    | 'display_name'
    | 'email'
    | 'shopee_usernames'
    | 'loyalty_tier'
    | 'lifecycle_status'
    | 'channel_profile'
    | 'bought_shopee'
    | 'bought_landing'
    | 'bought_manual'
    | 'total_orders'
    | 'total_spent'
    | 'avg_order_value'
    | 'avg_repeat_days'
    | 'is_vip_churn_risk'
    | 'first_order_at'
    | 'last_order_at'
    | 'last_product_id'
    | 'last_product_name'
    | 'last_variant_name'
    | 'purchased_products'
    | 'has_pending_checkout'
    | 'last_pending_at'
    | 'last_contacted_at'
    | 'last_contact_channel'
    | 'last_contact_actor'
    | 'total_touchpoints'
    | 'total_converted'
    | 'total_converted_rev'
    | 'do_not_contact'
    | 'do_not_contact_reason'
    | 'tags'
    | 'notes'
    | 'touchpoints'
    | 'created_at'
    | 'updated_at'
  > {}

@Table({ tableName: 'customer' })
export class Customer extends Model<CustomerAttributes, CustomerCreationAttributes> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Unique
  @Column(DataType.STRING(32))
  declare wa_e164: string;

  @Column(DataType.STRING(64))
  declare wa_raw_latest?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.STRING(255), defaultValue: '-' })
  declare display_name: string;

  @Column(DataType.STRING(255))
  declare email?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.JSONB, defaultValue: [] })
  declare shopee_usernames: string[];

  @AllowNull(false)
  @Column({ type: DataType.STRING(20), defaultValue: 'ONE_TIME' })
  declare loyalty_tier: 'ONE_TIME' | 'REPEAT' | 'LOYAL' | 'VIP';

  @AllowNull(false)
  @Column({ type: DataType.STRING(20), defaultValue: 'ACTIVE' })
  declare lifecycle_status: 'ACTIVE' | 'WARM' | 'DORMANT' | 'LOST';

  @AllowNull(false)
  @Column({ type: DataType.STRING(30), defaultValue: 'manual_only' })
  declare channel_profile: 'shopee_only' | 'landing_only' | 'migrated' | 'manual_only';

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare bought_shopee: boolean;

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare bought_landing: boolean;

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare bought_manual: boolean;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_orders: number;

  @AllowNull(false)
  @Column({
    type: DataType.BIGINT,
    defaultValue: 0,
    get() {
      const val = this.getDataValue('total_spent');
      return val !== null && val !== undefined ? Number(val) : 0;
    },
  })
  declare total_spent: number;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare avg_order_value: number;

  @Column({
    type: DataType.DECIMAL(8, 2),
    get() {
      const val = this.getDataValue('avg_repeat_days');
      return val !== null && val !== undefined ? Number(val) : null;
    },
  })
  declare avg_repeat_days?: number | null;

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare is_vip_churn_risk: boolean;

  @Column(DataType.DATE)
  declare first_order_at?: Date | null;

  @Column(DataType.DATE)
  declare last_order_at?: Date | null;

  @Column(DataType.BIGINT)
  declare last_product_id?: string | null;

  @Column(DataType.STRING(120))
  declare last_product_name?: string | null;

  @Column(DataType.STRING(120))
  declare last_variant_name?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.JSONB, defaultValue: [] })
  declare purchased_products: CustomerPurchasedProduct[];

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare has_pending_checkout: boolean;

  @Column(DataType.DATE)
  declare last_pending_at?: Date | null;

  @Column(DataType.DATE)
  declare last_contacted_at?: Date | null;

  @Column(DataType.STRING(50))
  declare last_contact_channel?: string | null;

  @Column(DataType.STRING(50))
  declare last_contact_actor?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_touchpoints: number;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_converted: number;

  @AllowNull(false)
  @Column({
    type: DataType.BIGINT,
    defaultValue: 0,
    get() {
      const val = this.getDataValue('total_converted_rev');
      return val !== null && val !== undefined ? Number(val) : 0;
    },
  })
  declare total_converted_rev: number;

  @AllowNull(false)
  @Column({ type: DataType.BOOLEAN, defaultValue: false })
  declare do_not_contact: boolean;

  @Column(DataType.TEXT)
  declare do_not_contact_reason?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.JSONB, defaultValue: [] })
  declare tags: string[];

  @Column(DataType.TEXT)
  declare notes?: string | null;

  @HasMany(() => CrmTouchpoint, 'customer_id')
  declare touchpoints?: CrmTouchpoint[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
