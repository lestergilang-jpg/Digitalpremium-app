'use client'

import { useState, use, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Zap, ArrowRight, Loader2, Sparkles, ShieldCheck, MessageSquare, Layers, Check, ShoppingCart, Star, Gift, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { useProducts, Product, ProductVariant } from '@/hooks/use-products'
import { PublicBundle, useBundles } from '@/hooks/use-bundles'
import { useCart } from '@/hooks/use-cart'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { useReviewRewardConfig } from '@/hooks/use-review-reward-config'
import { useTenant } from '@/hooks/use-tenant'
import { calculateMemberLevelPreviewDiscount } from '@/lib/member-level'
import { estimateReviewReward, getMaxProductReviewReward } from '@/lib/review-reward'
import { formatCurrency, formatDuration } from '@/lib/format'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { CheckoutModal } from '@/components/checkout-modal'
import { BundleCheckoutModal } from '@/components/bundle-checkout-modal'
import { api } from '@/lib/api'
import { toast } from 'sonner'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'

const REVIEWS_PER_PAGE = 6

declare global {
  interface Window {
    loadJokulCheckout: (url: string) => void;
  }
}

export default function ProductDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  const { tenantId } = useTenant()
  const { customer } = useCustomerAuth()
  const { data: products, isLoading: productsLoading } = useProducts(tenantId)
  const router = useRouter()
  const searchParams = useSearchParams()
  const variantId = searchParams.get('variant')
  const renewFrom = searchParams.get('renew_from')

  const isVariantRenewable = (variantName?: string | null) => {
    const clean = String(variantName || '').trim().toLowerCase()
    if (!clean || clean.includes('sharing') || clean.includes('harian') || clean.includes('daily')) {
      return false
    }
    return clean.includes('mingguan') || clean.includes('bulanan') || clean.includes('weekly') || clean.includes('monthly')
  }

  const product = products?.find(p => p.slug === slug)
  const { data: relatedBundles } = useBundles(tenantId, product?.id || null)
  const [mounted, setMounted] = useState(false)
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)
  const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(false)
  const [selectedBundle, setSelectedBundle] = useState<PublicBundle | null>(null)
  const [isBundleModalOpen, setIsBundleModalOpen] = useState(false)
  const [isVariantShaking, setIsVariantShaking] = useState(false)
  const [reviewsData, setReviewsData] = useState<{
    summary: any
    pagination?: { total: number; limit: number; offset: number }
    reviews: any[]
  } | null>(null)
  const [ratingFilter, setRatingFilter] = useState<number | null>(null)
  const [reviewsPage, setReviewsPage] = useState(1)
  const [isReviewsLoading, setIsReviewsLoading] = useState(false)
  const reviewsSectionRef = useRef<HTMLElement | null>(null)
  const { addItem } = useCart()
  const { data: rewardConfig } = useReviewRewardConfig(tenantId)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!product?.id) return
    let active = true
    setIsReviewsLoading(true)
    api
      .get(`/public/products/${product.id}/reviews`, {
        params: {
          ...(ratingFilter ? { rating: ratingFilter } : {}),
          limit: REVIEWS_PER_PAGE,
          offset: (reviewsPage - 1) * REVIEWS_PER_PAGE,
        },
      })
      .then((res) => {
        if (active) setReviewsData(res.data)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsReviewsLoading(false)
      })
    return () => {
      active = false
    }
  }, [product?.id, ratingFilter, reviewsPage])

  const totalFilteredReviews =
    reviewsData?.pagination?.total ??
    (ratingFilter ? reviewsData?.summary?.breakdown?.[ratingFilter] : reviewsData?.summary?.total_reviews) ??
    reviewsData?.reviews?.length ??
    0
  const totalReviewPages = Math.max(1, Math.ceil(totalFilteredReviews / REVIEWS_PER_PAGE))

  const handleChangeRatingFilter = (nextRating: number | null) => {
    setRatingFilter(nextRating)
    setReviewsPage(1)
  }

  const handleChangeReviewsPage = (nextPage: number) => {
    const clamped = Math.min(totalReviewPages, Math.max(1, nextPage))
    if (clamped === reviewsPage) return
    setReviewsPage(clamped)
    reviewsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Auto-select variant from query param or Mingguan/Bulanan variant when coming from renew_from
  useEffect(() => {
    if (!product) return
    if (renewFrom) {
      const currentlyValid = selectedVariant && isVariantRenewable(selectedVariant.name)
      if (!currentlyValid) {
        const paramVar = variantId ? product.variants.find((v) => v.id === variantId) : null
        if (paramVar && isVariantRenewable(paramVar.name)) {
          setSelectedVariant(paramVar)
          return
        }
        const renewableVariant = product.variants.find((v) => isVariantRenewable(v.name))
        if (renewableVariant) {
          setSelectedVariant(renewableVariant)
        } else {
          setSelectedVariant(null)
        }
      }
      return
    }
    if (variantId && !selectedVariant) {
      const variant = product.variants.find(v => v.id === variantId)
      if (variant) {
        setSelectedVariant(variant)
      }
    }
  }, [product, variantId, renewFrom, selectedVariant])

  const handleAddToCart = async () => {
    if (!product) return
    if (!selectedVariant) {
      setIsVariantShaking(true)
      toast.error('Silahkan pilih varian produk terlebih dahulu', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
      setTimeout(() => setIsVariantShaking(false), 500)
      return
    }
    const effectivePrice = selectedVariant.flash_sale
      ? selectedVariant.flash_sale.flash_price
      : selectedVariant.price
    await addItem({
      item_type: 'VARIANT',
      product_variant_id: selectedVariant.id,
      product_name: product.name,
      variant_name: selectedVariant.name,
      unit_price: effectivePrice,
      normal_price: selectedVariant.price,
      quantity: 1,
    })
  }

  const handleContinueCheckout = () => {
    if (!selectedVariant) {
      setIsVariantShaking(true)
      toast.error('Silahkan pilih varian produk terlebih dahulu', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
      setTimeout(() => setIsVariantShaking(false), 500)
      return
    }
    setIsCheckoutModalOpen(true)
  }

  const shakeAnimation = {
    x: [0, -10, 10, -10, 10, 0],
    transition: { duration: 0.4 }
  }

  if (productsLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 bg-background">
        <Loader2 className="size-12 text-primary animate-spin" />
        <p className="text-slate-400 font-bold uppercase text-[10px] tracking-widest">Memuat Detail Produk...</p>
      </div>
    )
  }

  if (!product) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-6 text-center bg-background">
        <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter">Produk Tidak Ditemukan</h1>
        <p className="text-muted-foreground max-w-md font-medium leading-relaxed">Maaf, layanan yang Anda cari tidak tersedia atau telah dihapus.</p>
        <Link href="/product" className="mt-6 px-8 py-4 bg-primary text-primary-foreground font-black rounded-2xl uppercase text-xs tracking-widest">Kembali ke Katalog</Link>
      </div>
    )
  }

  return (
    <main className="min-h-screen flex flex-col bg-background">
      <Navbar />

      <div className="container mx-auto max-w-7xl px-6 pt-40 pb-32">
        {/* Back Button */}
        <Link href="/product" className="inline-flex items-center gap-2 text-slate-400 hover:text-primary font-bold text-sm mb-12 transition-colors group">
          <ArrowLeft className="size-4 group-hover:-translate-x-1 transition-transform" />
          Kembali ke Katalog
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-20 items-start">
          {/* Left Side: Product Info & Selection */}
          <div className="space-y-12">
            <div>
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mb-6"
              >
                <Sparkles className="size-3 text-primary" />
                <span className="text-[10px] font-black tracking-[0.2em] text-primary uppercase">Layanan Terverifikasi</span>
              </motion.div>
              <motion.h1 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-6xl md:text-8xl font-black text-foreground mb-8 tracking-tighter leading-[0.9]"
              >
                {product.name}
              </motion.h1>
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
                className="text-muted-foreground text-lg leading-relaxed max-w-xl font-medium"
              >
                {selectedVariant?.description ? (
                  selectedVariant.description.split('\n').map((line, i) => (
                    <p key={i} className="mb-2">{line}</p>
                  ))
                ) : (
                  <p>
                    Nikmati akses premium tanpa batas dengan kualitas terbaik dari {product.name}. 
                    Pilih paket yang paling sesuai dengan kebutuhan hiburan Anda.
                  </p>
                )}
              </motion.div>
            </div>

            {renewFrom && (
              <div className="px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-3">
                  <RefreshCw className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 leading-snug">
                    Mode <span className="font-black">Perpanjang &amp; Bawa Profil</span> aktif untuk order{' '}
                    <span className="font-mono">{renewFrom}</span>. Pilih varian <span className="font-bold">Mingguan</span> atau <span className="font-bold">Bulanan</span> lalu klik Lanjutkan Pembayaran.
                  </p>
                </div>
                <Link
                  href={`/product/${encodeURIComponent(product.slug)}`}
                  className="shrink-0 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline self-end sm:self-center"
                >
                  Batal Perpanjang
                </Link>
              </div>
            )}

            {(() => {
              const previewPrice = selectedVariant
                ? (selectedVariant.flash_sale ? selectedVariant.flash_sale.flash_price : selectedVariant.price)
                : 0
              const rewardHint = selectedVariant
                ? estimateReviewReward(previewPrice, rewardConfig, '3D')
                : getMaxProductReviewReward(product.variants || [], rewardConfig)
              if (rewardHint <= 0) return null
              return (
                <div className="lg:hidden px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-3">
                  <Gift className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 leading-snug">
                    {selectedVariant
                      ? `Beli & ulas varian ini → Bonus s/d +${rewardHint.toLocaleString('id-ID')} Poin Belanja (pilih hingga 3x)!`
                      : `Beli & ulas produk ini → Cashback Poin Belanja s/d +${rewardHint.toLocaleString('id-ID')} Poin!`}
                  </p>
                </div>
              )
            })()}

            <motion.div 
              animate={isVariantShaking ? shakeAnimation : {}}
              className="space-y-6"
            >
              <h3 className="text-foreground font-black uppercase tracking-widest text-xs">Pilih Varian Paket</h3>
              <div className="grid grid-cols-1 gap-4">
                {product.variants.map((variant, idx) => {
                  const isDisabledForRenewal = Boolean(renewFrom && !isVariantRenewable(variant.name))
                  const variantFlash = variant.flash_sale
                  const effectiveVariantPrice = variantFlash ? variantFlash.flash_price : variant.price
                  const memberDisc = calculateMemberLevelPreviewDiscount({
                    subtotal: effectiveVariantPrice,
                    hasFlashSale: Boolean(variantFlash),
                    level: customer?.member_level?.current_level,
                  })
                  const priceAfterMember = Math.max(0, effectiveVariantPrice - memberDisc.discountAmount)
                  const strikeVariantPrice =
                    memberDisc.discountAmount > 0
                      ? effectiveVariantPrice
                      : variantFlash
                        ? variant.price
                        : variant.strike_price && variant.strike_price > variant.price
                          ? variant.strike_price
                          : null
                  return (
                    <motion.button
                      key={variant.id}
                      type="button"
                      disabled={isDisabledForRenewal}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.2 + idx * 0.1 }}
                      onClick={() => {
                        if (!isDisabledForRenewal) setSelectedVariant(variant)
                      }}
                      className={`p-6 md:p-8 rounded-2xl border transition-all duration-500 text-left flex justify-between items-center group relative overflow-hidden ${
                        isDisabledForRenewal
                          ? 'bg-muted/25 border-border/60 opacity-45 grayscale cursor-not-allowed'
                          : selectedVariant?.id === variant.id
                            ? 'bg-background border-primary shadow-xl shadow-primary/20 ring-1 ring-primary cursor-pointer'
                            : 'bg-muted/50 border-border hover:border-border cursor-pointer'
                      }`}
                    >
                      <div className="relative z-10">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span
                            className={`font-black text-2xl block transition-colors ${
                              isDisabledForRenewal
                                ? 'text-muted-foreground'
                                : selectedVariant?.id === variant.id
                                  ? 'text-primary'
                                  : 'text-foreground'
                            }`}
                          >
                            {variant.name}
                          </span>
                          {isDisabledForRenewal && (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-muted text-muted-foreground border border-border">
                              Tidak tersedia untuk Perpanjang
                            </span>
                          )}
                          {!isDisabledForRenewal && variantFlash && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                              <Zap className="size-3 fill-current" />
                              Flash Sale {variantFlash.savings_percent > 0 ? `-${variantFlash.savings_percent}%` : ''}
                            </span>
                          )}
                          {memberDisc.discountAmount > 0 && memberDisc.levelName && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                              {memberDisc.levelName} -{memberDisc.discountPercent}%
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-slate-400 font-bold uppercase tracking-widest">
                          Durasi: {formatDuration(variant.duration)}
                        </span>
                      </div>
                      <div className="text-right relative z-10 flex flex-col items-end">
                        {strikeVariantPrice && (
                          <span className="text-[10px] text-slate-400 line-through font-bold mb-0.5">
                            {formatCurrency(strikeVariantPrice)}
                          </span>
                        )}
                        <span className={`font-black text-2xl md:text-3xl block transition-colors ${
                          memberDisc.discountAmount > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : variantFlash
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-foreground'
                        }`}>
                          {formatCurrency(priceAfterMember)}
                        </span>
                      </div>
                    </motion.button>
                  )
                })}
              </div>
            </motion.div>

            {mounted && relatedBundles && relatedBundles.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Layers className="size-4 text-primary" />
                  <h3 className="text-foreground font-black uppercase tracking-widest text-xs">
                    Lebih Hemat Pakai Bundling!
                  </h3>
                </div>
                <div className="space-y-4">
                  {relatedBundles.map(bundle => {
                    const outOfStock = bundle.stock <= 0
                    const bundleFlash = bundle.flash_sale
                    const effectiveBundlePrice = bundleFlash ? bundleFlash.flash_price : bundle.bundle_price
                    const bundleMemberDisc = calculateMemberLevelPreviewDiscount({
                      subtotal: effectiveBundlePrice,
                      hasFlashSale: Boolean(bundleFlash),
                      level: customer?.member_level?.current_level ?? null,
                    })
                    const bundleFinalPrice = Math.max(0, effectiveBundlePrice - bundleMemberDisc.discountAmount)
                    const strikeBundlePrice =
                      bundleMemberDisc.discountAmount > 0
                        ? effectiveBundlePrice
                        : bundleFlash && bundle.bundle_price > effectiveBundlePrice
                          ? bundle.bundle_price
                          : bundle.normal_price > bundle.bundle_price
                            ? bundle.normal_price
                            : null
                    return (
                      <div
                        key={bundle.id}
                        className="p-6 rounded-2xl border-2 border-primary/25 bg-primary/5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <span className="font-black text-lg text-foreground">{bundle.name}</span>
                              {bundleFlash ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                                  <Zap className="size-3 fill-current" />
                                  Flash Sale {bundleFlash.savings_percent > 0 ? `-${bundleFlash.savings_percent}%` : ''}
                                </span>
                              ) : bundle.savings_amount > 0 ? (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-600 border border-emerald-500/20">
                                  Hemat {formatCurrency(bundle.savings_amount)}
                                </span>
                              ) : null}
                              {bundleMemberDisc.discountAmount > 0 && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                                  Diskon {bundleMemberDisc.levelName} -{bundleMemberDisc.discountPercent}%
                                </span>
                              )}
                            </div>
                            {bundle.description && (
                              <p className="text-xs text-muted-foreground">{bundle.description}</p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            {strikeBundlePrice && (
                              <span className="text-[11px] text-slate-400 line-through block">
                                {formatCurrency(strikeBundlePrice)}
                              </span>
                            )}
                            <span
                              className={`font-black text-xl ${
                                bundleMemberDisc.discountAmount > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : bundleFlash
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-primary'
                              }`}
                            >
                              {formatCurrency(bundleFinalPrice)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {bundle.items.map(item => (
                            <span
                              key={item.id}
                              className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-xl bg-background border border-border text-foreground font-medium"
                            >
                              <Check className="size-3 text-emerald-600" />
                              {item.quantity > 1 ? `${item.quantity}x ` : ''}
                              {item.product_name} ({item.variant_name})
                            </span>
                          ))}
                        </div>

                        <button
                          type="button"
                          disabled={outOfStock}
                          onClick={() => {
                            setSelectedBundle(bundle)
                            setIsBundleModalOpen(true)
                          }}
                          className="w-full py-3.5 bg-primary text-primary-foreground rounded-xl text-xs font-black uppercase tracking-widest hover:bg-primary/90 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {outOfStock ? 'Stok Bundle Habis' : 'Beli Paket Bundle'}
                          {!outOfStock && <ArrowRight className="size-4" />}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            </div>

          {/* Right Side: CTA Button and Visual */}
          <div className="lg:sticky lg:top-40 space-y-8">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="hidden lg:block bg-background border border-border shadow-sm rounded-[48px] p-12 text-foreground relative overflow-hidden"
            >
              <div className="absolute top-0 right-0 w-64 h-64 bg-primary/100/10 blur-[100px] -translate-y-1/2 translate-x-1/2" />
              
              <div className="relative z-10">
                <h2 className="text-3xl md:text-4xl font-black mb-6 uppercase tracking-tighter leading-tight">Siap Untuk Berlangganan?</h2>
                <p className="text-muted-foreground font-medium mb-6 leading-relaxed">Pilih varian paket yang Anda inginkan dan nikmati layanan premium secara instan tanpa ribet.</p>

                {renewFrom && (
              <div className="px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-3">
                  <RefreshCw className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 leading-snug">
                    Mode <span className="font-black">Perpanjang &amp; Bawa Profil</span> aktif untuk order{' '}
                    <span className="font-mono">{renewFrom}</span>. Pilih varian <span className="font-bold">Mingguan</span> atau <span className="font-bold">Bulanan</span> lalu klik Lanjutkan Pembayaran.
                  </p>
                </div>
                <Link
                  href={`/product/${encodeURIComponent(product.slug)}`}
                  className="shrink-0 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline self-end sm:self-center"
                >
                  Batal Perpanjang
                </Link>
              </div>
            )}

            {(() => {
                  const previewPrice = selectedVariant
                    ? (selectedVariant.flash_sale ? selectedVariant.flash_sale.flash_price : selectedVariant.price)
                    : 0
                  const rewardHint = selectedVariant
                    ? estimateReviewReward(previewPrice, rewardConfig, '3D')
                    : getMaxProductReviewReward(product.variants || [], rewardConfig)
                  if (rewardHint <= 0) return null
                  return (
                    <div className="mb-8 px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-3">
                      <Gift className="size-5 text-emerald-600 shrink-0" />
                      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 leading-snug">
                        {selectedVariant
                          ? `Beli & ulas varian ini → Bonus s/d +${rewardHint.toLocaleString('id-ID')} Poin Belanja (pilih hingga 3x)!`
                          : `Beli & ulas produk ini → Cashback Poin Belanja s/d +${rewardHint.toLocaleString('id-ID')} Poin!`}
                      </p>
                    </div>
                  )
                })()}
                
                <div className="space-y-3">
                  <button 
                    onClick={handleContinueCheckout}
                    className="w-full py-6 bg-gradient-to-r from-primary to-primary/80 text-primary-foreground font-black rounded-[24px] hover:scale-[1.02] active:scale-95 transition-all shadow-2xl shadow-primary/20 flex items-center justify-center gap-3 uppercase tracking-widest text-sm cursor-pointer"
                  >
                    Lanjutkan ke Pembayaran
                    <ArrowRight className="size-5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleAddToCart}
                    className="w-full py-4 rounded-[20px] border-2 border-border hover:border-primary/50 bg-background text-foreground font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <ShoppingCart className="size-4 text-primary" />
                    Tambah ke Keranjang
                  </button>
                </div>
                
                <div className="mt-8 flex items-center justify-center gap-6">
                  <div className="flex -space-x-3">
                    {['AD', 'RN', 'B', 'MK'].map((initial, i) => (
                      <div 
                        key={i} 
                        className={`size-8 rounded-full border-2 border-background flex items-center justify-center text-white text-[9px] font-black shadow-sm ${
                          i === 0 ? 'bg-gradient-to-br from-blue-500 to-indigo-600' :
                          i === 1 ? 'bg-gradient-to-br from-emerald-400 to-teal-600' :
                          i === 2 ? 'bg-gradient-to-br from-rose-400 to-red-600' :
                          'bg-gradient-to-br from-amber-400 to-orange-600'
                        }`}
                      >
                        {initial}
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    <span className="text-foreground font-black">1000+</span> Pengguna Aktif
                  </p>
                </div>
              </div>
            </motion.div>

            {/* Trust Badges Individual Cards */}
            <div className="p-8 border border-border rounded-2xl flex gap-6 items-center group hover:border-primary/20 transition-colors h-full">
              <div className="bg-primary/10 p-4 rounded-2xl group-hover:bg-primary/20 transition-colors shrink-0">
                <ShieldCheck className="size-6 text-primary" />
              </div>
              <div>
                <h4 className="font-black text-foreground uppercase tracking-wider text-xs mb-1">Legal 100%</h4>
                <p className="text-xs text-slate-400 font-medium leading-relaxed">Semua akun kami berasal dari sumber resmi dan bergaransi penuh.</p>
              </div>
            </div>

            <div className="p-8 border border-border rounded-2xl flex gap-6 items-center group hover:border-primary/20 transition-colors h-full">
              <div className="bg-primary/10 p-4 rounded-2xl group-hover:bg-primary/20 transition-colors shrink-0">
                <Zap className="size-6 text-primary" />
              </div>
              <div>
                <h4 className="font-black text-foreground uppercase tracking-wider text-xs mb-1">Instan Aktif</h4>
                <p className="text-xs text-slate-400 font-medium leading-relaxed">Voucher dikirim otomatis sesaat setelah pembayaran Anda terverifikasi.</p>
              </div>
            </div>

            {/* Support Info */}
            <div className="p-8 border border-border rounded-2xl flex gap-6 items-center group hover:border-primary/20 transition-colors h-full">
              <div className="bg-primary/10 p-4 rounded-2xl group-hover:bg-primary/20 transition-colors shrink-0">
                <MessageSquare className="size-6 text-primary" />
              </div>
              <div>
                <h4 className="font-black text-foreground uppercase tracking-wider text-xs mb-1">Butuh Bantuan?</h4>
                <p className="text-xs text-slate-400 font-medium leading-relaxed">Tim support kami siap membantu Anda 24/7 via WhatsApp.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Verified Reviews Section */}
        <section ref={reviewsSectionRef} className="mt-20 pt-14 border-t border-border space-y-8 scroll-mt-28">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl md:text-3xl font-black text-foreground tracking-tight">
                Ulasan Pembeli Terverifikasi
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                Hanya pelanggan yang benar-benar telah membeli {product.name} yang dapat menulis ulasan.
              </p>
            </div>
            {(reviewsData?.summary?.total_reviews ?? 0) > 0 && reviewsData && (
              <div className="flex items-center gap-3 px-5 py-3 rounded-2xl bg-muted/40 border border-border">
                <Star className="size-6 text-amber-500 fill-amber-500" />
                <div>
                  <p className="text-xl font-black text-foreground">
                    {Number(reviewsData.summary.avg_rating || 0).toFixed(1)} <span className="text-xs text-muted-foreground font-semibold">/ 5.0</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {reviewsData.summary.total_reviews} ulasan terverifikasi
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handleChangeRatingFilter(null)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${
                ratingFilter === null ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'
              }`}
            >
              Semua{reviewsData?.summary?.total_reviews ? ` (${reviewsData.summary.total_reviews})` : ''}
            </button>
            {[5, 4, 3, 2, 1].map((s) => {
              const starCount = reviewsData?.summary?.breakdown?.[s]
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleChangeRatingFilter(s)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold border flex items-center gap-1 cursor-pointer ${
                    ratingFilter === s ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'
                  }`}
                >
                  <Star className="size-3 fill-amber-500 text-amber-500" /> {s}
                  {typeof starCount === 'number' && starCount > 0 && (
                    <span className="opacity-75">({starCount})</span>
                  )}
                </button>
              )
            })}
          </div>

          {isReviewsLoading && !reviewsData ? (
            <div className="rounded-3xl border border-border bg-muted/20 p-10 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>Memuat ulasan...</span>
            </div>
          ) : !reviewsData || reviewsData.reviews.length === 0 ? (
            <div className="rounded-3xl border border-border bg-muted/20 p-10 text-center text-sm text-muted-foreground">
              Belum ada ulasan pada filter ini.
            </div>
          ) : (
            <div className="space-y-6">
              <div className={`grid grid-cols-1 md:grid-cols-2 gap-5 transition-opacity ${isReviewsLoading ? 'opacity-60' : 'opacity-100'}`}>
                {reviewsData.reviews.slice(0, REVIEWS_PER_PAGE).map((rev) => (
                <div key={rev.id} className="rounded-2xl border border-border bg-background p-6 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {rev.avatar_url ? (
                        <img
                          src={rev.avatar_url}
                          alt={rev.author_name}
                          referrerPolicy="no-referrer"
                          className="size-10 rounded-full object-cover border border-border shrink-0"
                        />
                      ) : (
                        <div className="size-10 rounded-full bg-primary/15 text-primary flex items-center justify-center font-black text-sm shrink-0">
                          {(rev.author_name?.[0] || 'P').toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-foreground truncate">{rev.author_name}</p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {rev.variant_name || product.name} • {new Date(rev.created_at).toLocaleDateString('id-ID')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Star
                          key={star}
                          className={`size-3.5 ${
                            star <= Number(rev.rating || 0)
                              ? 'text-amber-500 fill-amber-500'
                              : 'text-muted-foreground/25'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  {rev.comment && (
                    <p className="text-sm text-muted-foreground leading-relaxed">{rev.comment}</p>
                  )}
                  {Array.isArray(rev.quick_tags) && rev.quick_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {rev.quick_tags.map((t: string) => (
                        <span key={t} className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                  {rev.admin_reply && (
                    <div className="p-3 rounded-xl bg-primary/5 border border-primary/15 text-xs">
                      <span className="font-black text-primary">Balasan Penjual: </span>
                      <span className="text-foreground">{rev.admin_reply}</span>
                    </div>
                  )}
                </div>
              ))}
              </div>

              {totalReviewPages > 1 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                  <p className="text-xs text-muted-foreground">
                    Menampilkan{' '}
                    <span className="font-bold text-foreground">
                      {(reviewsPage - 1) * REVIEWS_PER_PAGE + 1}–
                      {Math.min(reviewsPage * REVIEWS_PER_PAGE, totalFilteredReviews)}
                    </span>{' '}
                    dari <span className="font-bold text-foreground">{totalFilteredReviews}</span> ulasan
                  </p>

                  <div className="flex items-center gap-1.5 flex-wrap justify-center">
                    <button
                      type="button"
                      disabled={reviewsPage <= 1 || isReviewsLoading}
                      onClick={() => handleChangeReviewsPage(reviewsPage - 1)}
                      className="size-9 rounded-xl border border-border bg-background hover:bg-muted text-foreground flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
                      aria-label="Halaman ulasan sebelumnya"
                    >
                      <ChevronLeft className="size-4" />
                    </button>

                    {renewFrom && (
              <div className="px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-3">
                  <RefreshCw className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 leading-snug">
                    Mode <span className="font-black">Perpanjang &amp; Bawa Profil</span> aktif untuk order{' '}
                    <span className="font-mono">{renewFrom}</span>. Pilih varian <span className="font-bold">Mingguan</span> atau <span className="font-bold">Bulanan</span> lalu klik Lanjutkan Pembayaran.
                  </p>
                </div>
                <Link
                  href={`/product/${encodeURIComponent(product.slug)}`}
                  className="shrink-0 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline self-end sm:self-center"
                >
                  Batal Perpanjang
                </Link>
              </div>
            )}

            {(() => {
                      const pages: (number | 'ellipsis')[] = []
                      if (totalReviewPages <= 7) {
                        for (let i = 1; i <= totalReviewPages; i++) pages.push(i)
                      } else {
                        pages.push(1)
                        if (reviewsPage > 3) pages.push('ellipsis')
                        const start = Math.max(2, reviewsPage - 1)
                        const end = Math.min(totalReviewPages - 1, reviewsPage + 1)
                        for (let i = start; i <= end; i++) pages.push(i)
                        if (reviewsPage < totalReviewPages - 2) pages.push('ellipsis')
                        pages.push(totalReviewPages)
                      }
                      return pages.map((p, idx) =>
                        p === 'ellipsis' ? (
                          <span key={`e-${idx}`} className="px-1.5 text-xs text-muted-foreground">
                            ...
                          </span>
                        ) : (
                          <button
                            key={p}
                            type="button"
                            disabled={isReviewsLoading}
                            onClick={() => handleChangeReviewsPage(p)}
                            className={`min-w-9 h-9 px-2.5 rounded-xl text-xs font-black border transition-colors cursor-pointer ${
                              reviewsPage === p
                                ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                                : 'border-border bg-background hover:bg-muted text-foreground'
                            }`}
                          >
                            {p}
                          </button>
                        ),
                      )
                    })()}

                    <button
                      type="button"
                      disabled={reviewsPage >= totalReviewPages || isReviewsLoading}
                      onClick={() => handleChangeReviewsPage(reviewsPage + 1)}
                      className="size-9 rounded-xl border border-border bg-background hover:bg-muted text-foreground flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
                      aria-label="Halaman ulasan berikutnya"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Mobile Fixed CTA - Moved outside for absolute viewport positioning */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 px-6 py-4 bg-background border-t border-border z-[100] shadow-[0_-20px_40px_rgba(0,0,0,0.05)] flex items-center gap-3">
        <button
          type="button"
          onClick={handleAddToCart}
          className="p-4 rounded-2xl border-2 border-border bg-background text-primary active:scale-95 transition-all"
          aria-label="Tambah ke Keranjang"
        >
          <ShoppingCart className="size-5" />
        </button>
        <button 
          onClick={handleContinueCheckout}
          className="flex-1 py-4 bg-gradient-to-r from-primary to-primary/80 text-primary-foreground font-black rounded-2xl active:scale-95 transition-all shadow-xl shadow-primary/20 flex items-center justify-center gap-2 uppercase tracking-widest text-xs"
        >
          Lanjutkan Pembayaran
          <ArrowRight className="size-4" />
        </button>
      </div>

      <CheckoutModal 
        key={`checkout-${selectedVariant?.id ?? 'none'}-${isCheckoutModalOpen}-${renewFrom ?? 'new'}`}
        isOpen={isCheckoutModalOpen}
        onClose={() => setIsCheckoutModalOpen(false)}
        product={product}
        variant={selectedVariant}
        initialRenewSourceVoucherId={renewFrom}
      />

      <BundleCheckoutModal
        key={`bundle-${selectedBundle?.id ?? 'none'}-${isBundleModalOpen}`}
        isOpen={isBundleModalOpen}
        onClose={() => setIsBundleModalOpen(false)}
        bundle={selectedBundle}
      />

      <Footer />
    </main>
  )
}

