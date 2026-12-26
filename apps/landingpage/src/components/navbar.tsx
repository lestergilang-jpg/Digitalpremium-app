'use client'

import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Menu,
  X,
  ShoppingBag,
  Home,
  Package,
  Key,
  Crown,
  BookOpen,
  FileText,
  Bell,
  Clock,
  ShoppingCart,
  Wallet,
  User,
  ChevronDown,
  LogOut,
  Plus,
  Sun,
  Moon,
  MoreHorizontal,
  Coins,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import { useTenant } from '@/hooks/use-tenant'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { useCart } from '@/hooks/use-cart'
import { useSettings } from '@/hooks/use-settings'
import { formatCurrency } from '@/lib/format'
import { formatPointCountdown } from '@/lib/review-reward'
import { sanitizeSvgMarkup } from '@/lib/sanitize'
import type { LandingNavbarConfig } from '@volvecapital/shared/types'
import { useNotification } from '@/hooks/use-notification'
import { NotificationPopover } from './notification-popover'
import { GoogleLoginButton } from './google-login-button'
import dynamic from 'next/dynamic'
import { Product, ProductVariant } from '@/hooks/use-products'

const CheckoutModal = dynamic(() => import('@/components/checkout-modal').then(mod => mod.CheckoutModal), { ssr: false })

interface NavbarProps {
  config?: LandingNavbarConfig | null
  onReopenCheckout?: (data: any) => void
}

export function Navbar({ config: initialConfig }: NavbarProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [config, setConfig] = useState<LandingNavbarConfig | null>(initialConfig || null)
  const [heroBg, setHeroBg] = useState<string | null>(null)
  const pathname = usePathname()
  const { tenantId } = useTenant()
  const { customer, logout } = useCustomerAuth()
  const { totalItems, setIsOpen: setCartOpen } = useCart()
  const [isNotifOpen, setIsNotifOpen] = useState(false)
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const { theme, setTheme } = useTheme()
  const { unreadCount } = useNotification()

  // Modal State inside Navbar for Notifications
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false)
  const [checkoutData, setCheckoutData] = useState<any>(null)

  const handleReopenFromNotif = (data: any) => {
    // We need to construct a minimal product/variant object if they are missing
    const mockProduct = { 
      id: data.productId || 'unknown', 
      name: data.productName || 'Product' 
    } as Product;
    
    const mockVariant = { 
      id: data.variantId || 'unknown', 
      name: data.variantName || 'Variant',
      price: data.price || 0
    } as ProductVariant;

    setSelectedProduct(mockProduct);
    setSelectedVariant(mockVariant);
    setCheckoutData(data);
    setIsCheckoutOpen(true);
  }

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 40)
    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    setIsProfileMenuOpen(false)
  }, [pathname])

  const { data: settings } = useSettings(tenantId)

  useEffect(() => {
    if (initialConfig) {
      setConfig(initialConfig)
    } else if (settings && settings.LANDING_NAVBAR) {
      try {
        setConfig(JSON.parse(settings.LANDING_NAVBAR))
      } catch (e) {
        console.error(e)
      }
    }

    if (settings && settings.LANDING_HERO) {
      try {
        const heroConfig = JSON.parse(settings.LANDING_HERO)
        setHeroBg(heroConfig.backgroundImageUrl || null)
      } catch (e) {
        console.error(e)
      }
    }
  }, [initialConfig, settings])

  const navLinks = [
    { name: 'HOME', href: '/', icon: Home },
    { name: 'PRODUK', href: '/product', icon: Package },
    { name: 'REDEEM', href: '/redeem', icon: Key },
    { name: 'TUTORIAL', href: '/tutorial', icon: BookOpen },
    { name: 'BLOG', href: '/blog', icon: FileText },
  ]

  const mobileNavLinks = customer
    ? navLinks
    : [...navLinks, { name: 'RIWAYAT', href: '/history', icon: Clock }]

  const brandName = config?.logoText || (tenantId ? tenantId.toUpperCase() : '')
  const logoIcon = config?.logoIconEmbed



  const renderLogoIcon = () => {
    if (!logoIcon) {
      return (
        <div className="h-10 w-10 bg-gradient-to-br from-primary to-primary/80 rounded-xl flex items-center justify-center shadow-lg shadow-primary/20 transition-transform">
          <Crown className="size-6 text-white" />
        </div>
      )
    }

    if (logoIcon.startsWith('<svg')) {
      const safeSvg = sanitizeSvgMarkup(logoIcon)
      if (!safeSvg) return null
      const encodedSvg = `data:image/svg+xml;utf8,${encodeURIComponent(safeSvg)}`;
      return (
        <div className={`relative h-11 w-auto flex items-center transition-all duration-500 ${!isTransparent ? 'text-primary' : 'text-white'}`}>
          {/* Mask overlay that takes the exact color of text-primary or text-white */}
          <div 
            className="absolute inset-0 bg-current transition-colors duration-500"
            style={{
              maskImage: `url('${encodedSvg}')`,
              WebkitMaskImage: `url('${encodedSvg}')`,
              maskSize: 'contain',
              maskRepeat: 'no-repeat',
              maskPosition: 'left center',
              WebkitMaskSize: 'contain',
              WebkitMaskRepeat: 'no-repeat',
              WebkitMaskPosition: 'left center',
            }}
          />
          {/* Invisible original SVG just to stretch the container to the perfect intrinsic width */}
          <div 
            className="h-full w-auto opacity-0 [&>svg]:h-full [&>svg]:w-auto pointer-events-none"
            dangerouslySetInnerHTML={{ __html: safeSvg }}
          />
        </div>
      )
    }

    return (
      <div className={`h-11 w-auto flex items-center justify-center transition-colors duration-500 overflow-hidden ${!isTransparent ? 'text-primary' : 'text-white'}`}>
        <img 
          src={logoIcon} 
          alt={brandName} 
          className="h-full w-auto object-contain transition-all duration-500"
          style={{
            transform: 'translateX(-9999px)',
            filter: 'drop-shadow(9999px 0 0 currentColor)'
          }}
        />
      </div>
    )
  }

  // Determine if we should use transparent/white text mode
  // Only use white text at the top if we are on HOME and there is a HERO background
  const isHomePage = pathname === '/'
  const isTransparent = !scrolled && isHomePage && heroBg
  
  const textColorClass = isTransparent ? 'text-white' : 'text-foreground'
  const linkColorClass = isTransparent ? 'text-white hover:text-primary' : 'text-muted-foreground hover:text-primary'
  const activeLinkClass = isTransparent ? 'text-white' : 'text-primary'

  return (
    <>
    <nav 
      className={`fixed top-0 left-0 right-0 z-[100] transition-[background-color,color,box-shadow,border-color,padding,backdrop-filter] duration-[350ms] ease-out ${
        scrolled 
        ? 'bg-background/85 backdrop-blur-md border-b border-border shadow-[0_8px_30px_rgba(10,26,58,0.08)] py-3' 
        : isTransparent
          ? 'bg-transparent py-6 border-b border-transparent'
          : 'bg-background border-b border-border/50 py-5'
      }`}
    >
      <div className="max-w-7xl mx-auto px-6 flex items-center justify-between relative">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-3 group">
          {renderLogoIcon()}
          <span className={`text-xl font-black tracking-tighter ${textColorClass} group-hover:text-primary transition-colors uppercase`}>
            {brandName}
          </span>
        </Link>

        {/* Desktop Menu */}
        <div className="hidden lg:flex items-center gap-10">
          <div className="flex items-center gap-8">
            {navLinks.map((link) => (
              <Link
                key={link.name}
                href={link.href}
                className={`text-xs font-black tracking-[0.2em] transition-colors duration-[250ms] ease-out ${
                  pathname === link.href ? activeLinkClass : linkColorClass
                }`}
              >
                {link.name}
              </Link>
            ))}
          </div>
          
          <div className="flex items-center gap-3">
            {/* Cart Button */}
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              aria-label="Keranjang Belanja"
              className={`size-11 flex items-center justify-center rounded-xl transition-all relative cursor-pointer ${
                isTransparent ? 'text-white bg-background/10 hover:bg-background/20' : 'text-foreground bg-muted/50 hover:bg-muted'
              }`}
            >
              <ShoppingCart className="size-5" />
              {totalItems > 0 && (
                <span className="absolute -top-1 -right-1 size-5 bg-primary text-primary-foreground text-[10px] font-black flex items-center justify-center rounded-full border-2 border-background">
                  {totalItems}
                </span>
              )}
            </button>

            {/* Unified Profile / Utility Dropdown */}
            <div ref={profileMenuRef} className="relative">
              {customer ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsProfileMenuOpen((prev) => !prev)
                    setIsNotifOpen(false)
                  }}
                  className={`relative flex items-center gap-2.5 pl-2 pr-3 py-1.5 rounded-2xl border transition-all cursor-pointer ${
                    isTransparent
                      ? 'border-white/20 bg-background/90 text-foreground hover:bg-background shadow-sm'
                      : 'border-border bg-muted/40 hover:bg-muted text-foreground'
                  }`}
                >
                  {customer.avatar_url ? (
                    <img
                      src={customer.avatar_url}
                      alt={customer.full_name}
                      referrerPolicy="no-referrer"
                      className="size-8 rounded-full object-cover border border-border/60 shrink-0"
                    />
                  ) : (
                    <div className="size-8 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                      <User className="size-4" />
                    </div>
                  )}
                  <div className="text-left leading-tight">
                    <p className="text-xs font-black text-foreground max-w-[96px] truncate">
                      {customer.full_name}
                    </p>
                    <p className="text-[10px] font-bold text-primary flex items-center gap-1">
                      <Wallet className="size-2.5" />
                      {formatCurrency(customer.wallet_balance || 0)}
                      {(customer.points_balance || 0) > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          • {customer.points_balance!.toLocaleString('id-ID')} Pts
                        </span>
                      )}
                    </p>
                  </div>
                  <ChevronDown
                    className={`size-3.5 text-muted-foreground transition-transform duration-200 ${
                      isProfileMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                  {unreadCount > 0 && (
                    <span
                      className="absolute -top-1 -right-1 size-3 rounded-full bg-primary border-2 border-background"
                      title={`${unreadCount} notifikasi baru`}
                    />
                  )}
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <GoogleLoginButton label="Masuk" className="px-3.5 py-2.5 rounded-2xl" />
                  <button
                    type="button"
                    onClick={() => {
                      setIsProfileMenuOpen((prev) => !prev)
                      setIsNotifOpen(false)
                    }}
                    aria-label="Menu Tambahan"
                    className={`relative size-11 flex items-center justify-center rounded-xl transition-all cursor-pointer ${
                      isTransparent
                        ? 'text-white bg-background/10 hover:bg-background/20'
                        : 'text-foreground bg-muted/50 hover:bg-muted'
                    }`}
                  >
                    <MoreHorizontal className="size-5" />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 size-3 rounded-full bg-primary border-2 border-background" />
                    )}
                  </button>
                </div>
              )}

              <AnimatePresence>
                {isProfileMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.96 }}
                    transition={{ duration: 0.16 }}
                    className="absolute right-0 top-full mt-2.5 w-72 rounded-3xl bg-background border border-border shadow-2xl overflow-hidden z-[120]"
                  >
                    {customer && (
                      <div className="p-4 border-b border-border bg-muted/30 space-y-3">
                        <div className="flex items-center gap-3">
                          {customer.avatar_url ? (
                            <img
                              src={customer.avatar_url}
                              alt={customer.full_name}
                              referrerPolicy="no-referrer"
                              className="size-10 rounded-full object-cover border border-border shrink-0"
                            />
                          ) : (
                            <div className="size-10 rounded-full bg-primary/15 text-primary flex items-center justify-center font-black text-sm shrink-0">
                              {(customer.full_name?.[0] || 'U').toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-sm font-black text-foreground truncate">{customer.full_name}</p>
                              {customer.member_level?.current_level && (
                                <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-primary/15 text-primary uppercase tracking-wider shrink-0">
                                  {customer.member_level.current_level.name}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground truncate">{customer.email}</p>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-background border border-border">
                            <div>
                              <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Saldo Dompet</p>
                              <p className="text-sm font-black text-primary">{formatCurrency(customer.wallet_balance || 0)}</p>
                            </div>
                            <Link
                              href="/account?tab=wallet"
                              onClick={() => setIsProfileMenuOpen(false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-[11px] font-black hover:bg-primary/90 transition-colors"
                            >
                              <Plus className="size-3" /> Top Up
                            </Link>
                          </div>
                          <Link
                            href="/account?tab=points"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/20 hover:bg-amber-500/15 transition-colors"
                          >
                            <div>
                              <p className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400">Poin Belanja</p>
                              <p className="text-xs font-black text-foreground">
                                {(customer.points_balance || 0).toLocaleString('id-ID')} Poin
                              </p>
                            </div>
                            {(() => {
                              const cd = formatPointCountdown(customer.nearest_points_expires_at)
                              if (cd) {
                                return (
                                  <span
                                    className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                      cd.isUrgent ? 'bg-rose-500 text-white' : 'bg-amber-500 text-white'
                                    }`}
                                  >
                                    Hangus {cd.compact}
                                  </span>
                                )
                              }
                              return (
                                <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">Lihat</span>
                              )
                            })()}
                          </Link>
                        </div>
                      </div>
                    )}

                    <div className="p-2 space-y-0.5 text-xs font-bold">
                      {customer && (
                        <>
                          <Link
                            href="/account?tab=orders"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                          >
                            <ShoppingBag className="size-4 text-primary" />
                            <span>Pesanan &amp; Ulasan</span>
                          </Link>
                          <Link
                            href="/account?tab=wallet"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                          >
                            <Wallet className="size-4 text-primary" />
                            <span>Dompet &amp; Mutasi</span>
                          </Link>
                          <Link
                            href="/account?tab=points"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center justify-between px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                          >
                            <span className="flex items-center gap-3">
                              <Coins className="size-4 text-amber-500" />
                              <span>Poin &amp; Masa Berlaku</span>
                            </span>
                            {(customer.points_balance || 0) > 0 && (
                              <span className="text-[10px] font-black text-amber-600 dark:text-amber-400">
                                {customer.points_balance!.toLocaleString('id-ID')}
                              </span>
                            )}
                          </Link>
                          <Link
                            href="/account?tab=level"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center justify-between px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                          >
                            <span className="flex items-center gap-3">
                              <Crown className="size-4 text-amber-500" />
                              <span>Level &amp; Benefit Nasabah</span>
                            </span>
                            {customer.member_level?.current_level && (
                              <span className="text-[10px] font-black text-primary">
                                {customer.member_level.current_level.discount_percent > 0
                                  ? `-${customer.member_level.current_level.discount_percent}%`
                                  : customer.member_level.current_level.name.replace('Nasabah ', '')}
                              </span>
                            )}
                          </Link>
                          <Link
                            href="/account?tab=profile"
                            onClick={() => setIsProfileMenuOpen(false)}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                          >
                            <User className="size-4 text-primary" />
                            <span>Profil &amp; WhatsApp</span>
                          </Link>
                        </>
                      )}

                      {!customer && (
                        <Link
                          href="/history"
                          onClick={() => setIsProfileMenuOpen(false)}
                          className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors"
                        >
                          <Clock className="size-4 text-primary" />
                          <span>Riwayat Transaksi</span>
                        </Link>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setIsProfileMenuOpen(false)
                          setIsNotifOpen(true)
                        }}
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-3">
                          <Bell className="size-4 text-primary" />
                          <span>Notifikasi</span>
                        </span>
                        {unreadCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-black">
                            {unreadCount}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-foreground hover:bg-muted transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-3">
                          {theme === 'dark' ? (
                            <Moon className="size-4 text-primary" />
                          ) : (
                            <Sun className="size-4 text-primary" />
                          )}
                          <span>Mode Tampilan</span>
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg bg-muted text-muted-foreground">
                          {theme === 'dark' ? 'Gelap' : 'Terang'}
                        </span>
                      </button>
                    </div>

                    {customer && (
                      <div className="p-2 border-t border-border">
                        <button
                          type="button"
                          onClick={() => {
                            setIsProfileMenuOpen(false)
                            logout()
                            toast.success('Berhasil keluar dari akun')
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                        >
                          <LogOut className="size-4" />
                          <span>Keluar</span>
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Mobile Toggle */}
        <div className="flex items-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            aria-label="Keranjang Belanja"
            className={`size-10 flex items-center justify-center rounded-xl transition-all relative cursor-pointer ${
              isTransparent ? 'text-white bg-background/10 hover:bg-background/20' : 'text-foreground bg-muted/50 hover:bg-muted'
            }`}
          >
            <ShoppingCart className="size-5" />
            {totalItems > 0 && (
              <span className="absolute -top-1 -right-1 size-5 bg-primary text-primary-foreground text-[10px] font-black flex items-center justify-center rounded-full border-2 border-background">
                {totalItems}
              </span>
            )}
          </button>

          <button 
            className={`relative size-10 flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
              isTransparent ? 'text-white bg-background/10 hover:bg-background/20' : 'text-foreground bg-muted/50 hover:bg-muted'
            }`}
            onClick={() => setIsOpen(!isOpen)}
            aria-label="Buka Menu"
          >
            {isOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            {unreadCount > 0 && !isOpen && (
              <span className="absolute -top-1 -right-1 size-3 rounded-full bg-primary border-2 border-background" />
            )}
          </button>
        </div>

        <NotificationPopover 
          isOpen={isNotifOpen} 
          onClose={() => setIsNotifOpen(false)}
          onReopenCheckout={handleReopenFromNotif}
        />
      </div>

      {/* Mobile/Tablet Menu */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="lg:hidden bg-background border-t border-border/50 overflow-hidden shadow-2xl"
          >
            <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
              {customer ? (
                <Link
                  href="/account"
                  onClick={() => setIsOpen(false)}
                  className="flex items-center justify-between p-4 rounded-3xl border border-primary/20 bg-primary/5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {customer.avatar_url ? (
                      <img src={customer.avatar_url} alt={customer.full_name} referrerPolicy="no-referrer" className="size-10 rounded-full object-cover shrink-0" />
                    ) : (
                      <div className="size-10 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                        <User className="size-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-black text-sm text-foreground truncate">{customer.full_name}</p>
                      <p className="text-xs font-bold text-primary">
                        Saldo: {formatCurrency(customer.wallet_balance || 0)} • {(customer.points_balance || 0).toLocaleString('id-ID')} Poin
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-black text-primary uppercase tracking-wider shrink-0">Akun Saya</span>
                </Link>
              ) : (
                <GoogleLoginButton label="Masuk dengan Google" className="w-full py-3.5 rounded-2xl" />
              )}

              <div className="grid grid-cols-2 gap-2.5">
                {mobileNavLinks.map((link) => (
                  <Link
                    key={link.name}
                    href={link.href}
                    onClick={() => setIsOpen(false)}
                    className="flex items-center gap-3 p-3.5 rounded-2xl bg-muted/50 text-foreground font-black text-xs hover:bg-primary/10 hover:text-primary transition-all"
                  >
                    <div className="size-8 bg-background rounded-xl flex items-center justify-center shadow-sm shrink-0">
                      <link.icon className="size-4 text-primary" />
                    </div>
                    <span className="truncate">{link.name}</span>
                  </Link>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false)
                    setIsNotifOpen(true)
                  }}
                  className="flex items-center justify-between p-3.5 rounded-2xl bg-muted/50 text-foreground font-black text-xs cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Bell className="size-4 text-primary" />
                    <span>Notifikasi</span>
                  </span>
                  {unreadCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-black">
                      {unreadCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                  className="flex items-center justify-between p-3.5 rounded-2xl bg-muted/50 text-foreground font-black text-xs cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {theme === 'dark' ? <Moon className="size-4 text-primary" /> : <Sun className="size-4 text-primary" />}
                    <span>{theme === 'dark' ? 'Gelap' : 'Terang'}</span>
                  </span>
                </button>
              </div>

              <Link 
                href="/product"
                onClick={() => setIsOpen(false)}
                className="w-full flex items-center justify-center gap-2 px-6 py-4 bg-primary text-primary-foreground rounded-2xl font-black text-xs tracking-widest shadow-xl shadow-primary/20 active:scale-95 transition-all"
              >
                <ShoppingBag className="size-5" />
                MULAI BELI
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>

    {isCheckoutOpen && (
      <CheckoutModal 
        isOpen={isCheckoutOpen}
        onClose={() => {
          setIsCheckoutOpen(false)
          setCheckoutData(null)
        }}
        product={selectedProduct}
        variant={selectedVariant}
        initialData={checkoutData}
      />
    )}
    </>
  )
}
