import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export interface ProductCategory {
  id: string
  name: string
  slug: string
  sort_order: number
  products?: Array<{
    id: string
    name: string
    slug: string
  }>
  product_count?: number
}

export function ProductCategoryServiceGenerator(
  apiUrl: string,
  accessToken: string,
  tenantId: string,
) {
  const getAll = async (): Promise<{ items: ProductCategory[]; total: number }> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-category',
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal mengambil daftar kategori')
    }
    return response.json()
  }

  const create = async (payload: { name: string; sort_order?: number }) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-category',
      undefined,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal membuat kategori')
    }
    return response.json()
  }

  const update = async (
    id: string,
    payload: { name?: string; sort_order?: number },
  ) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/product-category/${id}`,
      undefined,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal mengubah kategori')
    }
    return response.json()
  }

  const remove = async (id: string) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/product-category/${id}`,
      undefined,
      {
        method: 'DELETE',
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menghapus kategori')
    }
    return response.json()
  }

  const assignProducts = async (id: string, productIds: string[]) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      `/product-category/${id}/products`,
      undefined,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_ids: productIds }),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menyimpan penugasan produk')
    }
    return response.json()
  }

  const reorder = async (orderedIds: string[]) => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/product-category/reorder',
      undefined,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ordered_ids: orderedIds }),
      },
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      throw new Error(errorData.message || 'Gagal menyimpan urutan kategori')
    }
    return response.json()
  }

  return { getAll, create, update, remove, assignProducts, reorder }
}
