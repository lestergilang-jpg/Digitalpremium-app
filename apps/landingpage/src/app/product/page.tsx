'use client'

import { motion } from 'framer-motion'
import { Package, Zap, ArrowRight, Search, ShieldCheck, Loader2, Layers, Check, Star, X } from 'lucide-react'
import { useProducts, useProductCategories } from '@/hooks/use-products'
import { PublicBundle, useBundles } from '@/hooks/use-bundles'
import { useTenant } from '@/hooks/use-tenant'
import { formatCompactSoldCount, formatCurrency } from '@/lib/format'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { BundleCheckoutModal } from '@/components/bundle-checkout-modal'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState, useMemo, useEffect } from 'react'

function ProductCatalogContent() {
  const { tenantId } = useTenant()
  const searchParams = useSearchParams()
  const initialCategory = searchParams.get('category') || 'ALL'

  const { data: products, isLoading } = useProducts(tenantId)
  const { data: categories } = useProductCategories(tenantId)
  const { data: bundles, isLoading: bundlesLoading } = useBundles(tenantId)
  const [mounted, setMounted] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory)
  const [selectedBundle, setSelectedBundle] = useState<PublicBundle | null>(null)
  const [isBundleModalOpen, setIsBundleModalOpen] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    const paramCat = searchParams.get('category')
    if (paramCat) {
      setSelectedCategory(paramCat)
    }
  }, [searchParams])

  // Reset to ALL if selected category no longer exists in non-empty categories
  useEffect(() => {
    if (
      selectedCategory !== 'ALL' &&
      selectedCategory !== 'BUNDLES' &&
      categories &&
      categories.length > 0 &&
      !categories.some(c => c.slug === selectedCategory)
    ) {
      setSelectedCategory('ALL')
    }
  }, [categories, selectedCategory])

  const bestSellerIds = useMemo(() => {
    if (!products || products.length === 0) return new Set<string>()
    const withSales = products.filter(p => (p.total_sales ?? 0) > 0)
    const ranked = (withSales.length > 0 ? [...withSales] : [...products])
      .sort((a, b) => (b.total_sales ?? 0) - (a.total_sales ?? 0))
      .slice(0, 3)
    return new Set(ranked.map(p => p.id))
  }, [products])

  const normalizedQuery = search.trim().toLowerCase()
  const searchTerms = useMemo(
    () => normalizedQuery.split(' ').filter(Boolean),
    [normalizedQuery],
  )
  const isSearching = searchTerms.length > 0

  const filteredProducts = useMemo(() => {
    if (selectedCategory === 'BUNDLES' || !products) return []

    const matched = products.filter(p => {
      const matchesCategory =
        selectedCategory === 'ALL' ||
        (p.categories || []).some(c => c.slug === selectedCategory)

      const matchesSearch =
        searchTerms.length === 0 ||
        searchTerms.every(term =>
          p.name.toLowerCase().includes(term) ||
          (p.categories || []).some(c => c.name.toLowerCase().includes(term)) ||
          p.variants?.some(v => v.name.toLowerCase().includes(term))
        )

      return matchesCategory && matchesSearch
    })

    if (!isSearching) return matched

    const scoreProduct = (p: (typeof matched)[number]) => {
      const lowerName = p.name.toLowerCase()
      if (lowerName.startsWith(normalizedQuery)) return 0
      if (lowerName.includes(normalizedQuery)) return 1
      if (searchTerms.every(term => lowerName.includes(term))) return 2
      return 3
    }

    return [...matched].sort((a, b) => scoreProduct(a) - scoreProduct(b))
  }, [products, selectedCategory, searchTerms, isSearching, normalizedQuery])

  const showLoading = !mounted || (isLoading && bundlesLoading)
  const visibleCategories = mounted
    ? (categories || []).filter(c => (c.product_count ?? 1) > 0)
    : []
  const visibleBundles = useMemo(() => {
    if (!mounted || !bundles) return []
    if (selectedCategory !== 'ALL' && selectedCategory !== 'BUNDLES') return []
    return bundles.filter(b => {
      if (searchTerms.length === 0) return true
      return searchTerms.every(term =>
        b.name.toLowerCase().includes(term) ||
        (b.description || '').toLowerCase().includes(term) ||
        b.items.some(item =>
          item.product_name.toLowerCase().includes(term) ||
          item.variant_name.toLowerCase().includes(term)
        )
      )
    })
  }, [mounted, bundles, selectedCategory, searchTerms])

  return (
    <main className="min-h-screen flex flex-col pt-40 pb-0 bg-muted/50">
      <Navbar />

      <div className="flex-grow container mx-auto max-w-7xl px-6 mb-32">
        <div className="text-center mb-14">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/10 border border-primary/20 mb-6 shadow-sm"
          >
            <ShieldCheck className="size-4 text-primary" />
            <span className="text-[10px] font-black tracking-widest uppercase text-primary">Katalog Layanan Resmi</span>
          </motion.div>
          <h1 className="text-4xl md:text-7xl font-black mb-6 text-foreground tracking-tight">
            Semua{' '}
            <span className="bg-clip-text text-transparent bg-gradient-to-br from-primary to-primary/80">
              Paket Premium.
            </span>
          </h1>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto font-medium">
            Temukan berbagai pilihan layanan hiburan terbaik dengan harga yang transparan dan proses instan.
          </p>
        </div>

        {/* Search Bar - Pill Style */}
        <div className="max-w-2xl mx-auto mb-8 relative z-20">
          <div className="relative group">
            <div className="absolute inset-0 bg-gradient-to-r from-primary/20 to-primary/10 blur-2xl group-focus-within:opacity-100 opacity-0 transition-all duration-500" />
            <div className="relative flex items-center bg-background border border-border rounded-full p-2 shadow-xl focus-within:border-primary transition-all">
              <div className="pl-6 pr-4">
                <Search className="size-6 text-slate-400" />
              </div>
              <input
                type="text"
                placeholder="Cari Produk"
                className="w-full bg-transparent border-none py-4 text-xl font-bold text-foreground focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Hapus pencarian"
                  className="mr-2 p-2 rounded-full text-slate-400 hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              )}
              <div className="hidden md:block pr-6">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest bg-muted/50 px-3 py-1.5 rounded-full border border-border">
                  Search
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Category Filter Pills (Only shown if at least 1 non-empty category or bundle exists) */}
        {(visibleCategories.length > 0 || (mounted && (bundles?.length || 0) > 0)) && (
          <div className="flex flex-wrap items-center justify-center gap-2.5 mb-12 relative z-10">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`px-5 py-2.5 rounded-full text-xs sm:text-sm border transition-all duration-200 cursor-pointer ${
                selectedCategory === 'ALL'
                  ? 'bg-primary/10 text-primary border-primary font-bold shadow-sm'
                  : 'bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground font-medium'
              }`}
            >
              Semua Layanan
            </button>
            {mounted && (bundles?.length || 0) > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCategory('BUNDLES')}
                className={`px-5 py-2.5 rounded-full text-xs sm:text-sm border transition-all duration-200 cursor-pointer inline-flex items-center gap-1.5 ${
                  selectedCategory === 'BUNDLES'
                    ? 'bg-primary/10 text-primary border-primary font-bold shadow-sm'
                    : 'bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground font-medium'
                }`}
              >
                <Layers className="size-3.5" />
                Paket Bundling
              </button>
            )}
            {visibleCategories.map(cat => {
              const isActive = selectedCategory === cat.slug
              return (
                <button
                  type="button"
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={`px-5 py-2.5 rounded-full text-xs sm:text-sm border transition-all duration-200 cursor-pointer ${
                    isActive
                      ? 'bg-primary/10 text-primary border-primary font-bold shadow-sm'
                      : 'bg-background text-muted-foreground border-border hover:border-primary/40 hover:text-foreground font-medium'
                  }`}
                >
                  {cat.name}
                </button>
              )
            })}
          </div>
        )}

        {showLoading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="relative size-16">
              <div className="absolute inset-0 border-4 border-primary/20 rounded-full" />
              <div className="absolute inset-0 border-4 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
            <p className="text-muted-foreground font-bold uppercase text-[10px] tracking-[0.3em]">
              Menyiapkan Katalog...
            </p>
          </div>
        ) : (
          <div className="space-y-16">
            {(() => {
              const bundlesSection = visibleBundles.length > 0 && (
                <section className="space-y-6">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5">
                      <div className="bg-primary/10 p-2 rounded-xl border border-primary/20">
                        <Layers className="size-4 text-primary" />
                      </div>
                      <div>
                        <h2 className="text-xl md:text-2xl font-black text-foreground tracking-tight">
                          {isSearching ? 'Paket Bundling Terkait' : 'Paket Bundling Hemat'}
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          Gabungan layanan populer dengan harga jauh lebih murah
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10">
                    {visibleBundles.map((bundle, idx) => {
                      const outOfStock = bundle.stock <= 0
                      const bundleFlash = bundle.flash_sale
                      const effectiveBundlePrice = bundleFlash ? bundleFlash.flash_price : bundle.bundle_price
                      return (
                        <motion.div
                          key={bundle.id}
                          initial={{ opacity: 0, y: 20 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: idx * 0.05 }}
                          className="bg-background rounded-[40px] p-8 md:p-10 border-2 border-primary/20 shadow-sm hover:shadow-2xl hover:shadow-primary/10 transition-all duration-500 hover:-translate-y-4 flex flex-col group relative overflow-hidden h-full"
                        >
                          <div className="flex items-center justify-between mb-6 relative z-10 gap-2">
                            <div className="bg-primary/10 p-4 rounded-[24px] border border-primary/20">
                              <Layers className="size-6 text-primary" />
                            </div>
                            {bundleFlash ? (
                              <div className="bg-amber-500/15 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400 border border-amber-500/30 inline-flex items-center gap-1">
                                <Zap className="size-3 fill-current" />
                                Flash Sale {bundleFlash.savings_percent > 0 ? `${bundleFlash.savings_percent}%` : ''}
                              </div>
                            ) : bundle.savings_amount > 0 ? (
                              <div className="bg-emerald-500/10 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-600 border border-emerald-500/20">
                                {bundle.badge_text || `Hemat ${formatCurrency(bundle.savings_amount)}`}
                              </div>
                            ) : bundle.badge_text ? (
                              <div className="bg-primary/10 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-primary border border-primary/20">
                                {bundle.badge_text}
                              </div>
                            ) : null}
                          </div>

                          <div className="mb-6 relative z-10">
                            <h3 className="text-2xl md:text-3xl font-black text-foreground group-hover:text-primary transition-colors tracking-tight">
                              {bundle.name}
                            </h3>
                            {bundle.description && (
                              <p className="text-xs text-muted-foreground mt-2 line-clamp-2">
                                {bundle.description}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2.5 flex-grow mb-6 relative z-10">
                            {bundle.items.map(item => (
                              <div
                                key={item.id}
                                className="px-4 py-3 rounded-2xl bg-muted/50 border border-border flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="flex items-center gap-2 font-medium text-foreground min-w-0 truncate">
                                  <Check className="size-3.5 text-emerald-600 shrink-0" />
                                  <span className="truncate">
                                    {item.quantity > 1 ? `${item.quantity}x ` : ''}
                                    {item.product_name} ({item.variant_name})
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="p-4 rounded-2xl bg-primary/5 border border-primary/15 mb-6 flex items-center justify-between">
                            <div>
                              <span className="text-[10px] text-muted-foreground uppercase tracking-widest block">
                                {bundleFlash ? 'Harga Flash Sale' : 'Harga Bundle'}
                              </span>
                              {(bundleFlash ? bundle.bundle_price > effectiveBundlePrice : bundle.normal_price > bundle.bundle_price) && (
                                <span className="text-xs text-slate-400 line-through">
                                  {formatCurrency(bundleFlash ? bundle.bundle_price : bundle.normal_price)}
                                </span>
                              )}
                            </div>
                            <div className="text-right">
                              <span className={`text-xl font-black block ${bundleFlash ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`}>
                                {formatCurrency(effectiveBundlePrice)}
                              </span>
                              {bundleFlash && bundleFlash.savings_percent > 0 ? (
                                <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                                  Diskon Flash Sale {bundleFlash.savings_percent}%
                                </span>
                              ) : bundle.savings_percent > 0 ? (
                                <span className="text-[10px] font-bold text-emerald-600">
                                  Diskon {bundle.savings_percent}%
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="pt-6 border-t border-border relative z-10 mt-auto">
                            <button
                              type="button"
                              disabled={outOfStock}
                              onClick={() => {
                                setSelectedBundle(bundle)
                                setIsBundleModalOpen(true)
                              }}
                              className="w-full py-5 bg-primary text-primary-foreground rounded-2xl text-[11px] font-black uppercase tracking-[0.2em] hover:bg-gradient-to-br hover:from-primary hover:to-primary/80 transition-all flex items-center justify-center gap-3 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            >
                              {outOfStock ? 'Stok Bundle Habis' : 'Beli Bundle'}
                              {!outOfStock && <ArrowRight className="size-4" />}
                            </button>
                          </div>
                        </motion.div>
                      )
                    })}
                  </div>
                </section>
              )

              const productsSection = filteredProducts.length > 0 && (
                <section className="space-y-6">
                  {isSearching && visibleBundles.length > 0 && (
                    <div className="flex items-center gap-2.5">
                      <div className="bg-primary/10 p-2 rounded-xl border border-primary/20">
                        <Package className="size-4 text-primary" />
                      </div>
                      <div>
                        <h2 className="text-xl md:text-2xl font-black text-foreground tracking-tight">
                          Produk Ditemukan
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          Menampilkan {filteredProducts.length} layanan yang cocok dengan &ldquo;{search.trim()}&rdquo;
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10">
                    {filteredProducts.map((product, idx) => {
                      const variants = product.variants || []
                      const getEffectivePrice = (v: (typeof variants)[number]) =>
                        v.flash_sale ? v.flash_sale.flash_price : v.price
                      const cheapestVariant = variants.length > 0
                        ? variants.reduce(
                            (min, v) => (getEffectivePrice(v) < getEffectivePrice(min) ? v : min),
                            variants[0],
                          )
                        : null
                      const cheapestFlash = cheapestVariant?.flash_sale ?? null
                      const hasAnyFlashSale = variants.some((v) => Boolean(v.flash_sale))
                      const effectivePrice = cheapestVariant ? getEffectivePrice(cheapestVariant) : 0
                      const isBestSeller = bestSellerIds.has(product.id)
                      const strikeAmount = cheapestFlash
                        ? cheapestVariant?.price
                        : cheapestVariant?.strike_price && cheapestVariant.strike_price > effectivePrice
                          ? cheapestVariant.strike_price
                          : null

                      return (
                        <motion.div
                          key={product.id}
                          initial={{ opacity: 0, y: 20 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: idx * 0.05 }}
                          className="bg-background rounded-[40px] p-8 md:p-10 border border-border shadow-sm hover:shadow-2xl hover:shadow-primary/5 transition-all duration-500 hover:-translate-y-4 flex flex-col group relative overflow-hidden h-full"
                        >
                          {/* Subtle Hover Pattern */}
                          <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-0 group-hover:opacity-[0.02] transition-opacity pointer-events-none" />

                          <div className="flex items-center justify-between mb-8 relative z-10 gap-2">
                            <div className="bg-primary/10 p-4 rounded-[24px] border border-primary/20 group-hover:scale-110 group-hover:rotate-6 transition-all duration-500 shrink-0">
                              <Package className="size-6 text-primary" />
                            </div>
                            {hasAnyFlashSale ? (
                              <div className="bg-amber-500/15 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400 border border-amber-500/30 shadow-sm inline-flex items-center gap-1">
                                <Zap className="size-3 fill-current" />
                                Flash Sale
                              </div>
                            ) : isBestSeller ? (
                              <div className="bg-accent/20 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-accent-foreground border border-accent/20 shadow-sm">
                                Best Seller
                              </div>
                            ) : null}
                          </div>

                          <div className="mb-8 relative z-10">
                            <h3 className="text-3xl font-black text-foreground group-hover:text-primary transition-colors tracking-tight">
                              {product.name}
                            </h3>
                            {((product.total_sales ?? 0) > 0 || (product.review_count ?? 0) > 0) && (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-xs font-semibold text-muted-foreground">
                                {(product.total_sales ?? 0) > 0 && (
                                  <span className="font-bold text-foreground/80">
                                    {formatCompactSoldCount(product.total_sales!)} terjual
                                  </span>
                                )}
                                {(product.total_sales ?? 0) > 0 && (product.review_count ?? 0) > 0 && (
                                  <span className="text-border">•</span>
                                )}
                                {(product.review_count ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-1">
                                    <Star className="size-3.5 text-amber-500 fill-amber-500 shrink-0" />
                                    <span className="font-black text-foreground">
                                      {Number(product.avg_rating || 0).toFixed(1)}/5
                                    </span>
                                    <span>
                                      dari {Number(product.review_count || 0).toLocaleString('id-ID')} ulasan
                                    </span>
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Single Cheapest Variant Box */}
                          <div className="flex-grow mb-8 relative z-10">
                            {cheapestVariant && (
                              <Link
                                href={`/product/${product.slug}?variant=${cheapestVariant.id}`}
                                className="p-5 rounded-3xl bg-muted/50 border border-border flex justify-between items-center group/item hover:bg-primary/10 hover:border-primary/30 transition-all"
                              >
                                <div className="min-w-0 pr-3">
                                  {variants.length > 1 && (
                                    <span className="text-[10px] text-muted-foreground font-normal uppercase tracking-widest block mb-0.5">
                                      Mulai Dari
                                    </span>
                                  )}
                                  <span className="font-black text-foreground text-base group-hover/item:text-primary transition-colors block truncate">
                                    {cheapestVariant.name}
                                  </span>
                                </div>
                                <div className="text-right shrink-0">
                                  {strikeAmount && (
                                    <span className="text-[10px] text-slate-400 line-through block -mb-1">
                                      {formatCurrency(strikeAmount)}
                                    </span>
                                  )}
                                  <span className={`font-black text-base ${cheapestFlash ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`}>
                                    {formatCurrency(effectivePrice)}
                                  </span>
                                </div>
                              </Link>
                            )}
                          </div>

                          <div className="pt-8 border-t border-border relative z-10 mt-auto">
                            <Link
                              href={`/product/${product.slug}`}
                              className="w-full py-5 bg-primary text-primary-foreground rounded-2xl text-[11px] font-black uppercase tracking-[0.2em] hover:bg-gradient-to-br hover:from-primary hover:to-primary/80 transition-all flex items-center justify-center gap-3 shadow-lg"
                            >
                              Lihat Paket Lain
                              <ArrowRight className="size-4" />
                            </Link>
                          </div>
                        </motion.div>
                      )
                    })}
                  </div>
                </section>
              )

              return isSearching ? (
                <>
                  {productsSection}
                  {bundlesSection}
                </>
              ) : (
                <>
                  {bundlesSection}
                  {productsSection}
                </>
              )
            })()}
          </div>
        )}

        {!showLoading && filteredProducts.length === 0 && visibleBundles.length === 0 && (
          <div className="text-center py-32 bg-muted/50 rounded-[40px] border border-dashed border-border">
            <Package className="size-16 text-slate-200 mx-auto mb-6" />
            <p className="text-slate-400 font-black uppercase tracking-widest text-sm">
              Produk tidak ditemukan
            </p>
          </div>
        )}
      </div>

      <BundleCheckoutModal
        key={`${selectedBundle?.id}-${isBundleModalOpen}`}
        isOpen={isBundleModalOpen}
        onClose={() => setIsBundleModalOpen(false)}
        bundle={selectedBundle}
      />

      <Footer />
    </main>
  )
}

export default function ProductPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center bg-muted/50">
          <Loader2 className="size-8 animate-spin text-primary" />
        </main>
      }
    >
      <ProductCatalogContent />
    </Suspense>
  )
}
