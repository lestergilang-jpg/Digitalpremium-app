import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export type FlashSaleItemType = 'VARIANT' | 'BUNDLE'
export type FlashSaleDiscountType = 'FIXED_PRICE' | 'PERCENT' | 'FIXED_AMOUNT'
export type FlashSaleStatus = 'ACTIVE' | 'SCHEDULED' | 'ENDED' | 'INACTIVE'

export interface FlashSaleBundleSubItem {
  id: string
  product_variant_id: string
  quantity: number
  unit_price: number
  variant_name: string
  product_name: string
  stock: number
}

export interface FlashSaleItem {
  id: string
  flash_sale_id: string
  item_type: FlashSaleItemType
  product_variant_id?: string | null
  product_bundle_id?: string | null
  discount_type: FlashSaleDiscountType
  discount_value: number
  quota: number
  sold_count: number
  sort_order: number
  normal_price: number
  flash_price: number
  savings_amount: number
  savings_percent: number
  stock: number
  remaining_quota: number | null
  available_units: number
  is_available: boolean
  product_id?: string | null
  product_name: string
  product_slug: string
  variant_name: string
  duration: number
  description?: string | null
  bundle_items?: FlashSaleBundleSubItem[]
}

export interface FlashSaleCampaign {
  id: string
  title: string
  description?: string | null
  start_at: string
  end_at: string
  is_active: boolean
  allow_promo: boolean
  status: FlashSaleStatus
  total_sold: number
  items: FlashSaleItem[]
  created_at: string
  updated_at: string
}

export interface SaveFlashSaleItemPayload {
  item_type: FlashSaleItemType
  product_variant_id?: string | null
  product_bundle_id?: string | null
  discount_type: FlashSaleDiscountType
  discount_value: number
  quota?: number
  sort_order?: number
}

export interface SaveFlashSalePayload {
  title: string
  description?: string | null
  start_now?: boolean
  start_at?: string
  end_at?: string
  duration_hours?: number
  is_active?: boolean
  allow_promo?: boolean
  items: SaveFlashSaleItemPayload[]
}

export function FlashSaleServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  const getAll = async (): Promise<FlashSaleCampaign[]> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/flash-sale',
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal mengambil daftar flash sale')
    }
    return response.json()
  }

  const create = async (payload: SaveFlashSalePayload): Promise<FlashSaleCampaign> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/flash-sale',
      undefined,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(Array.isArray(errorData.message) ? errorData.message[0] : (errorData.message || 'Gagal membuat flash sale'))
    }
    return response.json()
  }

  const update = async (
    id: string,
    payload: Partial<SaveFlashSalePayload>,
  ): Promise<FlashSaleCampaign> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/flash-sale/${id}`,
      undefined,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(Array.isArray(errorData.message) ? errorData.message[0] : (errorData.message || 'Gagal memperbarui flash sale'))
    }
    return response.json()
  }

  const toggle = async (id: string, is_active: boolean) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/flash-sale/${id}/toggle`,
      undefined,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active }),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal mengubah status flash sale')
    }
    return response.json()
  }

  const remove = async (id: string) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/flash-sale/${id}`,
      undefined,
      { method: 'DELETE' },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menghapus flash sale')
    }
    return response.json()
  }

  return {
    getAll,
    create,
    update,
    toggle,
    remove,
  }
}
