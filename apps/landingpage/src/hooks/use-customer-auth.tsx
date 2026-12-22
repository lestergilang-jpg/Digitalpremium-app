'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, CUSTOMER_TOKEN_STORAGE_KEY } from '@/lib/api'
import type { EvaluatedCustomerLevel } from '@/lib/member-level'
import type { AuthConfigWithMemberPopup } from '@/lib/popup-gate'
import { useTenant } from '@/hooks/use-tenant'

export interface CustomerProfile {
  id: string
  email: string
  full_name: string
  avatar_url?: string | null
  whatsapp?: string | null
  whatsapp_locked?: boolean
  synced_via_email?: boolean
  wallet_balance: number
  points_balance?: number
  expiring_soon_points?: number
  nearest_points_expires_at?: string | null
  max_points_discount_percent?: number
  min_order_for_points?: number
  member_level?: EvaluatedCustomerLevel | null
  status: string
  paid_orders_count?: number
  pending_reviews_count?: number
  synced_orders_count?: number
}

type GoogleAuthConfig = AuthConfigWithMemberPopup

interface CustomerAuthContextValue {
  customer: CustomerProfile | null
  token: string | null
  isLoading: boolean
  authConfig: GoogleAuthConfig | null
  refreshProfile: () => Promise<CustomerProfile | null>
  startGoogleLogin: (returnPath?: string) => void
  loginWithGoogleIdToken: (credential: string) => Promise<CustomerProfile>
  exchangeOAuthCode: (code: string) => Promise<CustomerProfile>
  updateProfile: (payload: { full_name?: string; whatsapp?: string }) => Promise<CustomerProfile>
  logout: () => void
}

const CustomerAuthContext = createContext<CustomerAuthContextValue | null>(null)
const CUSTOMER_PROFILE_CACHE_KEY = 'customer_profile_cache'

function readCachedProfile(): CustomerProfile | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(CUSTOMER_PROFILE_CACHE_KEY)
    return raw ? (JSON.parse(raw) as CustomerProfile) : null
  } catch {
    return null
  }
}

function writeCachedProfile(profile: CustomerProfile | null) {
  if (typeof window === 'undefined') return
  try {
    if (profile) {
      localStorage.setItem(CUSTOMER_PROFILE_CACHE_KEY, JSON.stringify(profile))
    } else {
      localStorage.removeItem(CUSTOMER_PROFILE_CACHE_KEY)
    }
  } catch {
    // ignore storage quota errors
  }
}

export function CustomerAuthProvider({ children }: { children: React.ReactNode }) {
  const { tenantId } = useTenant()
  const [customer, setCustomer] = useState<CustomerProfile | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [authConfig, setAuthConfig] = useState<GoogleAuthConfig | null>(null)

  const refreshProfile = useCallback(async (): Promise<CustomerProfile | null> => {
    if (typeof window === 'undefined') return null
    const storedToken = localStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY)
    if (!storedToken) {
      writeCachedProfile(null)
      setToken(null)
      setCustomer(null)
      return null
    }
    try {
      const { data } = await api.get<CustomerProfile>('/public/customer/me')
      writeCachedProfile(data)
      setToken(storedToken)
      setCustomer(data)
      return data
    } catch (err: any) {
      const status = err?.response?.status
      // Hanya hapus sesi jika server secara eksplisit menyatakan token tidak valid / expired (401).
      // Error jaringan, timeout DB, 5xx, atau 429 rate-limit TIDAK boleh me-logout pengguna.
      if (status === 401) {
        localStorage.removeItem(CUSTOMER_TOKEN_STORAGE_KEY)
        writeCachedProfile(null)
        setToken(null)
        setCustomer(null)
        return null
      }
      setToken(storedToken)
      const cached = readCachedProfile()
      if (cached) {
        setCustomer((prev) => prev || cached)
      }
      return cached
    }
  }, [])

  useEffect(() => {
    let active = true
    if (typeof window !== 'undefined') {
      const storedToken = localStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY)
      const cachedProfile = readCachedProfile()
      if (storedToken && cachedProfile) {
        setToken(storedToken)
        setCustomer(cachedProfile)
      }
    }
    ;(async () => {
      try {
        const cfgRes = await api.get<GoogleAuthConfig>('/public/customer/auth/config', {
          params: tenantId ? { tenant: tenantId, _t: Date.now() } : { _t: Date.now() },
          headers: tenantId ? { 'x-tenant-id': tenantId } : undefined,
        })
        if (active) setAuthConfig(cfgRes.data)
      } catch {
        // ignore config errors
      }
      await refreshProfile()
      if (active) setIsLoading(false)
    })()
    return () => {
      active = false
    }
  }, [tenantId, refreshProfile])

  const startGoogleLogin = useCallback(
    (returnPath?: string) => {
      if (typeof window === 'undefined') return
      if (returnPath) {
        sessionStorage.setItem('customer_auth_return_to', returnPath)
      }
      const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '')
      const resolvedTenant = tenantId || localStorage.getItem('last_tenant') || ''
      const params = new URLSearchParams({
        origin: window.location.origin,
        ...(resolvedTenant ? { tenant: resolvedTenant } : {}),
      })
      window.location.href = `${apiBase}/public/customer/auth/google?${params.toString()}`
    },
    [tenantId],
  )

  const loginWithGoogleIdToken = useCallback(async (credential: string): Promise<CustomerProfile> => {
    const { data } = await api.post<{ access_token: string; customer: CustomerProfile }>(
      '/public/customer/auth/google/token',
      { credential },
    )
    localStorage.setItem(CUSTOMER_TOKEN_STORAGE_KEY, data.access_token)
    writeCachedProfile(data.customer)
    setToken(data.access_token)
    setCustomer(data.customer)
    return data.customer
  }, [])

  const exchangeOAuthCode = useCallback(async (code: string): Promise<CustomerProfile> => {
    const { data } = await api.post<{ access_token: string; customer: CustomerProfile }>(
      '/public/customer/auth/exchange',
      { code },
    )
    localStorage.setItem(CUSTOMER_TOKEN_STORAGE_KEY, data.access_token)
    writeCachedProfile(data.customer)
    setToken(data.access_token)
    setCustomer(data.customer)
    return data.customer
  }, [])

  const updateProfile = useCallback(async (payload: { full_name?: string; whatsapp?: string }) => {
    const { data } = await api.patch<CustomerProfile>('/public/customer/me', payload)
    setCustomer((prev) => {
      const next = prev ? { ...prev, ...data } : data
      writeCachedProfile(next)
      return next
    })
    return data
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem(CUSTOMER_TOKEN_STORAGE_KEY)
    writeCachedProfile(null)
    setToken(null)
    setCustomer(null)
  }, [])

  const value = useMemo<CustomerAuthContextValue>(
    () => ({
      customer,
      token,
      isLoading,
      authConfig,
      refreshProfile,
      startGoogleLogin,
      loginWithGoogleIdToken,
      exchangeOAuthCode,
      updateProfile,
      logout,
    }),
    [
      customer,
      token,
      isLoading,
      authConfig,
      refreshProfile,
      startGoogleLogin,
      loginWithGoogleIdToken,
      exchangeOAuthCode,
      updateProfile,
      logout,
    ],
  )

  return (
    <CustomerAuthContext.Provider value={value}>
      {children}
    </CustomerAuthContext.Provider>
  )
}

export function useCustomerAuth() {
  const ctx = useContext(CustomerAuthContext)
  if (!ctx) {
    throw new Error('useCustomerAuth must be used inside CustomerAuthProvider')
  }
  return ctx
}
