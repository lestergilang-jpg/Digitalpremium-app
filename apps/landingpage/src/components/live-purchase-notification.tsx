'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ShoppingBag, Zap, Layers, X, CheckCircle2 } from 'lucide-react'
import { useTenant } from '@/hooks/use-tenant'
import {
  useRecentPurchases,
  formatRelativePurchaseTime,
  type RecentPurchaseNotificationItem,
} from '@/hooks/use-recent-purchases'

const HIDDEN_PATH_PREFIXES = ['/success', '/redeem', '/l/']
const DISMISS_STORAGE_KEY = 'live_purchase_notif_dismissed'
const VISIBLE_DURATION_MS = 5500
const INITIAL_DELAY_MS = 4500

function getTargetHref(item: RecentPurchaseNotificationItem): string | null {
  if (item.product_slug) {
    return item.variant_id
      ? `/product/${item.product_slug}?variant=${encodeURIComponent(item.variant_id)}`
      : `/product/${item.product_slug}`
  }
  if (item.item_type === 'BUNDLE') {
    return '/product'
  }
  return null
}

export function LivePurchaseNotification() {
  const { tenantId } = useTenant()
  const pathname = usePathname()
  const { data } = useRecentPurchases(tenantId)

  const [mounted, setMounted] = useState(false)
  const [isDismissed, setIsDismissed] = useState(false)
  const [isVisible, setIsVisible] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [isHovered, setIsHovered] = useState(false)
  const hasShownOnceRef = useRef(false)

  useEffect(() => {
    setMounted(true)
    try {
      if (sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1') {
        setIsDismissed(true)
      }
    }
    catch {
      // ignore sessionStorage error
    }
  }, [])

  const isHiddenRoute = Boolean(
    pathname && HIDDEN_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)),
  )

  const items = useMemo(
    () => (data?.enabled ? data.items || [] : []),
    [data?.enabled, data?.items],
  )
  const intervalMs = Math.max(8, Number(data?.interval_sec || 15)) * 1000

  useEffect(() => {
    if (activeIndex >= items.length && items.length > 0) {
      setActiveIndex(0)
    }
  }, [activeIndex, items.length])

  // Hide after VISIBLE_DURATION_MS unless user hovers the card
  useEffect(() => {
    if (!isVisible || isHovered || isDismissed || items.length === 0) {
      return
    }
    const timer = setTimeout(() => {
      setIsVisible(false)
    }, VISIBLE_DURATION_MS)
    return () => clearTimeout(timer)
  }, [isVisible, isHovered, isDismissed, items.length, activeIndex])

  // Reveal initially after INITIAL_DELAY_MS, then wait intervalMs between slides
  useEffect(() => {
    if (isVisible || !mounted || isHiddenRoute || isDismissed || items.length === 0) {
      if (isHiddenRoute || isDismissed || items.length === 0) {
        setIsVisible(false)
      }
      return
    }
    const waitMs = hasShownOnceRef.current ? intervalMs : INITIAL_DELAY_MS
    const timer = setTimeout(() => {
      if (hasShownOnceRef.current) {
        setActiveIndex((prev) => (prev + 1) % items.length)
      }
      hasShownOnceRef.current = true
      setIsVisible(true)
    }, waitMs)
    return () => clearTimeout(timer)
  }, [isVisible, mounted, isHiddenRoute, isDismissed, items.length, intervalMs])

  if (!mounted || isHiddenRoute || isDismissed || !data?.enabled || items.length === 0) {
    return null
  }

  const currentItem = items[activeIndex] || items[0]
  if (!currentItem) {
    return null
  }

  const targetHref = getTargetHref(currentItem)
  const itemTitle =
    currentItem.variant_name && currentItem.item_type !== 'BUNDLE'
      ? `${currentItem.product_name} - ${currentItem.variant_name}`
      : currentItem.product_name

  const handleDismiss = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, '1')
    }
    catch {
      // ignore
    }
    setIsDismissed(true)
    setIsVisible(false)
  }

  const cardInner = (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="relative flex items-center gap-3 rounded-2xl bg-background/95 backdrop-blur-md border border-border/80 px-3.5 py-3 pr-8 shadow-xl shadow-black/10 hover:border-primary/40 transition-colors"
    >
      <div
        className={`size-10 rounded-xl flex items-center justify-center shrink-0 ${
          currentItem.is_flash_sale
            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            : currentItem.item_type === 'BUNDLE'
              ? 'bg-primary/15 text-primary'
              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
        }`}
      >
        {currentItem.is_flash_sale ? (
          <Zap className="size-4 fill-current" />
        ) : currentItem.item_type === 'BUNDLE' ? (
          <Layers className="size-4" />
        ) : (
          <ShoppingBag className="size-4" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs text-foreground leading-snug truncate">
          <span className="font-bold">{currentItem.display_name}</span>{' '}
          <span className="text-muted-foreground">
            {currentItem.is_flash_sale
              ? 'baru mengamankan Flash Sale'
              : 'baru saja membeli'}
          </span>
        </p>

        <p className="text-xs sm:text-[13px] font-bold text-primary leading-snug truncate">
          {itemTitle}
        </p>

        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <CheckCircle2 className="size-3 text-emerald-500 shrink-0" />
          <span className="truncate">{formatRelativePurchaseTime(currentItem.purchased_at)}</span>
          {currentItem.remaining_stock !== null && currentItem.remaining_stock > 0 && (
            <span className="font-semibold text-amber-600 dark:text-amber-400 shrink-0">
              • Sisa {currentItem.remaining_stock} lagi!
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Tutup notifikasi pembelian"
        className="absolute top-2 right-2 rounded-full p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          key={currentItem.id}
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={{ duration: 0.25 }}
          className="fixed top-20 left-3 right-3 md:top-auto md:right-auto md:bottom-20 md:left-6 z-[85] max-w-sm md:w-[340px]"
        >
          {targetHref ? (
            <Link href={targetHref} className="block cursor-pointer">
              {cardInner}
            </Link>
          ) : (
            cardInner
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
