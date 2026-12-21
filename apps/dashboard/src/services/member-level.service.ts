import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export type MemberLevelBadgeTheme = 'white' | 'slate' | 'amber' | 'emerald' | 'violet' | 'blue'

export interface MemberLevelDefinition {
  id: string
  code: string
  name: string
  description: string | null
  min_orders: number
  max_orders: number | null
  discount_percent: number
  max_discount_amount: number | null
  review_bonus_percent: number
  allow_stack_promo: boolean
  allow_stack_flash_sale: boolean
  badge_theme: MemberLevelBadgeTheme
  custom_benefits: string[]
  sort_order: number
  is_active: boolean
  member_count?: number
}

export interface MemberLevelRulesConfig {
  enabled: boolean
  count_basis: 'VOUCHER' | 'ORDER'
  min_paid_amount_to_count: number
  inactivity_downgrade_enabled: boolean
  inactivity_downgrade_days: number
  inactivity_warning_days: number
  inactivity_recovery_mode: 'INSTANT_REACTIVATE' | 'STRICT_STEP'
}

export interface EvaluatedCustomerLevel {
  enabled: boolean
  current_level: MemberLevelDefinition | null
  earned_level: MemberLevelDefinition | null
  next_level: MemberLevelDefinition | null
  paid_orders_count: number
  effective_orders_count: number
  orders_to_next_level: number
  progress_percent: number
  is_manual_override: boolean
  is_downgraded: boolean
  downgrade_steps: number
  days_since_last_order: number | null
  days_until_downgrade: number | null
  is_downgrade_warning: boolean
  downgrade_deadline_at: string | null
  inactivity_downgrade_enabled: boolean
  inactivity_downgrade_days: number
  inactivity_recovery_mode: 'INSTANT_REACTIVATE' | 'STRICT_STEP'
}

export interface MemberLevelOverviewResponse {
  rules: MemberLevelRulesConfig
  levels: MemberLevelDefinition[]
  stats: {
    total_google_members: number
    total_member_discount_given: number
    discounted_voucher_count: number
    warning_downgrade_count: number
    downgraded_count: number
  }
}

export interface GoogleMemberLevelRow {
  id: string
  email: string
  full_name: string
  avatar_url: string | null
  whatsapp: string | null
  wallet_balance: number
  total_spent: number
  last_paid_at: string | null
  last_login_at: string | null
  manual_member_level_id: string | null
  manual_level_exempt_downgrade: boolean
  level_status: EvaluatedCustomerLevel
}

export function MemberLevelServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  return {
    getOverview: async (signal?: AbortSignal): Promise<MemberLevelOverviewResponse> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/member-levels', undefined, { signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat data level nasabah')
      return data
    },
    createLevel: async (payload: Partial<MemberLevelDefinition>): Promise<MemberLevelDefinition> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/member-levels', undefined, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal membuat level nasabah')
      return data
    },
    updateLevel: async (id: string, payload: Partial<MemberLevelDefinition>): Promise<MemberLevelDefinition> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, `/member-levels/${id}`, undefined, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memperbarui level nasabah')
      return data
    },
    deleteLevel: async (id: string): Promise<{ deleted: boolean }> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, `/member-levels/${id}`, undefined, {
        method: 'DELETE',
      })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal menghapus level nasabah')
      return data
    },
    updateRules: async (payload: Partial<MemberLevelRulesConfig>): Promise<MemberLevelRulesConfig> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/member-levels/settings/rules', undefined, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal menyimpan aturan level nasabah')
      return data
    },
    listMembers: async (
      params: { search?: string; level_id?: string; page?: number; limit?: number },
      signal?: AbortSignal,
    ): Promise<{
      pagination: { page: number; limit: number; total: number; total_pages: number }
      items: GoogleMemberLevelRow[]
    }> => {
      const res = await generateApiFetch(apiUrl, accessToken, tenantId, '/member-levels/members', { ...params, signal })
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat daftar member Google')
      return data
    },
    overrideMemberLevel: async (
      customerId: string,
      payload: {
        manual_member_level_id?: string | null
        manual_level_exempt_downgrade?: boolean
        reset_penalty?: boolean
      },
    ) => {
      const res = await generateApiFetch(
        apiUrl,
        accessToken,
        tenantId,
        `/member-levels/members/${customerId}/override`,
        undefined,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal mengubah override level customer')
      return data
    },
  }
}
