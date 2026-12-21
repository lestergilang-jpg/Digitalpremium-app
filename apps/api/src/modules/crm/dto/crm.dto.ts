export interface CrmCustomerListQuery {
  search?: string;
  loyalty_tier?: string;
  lifecycle_status?: string;
  channel_profile?: string;
  storefront_login?: 'ALL' | 'LOGGED_IN' | 'NOT_LOGGED_IN' | string;
  product_slug?: string;
  product_variant_id?: string;
  exclude_product_slug?: string;
  expiring_days?: string;
  is_vip_churn_risk?: boolean | string;
  has_pending_checkout?: boolean | string;
  do_not_contact?: boolean | string;
  exclude_contacted_days?: number | string;
  tag?: string;
  sort_by?: string;
  sort_dir?: string;
  page?: number | string;
  limit?: number | string;
  format?: 'json' | 'csv';
}

export interface UpdateCrmCustomerDto {
  display_name?: string;
  tags?: string[];
  notes?: string | null;
  do_not_contact?: boolean;
  do_not_contact_reason?: string | null;
}

export interface CrmQueueQuery {
  campaign_id?: string;
  storefront_login?: 'ALL' | 'LOGGED_IN' | 'NOT_LOGGED_IN' | string;
  product_slug?: string;
  product_variant_id?: string;
  exclude_product_slug?: string;
  exclude_contacted_days?: number | string;
  within_hours?: number | string;
  include_expired_hours?: number | string;
  page?: number | string;
  limit?: number | string;
}

export interface CreateCrmTouchpointDto {
  customer_id?: string;
  wa_e164?: string;
  campaign_id?: string;
  account_user_id?: string;
  goal?: string;
  actor?: string;
  actor_name?: string;
  channel?: string;
  message_preview?: string;
  promo_code_used?: string;
  status?: 'SENT' | 'REPLIED' | 'OPTED_OUT' | 'FAILED';
  force?: boolean;
  cooldown_days?: number;
}

export interface UpdateCrmTouchpointStatusDto {
  status: 'SENT' | 'REPLIED' | 'OPTED_OUT' | 'FAILED';
  do_not_contact_reason?: string;
}

export interface CreateCrmCampaignDto {
  name: string;
  goal: string;
  description?: string;
  status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  segment_filter?: Record<string, any>;
  promo_code_id?: string | null;
  message_template: string;
  cooldown_days?: number;
}

export interface UpdateCrmCampaignDto {
  name?: string;
  goal?: string;
  description?: string | null;
  status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  segment_filter?: Record<string, any>;
  promo_code_id?: string | null;
  message_template?: string;
  cooldown_days?: number;
}

export interface UpdateCrmPlaybookTemplateDto {
  template?: string | null;
}
