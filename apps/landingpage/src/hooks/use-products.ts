import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface ProductCategory {
  id: string
  name: string
  slug: string
  sort_order: number
  product_count?: number
}

import type { PublicFlashSaleMeta } from '@/hooks/use-flash-sale'

export interface ProductVariant {
  id: string
  name: string
  price: number
  duration: number
  duration_unit: string
  copy_template?: string
  description?: string
  strike_price?: number
  flash_sale?: PublicFlashSaleMeta | null
}

export interface Product {
  id: string
  name: string
  slug: string
  variants: ProductVariant[]
  categories?: ProductCategory[]
  total_sales?: number
  avg_rating?: number
  review_count?: number
}

export function useProducts(tenantId: string | null) {
  return useQuery({
    queryKey: ['products', tenantId],
    queryFn: async () => {
      if (!tenantId) return []
      const { data } = await api.get<Product[]>('/public/product', {
        params: { _t: Date.now() },
      })
      return data
    },
    enabled: !!tenantId,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
  })
}

export function useProductCategories(tenantId: string | null) {
  return useQuery({
    queryKey: ['product-categories', tenantId],
    queryFn: async () => {
      if (!tenantId) return []
      const { data } = await api.get<ProductCategory[]>('/public/product-categories', {
        params: { _t: Date.now() },
      })
      return data
    },
    enabled: !!tenantId,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
  })
}
