'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { useTenant } from '@/hooks/use-tenant'

export interface CartItem {
  id: string
  item_type: 'VARIANT' | 'BUNDLE'
  product_variant_id?: string
  product_bundle_id?: string
  product_id?: string
  product_name: string
  product_slug?: string
  variant_name: string
  quantity: number
  unit_price: number
  normal_price: number
  is_flash_sale?: boolean
  available_stock?: number
  in_stock?: boolean
  subtotal: number
}

interface CartContextValue {
  items: CartItem[]
  totalAmount: number
  totalItems: number
  isOpen: boolean
  isLoading: boolean
  setIsOpen: (open: boolean) => void
  refreshCart: () => Promise<void>
  addItem: (item: {
    item_type: 'VARIANT' | 'BUNDLE'
    product_variant_id?: string
    product_bundle_id?: string
    product_name: string
    variant_name: string
    unit_price: number
    normal_price?: number
    quantity?: number
  }) => Promise<void>
  updateQuantity: (itemId: string, quantity: number) => Promise<void>
  removeItem: (itemId: string) => Promise<void>
  clearLocalGuestCart: () => void
}

const CartContext = createContext<CartContextValue | null>(null)

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { tenantId } = useTenant()
  const { customer, token } = useCustomerAuth()
  const [items, setItems] = useState<CartItem[]>([])
  const [totalAmount, setTotalAmount] = useState(0)
  const [totalItems, setTotalItems] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const guestKey = `storefront_guest_cart_${tenantId || 'default'}`

  const readGuestCart = useCallback((): CartItem[] => {
    if (typeof window === 'undefined') return []
    try {
      const raw = localStorage.getItem(guestKey)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  }, [guestKey])

  const writeGuestCart = useCallback(
    (nextItems: CartItem[]) => {
      if (typeof window === 'undefined') return
      localStorage.setItem(guestKey, JSON.stringify(nextItems))
      setItems(nextItems)
      setTotalAmount(nextItems.reduce((sum, i) => sum + i.unit_price * i.quantity, 0))
      setTotalItems(nextItems.reduce((sum, i) => sum + i.quantity, 0))
    },
    [guestKey],
  )

  const refreshCart = useCallback(async () => {
    if (!token || !customer) {
      const guest = readGuestCart()
      setItems(guest)
      setTotalAmount(guest.reduce((sum, i) => sum + i.unit_price * i.quantity, 0))
      setTotalItems(guest.reduce((sum, i) => sum + i.quantity, 0))
      return
    }

    setIsLoading(true)
    try {
      // Auto-merge guest cart jika ada item yang ditambahkan sebelum login
      const guest = readGuestCart()
      if (guest.length > 0) {
        const mergePayload = guest.map((g) => ({
          item_type: g.item_type,
          product_variant_id: g.product_variant_id,
          product_bundle_id: g.product_bundle_id,
          quantity: g.quantity,
        }))
        const { data } = await api.post('/public/customer/cart/merge', { items: mergePayload })
        localStorage.removeItem(guestKey)
        setItems(data.items || [])
        setTotalAmount(Number(data.total_amount || 0))
        setTotalItems(Number(data.total_items || 0))
      } else {
        const { data } = await api.get('/public/customer/cart')
        setItems(data.items || [])
        setTotalAmount(Number(data.total_amount || 0))
        setTotalItems(Number(data.total_items || 0))
      }
    } catch {
      // ignore fetch error
    } finally {
      setIsLoading(false)
    }
  }, [token, customer, readGuestCart, guestKey])

  useEffect(() => {
    refreshCart()
  }, [refreshCart])

  const addItem: CartContextValue['addItem'] = async (input) => {
    const qty = Math.max(1, input.quantity || 1)
    if (token && customer) {
      const existing = items.find(
        (i) =>
          i.item_type === input.item_type &&
          (input.item_type === 'VARIANT'
            ? i.product_variant_id === input.product_variant_id
            : i.product_bundle_id === input.product_bundle_id),
      )
      const nextQty = Math.min(20, (existing?.quantity || 0) + qty)
      try {
        const { data } = await api.post('/public/customer/cart/items', {
          item_type: input.item_type,
          product_variant_id: input.product_variant_id,
          product_bundle_id: input.product_bundle_id,
          quantity: nextQty,
        })
        setItems(data.items || [])
        setTotalAmount(Number(data.total_amount || 0))
        setTotalItems(Number(data.total_items || 0))
        toast.success(`${input.product_name} ditambahkan ke keranjang`)
        setIsOpen(true)
      } catch (err: any) {
        toast.error(err.response?.data?.message || 'Gagal menambah ke keranjang')
      }
      return
    }

    const guest = readGuestCart()
    const idx = guest.findIndex(
      (i) =>
        i.item_type === input.item_type &&
        (input.item_type === 'VARIANT'
          ? i.product_variant_id === input.product_variant_id
          : i.product_bundle_id === input.product_bundle_id),
    )

    if (idx >= 0) {
      guest[idx].quantity = Math.min(20, guest[idx].quantity + qty)
      guest[idx].subtotal = guest[idx].unit_price * guest[idx].quantity
    } else {
      const id =
        input.item_type === 'VARIANT'
          ? `guest-v-${input.product_variant_id}`
          : `guest-b-${input.product_bundle_id}`
      guest.push({
        id,
        item_type: input.item_type,
        product_variant_id: input.product_variant_id,
        product_bundle_id: input.product_bundle_id,
        product_name: input.product_name,
        variant_name: input.variant_name,
        quantity: qty,
        unit_price: input.unit_price,
        normal_price: input.normal_price ?? input.unit_price,
        subtotal: input.unit_price * qty,
        in_stock: true,
      })
    }

    writeGuestCart(guest)
    toast.success(`${input.product_name} ditambahkan ke keranjang`)
    setIsOpen(true)
  }

  const updateQuantity = async (itemId: string, quantity: number) => {
    const cleanQty = Math.min(20, Math.max(1, quantity))
    if (token && customer) {
      const target = items.find((i) => i.id === itemId)
      if (!target) return
      try {
        const { data } = await api.post('/public/customer/cart/items', {
          item_type: target.item_type,
          product_variant_id: target.product_variant_id,
          product_bundle_id: target.product_bundle_id,
          quantity: cleanQty,
        })
        setItems(data.items || [])
        setTotalAmount(Number(data.total_amount || 0))
        setTotalItems(Number(data.total_items || 0))
      } catch (err: any) {
        toast.error(err.response?.data?.message || 'Gagal mengubah jumlah')
      }
      return
    }

    const next = readGuestCart().map((i) =>
      i.id === itemId ? { ...i, quantity: cleanQty, subtotal: i.unit_price * cleanQty } : i,
    )
    writeGuestCart(next)
  }

  const removeItem = async (itemId: string) => {
    if (token && customer) {
      try {
        const { data } = await api.delete(`/public/customer/cart/items/${itemId}`)
        setItems(data.items || [])
        setTotalAmount(Number(data.total_amount || 0))
        setTotalItems(Number(data.total_items || 0))
      } catch (err: any) {
        toast.error(err.response?.data?.message || 'Gagal menghapus item')
      }
      return
    }

    const next = readGuestCart().filter((i) => i.id !== itemId)
    writeGuestCart(next)
  }

  const clearLocalGuestCart = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(guestKey)
    }
  }

  return (
    <CartContext.Provider
      value={{
        items,
        totalAmount,
        totalItems,
        isOpen,
        isLoading,
        setIsOpen,
        refreshCart,
        addItem,
        updateQuantity,
        removeItem,
        clearLocalGuestCart,
      }}
    >
      {children}
    </CartContext.Provider>
  )
}

export function useCart() {
  const ctx = useContext(CartContext)
  if (!ctx) {
    throw new Error('useCart must be used inside CartProvider')
  }
  return ctx
}
