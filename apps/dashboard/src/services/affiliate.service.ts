import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export interface AffiliateConfig {
  enabled: boolean
  first_order_percent: number
  repeat_order_percent: number
  max_commission_points: number
  min_order_amount: number
  point_duration_days: number | null
  referee_bonus_points: number
  referee_bonus_duration_days: number | null
  allow_custom_code_once: boolean
}

export interface AffiliateLeaderboardItem {
  customer_id: string
  full_name: string
  email: string
  referral_code: string
  total_referred: number
  credited_orders: number
  revenue_driven: number
  points_earned: number
}

export interface AffiliateCommissionItem {
  id: string
  order_id: string
  order_amount: number
  commission_percent: number
  commission_points: number
  status: string
  rejection_reason: string | null
  referrer_name: string
  referrer_email: string
  referrer_code: string
  referee_email: string
  created_at: string
}

export interface AffiliateAdminOverviewResponse {
  config: AffiliateConfig
  stats: {
    total_credited_orders: number
    total_rejected_orders: number
    total_revenue_driven: number
    total_points_issued: number
    total_referred_customers: number
  }
  leaderboard: AffiliateLeaderboardItem[]
  commissions: {
    items: AffiliateCommissionItem[]
    total: number
    page: number
    limit: number
  }
}

export function affiliateServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  return {
    getOverview: async (
      params?: { search?: string, status?: string, page?: number, limit?: number },
      signal?: AbortSignal,
    ): Promise<AffiliateAdminOverviewResponse> => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        '/affiliate/overview',
        params,
        { signal },
      )
      const data = await parseApiResponse(res)
      if (!res.ok)
        throw new Error(data.message || 'Gagal memuat data affiliate')
      return data
    },

    updateConfig: async (payload: AffiliateConfig): Promise<AffiliateConfig> => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        '/affiliate/config',
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok)
        throw new Error(data.message || 'Gagal menyimpan pengaturan affiliate')
      return data
    },
  }
}
