'use client'

import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Crown,
  Flame,
  Gift,
  Key,
  Loader2,
  LogOut,
  MessageCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  User,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Footer } from '@/components/footer'
import { AccountAffiliateTab, AffiliateSummaryData } from '@/components/account-affiliate-tab'
import { GoogleLoginButton } from '@/components/google-login-button'
import { Navbar } from '@/components/navbar'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import {
  MemberLevelDefinition,
  getMemberLevelBadgeClass,
  getMemberLevelCardGradient,
  isLightMemberLevelTheme,
} from '@/lib/member-level'
import { formatPointCountdown } from '@/lib/review-reward'

const ADMIN_COMPLAINT_WHATSAPP = '6285161377039'
const TOPUP_PRESETS = [10000, 20000, 50000, 100000, 250000, 500000]
const QUICK_REVIEW_TAGS = ['Proses Instan', 'Harga Termurah', 'Akun Stabil', 'Seller Ramah']
const ORDERS_PER_PAGE = 10

function AccountContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { customer, isLoading: authLoading, refreshProfile, updateProfile, logout } = useCustomerAuth()
  const handledTopupRef = useRef<string | null>(null)

  const initialTab =
    (searchParams.get('tab') as 'orders' | 'wallet' | 'points' | 'level' | 'affiliate' | 'profile') || 'orders'
  const [activeTab, setActiveTab] = useState<'orders' | 'wallet' | 'points' | 'level' | 'affiliate' | 'profile'>(
    initialTab,
  )

  useEffect(() => {
    const tabParam = searchParams.get('tab')
    if (
      tabParam === 'orders' ||
      tabParam === 'wallet' ||
      tabParam === 'points' ||
      tabParam === 'level' ||
      tabParam === 'affiliate' ||
      tabParam === 'profile'
    ) {
      setActiveTab(tabParam)
    }
  }, [searchParams])

  const [purchases, setPurchases] = useState<any[]>([])
  const [ordersPage, setOrdersPage] = useState(1)
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [isLoadingPage, setIsLoadingPage] = useState(false)
  const ordersPageRef = useRef(1)
  const [cancelingOrderNumber, setCancelingOrderNumber] = useState<string | null>(null)
  const [walletData, setWalletData] = useState<{
    balance: number
    first_topup_bonus?: {
      enabled: boolean
      eligible: boolean
      already_claimed: boolean
      bonus_percent: number
      min_topup_amount: number
      max_bonus_points: number | null
    }
    ledger: any[]
    topups: any[]
  } | null>(null)
  const [pointsData, setPointsData] = useState<{
    active_points: number
    expiring_soon_points: number
    nearest_expires_at: string | null
    max_points_discount_percent: number
    min_order_for_points: number
    active_lots: any[]
    ledger: any[]
  } | null>(null)
  const [memberLevelsCatalog, setMemberLevelsCatalog] = useState<MemberLevelDefinition[]>([])
  const [memberLevelRules, setMemberLevelRules] = useState<{
    inactivity_downgrade_days: number
    inactivity_warning_days: number
    recovery_mode: string
    count_basis?: string
  } | null>(null)
  const [affiliateData, setAffiliateData] = useState<AffiliateSummaryData | null>(null)
  const [affiliateError, setAffiliateError] = useState<string | null>(null)
  const [isLoadingData, setIsLoadingData] = useState(false)

  // Topup form
  const [topupAmount, setTopupAmount] = useState<number>(50000)
  const [isTopupSubmitting, setIsTopupSubmitting] = useState(false)

  // Profile form
  const [fullName, setFullName] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [isSavingProfile, setIsSavingProfile] = useState(false)

  // Review modal state
  const [reviewTarget, setReviewTarget] = useState<any | null>(null)
  const [reviewRating, setReviewRating] = useState(5)
  const [reviewComment, setReviewComment] = useState('')
  const [reviewTags, setReviewTags] = useState<string[]>([])
  const [reviewAnon, setReviewAnon] = useState(false)
  const [rewardOption, setRewardOption] = useState<'LIFETIME' | '7D' | '3D'>('3D')
  const [isSubmittingReview, setIsSubmittingReview] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const nearestExpiresAt =
    pointsData?.nearest_expires_at ?? customer?.nearest_points_expires_at ?? null
  const nearestCountdown = formatPointCountdown(nearestExpiresAt, nowMs)
  const timedPointsTotal = (pointsData?.active_lots || []).reduce(
    (sum: number, lot: any) => (lot?.expires_at ? sum + Number(lot.amount_remaining || 0) : sum),
    0,
  )

  useEffect(() => {
    if (!nearestExpiresAt) return
    setNowMs(Date.now())
    const timer = setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [nearestExpiresAt])

  const loadAccountData = useCallback(async (pageOverride?: number) => {
    if (!customer) return
    const targetPage = pageOverride ?? ordersPageRef.current ?? 1
    setIsLoadingData(true)
    setAffiliateError(null)
    try {
      const [purchasesRes, walletRes, pointsRes, memberLevelsRes, affiliateResult] = await Promise.all([
        api.get('/public/customer/purchases', {
          params: { limit: ORDERS_PER_PAGE, offset: (targetPage - 1) * ORDERS_PER_PAGE },
        }),
        api.get('/public/customer/wallet'),
        api.get('/public/customer/points'),
        api.get('/public/member-levels').catch(() => ({ data: null })),
        api
          .get('/public/customer/affiliate/summary')
          .then((res) => ({ data: res.data, error: null as string | null }))
          .catch((err: unknown) => {
            const msg =
              (err as { response?: { data?: { message?: string } }; message?: string })?.response?.data?.message ||
              (err as { message?: string })?.message ||
              'Gagal memuat data affiliate'
            return { data: null, error: msg }
          }),
      ])
      const payload = purchasesRes.data
      const items = Array.isArray(payload) ? payload : payload?.items || []
      const totalCount = Array.isArray(payload) ? items.length : Number(payload?.total ?? items.length)
      setPurchases(items)
      setOrdersTotal(totalCount)
      ordersPageRef.current = targetPage
      setOrdersPage(targetPage)
      setWalletData(walletRes.data || null)
      setPointsData(pointsRes.data || null)
      if (memberLevelsRes?.data) {
        setMemberLevelsCatalog(memberLevelsRes.data.levels || [])
        setMemberLevelRules(memberLevelsRes.data.rules || null)
      }
      if (affiliateResult.data) {
        setAffiliateData(affiliateResult.data)
        setAffiliateError(null)
      } else if (affiliateResult.error) {
        setAffiliateError(affiliateResult.error)
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingData(false)
    }
  }, [customer])

  const handleChangeOrdersPage = async (nextPage: number) => {
    const totalPages = Math.max(1, Math.ceil(ordersTotal / ORDERS_PER_PAGE))
    if (nextPage < 1 || nextPage > totalPages || nextPage === ordersPage || isLoadingPage) return
    setIsLoadingPage(true)
    try {
      const { data } = await api.get('/public/customer/purchases', {
        params: { limit: ORDERS_PER_PAGE, offset: (nextPage - 1) * ORDERS_PER_PAGE },
      })
      const items = Array.isArray(data) ? data : data?.items || []
      const totalCount = Array.isArray(data) ? items.length : Number(data?.total ?? ordersTotal)
      setPurchases(items)
      setOrdersTotal(totalCount)
      ordersPageRef.current = nextPage
      setOrdersPage(nextPage)
    } catch {
      toast.error('Gagal memuat halaman pesanan')
    } finally {
      setIsLoadingPage(false)
    }
  }

  const handleCancelCartOrder = async (orderNumber: string) => {
    if (!orderNumber || cancelingOrderNumber) return
    setCancelingOrderNumber(orderNumber)
    try {
      const { data } = await api.post(`/public/customer/orders/${encodeURIComponent(orderNumber)}/cancel`)
      toast.success(data?.message || 'Pesanan dibatalkan')
      await Promise.all([loadAccountData(), refreshProfile()])
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gagal membatalkan pesanan')
    } finally {
      setCancelingOrderNumber(null)
    }
  }

  useEffect(() => {
    if (customer) {
      setFullName(customer.full_name === '-' ? '' : customer.full_name)
      setWhatsapp(customer.whatsapp || '')
      loadAccountData()
    }
  }, [customer, loadAccountData])

  // Poll topup return from DOKU (legacy callback URL support, deduplicated)
  useEffect(() => {
    const topupOrderId = searchParams.get('topup_order_id')
    if (!topupOrderId || !customer) return
    if (handledTopupRef.current === topupOrderId) return
    handledTopupRef.current = topupOrderId
    setActiveTab('wallet')
    let active = true
    ;(async () => {
      try {
        const res = await api.get(`/public/payment/status/${encodeURIComponent(topupOrderId)}`)
        if (active && res.data?.payment_status === 'PAID') {
          const grantedBonus = Number(res.data?.bonus_points_granted || 0)
          toast.success(
            grantedBonus > 0
              ? `Top up saldo berhasil + Bonus ${grantedBonus.toLocaleString('id-ID')} Poin Lifetime masuk!`
              : 'Top up saldo berhasil masuk!',
            { id: `topup-paid-${topupOrderId}` },
          )
          await Promise.all([refreshProfile(), loadAccountData()])
          if (active) {
            router.replace('/account?tab=wallet', { scroll: false })
          }
        }
      } catch {
        // ignore
      }
    })()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, customer?.id])

  const handleTopup = async () => {
    if (topupAmount < 10000) {
      toast.error('Minimal top up Rp 10.000')
      return
    }
    setIsTopupSubmitting(true)
    try {
      const { data } = await api.post('/public/customer/wallet/topup', { amount: topupAmount })
      if (data.payment_url) {
        window.location.href = data.payment_url
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gagal membuat tagihan top up')
      setIsTopupSubmitting(false)
    }
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (fullName.trim().length < 2) {
      toast.error('Nama tampilan minimal 2 karakter')
      return
    }
    setIsSavingProfile(true)
    try {
      const payload: { full_name: string; whatsapp?: string } = { full_name: fullName.trim() }
      if (!customer?.whatsapp_locked && whatsapp.trim()) {
        payload.whatsapp = whatsapp.trim()
      }
      const updated = await updateProfile(payload)
      const synced = Number(updated?.synced_orders_count || 0)
      if (synced > 0) {
        toast.success(`Profil diperbarui & ${synced} pesanan lama berhasil disinkronkan!`)
      } else {
        toast.success('Profil akun berhasil diperbarui!')
      }
      await Promise.all([loadAccountData(), refreshProfile()])
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gagal memperbarui profil')
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleSubmitReview = async () => {
    if (!reviewTarget) return
    setIsSubmittingReview(true)
    try {
      const { data } = await api.post('/public/customer/reviews', {
        voucher_id: reviewTarget.id,
        rating: reviewRating,
        comment: reviewComment.trim(),
        quick_tags: reviewTags,
        is_anonymous: reviewAnon,
        reward_option: rewardOption,
      })
      toast.success(data?.message || 'Ulasan Anda berhasil diterbitkan!')
      if (Number(data?.reward_granted || 0) === 0 && data?.reward_note) {
        toast.info(data.reward_note)
      }
      setReviewTarget(null)
      setReviewComment('')
      setReviewTags([])
      setReviewRating(5)
      setReviewAnon(false)
      await Promise.all([loadAccountData(), refreshProfile()])
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gagal mengirim ulasan')
    } finally {
      setIsSubmittingReview(false)
    }
  }

  return (
    <main className="min-h-screen flex flex-col pt-36 pb-0 bg-background">
      <Navbar />

      <div className="flex-grow container mx-auto max-w-5xl px-6 mb-28">
        {authLoading ? (
          <div className="py-24 flex flex-col items-center gap-4">
            <Loader2 className="size-10 animate-spin text-primary" />
            <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Memuat Akun...</p>
          </div>
        ) : !customer ? (
          <div className="max-w-lg mx-auto rounded-[36px] border border-border bg-background p-10 text-center space-y-6 shadow-xl">
            <div className="size-16 rounded-2xl bg-primary/10 text-primary mx-auto flex items-center justify-center">
              <User className="size-8" />
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-black text-foreground">Masuk ke Akun Member</h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Tautkan akun Google untuk top up saldo dompet, bayar instan 0 detik, kelola keranjang, dan tulis ulasan produk.
              </p>
            </div>
            <GoogleLoginButton label="Masuk / Daftar dengan Google" returnPath="/account" className="w-full py-3.5 text-sm" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Unified Level-Themed Customer Dashboard & Nasabah Card */}
            {(() => {
              const ml = customer.member_level
              const cur = ml?.current_level
              const next = ml?.next_level
              const isLight = isLightMemberLevelTheme(cur?.badge_theme)
              return (
                <div
                  className={`rounded-[32px] border p-5 sm:p-7 md:p-8 relative overflow-hidden space-y-6 ${
                    isLight ? 'shadow-sm' : 'shadow-xl'
                  } ${getMemberLevelCardGradient(cur?.badge_theme)}`}
                >
                  {/* Subtle ambient glow (exclusive colored themes only) */}
                  {!isLight && (
                    <>
                      <div className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-white/10 blur-3xl" />
                      <div className="pointer-events-none absolute -bottom-24 -left-16 size-64 rounded-full bg-black/25 blur-3xl" />
                    </>
                  )}

                  {/* Row 1: Identity + Level Badge + Top Up & Logout */}
                  <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      {customer.avatar_url ? (
                        <img
                          src={customer.avatar_url}
                          alt={customer.full_name}
                          referrerPolicy="no-referrer"
                          className={`size-14 sm:size-16 rounded-2xl object-cover border-2 shadow-sm shrink-0 ${
                            isLight ? 'border-border' : 'border-white/25'
                          }`}
                        />
                      ) : (
                        <div
                          className={`size-14 sm:size-16 rounded-2xl border flex items-center justify-center font-black text-2xl shrink-0 ${
                            isLight
                              ? 'bg-primary/10 border-border text-primary'
                              : 'bg-white/15 border-white/25 text-white'
                          }`}
                        >
                          {(customer.full_name[0] || 'U').toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h1
                            className={`text-xl sm:text-2xl font-black tracking-tight truncate ${
                              isLight ? 'text-foreground' : 'text-white'
                            }`}
                          >
                            {customer.full_name}
                          </h1>
                          <button
                            type="button"
                            onClick={() => setActiveTab('level')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[10px] font-black uppercase tracking-widest cursor-pointer transition-colors ${
                              isLight
                                ? 'bg-muted/80 hover:bg-muted border-border text-muted-foreground'
                                : 'bg-white/15 hover:bg-white/25 border-white/20 backdrop-blur-sm text-white'
                            }`}
                          >
                            <Crown className="size-3 shrink-0" />
                            <span>{cur?.name || 'Nasabah Reguler'}</span>
                            {(cur?.discount_percent ?? 0) > 0 && (
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[9px] ${
                                  isLight ? 'bg-primary/15 text-primary' : 'bg-white/20 text-white'
                                }`}
                              >
                                -{cur?.discount_percent}%
                              </span>
                            )}
                          </button>
                        </div>
                        <div
                          className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${
                            isLight ? 'text-muted-foreground' : 'text-white/75'
                          }`}
                        >
                          <span className="truncate">{customer.email}</span>
                          {!customer.whatsapp && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('profile')}
                              className={`font-bold hover:underline cursor-pointer ${
                                isLight ? 'text-amber-600 dark:text-amber-400' : 'text-amber-300'
                              }`}
                            >
                              + Lengkapi WhatsApp
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => setActiveTab('wallet')}
                        className={`h-10 px-4 rounded-xl text-xs font-black tracking-wide flex items-center gap-1.5 shadow-sm cursor-pointer transition-all whitespace-nowrap ${
                          isLight
                            ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                            : 'bg-white text-slate-950 hover:bg-white/90'
                        }`}
                      >
                        <Plus className="size-3.5 stroke-[2.5]" />
                        <span>Top Up Saldo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          logout()
                          toast.success('Berhasil keluar dari akun')
                        }}
                        className={`h-10 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                          isLight
                            ? 'bg-background hover:bg-muted border-border text-muted-foreground'
                            : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                        }`}
                        title="Keluar"
                      >
                        <LogOut className="size-3.5" />
                        <span className="hidden sm:inline">Keluar</span>
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Clean 4-Tile Bento Stats (Wallet, Points, Auto Discount, Bonus Review & Retention) */}
                  <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab('wallet')}
                      className={`rounded-2xl border p-4 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-background hover:bg-muted/40 border-border shadow-xs'
                          : 'bg-white/10 hover:bg-white/15 border-white/15 backdrop-blur-sm'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-black uppercase tracking-widest ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        Saldo Dompet
                      </span>
                      <span
                        className={`text-lg sm:text-xl font-black mt-1 truncate ${
                          isLight ? 'text-primary' : 'text-white'
                        }`}
                      >
                        {formatCurrency(walletData?.balance ?? customer.wallet_balance ?? 0)}
                      </span>
                      <span
                        className={`text-[11px] mt-1 truncate ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        Aktif selamanya • Instan
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('points')}
                      className={`rounded-2xl border p-4 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-amber-500/10 hover:bg-amber-500/15 border-amber-500/25'
                          : 'bg-white/10 hover:bg-white/15 border-white/15 backdrop-blur-sm'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[10px] font-black uppercase tracking-widest ${
                            isLight ? 'text-amber-500' : 'text-white/70'
                          }`}
                        >
                          Poin Belanja
                        </span>
                        {nearestCountdown && (
                          <span
                            className={`size-2 rounded-full animate-pulse shrink-0 ${
                              nearestCountdown.isUrgent
                                ? isLight
                                  ? 'bg-rose-500'
                                  : 'bg-rose-400'
                                : isLight
                                  ? 'bg-amber-500'
                                  : 'bg-amber-300'
                            }`}
                          />
                        )}
                      </div>
                      <span
                        className={`text-lg sm:text-xl font-black mt-1 truncate ${
                          isLight ? 'text-foreground' : 'text-white'
                        }`}
                      >
                        {(pointsData?.active_points ?? customer.points_balance ?? 0).toLocaleString('id-ID')}{' '}
                        <span
                          className={`text-xs font-bold ${
                            isLight ? 'text-amber-500' : 'text-amber-300'
                          }`}
                        >
                          Pts
                        </span>
                      </span>
                      {nearestCountdown ? (
                        <span
                          className={`text-[11px] font-bold flex items-center gap-1 mt-1 truncate ${
                            isLight ? 'text-amber-500' : 'text-amber-200'
                          }`}
                        >
                          <Clock className="size-3 shrink-0" />
                          <span className="truncate">Hangus {nearestCountdown.text}</span>
                        </span>
                      ) : (
                        <span
                          className={`text-[11px] mt-1 truncate ${
                            isLight ? 'text-amber-500/90' : 'text-white/70'
                          }`}
                        >
                          1 Poin = Rp 1 diskon
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('level')}
                      className={`rounded-2xl border p-4 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-background hover:bg-muted/40 border-border shadow-xs'
                          : 'bg-white/10 hover:bg-white/15 border-white/15 backdrop-blur-sm'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-black uppercase tracking-widest ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        Diskon Member
                      </span>
                      <span
                        className={`text-lg sm:text-xl font-black mt-1 ${
                          isLight ? 'text-foreground' : 'text-white'
                        }`}
                      >
                        {cur?.discount_percent ?? 0}%
                      </span>
                      <span
                        className={`text-[11px] mt-1 truncate ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        Otomatis semua produk
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('level')}
                      className={`rounded-2xl border p-4 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                        isLight
                          ? 'bg-background hover:bg-muted/40 border-border shadow-xs'
                          : 'bg-white/10 hover:bg-white/15 border-white/15 backdrop-blur-sm'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-black uppercase tracking-widest ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        Bonus Ulasan
                      </span>
                      <span
                        className={`text-lg sm:text-xl font-black mt-1 ${
                          isLight ? 'text-foreground' : 'text-white'
                        }`}
                      >
                        +{cur?.review_bonus_percent ?? 0}%
                      </span>
                      <span
                        className={`text-[11px] mt-1 truncate ${
                          isLight ? 'text-muted-foreground' : 'text-white/70'
                        }`}
                      >
                        {ml?.is_manual_override
                          ? 'Penetapan Admin'
                          : ml?.is_downgraded
                            ? 'Butuh 1x order lagi'
                            : ml?.days_until_downgrade !== null && ml?.days_until_downgrade !== undefined
                              ? `Retensi: ${ml.days_until_downgrade}h tersisa`
                              : 'Status Retensi Aktif'}
                      </span>
                    </button>
                  </div>

                  {/* Row 3: Level Progress & Custom Benefits inside the same card */}
                  <div
                    className={`relative z-10 rounded-2xl border p-4 space-y-3 ${
                      isLight ? 'bg-background border-border' : 'bg-black/20 border-white/10'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className={`font-bold ${isLight ? 'text-foreground' : 'text-white/90'}`}>
                          {ml?.effective_orders_count ?? ml?.paid_orders_count ?? 0} order lunas terhitung
                        </span>
                        <span className={`font-bold ${isLight ? 'text-primary' : 'text-white/80'}`}>
                          {next
                            ? `${ml?.orders_to_next_level ?? 0} order lagi menuju ${next.name}`
                            : 'Tingkat Nasabah Tertinggi Tercapai'}
                        </span>
                      </div>
                      <div
                        className={`h-2 w-full rounded-full overflow-hidden ${
                          isLight ? 'bg-muted border border-border/60' : 'bg-white/15'
                        }`}
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            isLight ? 'bg-primary' : 'bg-white'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(4, ml?.progress_percent || 0))}%` }}
                        />
                      </div>
                    </div>

                    {cur?.custom_benefits && cur.custom_benefits.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {cur.custom_benefits.map((b, idx) => (
                          <span
                            key={idx}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                              isLight
                                ? 'bg-muted/60 border-border text-foreground'
                                : 'bg-white/10 border-white/10 text-white/90'
                            }`}
                          >
                            <ShieldCheck
                              className={`size-3 shrink-0 ${
                                isLight ? 'text-emerald-600 dark:text-emerald-400' : 'text-emerald-300'
                              }`}
                            />
                            <span>{b}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Alerts (35-day warning & Expiring Points) integrated cleanly */}
                  {(ml?.is_downgraded || ml?.is_downgrade_warning) && (
                    <div
                      className={`relative z-10 p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isLight
                          ? ml.is_downgraded
                            ? 'border-rose-500/35 bg-rose-500/10'
                            : 'border-amber-500/35 bg-amber-500/10'
                          : 'border-rose-300/35 bg-rose-950/50 backdrop-blur-sm'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-3">
                        <Flame
                          className={`size-5 shrink-0 mt-0.5 sm:mt-0 animate-pulse ${
                            isLight ? 'text-amber-500' : 'text-amber-300'
                          }`}
                        />
                        <div>
                          <p
                            className={`text-xs sm:text-sm font-black ${
                              isLight ? 'text-foreground' : 'text-white'
                            }`}
                          >
                            {ml.is_downgraded
                              ? `Level Nasabah turun sementara ke ${cur?.name}`
                              : `Order 1x lagi dalam ${ml.days_until_downgrade ?? 0} hari agar status ${cur?.name} tetap aktif!`}
                          </p>
                          <p className={`text-[11px] ${isLight ? 'text-muted-foreground' : 'text-white/80'}`}>
                            {ml.is_downgraded
                              ? `Tidak ada order selama ${ml.inactivity_downgrade_days} hari terakhir (sebelumnya ${ml.earned_level?.name || 'Nasabah'}). Lakukan 1x order PAID untuk memulihkan level.`
                              : `Aturan aktif ${ml.inactivity_downgrade_days} hari tanpa order akan menurunkan level 1 tingkat otomatis.`}
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/product"
                        className={`shrink-0 h-9 px-4 rounded-xl text-xs font-black flex items-center justify-center whitespace-nowrap ${
                          isLight
                            ? 'bg-amber-500 hover:bg-amber-600 text-white'
                            : 'bg-white text-slate-950 hover:bg-white/90'
                        }`}
                      >
                        Order Sekarang
                      </Link>
                    </div>
                  )}

                  {nearestCountdown && (timedPointsTotal > 0 || (pointsData?.expiring_soon_points || 0) > 0) && (
                    <div
                      className={`relative z-10 p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isLight
                          ? 'border-amber-500/35 bg-amber-500/10'
                          : 'border-amber-300/30 bg-amber-950/40 backdrop-blur-sm'
                      }`}
                    >
                      <div className="flex items-start sm:items-center gap-3">
                        <Clock
                          className={`size-5 shrink-0 mt-0.5 sm:mt-0 animate-pulse ${
                            isLight ? 'text-amber-500' : 'text-amber-300'
                          }`}
                        />
                        <div>
                          <p
                            className={`text-xs sm:text-sm font-black ${
                              isLight ? 'text-foreground' : 'text-white'
                            }`}
                          >
                            {(timedPointsTotal || pointsData?.expiring_soon_points || 0).toLocaleString('id-ID')} Poin akan hangus dalam{' '}
                            <span
                              className={
                                isLight ? 'text-amber-600 dark:text-amber-400' : 'text-amber-300'
                              }
                            >
                              {nearestCountdown.text}
                            </span>
                            !
                          </p>
                          <p className={`text-[11px] ${isLight ? 'text-muted-foreground' : 'text-white/75'}`}>
                            Sistem otomatis memakai Poin yang paling cepat hangus terlebih dahulu (FEFO) sebelum Saldo Dompet.
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/product"
                        className="shrink-0 h-9 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center justify-center whitespace-nowrap"
                      >
                        Pakai Poin
                      </Link>
                    </div>
                  )}

                  {/* Row 4: Clean Single-Line Segmented Navigation Tabs */}
                  <div className="relative z-10 pt-2">
                    <div
                      className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 p-1.5 rounded-2xl border ${
                        isLight
                          ? 'bg-muted/70 border-border'
                          : 'bg-black/25 border-white/10 backdrop-blur-md'
                      }`}
                    >
                      {[
                        { key: 'orders', label: 'Pesanan & Ulasan', icon: ShoppingBag },
                        { key: 'wallet', label: 'Dompet & Top Up', icon: Wallet },
                        { key: 'points', label: 'Poin Belanja', icon: Coins },
                        { key: 'level', label: 'Level Nasabah', icon: Crown },
                        { key: 'affiliate', label: 'Affiliate & Poin', icon: Gift },
                        { key: 'profile', label: 'Profil & WhatsApp', icon: User },
                      ].map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setActiveTab(t.key as any)}
                          className={`h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                            activeTab === t.key
                              ? isLight
                                ? 'bg-primary text-primary-foreground shadow-sm font-black'
                                : 'bg-white text-slate-950 shadow-md font-black'
                              : isLight
                                ? 'text-muted-foreground hover:text-foreground hover:bg-background/80'
                                : 'text-white/75 hover:text-white hover:bg-white/10'
                          }`}
                        >
                          <t.icon className="size-3.5 shrink-0" />
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* Tab: Orders */}
            {activeTab === 'orders' && (
              <div className="space-y-4">
                {isLoadingData ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 className="size-8 animate-spin text-primary" />
                  </div>
                ) : purchases.length === 0 ? (
                  <div className="rounded-3xl border border-border p-12 text-center space-y-4">
                    <p className="font-bold text-foreground">Belum ada pesanan pada akun ini</p>
                    <Link
                      href="/product"
                      className="inline-flex px-6 py-3 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest"
                    >
                      Lihat Katalog Produk
                    </Link>
                  </div>
                ) : (
                  purchases.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-border bg-background p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(item.id)
                              toast.success('Kode voucher disalin')
                            }}
                            title="Klik untuk salin kode voucher"
                            className="font-mono text-xs font-black text-primary inline-flex items-center gap-1 hover:underline cursor-pointer"
                          >
                            <span>{item.id}</span>
                            <Copy className="size-3 opacity-60" />
                          </button>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              item.payment_status === 'PAID'
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-amber-500/15 text-amber-500'
                            }`}
                          >
                            {item.payment_status} ({item.status})
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted font-bold text-muted-foreground">
                            {item.payment_method}
                          </span>
                          {item.renewal_mode === 'RENEW_TRANSFER' && (
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                                item.renewal_job?.status === 'COMPLETED'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : item.renewal_job?.status === 'FAILED'
                                    ? 'bg-rose-500/15 text-rose-500'
                                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {item.renewal_job?.status === 'COMPLETED'
                                ? 'Perpanjang & Transfer Selesai'
                                : item.renewal_job?.status === 'FAILED'
                                  ? 'Transfer Perpanjang Gagal'
                                  : item.renewal_job
                                    ? 'Transfer Profil Diproses...'
                                    : 'Order Perpanjang'}
                            </span>
                          )}
                        </div>
                        <p className="font-bold text-base text-foreground">
                          {item.product?.name || 'Produk'} — {item.variant?.name || '-'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(item.created_at).toLocaleString('id-ID')} • {formatCurrency(item.price)}
                        </p>
                        {item.assigned_account?.email && (
                          <p className="text-[11px] text-muted-foreground">
                            Akun: <span className="font-mono font-bold text-foreground">{item.assigned_account.email}</span> • Profil{' '}
                            <span className="font-bold text-foreground">{item.assigned_account.profile_name}</span>
                            {item.assigned_account.expired_at && (
                              <>
                                {' '}• Jatuh tempo:{' '}
                                <span className="font-bold text-foreground">
                                  {new Date(item.assigned_account.expired_at).toLocaleString('id-ID', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </>
                            )}
                          </p>
                        )}
                        {item.review && (
                          <div className="mt-2 p-3 rounded-xl bg-muted/40 border border-border text-xs space-y-1">
                            <div className="flex items-center gap-1.5 text-amber-500 font-bold flex-wrap">
                              <span className="flex items-center gap-0.5">
                                {[...Array(item.review.rating)].map((_, i) => (
                                  <Star key={i} className="size-3.5 fill-current" />
                                ))}
                              </span>
                              <span className="text-foreground ml-1">Ulasan Anda</span>
                              {item.review.reward_amount > 0 && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 text-[10px] font-black">
                                  +{Number(item.review.reward_amount).toLocaleString('id-ID')} Poin Masuk
                                  {item.review.reward_duration_choice === '3D'
                                    ? ' (3x · 3 Hari)'
                                    : item.review.reward_duration_choice === '7D'
                                      ? ' (2x · 7 Hari)'
                                      : ''}
                                </span>
                              )}
                            </div>
                            {item.review.comment && <p className="text-muted-foreground">{item.review.comment}</p>}
                            {item.review.admin_reply && (
                              <p className="text-primary font-semibold pt-1">Balasan Admin: {item.review.admin_reply}</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        {item.storefront_payment_status === 'PENDING' && item.storefront_order_number && (
                          <>
                            {item.storefront_payment_url && (
                              <a
                                href={item.storefront_payment_url}
                                className="px-3 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black flex items-center gap-1.5 hover:bg-primary/90"
                              >
                                Lanjut Bayar
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={cancelingOrderNumber === item.storefront_order_number}
                              onClick={() => handleCancelCartOrder(item.storefront_order_number)}
                              className="px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-500 text-xs font-bold hover:bg-red-500/20 cursor-pointer disabled:opacity-50"
                            >
                              {cancelingOrderNumber === item.storefront_order_number
                                ? 'Membatalkan...'
                                : item.storefront_wallet_used > 0
                                  ? 'Batalkan & Kembalikan Saldo'
                                  : 'Batalkan'}
                            </button>
                          </>
                        )}
                        <a
                          href={`https://wa.me/${ADMIN_COMPLAINT_WHATSAPP}?text=${encodeURIComponent(
                            `halo min saya ada kendala untuk akun dengan kode voucher ${item.id}`,
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-1.5 hover:bg-rose-500/20 transition-colors"
                        >
                          <MessageCircle className="size-3.5" /> Komplain
                        </a>
                        {item.can_renew && (
                          <Link
                            href={`/product/${encodeURIComponent(item.product?.slug || 'netflix')}?renew_from=${encodeURIComponent(item.id)}`}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 transition-colors"
                          >
                            <RefreshCw className="size-3.5" />
                            <span>Perpanjang &amp; Bawa Profil</span>
                          </Link>
                        )}
                        {item.payment_status === 'PAID' && (
                          <Link
                            href={`/redeem?code=${encodeURIComponent(item.id)}`}
                            className="px-3 py-2 rounded-xl bg-primary/10 text-primary text-xs font-bold flex items-center gap-1.5 hover:bg-primary/20"
                          >
                            <Key className="size-3.5" /> Redeem
                          </Link>
                        )}
                        {item.can_review && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(item)
                              setReviewRating(item.review?.rating || 5)
                              setReviewComment(item.review?.comment || '')
                              setReviewTags(Array.isArray(item.review?.quick_tags) ? item.review.quick_tags : [])
                              setReviewAnon(Boolean(item.review?.is_anonymous))
                              setRewardOption('3D')
                            }}
                            className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                              item.review
                                ? 'border border-amber-500/40 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20'
                                : 'bg-amber-500 text-white hover:bg-amber-600'
                            }`}
                          >
                            <Star className="size-3.5 fill-current" />
                            <span>
                              {item.review
                                ? item.review_reward_eligible && item.estimated_review_reward > 0
                                  ? `Edit & Klaim s/d +${item.estimated_review_reward.toLocaleString('id-ID')} Poin`
                                  : 'Edit Ulasan'
                                : item.review_reward_eligible && item.estimated_review_reward > 0
                                  ? `Tulis Ulasan (s/d +${item.estimated_review_reward.toLocaleString('id-ID')} Poin)`
                                  : 'Tulis Ulasan'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
                {ordersTotal > ORDERS_PER_PAGE && (() => {
                  const totalPages = Math.max(1, Math.ceil(ordersTotal / ORDERS_PER_PAGE))
                  const startIdx = (ordersPage - 1) * ORDERS_PER_PAGE + 1
                  const endIdx = Math.min(ordersTotal, ordersPage * ORDERS_PER_PAGE)
                  const maxVisible = 5
                  let startPage = Math.max(1, ordersPage - Math.floor(maxVisible / 2))
                  const endPage = Math.min(totalPages, startPage + maxVisible - 1)
                  startPage = Math.max(1, endPage - maxVisible + 1)
                  const pageNumbers = Array.from(
                    { length: endPage - startPage + 1 },
                    (_, i) => startPage + i,
                  )

                  return (
                    <div className="pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border/60">
                      <p className="text-xs text-muted-foreground font-medium text-center sm:text-left">
                        Menampilkan <strong className="text-foreground">{startIdx}–{endIdx}</strong> dari{' '}
                        <strong className="text-foreground">{ordersTotal}</strong> pesanan
                      </p>

                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleChangeOrdersPage(ordersPage - 1)}
                          disabled={ordersPage <= 1 || isLoadingPage}
                          className="h-9 px-3 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          <ChevronLeft className="size-3.5" />
                          <span className="hidden sm:inline">Sebelumnya</span>
                        </button>

                        {startPage > 1 && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleChangeOrdersPage(1)}
                              disabled={isLoadingPage}
                              className="h-9 min-w-9 px-2.5 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold cursor-pointer disabled:opacity-40"
                            >
                              1
                            </button>
                            {startPage > 2 && (
                              <span className="px-1 text-xs text-muted-foreground">…</span>
                            )}
                          </>
                        )}

                        {pageNumbers.map((pg) => (
                          <button
                            key={pg}
                            type="button"
                            onClick={() => handleChangeOrdersPage(pg)}
                            disabled={isLoadingPage}
                            className={`h-9 min-w-9 px-2.5 rounded-xl text-xs font-black cursor-pointer transition-colors disabled:opacity-60 ${
                              pg === ordersPage
                                ? 'bg-primary text-primary-foreground shadow-sm'
                                : 'border border-border bg-background hover:bg-muted text-foreground'
                            }`}
                          >
                            {isLoadingPage && pg === ordersPage ? (
                              <Loader2 className="size-3.5 animate-spin mx-auto" />
                            ) : (
                              pg
                            )}
                          </button>
                        ))}

                        {endPage < totalPages && (
                          <>
                            {endPage < totalPages - 1 && (
                              <span className="px-1 text-xs text-muted-foreground">…</span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleChangeOrdersPage(totalPages)}
                              disabled={isLoadingPage}
                              className="h-9 min-w-9 px-2.5 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold cursor-pointer disabled:opacity-40"
                            >
                              {totalPages}
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => handleChangeOrdersPage(ordersPage + 1)}
                          disabled={ordersPage >= totalPages || isLoadingPage}
                          className="h-9 px-3 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          <span className="hidden sm:inline">Berikutnya</span>
                          <ChevronRight className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })()}
              </div>
            )}

            {/* Tab: Wallet */}
            {activeTab === 'wallet' && (() => {
              const firstTopupBonus = walletData?.first_topup_bonus
              const calcBonusPoints = (amt: number) => {
                if (
                  !firstTopupBonus?.eligible ||
                  firstTopupBonus.bonus_percent <= 0 ||
                  amt < firstTopupBonus.min_topup_amount
                ) {
                  return 0
                }
                const raw = Math.floor((amt * firstTopupBonus.bonus_percent) / 100)
                if (firstTopupBonus.max_bonus_points && firstTopupBonus.max_bonus_points > 0) {
                  return Math.min(raw, firstTopupBonus.max_bonus_points)
                }
                return raw
              }
              const previewBonusPoints = calcBonusPoints(topupAmount)

              return (
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                <div className="lg:col-span-2 rounded-3xl border border-border bg-background p-6 space-y-5 h-fit">
                  <div>
                    <h2 className="text-lg font-black text-foreground">Top Up Saldo Akun</h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      Saldo bisa dipakai untuk bayar instan 0 detik tanpa menunggu konfirmasi gateway.
                    </p>
                  </div>

                  {firstTopupBonus?.eligible && (
                    <div className="p-3.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 space-y-1">
                      <div className="flex items-center gap-1.5 text-xs font-black text-emerald-600 dark:text-emerald-400">
                        <Sparkles className="size-4 shrink-0" />
                        <span>
                          Promo Top Up Pertama: Bonus +{firstTopupBonus.bonus_percent}% Poin Lifetime!
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90 leading-relaxed">
                        Berlaku 1x untuk top up pertama min.{' '}
                        <span className="font-bold">{formatCurrency(firstTopupBonus.min_topup_amount)}</span>
                        {firstTopupBonus.max_bonus_points
                          ? ` (maks. ${firstTopupBonus.max_bonus_points.toLocaleString('id-ID')} Poin)`
                          : ''}
                        . Poin aktif selamanya dan bisa dipakai potong harga belanja.
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {TOPUP_PRESETS.map((amt) => {
                      const presetBonus = calcBonusPoints(amt)
                      return (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setTopupAmount(amt)}
                          className={`py-2.5 px-2.5 rounded-xl border text-xs font-black cursor-pointer transition-all flex flex-col items-center justify-center gap-0.5 ${
                            topupAmount === amt
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-muted/30 text-foreground hover:bg-muted'
                          }`}
                        >
                          <span>{formatCurrency(amt)}</span>
                          {presetBonus > 0 && (
                            <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400">
                              +{presetBonus.toLocaleString('id-ID')} Pts
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">
                      Nominal Top Up (Minimal Rp 10.000)
                    </label>
                    <input
                      type="number"
                      min={10000}
                      step={5000}
                      value={topupAmount}
                      onChange={(e) => setTopupAmount(Number(e.target.value || 0))}
                      className="w-full px-4 py-3 rounded-xl border border-border bg-background font-black text-base focus:outline-none focus:border-primary"
                    />
                    {previewBonusPoints > 0 ? (
                      <div className="mt-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-amber-700 dark:text-amber-300">
                          Bonus Top Up Pertama
                        </span>
                        <span className="font-black text-amber-600 dark:text-amber-400">
                          +{previewBonusPoints.toLocaleString('id-ID')} Poin Lifetime
                        </span>
                      </div>
                    ) : (
                      firstTopupBonus?.eligible &&
                      topupAmount > 0 &&
                      topupAmount < firstTopupBonus.min_topup_amount && (
                        <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                          Minimal {formatCurrency(firstTopupBonus.min_topup_amount)} untuk dapat bonus +
                          {firstTopupBonus.bonus_percent}% Poin Lifetime.
                        </p>
                      )
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isTopupSubmitting}
                    onClick={handleTopup}
                    className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                  >
                    {isTopupSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}
                    Top Up {formatCurrency(topupAmount)} via QRIS/DOKU
                  </button>
                </div>

                <div className="lg:col-span-3 rounded-3xl border border-border bg-background p-6 space-y-4">
                  <h2 className="text-lg font-black text-foreground">Riwayat Mutasi Saldo</h2>
                  {!walletData || walletData.ledger.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-8 text-center">Belum ada mutasi saldo.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {walletData.ledger.map((entry) => (
                        <div key={entry.id} className="py-3.5 flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            <div
                              className={`size-9 rounded-xl flex items-center justify-center ${
                                entry.direction === 'CREDIT'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-rose-500/15 text-rose-500'
                              }`}
                            >
                              {entry.direction === 'CREDIT' ? (
                                <ArrowDownLeft className="size-4" />
                              ) : (
                                <ArrowUpRight className="size-4" />
                              )}
                            </div>
                            <div>
                              <p className="text-xs font-bold text-foreground">{entry.description || entry.type}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {new Date(entry.created_at).toLocaleString('id-ID')}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p
                              className={`text-sm font-black ${
                                entry.direction === 'CREDIT' ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {entry.direction === 'CREDIT' ? '+' : '-'}
                              {formatCurrency(entry.amount)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              Saldo: {formatCurrency(entry.balance_after)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {walletData && walletData.topups.length > 0 && (
                  <div className="lg:col-span-5 rounded-3xl border border-border bg-background p-6 space-y-4">
                    <h2 className="text-lg font-black text-foreground">Riwayat Tagihan Top Up</h2>
                    <div className="divide-y divide-border">
                      {walletData.topups.map((topup) => (
                        <div key={topup.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-black text-foreground">{topup.payment_id}</span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                  topup.status === 'PAID'
                                    ? 'bg-emerald-500/15 text-emerald-500'
                                    : topup.status === 'PENDING'
                                      ? 'bg-amber-500/15 text-amber-500'
                                      : 'bg-rose-500/15 text-rose-500'
                                }`}
                              >
                                {topup.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              {new Date(topup.created_at).toLocaleString('id-ID')}
                            </p>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="text-sm font-black text-foreground">{formatCurrency(topup.amount)}</span>
                            {topup.status === 'PENDING' && topup.payment_url && (
                              <a
                                href={topup.payment_url}
                                className="px-3.5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 transition-colors"
                              >
                                Lanjut Bayar
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              )
            })()}

            {/* Tab: Points */}
            {activeTab === 'points' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                  <div className="lg:col-span-2 rounded-3xl border border-border bg-background p-6 space-y-4 h-fit">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-lg font-black text-foreground">Kantong Poin Aktif</h2>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          1 Poin = Rp 1 potongan belanja (maks {pointsData?.max_points_discount_percent ?? 100}% total tagihan).
                        </p>
                      </div>
                      <span className="px-3 py-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs font-black">
                        {(pointsData?.active_points ?? 0).toLocaleString('id-ID')} Poin
                      </span>
                    </div>

                    {!pointsData?.active_lots?.length ? (
                      <div className="p-6 rounded-2xl border border-dashed border-border text-center space-y-2">
                        <p className="text-sm font-bold text-foreground">Belum ada Poin aktif</p>
                        <p className="text-xs text-muted-foreground">
                          Beli &amp; tulis ulasan produk untuk memilih bonus Poin hingga 3x lipat!
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                        {pointsData.active_lots.map((lot: any) => {
                          const choiceLabel =
                            lot.source_type === 'FIRST_TOPUP_BONUS'
                              ? 'Bonus Top Up Pertama · Lifetime'
                              : lot.source_type === 'FIRST_REVIEW_BONUS'
                                ? 'Ekstra Ulasan Pertama · Lifetime'
                                : lot.multiplier_choice === '3D'
                                  ? 'Pilihan 3x · 3 Hari'
                                  : lot.multiplier_choice === '7D'
                                    ? 'Pilihan 2x · 7 Hari'
                                    : 'Pilihan 1x · Lifetime'
                          const pct =
                            lot.amount_initial > 0
                              ? Math.round((lot.amount_remaining / lot.amount_initial) * 100)
                              : 100
                          return (
                            <div key={lot.id} className="p-3.5 rounded-2xl border border-border bg-muted/20 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-black text-foreground">{choiceLabel}</span>
                                <span className="text-xs font-black text-amber-600 dark:text-amber-400">
                                  {Number(lot.amount_remaining).toLocaleString('id-ID')} Poin
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                                <div className="h-full bg-amber-500 rounded-full" style={{ width: `${pct}%` }} />
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {lot.expires_at ? (
                                  <>
                                    <span className="font-bold text-amber-600 dark:text-amber-400">
                                      Hangus dalam {formatPointCountdown(lot.expires_at, nowMs)?.text || '-'}
                                    </span>{' '}
                                    • {new Date(lot.expires_at).toLocaleString('id-ID')}
                                  </>
                                ) : (
                                  'Aktif Selamanya (Lifetime)'
                                )}
                              </p>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-3 rounded-3xl border border-border bg-background p-6 space-y-4">
                    <h2 className="text-lg font-black text-foreground">Riwayat Mutasi Poin</h2>
                    {!pointsData?.ledger?.length ? (
                      <p className="text-xs text-muted-foreground py-8 text-center">Belum ada mutasi poin.</p>
                    ) : (
                      <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                        {pointsData.ledger.map((entry: any) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-border/70 bg-muted/20"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`size-9 rounded-xl flex items-center justify-center shrink-0 ${
                                  entry.direction === 'CREDIT'
                                    ? 'bg-emerald-500/15 text-emerald-500'
                                    : 'bg-red-500/15 text-red-500'
                                }`}
                              >
                                {entry.direction === 'CREDIT' ? (
                                  <ArrowDownLeft className="size-4" />
                                ) : (
                                  <ArrowUpRight className="size-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-foreground truncate">
                                  {entry.description || entry.type}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {new Date(entry.created_at).toLocaleString('id-ID')}
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <p
                                className={`text-sm font-black ${
                                  entry.direction === 'CREDIT' ? 'text-emerald-500' : 'text-red-500'
                                }`}
                              >
                                {entry.direction === 'CREDIT' ? '+' : '-'}
                                {Number(entry.amount).toLocaleString('id-ID')} Poin
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                Sisa {Number(entry.balance_after).toLocaleString('id-ID')} Pts
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Tab: Level Nasabah */}
            {activeTab === 'level' && (
              <div className="rounded-3xl border border-border bg-background p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-black text-foreground">Daftar Tingkatan &amp; Custom Benefit</h3>
                    <p className="text-xs text-muted-foreground">
                      Diskon level otomatis terpotong saat checkout selama Anda masuk dengan akun Google.
                    </p>
                  </div>
                  {memberLevelRules && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-muted text-xs font-bold text-muted-foreground">
                      <Clock className="size-3.5 text-amber-500" />
                      Penurunan 1 tingkat jika {memberLevelRules.inactivity_downgrade_days} hari tanpa order
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {memberLevelsCatalog.map((lvl) => {
                    const isCurrent = customer.member_level?.current_level?.id === lvl.id
                    return (
                      <div
                        key={lvl.id}
                        className={`rounded-2xl border p-5 space-y-3 transition-all ${
                          isCurrent
                            ? 'border-primary bg-primary/5 shadow-sm'
                            : 'border-border bg-muted/15'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-black uppercase tracking-wider ${getMemberLevelBadgeClass(
                                  lvl.badge_theme,
                                )}`}
                              >
                                <Crown className="size-3" />
                                {lvl.name}
                              </span>
                              {isCurrent && (
                                <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-black uppercase">
                                  Level Anda Saat Ini
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">{lvl.description}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-lg font-black text-primary">
                              {lvl.discount_percent > 0 ? `-${lvl.discount_percent}%` : '0%'}
                            </p>
                            <p className="text-[10px] font-bold text-muted-foreground">
                              {lvl.max_orders !== null
                                ? `${lvl.min_orders}–${lvl.max_orders} order`
                                : `≥ ${lvl.min_orders} order`}
                            </p>
                          </div>
                        </div>

                        <ul className="space-y-1.5 pt-2 border-t border-border/60">
                          {(lvl.custom_benefits || []).map((b, i) => (
                            <li key={i} className="flex items-start gap-2 text-xs text-foreground">
                              <CheckCircle2 className="size-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span>{b}</span>
                            </li>
                          ))}
                          {lvl.review_bonus_percent > 0 && (
                            <li className="flex items-start gap-2 text-xs text-amber-600 dark:text-amber-400 font-semibold">
                              <Sparkles className="size-3.5 shrink-0 mt-0.5" />
                              <span>Bonus +{lvl.review_bonus_percent}% Poin Belanja setiap beri ulasan</span>
                            </li>
                          )}
                        </ul>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Tab: Affiliate */}
            {activeTab === 'affiliate' && (
              <AccountAffiliateTab
                data={affiliateData}
                loading={isLoadingData}
                error={affiliateError}
                onReload={() => loadAccountData()}
              />
            )}

            {/* Tab: Profile */}
            {activeTab === 'profile' && (
              <form
                onSubmit={handleSaveProfile}
                className="max-w-lg rounded-3xl border border-border bg-background p-6 space-y-5"
              >
                <h2 className="text-lg font-black text-foreground">Pengaturan Profil &amp; WhatsApp</h2>
                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-bold text-muted-foreground block mb-1">Email Google (Terverifikasi)</label>
                    <input
                      type="email"
                      value={customer.email}
                      disabled
                      className="w-full px-4 py-3 rounded-xl border border-border bg-muted/50 text-sm text-muted-foreground"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-muted-foreground block mb-1">Nama Tampilan</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      minLength={2}
                      maxLength={120}
                      required
                      className="w-full px-4 py-3 rounded-xl border border-border bg-background text-sm focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-xs font-bold text-muted-foreground">Nomor WhatsApp (untuk pengiriman voucher)</label>
                      {customer.whatsapp_locked && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 text-[10px] font-black uppercase">
                          Terkunci
                        </span>
                      )}
                    </div>
                    <input
                      type="tel"
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="0812..."
                      disabled={Boolean(customer.whatsapp_locked)}
                      className={`w-full px-4 py-3 rounded-xl border border-border text-sm focus:outline-none focus:border-primary ${
                        customer.whatsapp_locked ? 'bg-muted/50 text-muted-foreground cursor-not-allowed' : 'bg-background'
                      }`}
                    />
                    {customer.whatsapp_locked ? (
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        Nomor WhatsApp dikunci untuk keamanan akun &amp; perlindungan riwayat pesanan. Hubungi admin support jika perlu mengubah nomor.
                      </p>
                    ) : customer.synced_via_email ? (
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        Pesanan guest Anda sudah tersinkron otomatis lewat email Google—nomor WA ini digunakan khusus untuk pengiriman voucher berikutnya (sinkronisasi lewat No. HP dinonaktifkan).
                      </p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        Pastikan nomor WhatsApp benar—setelah tersinkron atau diubah 1 kali, nomor akan dikunci otomatis.
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="px-6 py-3 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest flex items-center gap-2 cursor-pointer"
                >
                  {isSavingProfile ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                  Simpan Perubahan
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-background border border-border p-6 space-y-5 shadow-2xl">
            <div>
              <h3 className="text-lg font-black text-foreground">
                {reviewTarget.review ? 'Edit / Tulis Ulang Ulasan' : 'Beri Rating & Ulasan'}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {reviewTarget.product?.name} — {reviewTarget.variant?.name}
              </p>
            </div>

            {reviewTarget.review_reward_eligible && reviewTarget.reward_options ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-black text-foreground flex items-center gap-1.5">
                    <Sparkles className="size-4 text-amber-500" />
                    Pilih Jenis Bonus Poin Belanja:
                  </p>
                  {reviewTarget.reward_options.first_review_bonus > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 font-black text-[10px]">
                      +{Number(reviewTarget.reward_options.first_review_bonus).toLocaleString('id-ID')} Poin Pertama (Lifetime)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      key: 'LIFETIME' as const,
                      badge: '1x',
                      title: 'Lifetime',
                      subtitle: 'Tidak hangus',
                      points: reviewTarget.reward_options.lifetime.points,
                    },
                    {
                      key: '7D' as const,
                      badge: '2x',
                      title: '7 Hari',
                      subtitle: 'Aktif 7 hari',
                      points: reviewTarget.reward_options.seven_days.points,
                    },
                    {
                      key: '3D' as const,
                      badge: '3x • Terbaik',
                      title: '3 Hari',
                      subtitle: 'Aktif 3 hari',
                      points: reviewTarget.reward_options.three_days.points,
                    },
                  ].map((opt) => {
                    const selected = rewardOption === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setRewardOption(opt.key)}
                        className={`p-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-amber-500 bg-amber-500/15 shadow-sm'
                            : 'border-border bg-muted/20 hover:bg-muted/40'
                        }`}
                      >
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                            opt.key === '3D'
                              ? 'bg-amber-500 text-white'
                              : 'bg-background text-muted-foreground border border-border'
                          }`}
                        >
                          {opt.badge}
                        </span>
                        <p className="text-sm font-black text-foreground mt-1">
                          +{Number(opt.points).toLocaleString('id-ID')}
                        </p>
                        <p className="text-[10px] font-bold text-muted-foreground">{opt.title}</p>
                        <p className="text-[9px] text-muted-foreground/80">{opt.subtitle}</p>
                      </button>
                    )
                  })}
                </div>

                {(() => {
                  const chosenPts =
                    rewardOption === '3D'
                      ? reviewTarget.reward_options.three_days.points
                      : rewardOption === '7D'
                        ? reviewTarget.reward_options.seven_days.points
                        : reviewTarget.reward_options.lifetime.points
                  const extraFirst = Number(reviewTarget.reward_options.first_review_bonus || 0)
                  const totalClaim = chosenPts + extraFirst
                  const minLen = Number(reviewTarget.min_comment_length ?? 15)
                  const curLen = reviewComment.replace(/\s+/g, ' ').trim().length
                  const met = curLen >= minLen
                  return (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-1">
                      <p className="font-black text-emerald-700 dark:text-emerald-400">
                        Total Klaim: +{totalClaim.toLocaleString('id-ID')} Poin Belanja
                        {extraFirst > 0 ? ` (${chosenPts.toLocaleString('id-ID')} + ${extraFirst.toLocaleString('id-ID')} Ekstra Pertama Lifetime)` : ''}
                      </p>
                      <p className={met ? 'text-emerald-600 font-semibold' : 'text-muted-foreground'}>
                        {met
                          ? `✓ Syarat komentar terpenuhi (${curLen}/${minLen} karakter) — poin langsung masuk!`
                          : `Tulis komentar minimal ${minLen} karakter (${curLen}/${minLen}) agar Poin langsung masuk.`}
                      </p>
                    </div>
                  )
                })()}
              </div>
            ) : reviewTarget.review_reward_reason === 'REDEEM_REQUIRED' && reviewTarget.estimated_review_reward > 0 ? (
              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-400 font-medium">
                Redeem voucher ini terlebih dahulu jika ingin mengklaim bonus Poin ulasan (s/d +{reviewTarget.estimated_review_reward.toLocaleString('id-ID')} Poin).
              </div>
            ) : reviewTarget.review?.reward_amount > 0 ? (
              <div className="p-3 rounded-2xl bg-muted/50 border border-border text-xs text-muted-foreground">
                Bonus +{Number(reviewTarget.review.reward_amount).toLocaleString('id-ID')} Poin
                {reviewTarget.review.reward_duration_choice === '3D'
                  ? ' (Pilihan 3x · 3 Hari)'
                  : reviewTarget.review.reward_duration_choice === '7D'
                    ? ' (Pilihan 2x · 7 Hari)'
                    : ' (Lifetime)'}{' '}
                untuk pesanan ini sudah diberikan sebelumnya.
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setReviewRating(star)}
                  className="p-1 cursor-pointer"
                >
                  <Star
                    className={`size-8 transition-colors ${
                      star <= reviewRating ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground/40'
                    }`}
                  />
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_REVIEW_TAGS.map((tag) => {
                const selected = reviewTags.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setReviewTags((prev) =>
                        prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                      )
                    }
                    className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer ${
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-muted/40 text-muted-foreground'
                    }`}
                  >
                    {tag}
                  </button>
                )
              })}
            </div>

            <textarea
              rows={3}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="Ceritakan pengalaman belanjamu..."
              className="w-full px-4 py-3 rounded-2xl border border-border bg-background text-sm focus:outline-none focus:border-primary"
            />

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={reviewAnon}
                onChange={(e) => setReviewAnon(e.target.checked)}
                className="rounded border-border"
              />
              <span>Samarkan nama saya pada halaman produk publik</span>
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-border text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingReview}
                onClick={handleSubmitReview}
                className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-wider cursor-pointer disabled:opacity-50"
              >
                {isSubmittingReview ? 'Menyimpan...' : reviewTarget.review ? 'Simpan Ulasan' : 'Kirim Ulasan'}
              </button>
            </div>
          </div>
        </div>
      )}

      <Footer />
    </main>
  )
}

export default function AccountPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loader2 className="size-10 animate-spin text-primary" />
        </div>
      }
    >
      <AccountContent />
    </Suspense>
  )
}
