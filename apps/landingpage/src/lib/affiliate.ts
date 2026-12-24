'use client'

import { toast } from 'sonner'
import { api, CUSTOMER_TOKEN_STORAGE_KEY } from './api'
import { getTrafficVisitorId } from './traffic-tracker'

const REFERRAL_STORAGE_KEY = 'dp_affiliate_ref_v1'
const REFERRAL_TTL_MS = 14 * 24 * 60 * 60 * 1000
const BOUND_FLAG_PREFIX = 'dp_affiliate_bound_'

interface StoredReferral {
  code: string
  capturedAt: number
}

const VALID_REF_CODE_REGEX = /^[A-Za-z0-9_-]{4,16}$/

export function getStoredReferralCode(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(REFERRAL_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredReferral
    if (!parsed?.code || Date.now() - Number(parsed.capturedAt || 0) > REFERRAL_TTL_MS) {
      localStorage.removeItem(REFERRAL_STORAGE_KEY)
      return null
    }
    return parsed.code
  } catch {
    return null
  }
}

export function captureReferralFromUrl(searchString?: string): string | null {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(searchString ?? window.location.search)
  const rawCode = (params.get('ref') || '').trim().toUpperCase()
  if (!rawCode || !VALID_REF_CODE_REGEX.test(rawCode)) {
    return getStoredReferralCode()
  }

  const prev = getStoredReferralCode()
  if (prev === rawCode) return rawCode

  try {
    localStorage.setItem(
      REFERRAL_STORAGE_KEY,
      JSON.stringify({ code: rawCode, capturedAt: Date.now() } satisfies StoredReferral),
    )
  } catch {
    // ignore storage errors
  }

  api
    .get<{
      valid: boolean
      referrer_display_name?: string
      referee_bonus_points?: number
    }>(`/public/customer/affiliate/info/${encodeURIComponent(rawCode)}`)
    .then(({ data }) => {
      if (data?.valid) {
        const hasToken = Boolean(localStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY))
        if (!hasToken && Number(data.referee_bonus_points || 0) > 0) {
          toast.success(
            `Undangan dari ${data.referrer_display_name || 'Member'} aktif! Login Google untuk klaim +${Number(data.referee_bonus_points).toLocaleString('id-ID')} Poin.`,
          )
        }
      }
    })
    .catch(() => {})

  return rawCode
}

export async function bindStoredReferralIfAuthenticated(
  customerId?: string | null,
  onBound?: () => void,
): Promise<void> {
  if (typeof window === 'undefined' || !customerId) return
  const code = getStoredReferralCode()
  if (!code) return

  const boundKey = `${BOUND_FLAG_PREFIX}${customerId}_${code}`
  try {
    if (sessionStorage.getItem(boundKey)) return
    sessionStorage.setItem(boundKey, '1')
  } catch {
    // ignore
  }

  try {
    const { data } = await api.post<{
      bound: boolean
      welcome_bonus_points?: number
    }>('/public/customer/affiliate/bind', {
      referral_code: code,
      visitor_id: getTrafficVisitorId(),
    })
    if (data?.bound) {
      if (Number(data.welcome_bonus_points || 0) > 0) {
        toast.success(
          `🎉 Bonus sambutan referral +${Number(data.welcome_bonus_points).toLocaleString('id-ID')} Poin Belanja masuk ke akunmu!`,
        )
      }
      onBound?.()
    }
  } catch {
    // silent non-fatal
  }
}
