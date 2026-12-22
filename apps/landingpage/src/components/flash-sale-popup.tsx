'use client'

import { useState, useEffect, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Zap,
  X,
  ChevronLeft,
  ChevronRight,
  Clock,
  ShoppingBag,
  Layers,
  Sparkles,
} from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useTenant } from '@/hooks/use-tenant'
import {
  useActiveFlashSale,
  formatFlashSaleCountdown,
  type ActiveFlashSaleItem,
  type PublicFlashSaleMeta,
} from '@/hooks/use-flash-sale'
import type { Product, ProductVariant } from '@/hooks/use-products'
import type { PublicBundle } from '@/hooks/use-bundles'
import { formatCurrency, formatDuration } from '@/lib/format'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { MEMBER_INVITE_RESOLVED_EVENT, shouldWaitForMemberInviteGate } from '@/lib/popup-gate'
import { CheckoutModal } from './checkout-modal'
import { BundleCheckoutModal } from './bundle-checkout-modal'

const HIDDEN_PATH_PREFIXES = ['/success', '/redeem', '/l/']

function buildFlashSaleMeta(item: ActiveFlashSaleItem): PublicFlashSaleMeta {
  return {
    flash_sale_id: item.flash_sale_id,
    flash_sale_item_id: item.id,
    title: item.campaign_title,
    end_at: item.end_at,
    allow_promo: item.allow_promo,
    normal_price: item.normal_price,
    flash_price: item.flash_price,
    savings_amount: item.savings_amount,
    savings_percent: item.savings_percent,
    quota: item.quota,
    sold_count: item.sold_count,
    remaining_quota: item.remaining_quota,
  }
}

export function FlashSalePopup() {
  const { tenantId } = useTenant()
  const pathname = usePathname()
  const { data } = useActiveFlashSale(tenantId)
  const { customer, isLoading: authLoading, authConfig } = useCustomerAuth()

  const [mounted, setMounted] = useState(false)
  const [memberGateTick, setMemberGateTick] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [isDismissed, setIsDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const [isHovered, setIsHovered] = useState(false)
  const [touchStartX, setTouchStartX] = useState<number | null>(null)

  const [checkoutProduct, setCheckoutProduct] = useState<Product | null>(null)
  const [checkoutVariant, setCheckoutVariant] = useState<ProductVariant | null>(null)
  const [checkoutBundle, setCheckoutBundle] = useState<PublicBundle | null>(null)

  useEffect(() => {
    setMounted(true)
    const handleResolved = () => {
      setMemberGateTick((prev) => prev + 1)
    }
    window.addEventListener(MEMBER_INVITE_RESOLVED_EVENT, handleResolved)
    return () => {
      window.removeEventListener(MEMBER_INVITE_RESOLVED_EVENT, handleResolved)
    }
  }, [])

  const isHiddenRoute = Boolean(
    pathname && HIDDEN_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)),
  )

  const campaign = data?.active ? data.campaign : null
  const items = useMemo(() => data?.items || [], [data?.items])
  const visibleItems = useMemo(
    () => items.filter((it) => new Date(it.end_at).getTime() > nowMs),
    [items, nowMs],
  )

  const campaignKeyPart = useMemo(
    () =>
      items
        .map((it) => it.flash_sale_id)
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .join('_'),
    [items],
  )
  const dismissKey = campaign
    ? `flashsale_dismissed_${campaignKeyPart || campaign.id}_${campaign.updated_at}`
    : null

  useEffect(() => {
    if (!mounted || !campaign || items.length === 0 || isHiddenRoute) {
      setIsOpen(false)
      return
    }

    const hasUnexpiredItem = items.some((it) => new Date(it.end_at).getTime() > Date.now())
    if (!hasUnexpiredItem) {
      setIsOpen(false)
      return
    }

    const waitForMemberGate = shouldWaitForMemberInviteGate({
      authLoading,
      customer,
      authConfig,
      pathname,
    })
    if (waitForMemberGate) {
      setIsOpen(false)
      return
    }

    const alreadyDismissed = dismissKey ? sessionStorage.getItem(dismissKey) === '1' : false
    setIsDismissed(alreadyDismissed)

    if (!alreadyDismissed) {
      const timer = setTimeout(() => {
        setIsOpen(true)
      }, 400)
      return () => clearTimeout(timer)
    }
  }, [mounted, campaign, items.length, dismissKey, isHiddenRoute, authLoading, customer, authConfig, pathname, memberGateTick])

  useEffect(() => {
    if (!campaign) return
    setNowMs(Date.now())
    const interval = setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => clearInterval(interval)
  }, [campaign])

  useEffect(() => {
    if (visibleItems.length <= 1 || !isOpen || isHovered || checkoutVariant || checkoutBundle) {
      return
    }
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % visibleItems.length)
    }, 6000)
    return () => clearInterval(timer)
  }, [visibleItems.length, isOpen, isHovered, checkoutVariant, checkoutBundle])

  useEffect(() => {
    if (activeIndex >= visibleItems.length && visibleItems.length > 0) {
      setActiveIndex(0)
    }
  }, [activeIndex, visibleItems.length])

  if (!mounted || isHiddenRoute || !campaign || visibleItems.length === 0) {
    return null
  }

  const currentItem = visibleItems[activeIndex] || visibleItems[0]
  const headerTitle = currentItem.campaign_title || campaign.title
  const headerDescription = currentItem.campaign_description ?? null
  const itemStartMs = currentItem.start_at ? new Date(currentItem.start_at).getTime() : 0
  const isScheduled = itemStartMs > nowMs
  const isReservedOut =
    !isScheduled &&
    !currentItem.is_available &&
    Number(currentItem.pending_count || 0) > 0 &&
    (currentItem.quota === 0 || currentItem.sold_count < currentItem.quota)
  const isSoldOut = !isScheduled && !currentItem.is_available
  const countdownTargetIso =
    isScheduled && currentItem.start_at ? currentItem.start_at : currentItem.end_at
  const countdownText = formatFlashSaleCountdown(countdownTargetIso, nowMs)
  const scheduledStartLabel =
    isScheduled && currentItem.start_at
      ? new Date(currentItem.start_at).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null

  const handleDismiss = () => {
    if (dismissKey) {
      sessionStorage.setItem(dismissKey, '1')
    }
    setIsDismissed(true)
    setIsOpen(false)
  }

  const handleReopen = () => {
    setIsOpen(true)
  }

  const handlePrev = () => {
    if (visibleItems.length === 0) return
    setActiveIndex((prev) => (prev - 1 + visibleItems.length) % visibleItems.length)
  }

  const handleNext = () => {
    if (visibleItems.length === 0) return
    setActiveIndex((prev) => (prev + 1) % visibleItems.length)
  }

  const handleBuyNow = (item: ActiveFlashSaleItem) => {
    const startMs = item.start_at ? new Date(item.start_at).getTime() : 0
    if (!item.is_available || startMs > Date.now()) return
    const meta = buildFlashSaleMeta(item)

    if (item.item_type === 'VARIANT' && item.product_variant_id) {
      const variantObj: ProductVariant = {
        id: item.product_variant_id,
        name: item.variant_name,
        price: item.normal_price,
        duration: item.duration,
        duration_unit: 'HARI',
        description: item.description || undefined,
        flash_sale: meta,
      }
      const productObj: Product = {
        id: item.product_id || item.product_variant_id,
        name: item.product_name,
        slug: item.product_slug,
        variants: [variantObj],
      }
      setIsOpen(false)
      setIsDismissed(true)
      setCheckoutProduct(productObj)
      setCheckoutVariant(variantObj)
      return
    }

    if (item.item_type === 'BUNDLE' && item.product_bundle_id) {
      const bundleObj: PublicBundle = {
        id: item.product_bundle_id,
        name: item.product_name,
        slug: item.product_slug,
        description: item.description || undefined,
        is_active: true,
        allow_promo: item.allow_promo,
        badge_text: 'FLASH SALE',
        sort_order: 0,
        normal_price: item.bundle_normal_price || item.normal_price,
        bundle_price: item.normal_price,
        savings_amount: item.savings_amount,
        savings_percent: item.savings_percent,
        stock: item.stock,
        items: (item.bundle_items || []).map((bi) => ({
          id: bi.id,
          product_variant_id: bi.product_variant_id,
          quantity: bi.quantity,
          unit_price: bi.unit_price,
          variant_name: bi.variant_name,
          duration: bi.duration,
          product_id: bi.product_id || bi.product_variant_id,
          product_name: bi.product_name,
          product_slug: bi.product_slug,
          stock: bi.stock,
        })),
        flash_sale: meta,
      }
      setIsOpen(false)
      setIsDismissed(true)
      setCheckoutBundle(bundleObj)
    }
  }

  return (
    <>
      <AnimatePresence>
        {isOpen && currentItem && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={handleDismiss}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 20 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              onMouseEnter={() => setIsHovered(true)}
              onMouseLeave={() => setIsHovered(false)}
              onTouchStart={(e) => setTouchStartX(e.changedTouches[0]?.clientX ?? null)}
              onTouchEnd={(e) => {
                if (touchStartX === null || visibleItems.length <= 1) return
                const delta = (e.changedTouches[0]?.clientX ?? 0) - touchStartX
                if (delta > 45) handlePrev()
                if (delta < -45) handleNext()
                setTouchStartX(null)
              }}
              className="relative z-10 w-full max-w-md rounded-[28px] bg-background border border-border shadow-2xl overflow-hidden"
            >
              {/* Header Strip */}
              <div
                className={`px-5 py-4 text-white transition-colors ${
                  isScheduled
                    ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600'
                    : isSoldOut
                      ? 'bg-gradient-to-r from-zinc-800 via-rose-800 to-red-700'
                      : 'bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-black/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider">
                      {isScheduled ? (
                        <>
                          <Clock className="size-3.5" />
                          Flash Sale Segera Dimulai
                        </>
                      ) : isReservedOut ? (
                        <>
                          <Clock className="size-3.5" />
                          Kuota Sedang Diamankan
                        </>
                      ) : isSoldOut ? (
                        <>
                          <Zap className="size-3.5 fill-current" />
                          Kuota Flash Sale Habis
                        </>
                      ) : (
                        <>
                          <Zap className="size-3.5 fill-current" />
                          Flash Sale Terbatas
                        </>
                      )}
                    </div>
                    <h2 className="text-lg font-extrabold leading-snug">{headerTitle}</h2>
                    {headerDescription && (
                      <p className="text-xs text-white/90 leading-snug">{headerDescription}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleDismiss}
                    aria-label="Tutup popup flash sale"
                    className="shrink-0 rounded-full bg-black/20 hover:bg-black/35 p-1.5 text-white transition-colors"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 px-3 py-1.5 font-mono font-bold tracking-wider">
                    <Clock className="size-3.5" />
                    <span>
                      {isScheduled ? `Mulai dalam ${countdownText}` : `Berakhir dalam ${countdownText}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {scheduledStartLabel && (
                      <span className="rounded-full bg-black/20 px-2.5 py-1 text-[11px] font-medium">
                        {scheduledStartLabel} WIB
                      </span>
                    )}
                    {visibleItems.length > 1 && (
                      <span className="rounded-full bg-black/20 px-2.5 py-1 text-[11px] font-semibold">
                        {activeIndex + 1} / {visibleItems.length}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Carousel Body */}
              <div className="relative p-5 sm:p-6">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentItem.id}
                    initial={{ opacity: 0, x: 18 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -18 }}
                    transition={{ duration: 0.2 }}
                    className="space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                            {currentItem.item_type === 'BUNDLE' ? (
                              <>
                                <Layers className="size-3" />
                                Paket Bundle
                              </>
                            ) : (
                              <>
                                <Sparkles className="size-3" />
                                {currentItem.duration > 0 ? formatDuration(currentItem.duration) : 'Paket Spesial'}
                              </>
                            )}
                          </span>
                          {currentItem.savings_percent > 0 && (
                            <span className="rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                              Hemat {currentItem.savings_percent}%
                            </span>
                          )}
                        </div>
                        <h3 className="text-xl font-extrabold text-foreground leading-tight truncate">
                          {currentItem.product_name}
                        </h3>
                        {currentItem.item_type === 'VARIANT' && (
                          <p className="text-sm font-medium text-muted-foreground">
                            {currentItem.variant_name}
                          </p>
                        )}
                      </div>
                    </div>

                    {currentItem.item_type === 'BUNDLE' &&
                      currentItem.bundle_items &&
                      currentItem.bundle_items.length > 0 && (
                        <div className="rounded-2xl bg-muted/50 border border-border/60 p-3 space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Isi Paket Bundle:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {currentItem.bundle_items.map((sub) => (
                              <span
                                key={sub.id}
                                className="inline-flex items-center rounded-lg bg-background border border-border px-2.5 py-1 text-xs font-medium text-foreground"
                              >
                                {sub.product_name} - {sub.variant_name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Price Box */}
                    <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <span className="block text-xs text-muted-foreground line-through">
                          {formatCurrency(currentItem.normal_price)}
                        </span>
                        <span className="block text-2xl sm:text-3xl font-black text-amber-600 dark:text-amber-400 tracking-tight">
                          {formatCurrency(currentItem.flash_price)}
                        </span>
                      </div>
                      <div className="text-right space-y-1">
                        <span
                          className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-bold ${
                            isReservedOut
                              ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                              : isSoldOut
                                ? 'bg-destructive/15 text-destructive'
                                : isScheduled
                                  ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {isReservedOut
                            ? 'Sedang dlm Checkout (0 tersisa)'
                            : isSoldOut
                              ? currentItem.quota > 0
                                ? `Terjual Habis (${currentItem.sold_count}/${currentItem.quota})`
                                : 'Stok / Kuota Habis'
                              : isScheduled
                                ? `Kuota Disiapkan: ${currentItem.available_units}`
                                : `Tersisa ${currentItem.available_units} lagi`}
                        </span>
                        {currentItem.savings_amount > 0 && (
                          <p className="text-[11px] font-semibold text-muted-foreground">
                            Potongan {formatCurrency(currentItem.savings_amount)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="space-y-2 pt-1">
                      <button
                        type="button"
                        disabled={isScheduled || !currentItem.is_available}
                        onClick={() => handleBuyNow(currentItem)}
                        className={`w-full py-3.5 px-5 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all ${
                          isScheduled || isSoldOut
                            ? 'bg-muted text-muted-foreground border border-border cursor-not-allowed opacity-80'
                            : 'bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg shadow-primary/20 active:scale-[0.98]'
                        }`}
                      >
                        {isScheduled ? (
                          <>
                            <Clock className="size-4" />
                            <span>Segera Dimulai • {countdownText}</span>
                          </>
                        ) : isReservedOut ? (
                          <>
                            <Clock className="size-4" />
                            <span>Sedang Diamankan Pembeli Lain</span>
                          </>
                        ) : isSoldOut ? (
                          <>
                            <Zap className="size-4" />
                            <span>Yah, Kuota Flash Sale Habis</span>
                          </>
                        ) : (
                          <>
                            <ShoppingBag className="size-4" />
                            <span>Beli Sekarang</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleDismiss}
                        className="w-full py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Nanti saja, lanjut jelajahi website
                      </button>
                    </div>
                  </motion.div>
                </AnimatePresence>

                {/* Carousel Controls */}
                {visibleItems.length > 1 && (
                  <div className="mt-4 pt-3 border-t border-border/60 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={handlePrev}
                      aria-label="Produk flash sale sebelumnya"
                      className="size-8 rounded-full border border-border bg-background hover:bg-muted flex items-center justify-center text-foreground transition-colors"
                    >
                      <ChevronLeft className="size-4" />
                    </button>

                    <div className="flex items-center gap-1.5">
                      {visibleItems.map((it, idx) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => setActiveIndex(idx)}
                          aria-label={`Lihat penawaran ${idx + 1}`}
                          className={`h-2 rounded-full transition-all ${
                            idx === activeIndex ? 'w-6 bg-primary' : 'w-2 bg-muted-foreground/30 hover:bg-muted-foreground/50'
                          }`}
                        />
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={handleNext}
                      aria-label="Produk flash sale berikutnya"
                      className="size-8 rounded-full border border-border bg-background hover:bg-muted flex items-center justify-center text-foreground transition-colors"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Re-open Mini Pill */}
      <AnimatePresence>
        {!isOpen && isDismissed && !checkoutVariant && !checkoutBundle && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.9 }}
            onClick={handleReopen}
            className={`fixed bottom-6 left-4 md:left-6 z-[90] inline-flex items-center gap-2 rounded-full text-white px-4 py-2.5 text-xs font-bold shadow-lg hover:brightness-105 transition-all ${
              isScheduled
                ? 'bg-gradient-to-r from-indigo-600 to-violet-600 shadow-indigo-500/25'
                : isSoldOut
                  ? 'bg-gradient-to-r from-zinc-800 to-rose-800 shadow-rose-500/20'
                  : 'bg-gradient-to-r from-amber-500 to-orange-500 shadow-orange-500/25'
            }`}
          >
            {isScheduled ? (
              <Clock className="size-3.5 animate-pulse" />
            ) : (
              <Zap className={`size-3.5 fill-current ${isSoldOut ? '' : 'animate-pulse'}`} />
            )}
            <span>
              {isScheduled ? 'Segera Hadir' : isSoldOut ? 'Flash Sale Habis' : 'Flash Sale'}
            </span>
            <span className="rounded-full bg-black/20 px-2 py-0.5 font-mono text-[11px]">
              {countdownText}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      <CheckoutModal
        isOpen={Boolean(checkoutVariant)}
        onClose={() => {
          setCheckoutVariant(null)
          setCheckoutProduct(null)
        }}
        product={checkoutProduct}
        variant={checkoutVariant}
      />

      <BundleCheckoutModal
        isOpen={Boolean(checkoutBundle)}
        onClose={() => setCheckoutBundle(null)}
        bundle={checkoutBundle}
      />
    </>
  )
}
