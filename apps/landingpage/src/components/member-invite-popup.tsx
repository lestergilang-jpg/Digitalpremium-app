'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Coins, Crown, Gift, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import {
  DEFAULT_MEMBER_BENEFITS,
  DEFAULT_MEMBER_POPUP_CONFIG,
  isMemberInviteDismissed,
  isMemberInviteHiddenPath,
  markMemberInviteDismissed,
} from '@/lib/popup-gate'

export function MemberInvitePopup() {
  const pathname = usePathname()
  const { customer, isLoading: authLoading, authConfig, startGoogleLogin } = useCustomerAuth()

  const [mounted, setMounted] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [isRedirecting, setIsRedirecting] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const popupCfg = authConfig?.member_popup ?? DEFAULT_MEMBER_POPUP_CONFIG
  const benefits = authConfig?.member_benefits ?? DEFAULT_MEMBER_BENEFITS
  const googleEnabled = authConfig ? authConfig.google_enabled : false
  const isHiddenRoute = isMemberInviteHiddenPath(pathname)

  useEffect(() => {
    if (!mounted || isHiddenRoute || authLoading || customer || !googleEnabled || !popupCfg.enabled) {
      setIsOpen(false)
      return
    }

    if (isMemberInviteDismissed(popupCfg.cooldown_hours)) {
      setIsOpen(false)
      return
    }

    const timer = setTimeout(() => {
      setIsOpen(true)
    }, Math.max(0, popupCfg.delay_ms))

    return () => clearTimeout(timer)
  }, [mounted, isHiddenRoute, authLoading, customer, googleEnabled, popupCfg.enabled, popupCfg.cooldown_hours, popupCfg.delay_ms])

  const handleJoinMember = () => {
    setIsRedirecting(true)
    const currentReturnPath =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : pathname || '/'
    startGoogleLogin(currentReturnPath || '/')
  }

  const handleDeclineAsGuest = () => {
    setIsOpen(false)
    markMemberInviteDismissed(popupCfg.cooldown_hours)
  }

  if (!mounted || isHiddenRoute || customer || !googleEnabled || !popupCfg.enabled) {
    return null
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="member-invite-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={{ duration: 0.22 }}
            className="relative w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-3xl border border-border bg-background shadow-2xl"
          >
            {/* Accent Top Banner */}
            <div className="relative px-6 pt-5 pb-4 bg-gradient-to-br from-primary/15 via-amber-500/10 to-emerald-500/10 border-b border-border/70">
              <button
                type="button"
                onClick={handleDeclineAsGuest}
                aria-label="Tutup dan lanjut sebagai tamu"
                className="absolute top-4 right-4 size-8 rounded-full bg-background/80 hover:bg-muted border border-border flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="size-4" />
              </button>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/15 border border-primary/25 text-primary text-[11px] font-bold mb-2.5">
                <Sparkles className="size-3.5" />
                <span>Join member • Gratis</span>
              </div>

              <h2
                id="member-invite-title"
                className="text-xl sm:text-2xl font-black text-foreground leading-tight pr-8"
              >
                {popupCfg.title}
              </h2>
              {popupCfg.subtitle && (
                <p className="text-xs sm:text-sm text-muted-foreground mt-1.5">
                  {popupCfg.subtitle}
                </p>
              )}
            </div>

            {/* Compact Benefits List */}
            <div className="p-5 sm:p-6 space-y-4">
              <div className="space-y-2">
                {benefits.topup_bonus_enabled && (
                  <div className="px-3.5 py-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 flex items-center gap-3">
                    <div className="size-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Coins className="size-4" />
                    </div>
                    <p className="text-xs sm:text-sm font-bold text-foreground">
                      Bonus Top Up Pertama +{benefits.topup_bonus_percent}% Poin Lifetime
                    </p>
                  </div>
                )}

                <div className="px-3.5 py-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/5 flex items-center gap-3">
                  <div className="size-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Crown className="size-4" />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-foreground">
                    Diskon Member{' '}
                    {benefits.max_member_discount_percent > 0
                      ? `s/d ${benefits.max_member_discount_percent}% `
                      : ''}
                    Semua Produk
                  </p>
                </div>

                <div className="px-3.5 py-2.5 rounded-2xl border border-border bg-muted/30 flex items-center gap-3">
                  <div className="size-8 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                    {benefits.review_bonus_enabled ? (
                      <Gift className="size-4" />
                    ) : (
                      <ShieldCheck className="size-4" />
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-foreground">
                    {benefits.review_bonus_enabled
                      ? 'Bonus Poin Ulasan & Riwayat Voucher Aman'
                      : 'Riwayat Order Aman & Checkout Saldo 0 Detik'}
                  </p>
                </div>
              </div>

              {/* Actions */}
              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  onClick={handleJoinMember}
                  disabled={isRedirecting}
                  className="w-full py-3.5 px-5 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-sm shadow-lg shadow-primary/25 transition-all active:scale-[0.99] flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                >
                  {isRedirecting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <span className="size-5 rounded-full bg-white flex items-center justify-center shrink-0">
                      <svg className="size-3.5" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                    </span>
                  )}
                  <span>{isRedirecting ? 'Mengarahkan ke Google...' : popupCfg.cta_label}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDeclineAsGuest}
                  className="w-full py-3 px-4 rounded-2xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold transition-colors cursor-pointer"
                >
                  {popupCfg.dismiss_label}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
