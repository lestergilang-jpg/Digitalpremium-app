import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export type CrmLoyaltyTier = 'ONE_TIME' | 'REPEAT' | 'LOYAL' | 'VIP'
export type CrmLifecycleStatus = 'ACTIVE' | 'WARM' | 'DORMANT' | 'LOST'
export type CrmChannelProfile = 'shopee_only' | 'landing_only' | 'migrated' | 'manual_only'
export type CrmPlaybookType =
  | 'expiring_soon'
  | 'points_expiring'
  | 'shopee_to_landing'
  | 'winback_loyal'
  | 'vip_churn_alert'
  | 'cross_sell'
  | 'abandoned_checkout'
  | 'plan_upsell'

export interface CrmStorefrontAccountSummary {
  id: string
  email: string
  full_name: string
  avatar_url: string | null
  whatsapp: string | null
  whatsapp_locked: boolean
  wallet_balance: number
  points_balance: number
  expiring_points: number
  nearest_expires_at: string | null
  reviews_count: number
  last_login_at: string | null
  created_at: string | null
  member_level_name?: string | null
  member_level_theme?: string | null
  member_level_discount_percent?: number
  is_downgrade_warning?: boolean
  days_until_downgrade?: number | null
}

export interface CrmPurchasedProduct {
  id: string
  name: string
  slug?: string | null
  orders: number
  last_at: string
}

export interface CrmCustomer {
  id: string
  wa_e164: string
  wa_raw_latest?: string | null
  display_name: string
  email?: string | null
  shopee_usernames: string[]
  loyalty_tier: CrmLoyaltyTier
  lifecycle_status: CrmLifecycleStatus
  channel_profile: CrmChannelProfile
  bought_shopee: boolean
  bought_landing: boolean
  bought_manual: boolean
  total_orders: number
  total_spent: number
  avg_order_value: number
  avg_repeat_days?: number | null
  days_since_last_order?: number | null
  is_vip_churn_risk: boolean
  first_order_at?: string | null
  last_order_at?: string | null
  last_product_id?: string | null
  last_product_name?: string | null
  last_variant_name?: string | null
  purchased_products: CrmPurchasedProduct[]
  has_pending_checkout: boolean
  last_pending_at?: string | null
  last_contacted_at?: string | null
  last_contact_channel?: string | null
  last_contact_actor?: string | null
  total_touchpoints: number
  total_converted: number
  total_converted_rev: number
  do_not_contact: boolean
  do_not_contact_reason?: string | null
  tags: string[]
  notes?: string | null
  next_expiring_user_id?: string | null
  next_expiring_at?: string | null
  next_expiring_product?: string | null
  next_expiring_variant?: string | null
  next_expiring_followup_sent_at?: string | null
  is_storefront_member?: boolean
  storefront_account?: CrmStorefrontAccountSummary | null
}

export interface CrmOverviewResponse {
  summary: {
    total_customers: number
    vip_customers: number
    loyal_customers: number
    repeat_customers: number
    one_time_customers: number
    vip_churn_risk_count: number
    pending_checkout_count: number
    shopee_only_count: number
    winback_loyal_count: number
    expiring_soon_count: number
    opted_out_count: number
    total_customer_ltv: number
    total_all_time_crm_rev: number
  }
  roi: {
    sent_30d: number
    replied_30d: number
    converted_30d: number
    conversion_rate_30d: number
    revenue_30d: number
    sent_7d: number
    converted_7d: number
    revenue_7d: number
  }
  segment_matrix: Array<{
    loyalty_tier: CrmLoyaltyTier
    lifecycle_status: CrmLifecycleStatus
    customers: number
    orders: number
    revenue: number
  }>
  channel_profiles: Array<{
    channel_profile: CrmChannelProfile
    customers: number
    orders: number
    revenue: number
    avg_orders_per_customer: number
  }>
  products: Array<{
    id: string
    name: string
    slug: string
    variants?: Array<{
      id: string
      name: string
    }>
  }>
}

export interface CrmCustomerDetailResponse {
  customer: CrmCustomer
  recent_transactions: Array<{
    transaction_id: string
    customer: string
    platform: string | null
    total_price: number
    created_at: string
    shop_name: string | null
    voucher_id: string | null
    voucher_status: string | null
    payment_status: string | null
    product_name: string | null
    variant_name: string | null
    account_user_id: string | null
    user_status: string | null
    user_expired_at: string | null
  }>
  active_subscriptions: Array<{
    user_id: string
    user_name: string
    status: string
    expired_at: string | null
    followup_sent_at: string | null
    followup_count: number
    account_email: string | null
    profile_name: string | null
    product_name: string | null
    variant_name: string | null
  }>
  touchpoints: Array<{
    id: string
    customer_id: string
    campaign_id: string | null
    campaign_name: string | null
    goal: string
    actor: string
    actor_name: string | null
    channel: string
    message_preview: string | null
    promo_code_used: string | null
    status: 'SENT' | 'REPLIED' | 'CONVERTED' | 'OPTED_OUT' | 'FAILED'
    converted_transaction_id: string | null
    converted_revenue: number
    converted_at: string | null
    created_at: string
  }>
}

export interface CrmQueueItem {
  customer_id: string
  account_user_id?: string | null
  wa_e164: string
  display_name: string
  email: string | null
  shopee_usernames: string[]
  loyalty_tier: CrmLoyaltyTier
  lifecycle_status: CrmLifecycleStatus
  channel_profile: CrmChannelProfile
  total_orders: number
  total_spent: number
  avg_repeat_days: number | null
  days_since_last_order: number | null
  is_vip_churn_risk: boolean
  has_pending_checkout: boolean
  last_order_at: string | null
  last_pending_at: string | null
  last_product_name: string | null
  last_variant_name: string | null
  last_contacted_at: string | null
  total_touchpoints: number
  sub_product_name?: string | null
  sub_variant_name?: string | null
  sub_account_email?: string | null
  sub_profile_name?: string | null
  sub_expired_at?: string | null
  sub_followup_sent_at?: string | null
  is_storefront_member?: boolean
  storefront_account?: CrmStorefrontAccountSummary | null
  expiring_points?: number
  points_expires_at?: string | null
  suggested_message: string
  wa_url: string
}

export interface CrmCampaign {
  id: string
  name: string
  goal: string
  description: string | null
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED'
  segment_filter: Record<string, any>
  promo_code_id: string | null
  promo_code?: {
    id: string
    code: string
    type: 'FIXED' | 'PERCENTAGE'
    value: number
  } | null
  message_template: string
  cooldown_days: number
  total_sent: number
  total_replied: number
  total_converted: number
  total_revenue: number
  conversion_rate: number
  created_by: string | null
  created_at: string
}

export interface CrmPromoOption {
  id: string
  code: string
  type: 'FIXED' | 'PERCENTAGE'
  value: number
  min_purchase: number
  current_usage: number
  max_usage: number
  end_date: string | null
}

export interface CrmPlaybookTemplateInfo {
  playbook: CrmPlaybookType
  goal: string
  default_template: string
  custom_template: string | null
  effective_template: string
  is_custom: boolean
}

export function CrmServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  return {
    getOverview: async (signal?: AbortSignal): Promise<CrmOverviewResponse> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/overview', undefined, { signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat overview CRM')
      return data
    },
    syncDirectory: async (): Promise<{ tenant_id: string; synced_customers: number; duration_ms: number }> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/sync', undefined, { method: 'POST' })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal menyinkronkan data customer CRM')
      return data
    },
    getPromoOptions: async (signal?: AbortSignal): Promise<CrmPromoOption[]> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/promo-options', undefined, { signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat opsi promo')
      return data
    },
    getPlaybookTemplates: async (signal?: AbortSignal): Promise<CrmPlaybookTemplateInfo[]> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/playbook-templates', undefined, { signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat template playbook')
      return data
    },
    updatePlaybookTemplate: async (
      playbook: CrmPlaybookType,
      template: string | null,
    ): Promise<CrmPlaybookTemplateInfo> => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/playbook-templates/${playbook}`,
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ template }),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal menyimpan template playbook')
      return data
    },
    listCustomers: async (
      params: {
        search?: string
        loyalty_tier?: string
        lifecycle_status?: string
        channel_profile?: string
        storefront_login?: string
        product_slug?: string
        product_variant_id?: string
        exclude_product_slug?: string
        expiring_days?: string
        is_vip_churn_risk?: string
        has_pending_checkout?: string
        do_not_contact?: string
        exclude_contacted_days?: number
        tag?: string
        sort_by?: string
        sort_dir?: string
        page?: number
        limit?: number
      },
      signal?: AbortSignal,
    ): Promise<{
      pagination: { page: number; limit: number; total: number; total_pages: number }
      items: CrmCustomer[]
    }> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/customers', { ...params, signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat daftar customer CRM')
      return data
    },
    exportCustomersCsv: async (params: Record<string, any>): Promise<{ format: string; count: number; csv: string }> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/customers/export', { ...params, format: 'csv' })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal mengekspor data customer')
      return data
    },
    getCustomerDetail: async (identifier: string, signal?: AbortSignal): Promise<CrmCustomerDetailResponse> => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/customers/${encodeURIComponent(identifier)}`,
        undefined,
        { signal },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat detail customer')
      return data
    },
    updateCustomer: async (
      customerId: string,
      payload: {
        display_name?: string
        tags?: string[]
        notes?: string | null
        do_not_contact?: boolean
        do_not_contact_reason?: string | null
      },
    ) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/customers/${customerId}`,
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memperbarui profil customer')
      return data
    },
    getPlaybookQueue: async (
      playbook: CrmPlaybookType,
      params: {
        campaign_id?: string
        storefront_login?: string
        product_slug?: string
        product_variant_id?: string
        exclude_product_slug?: string
        exclude_contacted_days?: number
        within_hours?: number
        include_expired_hours?: number
        page?: number
        limit?: number
      },
      signal?: AbortSignal,
    ): Promise<{
      playbook: CrmPlaybookType
      goal: string
      campaign: { id: string; name: string; promo_code: string | null } | null
      pagination: { page: number; limit: number; total: number; total_pages: number }
      items: CrmQueueItem[]
    }> => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/queues/${playbook}`,
        { ...params, signal },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat antrian playbook CRM')
      return data
    },
    createTouchpoint: async (payload: {
      customer_id?: string
      wa_e164?: string
      campaign_id?: string
      account_user_id?: string
      goal?: string
      actor?: string
      channel?: string
      message_preview?: string
      promo_code_used?: string
      status?: string
      force?: boolean
    }) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        '/crm/touchpoints',
        undefined,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal mencatat follow-up')
      return data
    },
    updateTouchpointStatus: async (
      touchpointId: string,
      payload: { status: 'SENT' | 'REPLIED' | 'OPTED_OUT' | 'FAILED'; do_not_contact_reason?: string },
    ) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/touchpoints/${touchpointId}/status`,
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memperbarui status touchpoint')
      return data
    },
    listCampaigns: async (signal?: AbortSignal): Promise<CrmCampaign[]> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/crm/campaigns', undefined, { signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat daftar campaign')
      return data
    },
    createCampaign: async (payload: {
      name: string
      goal: string
      description?: string
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED'
      promo_code_id?: string | null
      message_template: string
      cooldown_days?: number
    }) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        '/crm/campaigns',
        undefined,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal membuat campaign CRM')
      return data
    },
    updateCampaign: async (
      campaignId: string,
      payload: {
        name?: string
        goal?: string
        description?: string | null
        status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED'
        promo_code_id?: string | null
        message_template?: string
        cooldown_days?: number
      },
    ) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/crm/campaigns/${campaignId}`,
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memperbarui campaign CRM')
      return data
    },
  }
}
