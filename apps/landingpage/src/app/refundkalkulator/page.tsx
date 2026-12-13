'use client'

import { Suspense, useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Calculator,
  Search,
  Loader2,
  Copy,
  Check,
  MessageCircle,
  AlertCircle,
  CheckCircle2,
  Clock,
  Calendar,
  Receipt,
  Info,
  Wallet,
  Ticket,
  ShoppingBag,
  X,
  ShieldCheck,
  Sparkles,
  Eye,
  Hourglass,
} from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { useTenant } from '@/hooks/use-tenant'
import { useSettings } from '@/hooks/use-settings'

interface RefundInfoSummary {
  method: 'PROMO_CODE' | 'DANA'
  status: string
  refund_amount: number
  refunded_at: string
  note?: string | null
  promo_code_masked?: string | null
  promo_initial_balance?: number | null
  promo_remaining_balance?: number | null
  promo_expires_at?: string | null
  promo_is_active?: boolean | null
}

interface RefundCalculationResponse {
  voucher_code: string
  status: string
  payment_status: string
  eligible: boolean
  ineligible_reason: string | null
  product_name: string
  variant_name: string
  purchase_price: number
  original_price: number
  discount_amount: number
  total_duration_days: number
  used_duration_days: number
  remaining_duration_days: number
  started_at: string | null
  expired_at: string | null
  service_fee: number
  raw_refund: number
  total_refund: number
  formula_breakdown: {
    purchase_price: number
    remaining_duration_days: number
    total_duration_days: number
    service_fee: number
    expression: string
  }
  refund_info?: RefundInfoSummary | null
  calculated_at: string
}

interface PendingRefundResponse {
  status: 'PENDING'
  voucher_code: string
  refund_amount: number
  product_name: string
  variant_name: string
  reason: string
  message: string
}

interface RevealedPromoResponse {
  promo_code: string
  initial_balance: number
  remaining_balance: number
  expires_at: string | null
  is_active: boolean
  voucher_code: string
}

function formatDateID(value: string | null | undefined) {
  if (!value) return '-'
  return new Date(value).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function getStatusBadge(result: RefundCalculationResponse) {
  if (result.refund_info?.status === 'PENDING') {
    return {
      label: 'Menunggu Approval Admin',
      className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
    }
  }
  if (result.eligible) {
    return {
      label: 'Memenuhi Syarat Refund',
      className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
    }
  }
  if (result.status === 'REFUNDED' || result.refund_info?.status === 'COMPLETED') {
    return {
      label: 'Refund Disetujui',
      className: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20',
    }
  }
  if (result.status === 'UNUSED') {
    return {
      label: 'Voucher Belum Diredeem',
      className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
    }
  }
  if (result.status === 'PENDING' || result.payment_status !== 'PAID') {
    return {
      label: 'Belum Dibayar',
      className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
    }
  }
  if (result.status === 'EXPIRED') {
    return {
      label: 'Voucher Kadaluarsa',
      className: 'bg-muted/50 text-muted-foreground border border-border',
    }
  }
  return {
    label: 'Masa Aktif Habis',
    className: 'bg-destructive/10 text-destructive border border-destructive/20',
  }
}

function RefundCalculatorContent() {
  const [code, setCode] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [result, setResult] = useState<RefundCalculationResponse | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copiedPromo, setCopiedPromo] = useState(false)

  // Submit refund promo request modal states
  const [showClaimModal, setShowClaimModal] = useState(false)
  const [verification, setVerification] = useState('')
  const [reason, setReason] = useState('')
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false)
  const [submittedRequest, setSubmittedRequest] = useState<PendingRefundResponse | null>(null)

  // Reveal approved promo code states
  const [showRevealInput, setShowRevealInput] = useState(false)
  const [revealVerification, setRevealVerification] = useState('')
  const [isRevealing, setIsRevealing] = useState(false)
  const [revealedPromo, setRevealedPromo] = useState<RevealedPromoResponse | null>(null)

  const { tenantId } = useTenant()
  const { data: settings } = useSettings(tenantId || '')
  const searchParams = useSearchParams()
  const urlCode = searchParams.get('code')

  const whatsappNumber = settings?.whatsapp_number || '6285189307255'

  const fetchRefundCalculation = useCallback(async (voucherCode: string) => {
    const trimmed = voucherCode.trim()
    if (!trimmed) return

    setIsLoading(true)
    setResult(null)
    setErrorMessage(null)
    setSubmittedRequest(null)
    setRevealedPromo(null)
    setShowRevealInput(false)
    setRevealVerification('')

    try {
      const { data } = await api.get<RefundCalculationResponse>(
        `/public/refund-calculator/${encodeURIComponent(trimmed)}`,
      )
      setResult(data)
    } catch (error: any) {
      const msg = error?.response?.data?.message || 'Kode voucher tidak ditemukan'
      setErrorMessage(msg)
      toast.error(msg)
    } finally {
      setIsLoading(false)
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await fetchRefundCalculation(code)
  }

  useEffect(() => {
    if (urlCode && !result && !isLoading) {
      const upper = urlCode.trim().toUpperCase()
      setCode(upper)
      const timer = setTimeout(() => {
        fetchRefundCalculation(upper)
      }, 300)
      return () => clearTimeout(timer)
    }
  }, [urlCode, tenantId])

  const buildSummaryText = (data: RefundCalculationResponse) => {
    return [
      '*PENGAJUAN REFUND VOUCHER*',
      `Kode Voucher: ${data.voucher_code}`,
      `Produk: ${data.product_name} - ${data.variant_name}`,
      `Harga Beli: ${formatCurrency(data.purchase_price)}`,
      `Sisa Durasi: ${data.remaining_duration_days} / ${data.total_duration_days} hari`,
      `Service Fee: ${data.service_fee}`,
      `Rumus: ${data.formula_breakdown.expression}`,
      `Estimasi Total Refund: *${formatCurrency(data.total_refund)}*`,
      'Metode Refund: *DANA* (wajib DANA karena nominal di bawah Rp 10.000 tidak dapat ditransfer lewat bank)',
      'Nomor DANA Tujuan: ',
    ].join('\n')
  }

  const handleCopySummary = () => {
    if (!result) return
    navigator.clipboard.writeText(buildSummaryText(result))
    setCopied(true)
    toast.success('Ringkasan refund disalin ke clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleWhatsAppClaim = () => {
    if (!result) return
    const text = encodeURIComponent(buildSummaryText(result))
    window.open(`https://wa.me/${whatsappNumber}?text=${text}`, '_blank', 'noopener,noreferrer')
  }

  const handleWhatsAppNotifyApproval = (voucherCode: string, amount: number, note?: string | null) => {
    const text = encodeURIComponent([
      'Halo Admin, saya sudah mengajukan refund ke *Kode Promo* melalui Kalkulator Refund:',
      `Kode Voucher: ${voucherCode}`,
      `Nominal Refund: ${formatCurrency(amount)}`,
      note ? `Kendala: ${note}` : '',
      'Mohon bantuannya untuk dicek dan di-approve ya, terima kasih!',
    ].filter(Boolean).join('\n'))
    window.open(`https://wa.me/${whatsappNumber}?text=${text}`, '_blank', 'noopener,noreferrer')
  }

  const handleOpenClaimModal = () => {
    setVerification('')
    setReason('')
    setConfirmDeactivate(false)
    setShowClaimModal(true)
  }

  const handleClaimPromoSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result) return
    if (!verification.trim()) {
      toast.error('Masukkan 4 digit terakhir WhatsApp atau email pembelian Anda')
      return
    }
    if (!reason.trim()) {
      toast.error('Jelaskan alasan atau kendala akun Anda terlebih dahulu')
      return
    }
    if (!confirmDeactivate) {
      toast.error('Centang persetujuan terlebih dahulu')
      return
    }

    setIsSubmittingRequest(true)
    try {
      const { data } = await api.post<PendingRefundResponse>(
        `/public/refund-calculator/${encodeURIComponent(result.voucher_code)}/claim-promo`,
        {
          verification: verification.trim(),
          reason: reason.trim(),
        },
      )
      setSubmittedRequest(data)
      setShowClaimModal(false)
      setResult((prev) =>
        prev
          ? {
              ...prev,
              eligible: false,
              ineligible_reason: 'Pengajuan refund menjadi kode promo sedang menunggu persetujuan admin.',
              refund_info: {
                method: 'PROMO_CODE',
                status: 'PENDING',
                refund_amount: data.refund_amount,
                refunded_at: new Date().toISOString(),
                note: data.reason,
              },
            }
          : prev,
      )
      toast.success('Pengajuan refund berhasil dikirim! Menunggu persetujuan admin.')
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Gagal mengirim pengajuan refund')
    } finally {
      setIsSubmittingRequest(false)
    }
  }

  const handleRevealPromo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!result || !revealVerification.trim()) return

    setIsRevealing(true)
    try {
      const { data } = await api.post<RevealedPromoResponse>(
        `/public/refund-calculator/${encodeURIComponent(result.voucher_code)}/reveal-promo`,
        { verification: revealVerification.trim() },
      )
      setRevealedPromo(data)
      setShowRevealInput(false)
      toast.success('Kode promo berhasil ditampilkan!')
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Verifikasi gagal')
    } finally {
      setIsRevealing(false)
    }
  }

  const handleCopyPromoCode = (promoCode: string) => {
    navigator.clipboard.writeText(promoCode)
    setCopiedPromo(true)
    toast.success('Kode promo disalin ke clipboard!')
    setTimeout(() => setCopiedPromo(false), 2000)
  }

  const remainingPercent = result && result.total_duration_days > 0
    ? Math.min(100, Math.max(0, Math.round((result.remaining_duration_days / result.total_duration_days) * 100)))
    : 0

  const badge = result ? getStatusBadge(result) : null

  return (
    <main className="min-h-screen flex flex-col pt-40 pb-0 bg-background">
      <Navbar />

      <div className="flex-grow container mx-auto max-w-4xl px-6 mb-32">
        {/* Hero */}
        <div className="text-center mb-16">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/10 border border-primary/20 mb-6"
          >
            <Calculator className="size-4 text-primary" />
            <span className="text-[10px] font-black tracking-[0.3em] text-primary uppercase">
              Kalkulator Refund
            </span>
          </motion.div>
          <h1 className="text-4xl md:text-7xl font-black mb-6 text-foreground tracking-tight">
            Hitung Estimasi{' '}
            <span className="bg-clip-text text-transparent bg-gradient-to-br from-primary to-primary/80">
              Refund.
            </span>
          </h1>
          <p className="text-muted-foreground text-lg font-medium max-w-2xl mx-auto leading-relaxed">
            Masukkan kode voucher Anda untuk menghitung nominal refund otomatis — bisa diajukan menjadi kode promo bersaldo atau dicairkan ke DANA lewat admin.
          </p>
        </div>

        {/* Main Card */}
        <div className="bg-background rounded-[48px] p-8 md:p-14 border border-border shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 blur-[60px] rounded-full -translate-y-1/2 translate-x-1/2 pointer-events-none" />

          <form onSubmit={handleSubmit} className="flex flex-col md:flex-row gap-4 relative z-10">
            <div className="relative flex-grow">
              <Search className="absolute left-6 top-1/2 -translate-y-1/2 size-6 text-slate-400" />
              <input
                type="text"
                placeholder="VC-XXXXXXXX"
                className="w-full bg-muted/50 border border-border rounded-2xl pl-16 pr-6 py-5 text-xl font-black focus:outline-none focus:border-primary transition-all text-foreground placeholder:text-slate-300 dark:placeholder:text-slate-600 uppercase"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </div>
            <button
              type="submit"
              disabled={isLoading || !code.trim()}
              className="px-10 py-5 bg-primary text-primary-foreground font-black rounded-2xl hover:bg-primary/90 hover:scale-[1.02] active:scale-95 transition-all duration-300 flex items-center justify-center gap-3 disabled:opacity-50 shrink-0 text-sm uppercase tracking-widest shadow-xl shadow-primary/20 cursor-pointer"
            >
              {isLoading ? <Loader2 className="size-5 animate-spin" /> : 'Hitung Refund'}
            </button>
          </form>

          {/* Inline Error */}
          <AnimatePresence mode="wait">
            {errorMessage && !result && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="mt-8 p-6 rounded-3xl bg-destructive/10 border border-destructive/20 flex items-start gap-4 relative z-10"
              >
                <AlertCircle className="size-6 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="font-black text-foreground text-base">Voucher Tidak Ditemukan</p>
                  <p className="text-sm text-muted-foreground font-medium mt-1">
                    {errorMessage}. Pastikan kode voucher sudah benar dan berasal dari toko ini.
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Result Section */}
          <AnimatePresence mode="wait">
            {result && (
              <motion.div
                key={result.voucher_code}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="space-y-8 mt-12 pt-10 border-t border-border relative z-10"
              >
                {/* Product & Status Header */}
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div>
                    <p className="text-xs font-black tracking-[0.2em] text-muted-foreground uppercase mb-1">
                      {result.voucher_code}
                    </p>
                    <h2 className="text-3xl md:text-4xl font-black text-foreground tracking-tight">
                      {result.product_name}
                    </h2>
                    <p className="text-sm font-bold text-muted-foreground uppercase tracking-widest mt-1">
                      {result.variant_name}
                    </p>
                  </div>

                  {badge && (
                    <span className={`px-4 py-2 rounded-full text-[11px] font-black tracking-[0.15em] uppercase inline-flex items-center gap-2 ${badge.className}`}>
                      {result.refund_info?.status === 'PENDING' ? (
                        <Hourglass className="size-4" />
                      ) : result.eligible ? (
                        <CheckCircle2 className="size-4" />
                      ) : (
                        <AlertCircle className="size-4" />
                      )}
                      {badge.label}
                    </span>
                  )}
                </div>

                {/* PENDING Approval Card */}
                {result.refund_info?.status === 'PENDING' && (
                  <div className="p-6 md:p-8 rounded-3xl bg-amber-500/10 border-2 border-amber-500/30 space-y-5">
                    <div className="flex items-start gap-4">
                      <div className="size-12 rounded-2xl bg-amber-500/20 flex items-center justify-center shrink-0">
                        <Hourglass className="size-6 text-amber-600 dark:text-amber-400" />
                      </div>
                      <div className="space-y-1">
                        <p className="font-black text-foreground text-lg">
                          Pengajuan Refund Menunggu Persetujuan Admin
                        </p>
                        <p className="text-sm text-muted-foreground font-medium leading-relaxed">
                          Pengajuan konversi refund sebesar <strong>{formatCurrency(result.refund_info.refund_amount)}</strong> ke <strong>Kode Promo</strong> sudah kami terima dan sedang ditinjau oleh admin. Setelah disetujui, cek kembali kode voucher ini untuk melihat kode promo Anda atau tunggu pesan dari admin.
                        </p>
                      </div>
                    </div>

                    {(submittedRequest?.reason || result.refund_info.note) && (
                      <div className="p-4 rounded-2xl bg-background/80 border border-border text-sm">
                        <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-1">
                          Kendala yang Dilaporkan
                        </p>
                        <p className="text-foreground font-medium">
                          {submittedRequest?.reason || result.refund_info.note}
                        </p>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        handleWhatsAppNotifyApproval(
                          result.voucher_code,
                          result.refund_info!.refund_amount,
                          submittedRequest?.reason || result.refund_info?.note,
                        )
                      }
                      className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-black text-xs uppercase tracking-widest inline-flex items-center justify-center gap-2 shadow-lg shadow-[#25D366]/20 transition-all cursor-pointer"
                    >
                      <MessageCircle className="size-4" />
                      Konfirmasi ke Admin via WhatsApp
                    </button>
                  </div>
                )}

                {/* REJECTED Previous Request Notice */}
                {result.refund_info?.status === 'REJECTED' && (
                  <div className="p-6 rounded-3xl bg-destructive/10 border border-destructive/20 flex items-start gap-4">
                    <AlertCircle className="size-6 text-destructive shrink-0 mt-0.5" />
                    <div>
                      <p className="font-black text-foreground text-base">
                        Pengajuan Refund Sebelumnya Ditolak Admin
                      </p>
                      {result.refund_info.note && (
                        <p className="text-sm text-muted-foreground font-medium mt-1">
                          {result.refund_info.note}
                        </p>
                      )}
                      {result.eligible && (
                        <p className="text-xs text-muted-foreground font-medium mt-2">
                          Jika kendala masih berlanjut, Anda dapat mengajukan ulang atau menghubungi admin via WhatsApp.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* APPROVED / COMPLETED Refund Info Card + Reveal Promo */}
                {result.refund_info?.status === 'COMPLETED' && (
                  <div className="p-6 md:p-8 rounded-3xl bg-gradient-to-br from-emerald-500/15 via-sky-500/10 to-transparent border-2 border-emerald-500/30 space-y-5">
                    <div className="flex items-start gap-4">
                      <div className="size-12 rounded-2xl bg-emerald-500/20 flex items-center justify-center shrink-0">
                        <Sparkles className="size-6 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div>
                        <p className="font-black text-foreground text-lg">
                          Refund Disetujui ({result.refund_info.method === 'PROMO_CODE' ? 'Kode Promo Bersaldo' : 'DANA'})
                        </p>
                        <p className="text-sm text-muted-foreground font-medium mt-1">
                          Disetujui pada {formatDateID(result.refund_info.refunded_at)} sebesar{' '}
                          <strong>{formatCurrency(result.refund_info.refund_amount)}</strong>.
                        </p>
                      </div>
                    </div>

                    {result.refund_info.method === 'PROMO_CODE' && (
                      <>
                        {revealedPromo ? (
                          <div className="p-5 rounded-2xl bg-background border border-border flex flex-col sm:flex-row items-center justify-between gap-4">
                            <div className="text-center sm:text-left">
                              <p className="text-[10px] font-black tracking-[0.2em] text-muted-foreground uppercase mb-1">
                                Kode Promo Anda
                              </p>
                              <p className="text-2xl md:text-3xl font-mono font-black text-primary tracking-wider">
                                {revealedPromo.promo_code}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyPromoCode(revealedPromo.promo_code)}
                              className="w-full sm:w-auto px-5 py-3.5 rounded-2xl bg-primary text-primary-foreground font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {copiedPromo ? <Check className="size-4" /> : <Copy className="size-4" />}
                              {copiedPromo ? 'Tersalin!' : 'Salin Kode'}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                              <div className="p-3.5 rounded-2xl bg-background border border-border">
                                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Kode Promo</p>
                                <p className="font-mono font-black text-foreground mt-0.5">
                                  {result.refund_info.promo_code_masked || '-'}
                                </p>
                              </div>
                              <div className="p-3.5 rounded-2xl bg-background border border-border">
                                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Sisa Saldo</p>
                                <p className="font-black text-primary mt-0.5">
                                  {formatCurrency(result.refund_info.promo_remaining_balance ?? 0)}
                                </p>
                              </div>
                              <div className="p-3.5 rounded-2xl bg-background border border-border">
                                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Berlaku Sampai</p>
                                <p className="font-black text-foreground mt-0.5">
                                  {formatDateID(result.refund_info.promo_expires_at)}
                                </p>
                              </div>
                            </div>

                            {!showRevealInput ? (
                              <button
                                type="button"
                                onClick={() => setShowRevealInput(true)}
                                className="px-5 py-3 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs uppercase tracking-widest inline-flex items-center gap-2 cursor-pointer"
                              >
                                <Eye className="size-4" />
                                Lihat Kode Promo Lengkap
                              </button>
                            ) : (
                              <form onSubmit={handleRevealPromo} className="flex flex-col sm:flex-row gap-3 pt-1">
                                <input
                                  type="text"
                                  required
                                  placeholder="4 digit terakhir WA atau email pembelian"
                                  value={revealVerification}
                                  onChange={(e) => setRevealVerification(e.target.value)}
                                  className="flex-1 px-4 py-3 rounded-2xl bg-background border border-border text-sm font-bold text-foreground focus:outline-none focus:border-primary"
                                />
                                <button
                                  type="submit"
                                  disabled={isRevealing || !revealVerification.trim()}
                                  className="px-6 py-3 rounded-2xl bg-primary text-primary-foreground font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer shrink-0"
                                >
                                  {isRevealing ? <Loader2 className="size-4 animate-spin" /> : 'Tampilkan'}
                                </button>
                              </form>
                            )}
                          </div>
                        )}

                        <div className="pt-1">
                          <Link
                            href="/product"
                            className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-background hover:bg-muted border border-border text-foreground font-black text-xs uppercase tracking-widest transition-all"
                          >
                            <ShoppingBag className="size-4 text-primary" />
                            Belanja Produk Sekarang
                          </Link>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Ineligible Notice (when no active refund_info explains it) */}
                {!result.eligible && (!result.refund_info || result.refund_info.status === 'REJECTED') && result.ineligible_reason && (
                  <div className="p-6 rounded-3xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-4">
                    <AlertCircle className="size-6 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-black text-foreground text-base">Tidak Dapat Dihitung Refund</p>
                      <p className="text-sm text-muted-foreground font-medium mt-1">
                        {result.ineligible_reason}
                      </p>
                    </div>
                  </div>
                )}

                {/* Highlight Total Refund Box */}
                {result.refund_info?.status !== 'COMPLETED' && (
                  <div className="rounded-3xl p-8 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent border border-primary/20 text-center">
                    <p className="text-xs font-black tracking-[0.25em] text-primary uppercase mb-2">
                      Estimasi Total Refund
                    </p>
                    <p className="text-4xl md:text-6xl font-black text-foreground tracking-tight">
                      {formatCurrency(
                        result.refund_info?.status === 'PENDING'
                          ? result.refund_info.refund_amount
                          : result.total_refund,
                      )}
                    </p>
                    {result.eligible && (
                      <p className="text-sm font-bold text-muted-foreground mt-3 font-mono">
                        Rp {result.formula_breakdown.expression} = {formatCurrency(result.total_refund)}
                      </p>
                    )}
                  </div>
                )}

                {/* Duration Progress */}
                <div className="rounded-3xl p-6 bg-muted/40 border border-border space-y-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-black text-foreground flex items-center gap-2">
                      <Clock className="size-4 text-primary" />
                      Sisa Masa Aktif
                    </span>
                    <span className="font-black text-primary">
                      {result.remaining_duration_days} dari {result.total_duration_days} hari ({remainingPercent}%)
                    </span>
                  </div>

                  <div className="w-full h-3 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary to-primary/70 transition-all duration-500"
                      style={{ width: `${remainingPercent}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 text-sm">
                    <div className="flex items-center gap-3">
                      <div className="size-9 rounded-xl bg-background border border-border flex items-center justify-center shrink-0">
                        <Calendar className="size-4 text-primary" />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                          Mulai Aktif
                        </p>
                        <p className="font-bold text-foreground">{formatDateID(result.started_at)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="size-9 rounded-xl bg-background border border-border flex items-center justify-center shrink-0">
                        <Calendar className="size-4 text-primary" />
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                          Berakhir Pada
                        </p>
                        <p className="font-bold text-foreground">{formatDateID(result.expired_at)}</p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Transparent Breakdown */}
                <div className="rounded-3xl p-6 md:p-8 bg-background border border-border space-y-4">
                  <h3 className="text-xs font-black tracking-[0.2em] text-muted-foreground uppercase flex items-center gap-2">
                    <Receipt className="size-4 text-primary" />
                    Rincian Perhitungan
                  </h3>

                  <div className="divide-y divide-border text-sm">
                    <div className="py-3 flex justify-between items-center gap-4">
                      <span className="text-muted-foreground font-medium">Harga Beli</span>
                      <span className="font-black text-foreground text-right">
                        {formatCurrency(result.purchase_price)}
                        {result.discount_amount > 0 && (
                          <span className="block text-[11px] font-medium text-muted-foreground">
                            (Harga awal {formatCurrency(result.original_price)} − diskon {formatCurrency(result.discount_amount)})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="py-3 flex justify-between items-center gap-4">
                      <span className="text-muted-foreground font-medium">Sisa Durasi (dibulatkan ke atas)</span>
                      <span className="font-black text-foreground">{result.remaining_duration_days} hari</span>
                    </div>
                    <div className="py-3 flex justify-between items-center gap-4">
                      <span className="text-muted-foreground font-medium">Total Durasi Premium</span>
                      <span className="font-black text-foreground">{result.total_duration_days} hari</span>
                    </div>
                    <div className="py-3 flex justify-between items-center gap-4">
                      <span className="text-muted-foreground font-medium">Service Fee (Fix)</span>
                      <span className="font-black text-foreground">{result.service_fee}</span>
                    </div>
                    <div className="pt-4 flex justify-between items-center gap-4">
                      <span className="font-black text-foreground text-base">Total Estimasi Refund</span>
                      <span className="font-black text-primary text-xl">
                        {formatCurrency(result.total_refund)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Two Refund Option Cards */}
                {result.eligible && result.total_refund > 0 && (
                  <div className="space-y-4 pt-2">
                    <p className="text-xs font-black tracking-[0.2em] text-muted-foreground uppercase">
                      Pilih Metode Pencairan Refund
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {/* Option 1: Request Balance Promo Code (Requires Admin Approval) */}
                      <div className="rounded-3xl p-6 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent border-2 border-primary/30 flex flex-col justify-between gap-5">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="size-11 rounded-2xl bg-primary/15 flex items-center justify-center">
                              <Ticket className="size-5 text-primary" />
                            </div>
                            <span className="px-3 py-1 rounded-full bg-primary/15 text-primary text-[10px] font-black uppercase tracking-widest">
                              Approval Admin • 30 Hari
                            </span>
                          </div>
                          <div>
                            <h4 className="text-lg font-black text-foreground">
                              Tukar Jadi Kode Promo
                            </h4>
                            <p className="text-sm text-muted-foreground font-medium mt-1 leading-relaxed">
                              Ajukan konversi <strong>{formatCurrency(result.total_refund)}</strong> menjadi kode promo untuk beli produk lain. Setelah disetujui admin, sisa saldo bisa dipakai lagi sampai habis (berlaku 30 hari).
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleOpenClaimModal}
                          className="w-full px-5 py-4 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-primary/20 transition-all cursor-pointer"
                        >
                          <Sparkles className="size-4" />
                          Ajukan Jadi Kode Promo
                        </button>
                      </div>

                      {/* Option 2: Refund Money via Admin (DANA) */}
                      <div className="rounded-3xl p-6 bg-muted/30 border border-border flex flex-col justify-between gap-5">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="size-11 rounded-2xl bg-sky-500/15 flex items-center justify-center">
                              <Wallet className="size-5 text-sky-600 dark:text-sky-400" />
                            </div>
                            <span className="px-3 py-1 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 text-[10px] font-black uppercase tracking-widest">
                              Wajib DANA
                            </span>
                          </div>
                          <div>
                            <h4 className="text-lg font-black text-foreground">
                              Refund Uang Lewat Admin
                            </h4>
                            <p className="text-sm text-muted-foreground font-medium mt-1 leading-relaxed">
                              Pencairan uang melalui admin WhatsApp. <strong>Wajib menggunakan DANA</strong> karena nominal di bawah <strong>Rp 10.000</strong> tidak dapat ditransfer melalui bank.
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          <button
                            type="button"
                            onClick={handleWhatsAppClaim}
                            className="w-full px-5 py-4 rounded-2xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-[#25D366]/20 transition-all cursor-pointer"
                          >
                            <MessageCircle className="size-4" />
                            Ajukan Refund via WhatsApp
                          </button>
                          <button
                            type="button"
                            onClick={handleCopySummary}
                            className="w-full px-5 py-3 rounded-2xl bg-background hover:bg-muted text-foreground font-black text-[11px] uppercase tracking-widest flex items-center justify-center gap-2 border border-border transition-all cursor-pointer"
                          >
                            {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
                            {copied ? 'Ringkasan Tersalin' : 'Salin Ringkasan'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Formula & Policy Info Box */}
        <div className="mt-10 rounded-[32px] p-6 md:p-8 bg-muted/40 border border-border">
          <div className="flex items-start gap-4">
            <div className="size-10 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0">
              <Info className="size-5 text-primary" />
            </div>
            <div className="space-y-2 text-sm text-muted-foreground font-medium">
              <p className="font-black text-foreground uppercase tracking-wider text-xs">
                Ketentuan & Rumus Refund
              </p>
              <p className="font-mono text-foreground font-bold">
                Harga Beli × Sisa Durasi ÷ Total Durasi Premium × 0.5 = Total Refund
              </p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Service fee ditetapkan fix <strong>0.5</strong> untuk setiap varian produk.</li>
                <li>Sisa durasi layanan dihitung otomatis dari masa aktif akun dan dibulatkan ke atas.</li>
                <li>Perhitungan hanya berlaku untuk voucher yang sudah digunakan (<strong>USED</strong>) dan masih aktif.</li>
                <li><strong>Opsi Kode Promo:</strong> pengajuan akan diverifikasi & disetujui admin terlebih dahulu. Setelah disetujui, kode promo berlaku <strong>30 hari</strong> untuk semua produk dan sisa saldo bisa dipakai lagi sampai habis.</li>
                <li><strong>Opsi Refund Uang:</strong> pencairan <strong>wajib menggunakan DANA</strong>, karena nominal di bawah <strong>Rp 10.000</strong> tidak dapat ditransfer melalui bank.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Submit Refund Promo Request Modal */}
      <AnimatePresence>
        {showClaimModal && result && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isSubmittingRequest && setShowClaimModal(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              className="relative bg-background border border-border rounded-[32px] p-7 md:p-9 max-w-md w-full shadow-2xl space-y-6 z-10 max-h-[92vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="size-11 rounded-2xl bg-primary/10 flex items-center justify-center">
                    <ShieldCheck className="size-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-foreground">Ajukan Refund ke Promo</h3>
                    <p className="text-xs font-bold text-muted-foreground">
                      Estimasi Saldo: {formatCurrency(result.total_refund)} • Perlu Approval Admin
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSubmittingRequest}
                  onClick={() => setShowClaimModal(false)}
                  className="size-9 rounded-xl bg-muted/60 hover:bg-muted flex items-center justify-center text-muted-foreground cursor-pointer"
                >
                  <X className="size-5" />
                </button>
              </div>

              <form onSubmit={handleClaimPromoSubmit} className="space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-wider text-foreground block">
                    Verifikasi Kepemilikan Voucher
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="4 digit terakhir WA atau email pembelian"
                    value={verification}
                    onChange={(e) => setVerification(e.target.value)}
                    className="w-full px-4 py-3.5 rounded-2xl bg-muted/50 border border-border text-sm font-bold text-foreground focus:outline-none focus:border-primary"
                  />
                  <p className="text-[11px] text-muted-foreground font-medium">
                    Contoh: masukkan 4 angka terakhir nomor WhatsApp (misal <code>7255</code>) atau alamat email saat membeli voucher.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-wider text-foreground block">
                    Alasan / Kendala Akun
                  </label>
                  <textarea
                    required
                    rows={3}
                    maxLength={500}
                    placeholder="Jelaskan kendala akun Anda agar admin dapat memverifikasi pengajuan refund..."
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full px-4 py-3 rounded-2xl bg-muted/50 border border-border text-sm font-medium text-foreground focus:outline-none focus:border-primary resize-none"
                  />
                </div>

                <label className="flex items-start gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmDeactivate}
                    onChange={(e) => setConfirmDeactivate(e.target.checked)}
                    className="mt-1 size-4 accent-primary shrink-0"
                  />
                  <span className="text-xs text-foreground font-medium leading-relaxed">
                    Saya paham bahwa pengajuan ini akan diverifikasi oleh admin terlebih dahulu, dan apabila disetujui maka voucher <strong>{result.voucher_code}</strong> akan berstatus <strong>REFUNDED</strong> serta akses akun lamanya akan dinonaktifkan.
                  </span>
                </label>

                <div className="flex gap-3 pt-1">
                  <button
                    type="button"
                    disabled={isSubmittingRequest}
                    onClick={() => setShowClaimModal(false)}
                    className="flex-1 py-3.5 rounded-2xl bg-muted hover:bg-muted/80 text-foreground font-black text-xs uppercase tracking-widest cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingRequest || !verification.trim() || !reason.trim() || !confirmDeactivate}
                    className="flex-1 py-3.5 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmittingRequest ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      'Kirim Pengajuan'
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <Footer />
    </main>
  )
}

export default function RefundKalkulatorPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center bg-background">
          <Loader2 className="size-8 animate-spin text-primary" />
        </main>
      }
    >
      <RefundCalculatorContent />
    </Suspense>
  )
}
