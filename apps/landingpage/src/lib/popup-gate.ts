export interface MemberPopupConfig {
  enabled: boolean
  delay_ms: number
  cooldown_hours: number
  title: string
  subtitle: string
  cta_label: string
  dismiss_label: string
}

export interface MemberBenefitsSummary {
  topup_bonus_enabled: boolean
  topup_bonus_percent: number
  topup_max_bonus_points: number | null
  max_member_discount_percent: number
  review_bonus_enabled: boolean
  first_review_bonus: number
}

export interface AuthConfigWithMemberPopup {
  google_enabled: boolean
  google_client_id: string | null
  oauth_redirect_enabled: boolean
  member_popup?: MemberPopupConfig
  member_benefits?: MemberBenefitsSummary
}

export const MEMBER_INVITE_DISMISSED_SESSION_KEY = 'storefront_member_invite_dismissed_v1'
export const MEMBER_INVITE_DISMISSED_UNTIL_KEY = 'storefront_member_invite_dismissed_until_v1'
export const MEMBER_INVITE_RESOLVED_EVENT = 'storefront:member-invite-resolved'

export const MEMBER_INVITE_HIDDEN_PREFIXES = ['/success', '/redeem', '/l/', '/auth/', '/account']

export const DEFAULT_MEMBER_POPUP_CONFIG: MemberPopupConfig = {
  enabled: true,
  delay_ms: 500,
  cooldown_hours: 0,
  title: 'Masuk Member, Checkout Lebih Murah!',
  subtitle: 'Cukup 1 klik pakai Google untuk buka semua diskon:',
  cta_label: 'Masuk Google & Dapat Diskon',
  dismiss_label: 'Gamau diskon, saya mau order sebagai tamu aja',
}

export const DEFAULT_MEMBER_BENEFITS: MemberBenefitsSummary = {
  topup_bonus_enabled: true,
  topup_bonus_percent: 20,
  topup_max_bonus_points: 50000,
  max_member_discount_percent: 2,
  review_bonus_enabled: true,
  first_review_bonus: 500,
}

export function isMemberInviteHiddenPath(pathname?: string | null): boolean {
  if (!pathname) return false
  return MEMBER_INVITE_HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export function isMemberInviteDismissed(cooldownHours = 0): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (sessionStorage.getItem(MEMBER_INVITE_DISMISSED_SESSION_KEY) === '1') {
      return true
    }
    if (cooldownHours > 0) {
      const until = Number(localStorage.getItem(MEMBER_INVITE_DISMISSED_UNTIL_KEY) || 0)
      if (Number.isFinite(until) && until > Date.now()) {
        return true
      }
    }
  } catch {
    return false
  }
  return false
}

export function markMemberInviteDismissed(cooldownHours = 0): void {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(MEMBER_INVITE_DISMISSED_SESSION_KEY, '1')
    if (cooldownHours > 0) {
      localStorage.setItem(
        MEMBER_INVITE_DISMISSED_UNTIL_KEY,
        String(Date.now() + cooldownHours * 60 * 60 * 1000),
      )
    } else {
      localStorage.removeItem(MEMBER_INVITE_DISMISSED_UNTIL_KEY)
    }
    window.dispatchEvent(new CustomEvent(MEMBER_INVITE_RESOLVED_EVENT))
  } catch {
    // ignore storage errors
  }
}

export function shouldWaitForMemberInviteGate(params: {
  authLoading: boolean
  customer: unknown | null
  authConfig: AuthConfigWithMemberPopup | null
  pathname?: string | null
}): boolean {
  const { authLoading, customer, authConfig, pathname } = params
  if (isMemberInviteHiddenPath(pathname)) return false
  if (authLoading) return true
  if (customer) return false
  if (authConfig && !authConfig.google_enabled) return false
  const popupCfg = authConfig?.member_popup ?? DEFAULT_MEMBER_POPUP_CONFIG
  if (!popupCfg.enabled) return false
  if (isMemberInviteDismissed(popupCfg.cooldown_hours)) return false
  return true
}
