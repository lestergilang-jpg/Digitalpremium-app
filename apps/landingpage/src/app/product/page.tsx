'use client'

import { motion } from 'framer-motion'
import { Package, Zap, ArrowRight, Search, ShieldCheck, Loader2 } from 'lucide-react'
import { useProducts, useProductCategories } from '@/hooks/use-products'
import { useTenant } from '@/hooks/use-tenant'
import { formatCurrency } from '@/lib/format'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState, useMemo, useEffect } from 'react'

function ProductCatalogContent() {
  const { tenantId } = useTenant()
  const searchParams = useSearchParams()
  const initialCategory = searchParams.get('category') || 'ALL'

  const { data: products, isLoading } = useProducts(tenantId)
  const { data: categories } = useProductCategories(tenantId)
  const [mounted, setMounted] = useState(false)
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory)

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

  const searchTerms = search.toLowerCase().split(' ').filter(Boolean)
  const filteredProducts = products?.filter(p => {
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
  }) || []

  const showLoading = !mounted || isLoading
  const visibleCategories = mounted
    ? (categories || []).filter(c => (c.product_count ?? 1) > 0)
    : []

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
              <div className="hidden md:block pr-6">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest bg-muted/50 px-3 py-1.5 rounded-full border border-border">
                  Search
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Category Filter Pills (Only shown if at least 1 non-empty category exists) */}
        {visibleCategories.length > 0 && (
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
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10">
            {filteredProducts.map((product, idx) => {
              const variants = product.variants || []
              const cheapestVariant = variants.length > 0
                ? variants.reduce((min, v) => (v.price < min.price ? v : min), variants[0])
                : null
              const isBestSeller = bestSellerIds.has(product.id)
              const hasStrike =
                cheapestVariant?.strike_price &&
                cheapestVariant.strike_price > cheapestVariant.price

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

                  <div className="flex items-center justify-between mb-8 relative z-10">
                    <div className="bg-primary/10 p-4 rounded-[24px] border border-primary/20 group-hover:scale-110 group-hover:rotate-6 transition-all duration-500">
                      <Package className="size-6 text-primary" />
                    </div>
                    {isBestSeller && (
                      <div className="bg-accent/20 px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest text-accent-foreground border border-accent/20 shadow-sm">
                        Best Seller
                      </div>
                    )}
                  </div>

                  <div className="mb-8 relative z-10">
                    <h3 className="text-3xl font-black text-foreground group-hover:text-primary transition-colors tracking-tight">
                      {product.name}
                    </h3>
                    <div className="flex items-center gap-1.5 mt-2">
                      <Zap className="size-4 text-primary fill-primary" />
                      <span className="text-[11px] text-slate-400 font-normal uppercase tracking-widest">
                        Premium Service
                      </span>
                    </div>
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
                          {hasStrike && cheapestVariant.strike_price && (
                            <span className="text-[10px] text-slate-400 line-through block -mb-1">
                              {formatCurrency(cheapestVariant.strike_price)}
                            </span>
                          )}
                          <span className="text-primary font-black text-base">
                            {formatCurrency(cheapestVariant.price)}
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
                      Mulai Berlangganan
                      <ArrowRight className="size-4" />
                    </Link>
                  </div>
                </motion.div>
              )
            })}
          </div>
        )}

        {!showLoading && filteredProducts.length === 0 && (
          <div className="text-center py-32 bg-muted/50 rounded-[40px] border border-dashed border-border">
            <Package className="size-16 text-slate-200 mx-auto mb-6" />
            <p className="text-slate-400 font-black uppercase tracking-widest text-sm">
              Produk tidak ditemukan
            </p>
          </div>
        )}
      </div>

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
