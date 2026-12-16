import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface RecentPurchaseNotificationItem {
  id: string
  display_name: string
  source: string
  item_type: 'VARIANT' | 'BUNDLE' | 'MARKETPLACE'
  product_name: string
  variant_name: string
  product_slug: string | null
  variant_id: string | null
  bundle_slug: string | null
  is_flash_sale: boolean
  remaining_stock: number | null
  purchased_at: string
}

export interface RecentPurchasesResponse {
  enabled: boolean
  interval_sec: number
  items: RecentPurchaseNotificationItem[]
}

export function useRecentPurchases(tenantId: string | null) {
  return useQuery({
    queryKey: ['public-recent-purchases', tenantId],
    queryFn: async () => {
      if (!tenantId) {
        return { enabled: false, interval_sec: 15, items: [] } as RecentPurchasesResponse
      }
      const { data } = await api.get<RecentPurchasesResponse>('/public/recent-purchases', {
        params: { _t: Date.now() },
      })
      return data
    },
    enabled: !!tenantId,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60000,
  })
}

export function formatRelativePurchaseTime(isoDate: string, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(isoDate).getTime()) / 1000))
  if (Number.isNaN(diffSec) || diffSec < 60) {
    return 'Baru saja'
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return `${diffMin} menit yang lalu`
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return `${diffHours} jam yang lalu`
  }
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays <= 7) {
    return `${diffDays} hari yang lalu`
  }
  return 'Baru-baru ini'
}
