'use client'

import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Search, Copy, Loader2, Key, BookOpen, Mail, User, Clock, Hash, AlertCircle, Layers, Gift, ArrowRight, RefreshCw, CheckCircle2, Lock } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { EmailPortal } from '@/components/email-portal'
import { NetflixLoginGuide } from '@/components/netflix-login-guide'
import Link from 'next/link'
import { useTenant } from '@/hooks/use-tenant'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { useNotification } from '@/hooks/use-notification'
import { useSearchParams } from 'next/navigation'

interface RedeemItemDetailsProps {
  voucher: any
  account: any
  isExpired?: boolean
  accessToken: string | null
  tenantId: string | null
  onCopy: (text: string) => void
}

function RedeemItemDetails({
  voucher,
  account,
  isExpired,
  accessToken,
  tenantId,
  onCopy,
}: RedeemItemDetailsProps) {
  if (!account) {
    if (voucher?.status !== 'USED') return null
    return (
      <div className="text-center py-6 border-t border-border mt-4 pt-6">
        <AlertCircle className={cn('size-10 mx-auto mb-3', isExpired ? 'text-destructive' : 'text-amber-500')} />
        <p className="text-foreground font-bold text-sm">
          {isExpired ? 'Masa Langganan Habis' : 'Detail Akun Belum Siap'}
        </p>
        <p className="text-slate-400 text-xs mt-1 max-w-md mx-auto">
          {isExpired
            ? 'Masa aktif/durasi langganan akun Anda telah berakhir. Kredensial dan akses akun disembunyikan demi keamanan. Silakan lakukan pembelian baru untuk melanjutkan.'
            : 'Akun sedang diproses atau voucher belum diredeem. Silakan hubungi admin jika transaksi Anda bermasalah.'}
        </p>
      </div>
    )
  }

  const displayConfig = voucher?.product_variant?.redeem_display_config
  const showEmail = displayConfig?.show_email ?? true
  const showPassword = displayConfig?.show_password ?? true
  const showProfile = displayConfig?.show_profile_name ?? true
  const showExpired = displayConfig?.show_expired_at ?? true
  const showInstruction = displayConfig?.show_copy_template ?? true
  const showPortal = displayConfig?.show_buyer_portal ?? true
  const customFields = (displayConfig?.custom_fields ?? []) as { label: string; value: string }[]

  const resolve = (val: string) => {
    if (!val) return ''
    let resolved = val
      .replace(/\$\$email/g, account.email || '')
      .replace(/\$\$password/g, account.password || '')
      .replace(/\$\$profile/g, account.profile_name || '-')
      .replace(/\$\$product/g, voucher?.product_variant?.product?.name || '')
      .replace(
        /\$\$expired/g,
        account.expired_at
          ? new Date(account.expired_at).toLocaleDateString('id-ID', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : '-',
      )

    if (account.metadata) {
      let metaObj = account.metadata
      if (typeof metaObj === 'string') {
        try {
          metaObj = JSON.parse(metaObj)
        } catch (e) {}
      }

      if (typeof metaObj === 'object' && metaObj !== null) {
        Object.entries(metaObj).forEach(([key, value]) => {
          const regex = new RegExp(`\\$\\$metadata\\.${key}`, 'g')
          resolved = resolved.replace(regex, String(value || ''))
        })
      }
    }
    return resolved
  }

  const validCustomFields = customFields.filter((field) => {
    const resolved = resolve(field.value)
    return resolved && !resolved.includes('$$')
  })

  return (
    <div className="space-y-8">
      {voucher?.product_variant?.product?.name?.toLowerCase().includes('netflix') && accessToken && (
        <NetflixLoginGuide token={accessToken} email={account.email} />
      )}
      {(showEmail || showPassword) && (
        <div
          className={cn(
            'grid gap-8',
            showEmail && showPassword ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1',
          )}
        >
          {showEmail && (
            <div className="flex items-center gap-4 bg-background px-6 py-4 rounded-2xl border border-border group transition-all hover:border-primary">
              <div className="bg-primary/10 p-2.5 rounded-xl shrink-0">
                <Mail className="size-5 text-primary" />
              </div>
              <div className="flex-grow overflow-hidden">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">
                  Email / Username
                </p>
                <p className="text-base font-mono font-medium text-foreground truncate">{account.email}</p>
              </div>
              <button
                onClick={() => onCopy(account.email)}
                className="text-primary hover:text-destructive transition-colors shrink-0 p-1"
              >
                <Copy className="size-5" />
              </button>
            </div>
          )}
          {showPassword && (
            <div className="flex items-center gap-4 bg-background px-6 py-4 rounded-2xl border border-border group transition-all hover:border-primary">
              <div className="bg-primary/10 p-2.5 rounded-xl shrink-0">
                <Key className="size-5 text-primary" />
              </div>
              <div className="flex-grow overflow-hidden">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">Password</p>
                <p className="text-base font-mono font-medium text-foreground truncate">{account.password}</p>
              </div>
              <button
                onClick={() => onCopy(account.password)}
                className="text-primary hover:text-destructive transition-colors shrink-0 p-1"
              >
                <Copy className="size-5" />
              </button>
            </div>
          )}
        </div>
      )}

      {(showProfile || showExpired) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {showProfile && (
            <div className="flex items-center gap-4 bg-background px-6 py-4 rounded-2xl border border-border">
              <div className="bg-primary/10 p-2.5 rounded-xl shrink-0">
                <User className="size-5 text-primary" />
              </div>
              <div className="flex-grow overflow-hidden">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">
                  Nama Profil
                </p>
                <p className="text-base font-medium text-foreground truncate">{account.profile_name || '-'}</p>
              </div>
            </div>
          )}
          {showExpired && (
            <div className="flex items-center gap-4 bg-background px-6 py-4 rounded-2xl border border-border">
              <div className="bg-primary/10 p-2.5 rounded-xl shrink-0">
                <Clock className="size-5 text-primary" />
              </div>
              <div className="flex-grow overflow-hidden">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">
                  Masa Aktif
                </p>
                <p className="text-base font-medium text-foreground truncate">
                  {new Date(account.expired_at).toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {validCustomFields.length > 0 && (
        <div
          className={cn(
            'grid gap-8',
            validCustomFields.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1',
          )}
        >
          {validCustomFields.map((field, idx) => {
            const resolvedValue = resolve(field.value)
            return (
              <div
                key={idx}
                className="flex items-center gap-4 bg-background px-6 py-4 rounded-2xl border border-border group transition-all hover:border-primary"
              >
                <div className="bg-primary/10 p-2.5 rounded-xl shrink-0">
                  <Hash className="size-5 text-primary" />
                </div>
                <div className="flex-grow overflow-hidden">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">
                    {field.label}
                  </p>
                  <p className="text-base font-mono font-medium text-foreground truncate">{resolvedValue}</p>
                </div>
                <button
                  onClick={() => onCopy(resolvedValue)}
                  className="text-primary hover:text-destructive transition-colors shrink-0 p-1"
                >
                  <Copy className="size-5" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {showInstruction && voucher?.product_variant?.copy_template && (
        <div className="mt-4 p-8 bg-primary/10 rounded-[32px] border border-primary/20 border-l-8 border-l-primary">
          <p className="text-xs font-black text-primary uppercase tracking-[0.2em] mb-3">Instruksi Penggunaan</p>
          <p className="text-base text-muted-foreground leading-relaxed font-bold italic whitespace-pre-wrap">
            {resolve(voucher.product_variant.copy_template)}
          </p>
        </div>
      )}

      {showPortal && accessToken && (
        <div className="mt-6">
          <EmailPortal token={accessToken} />
        </div>
      )}

      {voucher?.product_variant?.tutorial?.slug && accessToken && (
        <div className="mt-4 p-6 bg-muted/30 rounded-[32px] flex flex-col md:flex-row items-center justify-between gap-6">
          <div>
            <p className="text-xs font-black text-destructive uppercase tracking-[0.2em] mb-1">
              📖 Panduan Penggunaan
            </p>
            <p className="text-sm text-slate-400 font-medium">
              Ikuti langkah-langkah penggunaan agar akun Anda aman dan awet.
            </p>
          </div>
          <Link
            href={`/tutorial/${voucher.product_variant.tutorial.slug}?token=${accessToken}&tenant=${tenantId || 'master'}`}
            className="shrink-0 px-8 py-4 bg-background text-foreground hover:bg-primary/100 hover:text-primary-foreground font-black rounded-2xl transition-all flex items-center gap-2 text-sm shadow-lg"
          >
            <BookOpen className="size-4" />
            Lihat Panduan
          </Link>
        </div>
      )}
    </div>
  )
}

function getStatusBadge(status?: string, buyerName?: string) {
  if (status === 'USED') {
    return {
      className: 'bg-destructive/10 text-destructive border border-destructive/20',
      label: `Sudah diklaim oleh ${buyerName || 'Pembeli'}`,
    }
  }
  if (status === 'PARTIAL') {
    return {
      className: 'bg-amber-500/10 text-amber-600 border border-amber-500/20',
      label: 'Sebagian Diklaim',
    }
  }
  if (status === 'PENDING') {
    return {
      className: 'bg-amber-500/10 text-amber-600 border border-amber-500/20',
      label: 'Belum Dibayar',
    }
  }
  if (status === 'EXPIRED') {
    return {
      className: 'bg-muted/50 text-muted-foreground border border-border',
      label: 'Kadaluarsa',
    }
  }
  return {
    className: 'bg-primary/10 text-primary border border-primary/20',
    label: 'Siap Digunakan',
  }
}

export default function RedeemPage() {
  const [code, setCode] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [result, setResult] = useState<any>(null)
  const [copied, setCopied] = useState(false)
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const { tenantId } = useTenant()
  const { customer } = useCustomerAuth()
  const { markVoucherAsClaimed } = useNotification()
  const searchParams = useSearchParams()
  const urlCode = searchParams.get('code')
  const [isRetryingRenewal, setIsRetryingRenewal] = useState(false)

  const handleSearch = async (e?: React.FormEvent, overrideCode?: string) => {
    if (e) e.preventDefault()
    const lookupCode = (overrideCode ?? code).trim()
    if (!lookupCode) return

    setIsLoading(true)
    setResult(null)
    try {
      const { data } = await api.get(`/public/voucher/${lookupCode}`)
      setResult(data)
      if (data?.is_bundle) {
        if (data?.bundle_order?.status === 'USED') {
          markVoucherAsClaimed(lookupCode)
        }
        setAccessToken(null)
      } else if (data?.voucher?.status === 'USED' && data?.voucher?.access_token) {
        setAccessToken(data.voucher.access_token)
        markVoucherAsClaimed(lookupCode)
      } else {
        setAccessToken(null)
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Kode voucher tidak ditemukan')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (urlCode && !result && !isLoading) {
      const normalized = urlCode.toUpperCase()
      setCode(normalized)
      const timer = setTimeout(() => {
        handleSearch(undefined, normalized)
      }, 300)
      return () => clearTimeout(timer)
    }
  }, [urlCode, tenantId])

  const handleRedeem = async (targetVoucherCode?: string) => {
    const voucherCodeToRedeem = targetVoucherCode || code
    if (!voucherCodeToRedeem) return
    setIsLoading(true)
    try {
      await api.post('/public/voucher/redeem', { voucher_code: voucherCodeToRedeem })
      markVoucherAsClaimed(voucherCodeToRedeem)
      if (!targetVoucherCode && result?.is_bundle) {
        (result.items || []).forEach((item: any) => {
          if (item?.voucher?.id) markVoucherAsClaimed(item.voucher.id)
        })
      }
      toast.success(
        !targetVoucherCode && result?.is_bundle
          ? 'Semua voucher bundle berhasil diaktivasi!'
          : 'Voucher berhasil diredeem!',
      )
      await handleSearch(undefined, code)
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal meredeem voucher')
      setIsLoading(false)
    }
  }

  const handleRetryRenewal = async (voucherCode: string) => {
    setIsRetryingRenewal(true)
    try {
      await api.post(`/public/customer/voucher/${encodeURIComponent(voucherCode)}/renewal-retry`)
      toast.success('Transfer profil dijadwalkan ulang...')
      await handleSearch(undefined, voucherCode)
    } catch (error: any) {
      toast.error(
        error.response?.data?.message ||
          'Silakan login akun Google pemilik order atau hubungi admin untuk mengulang transfer.',
      )
    } finally {
      setIsRetryingRenewal(false)
    }
  }

  // Auto-poll renewal job progress while QUEUED or RUNNING
  useEffect(() => {
    const voucherCode = result?.voucher?.id
    const job = result?.renewal_job
    const shouldPoll =
      Boolean(voucherCode) &&
      result?.voucher?.status === 'USED' &&
      result?.voucher?.renewal_mode === 'RENEW_TRANSFER' &&
      (!job || job.status === 'QUEUED' || job.status === 'RUNNING')
    if (!shouldPoll) return

    const timer = setInterval(async () => {
      try {
        const { data } = await api.get(`/public/voucher/${encodeURIComponent(voucherCode)}/renewal-status`)
        if (data?.job) {
          setResult((prev: any) => (prev ? { ...prev, renewal_job: data.job } : prev))
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [result?.voucher?.id, result?.voucher?.status, result?.voucher?.renewal_mode, result?.renewal_job?.status])

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    toast.success('Disalin ke clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  const showReviewRewardBanner = Boolean(
    result &&
      ((result.is_bundle && (result.items || []).some((it: any) => it?.voucher?.status === 'USED')) ||
        (!result.is_bundle && result.voucher?.status === 'USED')),
  )

  const reviewRewardBanner = showReviewRewardBanner ? (
    <div className="p-6 rounded-3xl bg-emerald-500/10 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start sm:items-center gap-3.5">
        <div className="size-11 rounded-2xl bg-emerald-500/20 text-emerald-600 flex items-center justify-center shrink-0">
          <Gift className="size-5" />
        </div>
        <div>
          <p className="font-black text-sm text-foreground">
            Produk sudah aktif! Tulis ulasan &amp; dapatkan bonus hingga 3x Poin Belanja
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Masuk dengan Google dan beri rating di halaman Akun Saya untuk klaim Poin diskon belanja instan.
          </p>
        </div>
      </div>
      <Link
        href="/account?tab=orders"
        className="shrink-0 px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-colors"
      >
        Tulis Ulasan
        <ArrowRight className="size-4" />
      </Link>
    </div>
  ) : null

  return (
    <main className="min-h-screen flex flex-col pt-40 pb-0 bg-background">
      <Navbar />
      
      <div className="flex-grow container mx-auto max-w-4xl px-6 mb-32">
        <div className="text-center mb-16">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/10 border border-primary/20 mb-6"
          >
            <Key className="size-4 text-primary" />
            <span className="text-[10px] font-black tracking-[0.3em] text-primary uppercase">Aktivasi Voucher</span>
          </motion.div>
          <h1 className="text-4xl md:text-7xl font-black mb-6 text-foreground tracking-tight">Tukar <span className="bg-clip-text text-transparent bg-gradient-to-br from-primary to-primary/80">Kode Voucher.</span></h1>
          <p className="text-muted-foreground text-lg font-medium max-w-2xl mx-auto leading-relaxed">Masukkan kode voucher unik Anda untuk mendapatkan detail layanan seketika.</p>
        </div>

        <div className="bg-background rounded-[48px] p-8 md:p-14 border border-border shadow-2xl relative overflow-hidden">
          {/* Subtle Accent */}
          <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10/50 blur-[60px] rounded-full -translate-y-1/2 translate-x-1/2" />

          <form onSubmit={handleSearch} className="flex flex-col md:flex-row gap-4 mb-12 relative z-10">
            <div className="relative flex-grow">
              <Search className="absolute left-6 top-1/2 -translate-y-1/2 size-6 text-slate-400" />
              <input
                type="text"
                placeholder="VC-XXXXXXXX atau BND-XXXXXXXX"
                className="w-full bg-muted/50 border border-border rounded-2xl pl-16 pr-6 py-5 text-xl font-black focus:outline-none focus:border-primary transition-all text-foreground placeholder:text-slate-300 uppercase"
                value={code}
                onChange={e => setCode(e.target.value.toUpperCase())}
              />
            </div>
            <button 
              disabled={isLoading}
              className="px-10 py-5 bg-primary text-primary-foreground font-black rounded-2xl hover:bg-primary/90 hover:scale-[1.02] active:scale-95 transition-all duration-300 flex items-center justify-center gap-3 disabled:opacity-50 shrink-0 text-sm uppercase tracking-widest shadow-xl shadow-primary/20"
            >
              {isLoading ? <Loader2 className="size-5 animate-spin" /> : 'Cek Sekarang'}
            </button>
          </form>

          <AnimatePresence mode="wait">
            {result && result.is_bundle && result.bundle_order && (
              <motion.div
                key="bundle-result"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="space-y-10 pt-12 border-t border-border relative z-10"
              >
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-widest text-primary mb-2">
                      <Layers className="size-4" />
                      <span>
                        {result.is_cart_order ? 'Pesanan Keranjang' : 'Paket Bundling'} ({(result.items || []).length} Akun)
                      </span>
                    </div>
                    <h4 className="text-3xl md:text-4xl font-black text-foreground tracking-tight">
                      {result.bundle_order.bundle?.name || 'Paket Bundling'}
                    </h4>
                    <div className="flex flex-wrap items-center gap-3 mt-3">
                      {(() => {
                        const badge = getStatusBadge(
                          result.bundle_order.status,
                          result.bundle_order.buyer_name,
                        )
                        return (
                          <span
                            className={`px-4 py-1.5 rounded-full text-[10px] font-black tracking-[0.2em] uppercase ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        )
                      })()}
                    </div>
                  </div>

                  {(result.bundle_order.status === 'UNUSED' || result.bundle_order.status === 'PARTIAL') &&
                    result.bundle_order.payment_status === 'PAID' && (
                      <button
                        onClick={() => handleRedeem()}
                        disabled={isLoading}
                        className="w-full md:w-auto px-12 py-5 bg-gradient-to-br from-primary to-primary/80 text-primary-foreground font-black rounded-2xl hover:scale-105 transition-all flex items-center justify-center gap-3 shadow-xl shadow-primary/20 cursor-pointer"
                      >
                        {isLoading ? (
                          <Loader2 className="size-5 animate-spin" />
                        ) : result.bundle_order.status === 'PARTIAL' ? (
                          'Claim Sisa Voucher'
                        ) : (
                          'Claim Semua Voucher'
                        )}
                      </button>
                    )}
                </div>

                {result?.voucher?.renewal_mode === 'RENEW_TRANSFER' && result?.voucher?.status === 'USED' && (() => {
                  const job = result.renewal_job
                  const status = job?.status || 'QUEUED'
                  const step = job?.current_step || 'ALLOCATED'
                  const stepLabelMap: Record<string, string> = {
                    ALLOCATED: 'Akun baru dialokasikan — masuk antrean transfer...',
                    CHECKING_SOURCE: 'Memeriksa akun & profil Netflix lama...',
                    REMOVING_PIN: 'Melepas PIN profil lama sementara untuk transfer...',
                    PREPARING_TARGET: 'Menyiapkan slot profil pada akun baru...',
                    TRANSFERRING: 'Mentransfer profil & riwayat tontonan ke akun baru...',
                    RESTORING_PIN: 'Memasang ulang PIN lama Anda di akun baru...',
                    DONE: 'Transfer profil & pemasangan akun selesai!',
                  }
                  const statusColors =
                    status === 'COMPLETED'
                      ? 'border-emerald-500/30 bg-emerald-500/10'
                      : status === 'FAILED'
                        ? 'border-rose-500/35 bg-rose-500/10'
                        : 'border-amber-500/30 bg-amber-500/10'

                  return (
                    <div className={`p-6 rounded-3xl border space-y-3 ${statusColors}`}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {status === 'COMPLETED' ? (
                            <CheckCircle2 className="size-6 text-emerald-500 shrink-0" />
                          ) : status === 'FAILED' ? (
                            <AlertCircle className="size-6 text-rose-500 shrink-0" />
                          ) : (
                            <Loader2 className="size-6 text-amber-500 animate-spin shrink-0" />
                          )}
                          <div>
                            <p className="text-sm font-black text-foreground">
                              {status === 'COMPLETED'
                                ? 'Perpanjangan & Transfer Profil Berhasil!'
                                : status === 'FAILED'
                                  ? 'Transfer Profil Terkendala Sementara'
                                  : 'Sedang Memindahkan Profil Lama Anda...'}
                            </p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {job?.source_email ? `${job.source_email} (${job.source_profile_name || 'Profil'}) → ` : ''}
                              {job?.target_email || result.account?.email || 'Akun Baru'} •{' '}
                              <span className="font-semibold text-foreground">{stepLabelMap[step] || step}</span>
                            </p>
                          </div>
                        </div>

                        {status === 'FAILED' && customer && (
                          <button
                            type="button"
                            disabled={isRetryingRenewal}
                            onClick={() => handleRetryRenewal(result.voucher.id)}
                            className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black flex items-center gap-1.5 hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                          >
                            {isRetryingRenewal ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="size-3.5" />
                            )}
                            Coba Transfer Ulang
                          </button>
                        )}
                      </div>

                      {job?.pin_removed && (
                        <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          <Lock className="size-3.5 text-emerald-500 shrink-0" />
                          {job.pin_restored
                            ? 'PIN profil lama Anda telah otomatis dilepas saat transfer dan dipasang ulang di akun baru!'
                            : status === 'COMPLETED'
                              ? 'PIN lama dilepas saat transfer — silakan pasang ulang PIN jika dibutuhkan.'
                              : 'PIN profil lama sementara dilepas dan akan otomatis dipasang ulang setelah transfer selesai.'}
                        </p>
                      )}

                      {job?.error_message && (
                        <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                          {job.error_message}
                        </p>
                      )}
                    </div>
                  )
                })()}

                {reviewRewardBanner}

                <div className="space-y-6">
                  {(result.items || []).map((item: any, idx: number) => {
                    const itemProductName =
                      item?.voucher?.product_variant?.product?.name || 'Produk'
                    const itemVariantName =
                      item?.voucher?.product_variant?.name || 'Varian'
                    const itemCode = item?.voucher?.id
                    const itemUnused =
                      item?.voucher?.status === 'UNUSED' &&
                      item?.voucher?.payment_status === 'PAID'

                    return (
                      <div
                        key={itemCode || idx}
                        className="p-6 md:p-8 rounded-[32px] border border-border bg-muted/20 space-y-6"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
                          <div>
                            <p className="text-xl font-black text-foreground">{itemProductName}</p>
                            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                              {itemVariantName}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {itemCode && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(itemCode)}
                                className="px-3 py-1.5 rounded-full bg-background border border-border text-[11px] font-mono text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                                title={`Salin ${itemCode}`}
                              >
                                <span>{itemCode}</span>
                                <Copy className="size-3" />
                              </button>
                            )}
                            {itemUnused && itemCode && (
                              <button
                                type="button"
                                onClick={() => handleRedeem(itemCode)}
                                disabled={isLoading}
                                className="px-4 py-1.5 rounded-full bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                Claim Item Ini
                              </button>
                            )}
                          </div>
                        </div>

                        <RedeemItemDetails
                          voucher={item.voucher}
                          account={item.account}
                          isExpired={item.is_expired}
                          accessToken={item?.voucher?.access_token || null}
                          tenantId={tenantId}
                          onCopy={copyToClipboard}
                        />
                      </div>
                    )
                  })}
                </div>
              </motion.div>
            )}

            {result && !result.is_bundle && result.voucher && (
              <motion.div
                key="single-result"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="space-y-10 pt-12 border-t border-border relative z-10"
              >
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                  <div>
                    <h4 className="text-3xl md:text-4xl font-black text-foreground tracking-tight">
                      {result?.voucher?.product_variant?.product?.name || 'Produk'}
                    </h4>
                    <div className="flex flex-wrap items-center gap-3 mt-3">
                      <span className="text-sm font-bold text-slate-400 uppercase tracking-widest">
                        {result?.voucher?.product_variant?.name || 'Varian'}
                      </span>
                      {(() => {
                        const badge = getStatusBadge(
                          result.voucher.status,
                          result.voucher.buyer_name,
                        )
                        return (
                          <span
                            className={`px-4 py-1.5 rounded-full text-[10px] font-black tracking-[0.2em] uppercase ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        )
                      })()}
                      {result.is_expired && (
                        <span className="px-4 py-1.5 rounded-full text-[10px] font-black tracking-[0.2em] uppercase bg-destructive/10 text-destructive border border-destructive/20">
                          Masa Langganan Habis
                        </span>
                      )}
                    </div>
                  </div>

                  {result?.voucher?.status === 'UNUSED' && result?.voucher?.payment_status === 'PAID' && (
                    <button
                      onClick={() => handleRedeem()}
                      disabled={isLoading}
                      className="w-full md:w-auto px-12 py-5 bg-gradient-to-br from-primary to-primary/80 text-primary-foreground font-black rounded-2xl hover:scale-105 transition-all flex items-center justify-center gap-3 shadow-xl shadow-primary/20"
                    >
                      {isLoading ? <Loader2 className="size-5 animate-spin" /> : 'Aktivasi Sekarang'}
                    </button>
                  )}
                </div>

                {result?.voucher?.renewal_mode === 'RENEW_TRANSFER' && result?.voucher?.status === 'USED' && (() => {
                  const job = result.renewal_job
                  const status = job?.status || 'QUEUED'
                  const step = job?.current_step || 'ALLOCATED'
                  const stepLabelMap: Record<string, string> = {
                    ALLOCATED: 'Akun baru dialokasikan — masuk antrean transfer...',
                    CHECKING_SOURCE: 'Memeriksa akun & profil Netflix lama...',
                    REMOVING_PIN: 'Melepas PIN profil lama sementara untuk transfer...',
                    PREPARING_TARGET: 'Menyiapkan slot profil pada akun baru...',
                    TRANSFERRING: 'Mentransfer profil & riwayat tontonan ke akun baru...',
                    RESTORING_PIN: 'Memasang ulang PIN lama Anda di akun baru...',
                    DONE: 'Transfer profil & pemasangan akun selesai!',
                  }
                  const statusColors =
                    status === 'COMPLETED'
                      ? 'border-emerald-500/30 bg-emerald-500/10'
                      : status === 'FAILED'
                        ? 'border-rose-500/35 bg-rose-500/10'
                        : 'border-amber-500/30 bg-amber-500/10'

                  return (
                    <div className={`p-6 rounded-3xl border space-y-3 ${statusColors}`}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {status === 'COMPLETED' ? (
                            <CheckCircle2 className="size-6 text-emerald-500 shrink-0" />
                          ) : status === 'FAILED' ? (
                            <AlertCircle className="size-6 text-rose-500 shrink-0" />
                          ) : (
                            <Loader2 className="size-6 text-amber-500 animate-spin shrink-0" />
                          )}
                          <div>
                            <p className="text-sm font-black text-foreground">
                              {status === 'COMPLETED'
                                ? 'Perpanjangan & Transfer Profil Berhasil!'
                                : status === 'FAILED'
                                  ? 'Transfer Profil Terkendala Sementara'
                                  : 'Sedang Memindahkan Profil Lama Anda...'}
                            </p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {job?.source_email ? `${job.source_email} (${job.source_profile_name || 'Profil'}) → ` : ''}
                              {job?.target_email || result.account?.email || 'Akun Baru'} •{' '}
                              <span className="font-semibold text-foreground">{stepLabelMap[step] || step}</span>
                            </p>
                          </div>
                        </div>

                        {status === 'FAILED' && customer && (
                          <button
                            type="button"
                            disabled={isRetryingRenewal}
                            onClick={() => handleRetryRenewal(result.voucher.id)}
                            className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black flex items-center gap-1.5 hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                          >
                            {isRetryingRenewal ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="size-3.5" />
                            )}
                            Coba Transfer Ulang
                          </button>
                        )}
                      </div>

                      {job?.pin_removed && (
                        <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                          <Lock className="size-3.5 text-emerald-500 shrink-0" />
                          {job.pin_restored
                            ? 'PIN profil lama Anda telah otomatis dilepas saat transfer dan dipasang ulang di akun baru!'
                            : status === 'COMPLETED'
                              ? 'PIN lama dilepas saat transfer — silakan pasang ulang PIN jika dibutuhkan.'
                              : 'PIN profil lama sementara dilepas dan akan otomatis dipasang ulang setelah transfer selesai.'}
                        </p>
                      )}

                      {job?.error_message && (
                        <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                          {job.error_message}
                        </p>
                      )}
                    </div>
                  )
                })()}

                {reviewRewardBanner}

                <RedeemItemDetails
                  voucher={result.voucher}
                  account={result.account}
                  isExpired={result.is_expired}
                  accessToken={accessToken}
                  tenantId={tenantId}
                  onCopy={copyToClipboard}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <Footer />
    </main>
  )
}
