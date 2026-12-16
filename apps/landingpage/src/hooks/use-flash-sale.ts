import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface PublicFlashSaleMeta {
  flash_sale_id: string
  flash_sale_item_id: string
  title: string
  end_at: string
  allow_promo: boolean
  normal_price: number
  flash_price: number
  savings_amount: number
  savings_percent: number
  quota: number
  sold_count: number
  remaining_quota: number | null
}

export interface ActiveFlashSaleBundleSubItem {
  id: string
  product_variant_id: string
  quantity: number
  unit_price: number
  variant_name: string
  duration: number
  product_id: string | null
  product_name: string
  product_slug: string
  stock: number
}

export interface ActiveFlashSaleItem {
  id: string
  flash_sale_id: string
  item_type: 'VARIANT' | 'BUNDLE'
  product_variant_id?: string | null
  product_bundle_id?: string | null
  normal_price: number
  flash_price: number
  bundle_normal_price?: number
  savings_amount: number
  savings_percent: number
  quota: number
  sold_count: number
  pending_count?: number
  stock: number
  remaining_quota: number | null
  available_units: number
  is_available: boolean
  product_id: string | null
  product_name: string
  product_slug: string
  variant_name: string
  duration: number
  description?: string | null
  bundle_items?: ActiveFlashSaleBundleSubItem[]
  campaign_title: string
  campaign_description?: string | null
  campaign_status?: 'ACTIVE' | 'SCHEDULED'
  start_at?: string
  end_at: string
  allow_promo: boolean
}

export interface ActiveFlashSaleResponse {
  active: boolean
  campaign: {
    id: string
    title: string
    description?: string | null
    status?: 'ACTIVE' | 'SCHEDULED'
    start_at: string
    end_at: string
    allow_promo: boolean
    updated_at: string
  } | null
  items: ActiveFlashSaleItem[]
}

export function useActiveFlashSale(tenantId: string | null) {
  return useQuery({
    queryKey: ['public-flash-sale-active', tenantId],
    queryFn: async () => {
      if (!tenantId) {
        return { active: false, campaign: null, items: [] } as ActiveFlashSaleResponse
      }
      const { data } = await api.get<ActiveFlashSaleResponse>('/public/flash-sale/active', {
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

export function formatFlashSaleCountdown(endAtIso: string, nowMs: number): string {
  const diff = Math.max(0, new Date(endAtIso).getTime() - nowMs)
  const totalSeconds = Math.floor(diff / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (days > 0) {
    return `${days}h ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  }
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}
