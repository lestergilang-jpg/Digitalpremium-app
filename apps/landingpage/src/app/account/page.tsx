'use client'

import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Key,
  Loader2,
  LogOut,
  Plus,
  ShoppingBag,
  Star,
  User,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Footer } from '@/components/footer'
import { GoogleLoginButton } from '@/components/google-login-button'
import { Navbar } from '@/components/navbar'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'

const TOPUP_PRESETS = [20000, 50000, 100000, 250000, 500000]
const QUICK_REVIEW_TAGS = ['Proses Instan', 'Harga Termurah', 'Akun Stabil', 'Seller Ramah']

function AccountContent() {
  const searchParams = useSearchParams()
  const { customer, isLoading: authLoading, refreshProfile, updateProfile, logout } = useCustomerAuth()

  const initialTab = (searchParams.get('tab') as 'orders' | 'wallet' | 'profile') || 'orders'
  const [activeTab, setActiveTab] = useState<'orders' | 'wallet' | 'profile'>(initialTab)

  const [purchases, setPurchases] = useState<any[]>([])
  const [walletData, setWalletData] = useState<{ balance: number; ledger: any[]; topups: any[] } | null>(null)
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
  const [isSubmittingReview, setIsSubmittingReview] = useState(false)

  const loadAccountData = useCallback(async () => {
    if (!customer) return
    setIsLoadingData(true)
    try {
      const [purchasesRes, walletRes] = await Promise.all([
        api.get('/public/customer/purchases'),
        api.get('/public/customer/wallet'),
      ])
      setPurchases(purchasesRes.data || [])
      setWalletData(walletRes.data || null)
    } catch {
      // ignore
    } finally {
      setIsLoadingData(false)
    }
  }, [customer])

  useEffect(() => {
    if (customer) {
      setFullName(customer.full_name === '-' ? '' : customer.full_name)
      setWhatsapp(customer.whatsapp || '')
      loadAccountData()
    }
  }, [customer, loadAccountData])

  // Poll topup return from DOKU
  useEffect(() => {
    const topupOrderId = searchParams.get('topup_order_id')
    if (!topupOrderId || !customer) return
    setActiveTab('wallet')
    let active = true
    ;(async () => {
      try {
        const res = await api.get(`/public/payment/status/${encodeURIComponent(topupOrderId)}`)
        if (active && res.data?.payment_status === 'PAID') {
          toast.success('Top up saldo berhasil masuk!')
          await Promise.all([refreshProfile(), loadAccountData()])
        }
      } catch {
        // ignore
      }
    })()
    return () => {
      active = false
    }
  }, [searchParams, customer, refreshProfile, loadAccountData])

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
    setIsSavingProfile(true)
    try {
      await updateProfile({ full_name: fullName.trim(), whatsapp: whatsapp.trim() || undefined })
      toast.success('Profil akun berhasil diperbarui!')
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
      await api.post('/public/customer/reviews', {
        voucher_id: reviewTarget.id,
        rating: reviewRating,
        comment: reviewComment.trim(),
        quick_tags: reviewTags,
        is_anonymous: reviewAnon,
      })
      toast.success('Ulasan Anda berhasil diterbitkan!')
      setReviewTarget(null)
      setReviewComment('')
      setReviewTags([])
      setReviewRating(5)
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
          <div className="space-y-8">
            {/* Header Member Card */}
            <div className="rounded-[32px] border border-border bg-muted/30 p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-4">
                {customer.avatar_url ? (
                  <img
                    src={customer.avatar_url}
                    alt={customer.full_name}
                    referrerPolicy="no-referrer"
                    className="size-16 rounded-2xl object-cover border border-border"
                  />
                ) : (
                  <div className="size-16 rounded-2xl bg-primary/15 text-primary flex items-center justify-center font-black text-2xl">
                    {(customer.full_name[0] || 'U').toUpperCase()}
                  </div>
                )}
                <div>
                  <h1 className="text-2xl font-black text-foreground">{customer.full_name}</h1>
                  <p className="text-xs text-muted-foreground">{customer.email}</p>
                  {!customer.whatsapp && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('profile')}
                      className="mt-1.5 text-[11px] font-bold text-amber-500 hover:underline cursor-pointer"
                    >
                      + Lengkapi Nomor WhatsApp untuk kirim voucher
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-4 flex-wrap">
                <div className="px-5 py-3 rounded-2xl bg-background border border-border">
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Saldo Dompet</p>
                  <p className="text-2xl font-black text-primary">{formatCurrency(walletData?.balance ?? customer.wallet_balance ?? 0)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('wallet')}
                  className="px-4 py-3 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="size-4" /> Top Up
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout()
                    toast.success('Berhasil keluar dari akun')
                  }}
                  className="p-3 rounded-2xl border border-border hover:bg-muted text-muted-foreground cursor-pointer"
                  title="Keluar"
                >
                  <LogOut className="size-4" />
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 border-b border-border pb-3 overflow-x-auto">
              {[
                { key: 'orders', label: 'Pesanan & Ulasan', icon: ShoppingBag },
                { key: 'wallet', label: 'Dompet & Top Up', icon: Wallet },
                { key: 'profile', label: 'Profil & WhatsApp', icon: User },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key as any)}
                  className={`px-5 py-2.5 rounded-2xl text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer shrink-0 ${
                    activeTab === t.key
                      ? 'bg-primary text-primary-foreground shadow-md'
                      : 'bg-muted/50 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <t.icon className="size-4" />
                  {t.label}
                </button>
              ))}
            </div>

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
                          <span className="font-mono text-xs font-black text-primary">{item.id}</span>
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
                        </div>
                        <p className="font-bold text-base text-foreground">
                          {item.product?.name || 'Produk'} — {item.variant?.name || '-'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(item.created_at).toLocaleString('id-ID')} • {formatCurrency(item.price)}
                        </p>
                        {item.review && (
                          <div className="mt-2 p-3 rounded-xl bg-muted/40 border border-border text-xs space-y-1">
                            <div className="flex items-center gap-1 text-amber-500 font-bold">
                              {[...Array(item.review.rating)].map((_, i) => (
                                <Star key={i} className="size-3.5 fill-current" />
                              ))}
                              <span className="text-foreground ml-1">Ulasan Anda</span>
                            </div>
                            {item.review.comment && <p className="text-muted-foreground">{item.review.comment}</p>}
                            {item.review.admin_reply && (
                              <p className="text-primary font-semibold pt-1">Balasan Admin: {item.review.admin_reply}</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(item.id)
                            toast.success('Kode voucher disalin')
                          }}
                          className="px-3 py-2 rounded-xl border border-border text-xs font-bold flex items-center gap-1.5 hover:bg-muted cursor-pointer"
                        >
                          <Copy className="size-3.5" /> Salin
                        </button>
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
                              setReviewRating(5)
                              setReviewComment('')
                              setReviewTags([])
                            }}
                            className="px-3.5 py-2 rounded-xl bg-amber-500 text-white text-xs font-black flex items-center gap-1.5 hover:bg-amber-600 cursor-pointer"
                          >
                            <Star className="size-3.5 fill-current" /> Tulis Rating
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Tab: Wallet */}
            {activeTab === 'wallet' && (
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                <div className="lg:col-span-2 rounded-3xl border border-border bg-background p-6 space-y-5 h-fit">
                  <div>
                    <h2 className="text-lg font-black text-foreground">Top Up Saldo Akun</h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      Saldo bisa dipakai untuk bayar instan 0 detik tanpa menunggu konfirmasi gateway.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {TOPUP_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setTopupAmount(amt)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-black cursor-pointer transition-all ${
                          topupAmount === amt
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-muted/30 text-foreground hover:bg-muted'
                        }`}
                      >
                        {formatCurrency(amt)}
                      </button>
                    ))}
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
              </div>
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
                      required
                      className="w-full px-4 py-3 rounded-xl border border-border bg-background text-sm focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-muted-foreground block mb-1">Nomor WhatsApp (untuk pengiriman voucher)</label>
                    <input
                      type="tel"
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="0812..."
                      className="w-full px-4 py-3 rounded-xl border border-border bg-background text-sm focus:outline-none focus:border-primary"
                    />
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
              <h3 className="text-lg font-black text-foreground">Beri Rating &amp; Ulasan</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {reviewTarget.product?.name} — {reviewTarget.variant?.name}
              </p>
            </div>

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
                {isSubmittingReview ? 'Mengirim...' : 'Kirim Ulasan'}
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
