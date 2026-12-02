import { Optional } from 'sequelize';
import {
  AllowNull,
  AutoIncrement,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { PromoCode } from './promo-code.model';
import { CrmTouchpoint } from './crm-touchpoint.model';

export interface CrmCampaignAttributes {
  id: string;
  name: string;
  goal: string;
  description?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  segment_filter: Record<string, any>;
  promo_code_id?: string | null;
  promo_code?: PromoCode | null;
  message_template: string;
  cooldown_days: number;
  total_sent: number;
  total_replied: number;
  total_converted: number;
  total_revenue: number;
  created_by?: string | null;
  touchpoints?: CrmTouchpoint[];
  created_at: Date;
  updated_at: Date;
}

export interface CrmCampaignCreationAttributes
  extends Optional<
    CrmCampaignAttributes,
    | 'id'
    | 'description'
    | 'status'
    | 'segment_filter'
    | 'promo_code_id'
    | 'promo_code'
    | 'cooldown_days'
    | 'total_sent'
    | 'total_replied'
    | 'total_converted'
    | 'total_revenue'
    | 'created_by'
    | 'touchpoints'
    | 'created_at'
    | 'updated_at'
  > {}

@Table({ tableName: 'crm_campaign' })
export class CrmCampaign extends Model<CrmCampaignAttributes, CrmCampaignCreationAttributes> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @AllowNull(false)
  @Column(DataType.STRING(180))
  declare name: string;

  @AllowNull(false)
  @Column(DataType.STRING(40))
  declare goal: string;

  @Column(DataType.TEXT)
  declare description?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.STRING(20), defaultValue: 'ACTIVE' })
  declare status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';

  @AllowNull(false)
  @Column({ type: DataType.JSONB, defaultValue: {} })
  declare segment_filter: Record<string, any>;

  @ForeignKey(() => PromoCode)
  @Column(DataType.UUID)
  declare promo_code_id?: string | null;

  @BelongsTo(() => PromoCode, 'promo_code_id')
  declare promo_code?: PromoCode | null;

  @AllowNull(false)
  @Column(DataType.TEXT)
  declare message_template: string;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 7 })
  declare cooldown_days: number;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_sent: number;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_replied: number;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  declare total_converted: number;

  @AllowNull(false)
  @Column({
    type: DataType.BIGINT,
    defaultValue: 0,
    get() {
      const val = this.getDataValue('total_revenue');
      return val !== null && val !== undefined ? Number(val) : 0;
    },
  })
  declare total_revenue: number;

  @Column(DataType.STRING(120))
  declare created_by?: string | null;

  @HasMany(() => CrmTouchpoint, 'campaign_id')
  declare touchpoints?: CrmTouchpoint[];

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
