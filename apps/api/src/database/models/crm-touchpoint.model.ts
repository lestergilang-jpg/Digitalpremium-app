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
import { CrmCampaign } from './crm-campaign.model';
import { Customer } from './customer.model';

export interface CrmTouchpointAttributes {
  id: string;
  customer_id: string;
  campaign_id?: string | null;
  account_user_id?: string | null;
  goal: string;
  actor: string;
  actor_name?: string | null;
  channel: string;
  message_preview?: string | null;
  promo_code_used?: string | null;
  status: 'SENT' | 'REPLIED' | 'CONVERTED' | 'OPTED_OUT' | 'FAILED';
  converted_transaction_id?: string | null;
  converted_revenue: number;
  converted_at?: Date | null;
  customer?: Customer;
  campaign?: CrmCampaign | null;
  created_at: Date;
  updated_at: Date;
}

export interface CrmTouchpointCreationAttributes
  extends Optional<
    CrmTouchpointAttributes,
    | 'id'
    | 'campaign_id'
    | 'account_user_id'
    | 'goal'
    | 'actor'
    | 'actor_name'
    | 'channel'
    | 'message_preview'
    | 'promo_code_used'
    | 'status'
    | 'converted_transaction_id'
    | 'converted_revenue'
    | 'converted_at'
    | 'customer'
    | 'campaign'
    | 'created_at'
    | 'updated_at'
  > {}

@Table({ tableName: 'crm_touchpoint' })
export class CrmTouchpoint extends Model<CrmTouchpointAttributes, CrmTouchpointCreationAttributes> {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.BIGINT)
  declare id: string;

  @ForeignKey(() => Customer)
  @AllowNull(false)
  @Column(DataType.BIGINT)
  declare customer_id: string;

  @ForeignKey(() => CrmCampaign)
  @Column(DataType.BIGINT)
  declare campaign_id?: string | null;

  @Column(DataType.BIGINT)
  declare account_user_id?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.STRING(40), defaultValue: 'manual' })
  declare goal: string;

  @AllowNull(false)
  @Column({ type: DataType.STRING(40), defaultValue: 'admin' })
  declare actor: string;

  @Column(DataType.STRING(120))
  declare actor_name?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.STRING(40), defaultValue: 'wa_manual' })
  declare channel: string;

  @Column(DataType.TEXT)
  declare message_preview?: string | null;

  @Column(DataType.STRING(80))
  declare promo_code_used?: string | null;

  @AllowNull(false)
  @Column({ type: DataType.STRING(20), defaultValue: 'SENT' })
  declare status: 'SENT' | 'REPLIED' | 'CONVERTED' | 'OPTED_OUT' | 'FAILED';

  @Column(DataType.STRING(255))
  declare converted_transaction_id?: string | null;

  @AllowNull(false)
  @Column({
    type: DataType.BIGINT,
    defaultValue: 0,
    get() {
      const val = this.getDataValue('converted_revenue');
      return val !== null && val !== undefined ? Number(val) : 0;
    },
  })
  declare converted_revenue: number;

  @Column(DataType.DATE)
  declare converted_at?: Date | null;

  @BelongsTo(() => Customer, 'customer_id')
  declare customer?: Customer;

  @BelongsTo(() => CrmCampaign, 'campaign_id')
  declare campaign?: CrmCampaign | null;

  @Column(DataType.DATE)
  declare created_at: Date;

  @Column(DataType.DATE)
  declare updated_at: Date;
}
