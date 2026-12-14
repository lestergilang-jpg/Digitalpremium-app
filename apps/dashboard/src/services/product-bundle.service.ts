import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export interface ProductBundleItem {
  id?: string
  product_variant_id: string
  quantity: number
  sort_order?: number
  unit_price?: number
  variant_name?: string
  duration?: number
  product_id?: string | null
  product_name?: string
  product_slug?: string
  stock?: number
}

export interface ProductBundle {
  id: string
  name: string
  slug: string
  description?: string | null
  bundle_price: number
  normal_price: number
  savings_amount: number
  savings_percent: number
  is_active: boolean
  allow_promo: boolean
  badge_text?: string | null
  sort_order: number
  stock: number
  order_count: number
  start_date?: string | null
  end_date?: string | null
  items: ProductBundleItem[]
}

export interface SaveProductBundlePayload {
  name: string
  description?: string | null
  bundle_price: number
  is_active?: boolean
  allow_promo?: boolean
  badge_text?: string | null
  items: Array<{
    product_variant_id: string
    quantity: number
  }>
}

export function ProductBundleServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  const getAll = async (): Promise<{ items: ProductBundle[]; total: number }> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-bundle',
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal mengambil daftar paket bundle')
    }
    return response.json()
  }

  const create = async (payload: SaveProductBundlePayload) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-bundle',
      undefined,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal membuat paket bundle')
    }
    return response.json()
  }

  const update = async (id: string, payload: Partial<SaveProductBundlePayload>) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/product-bundle/${id}`,
      undefined,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal memperbarui paket bundle')
    }
    return response.json()
  }

  const remove = async (id: string) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/product-bundle/${id}`,
      undefined,
      {
        method: 'DELETE',
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menghapus paket bundle')
    }
    return response.json()
  }

  const reorder = async (orderedIds: string[]) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-bundle/reorder',
      undefined,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ordered_ids: orderedIds }),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menyimpan urutan bundle')
    }
    return response.json()
  }

  return { getAll, create, update, remove, reorder }
}
