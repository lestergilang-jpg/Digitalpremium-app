import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface PublicBundleItem {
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

import type { PublicFlashSaleMeta } from '@/hooks/use-flash-sale'

export interface PublicBundle {
  id: string
  name: string
  slug: string
  description?: string | null
  is_active: boolean
  allow_promo: boolean
  badge_text?: string | null
  sort_order: number
  normal_price: number
  bundle_price: number
  savings_amount: number
  savings_percent: number
  stock: number
  items: PublicBundleItem[]
  flash_sale?: PublicFlashSaleMeta | null
}

export function useBundles(tenantId: string | null, productId?: string | null) {
  return useQuery({
    queryKey: ['public-bundles', tenantId, productId || 'all'],
    queryFn: async () => {
      const { data } = await api.get<PublicBundle[]>('/public/bundle', {
        params: {
          ...(productId ? { product_id: productId } : {}),
          _t: Date.now(),
        },
      })
      return data
    },
    enabled: !!tenantId,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}
