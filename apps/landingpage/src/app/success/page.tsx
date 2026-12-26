'use client'

import { useSearchParams } from 'next/navigation'
import { motion } from 'framer-motion'
import { Copy, Home, MessageSquare, Loader2, Zap, BadgeCheck, Layers, Check, Wallet, Sparkles, ShoppingBag } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Suspense, useState, useEffect, useRef } from 'react'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { AlertCircle } from 'lucide-react'
import { useNotification } from '@/hooks/use-notification'
import { useSettings } from '@/hooks/use-settings'
import { useTenant } from '@/hooks/use-tenant'
import { useCustomerAuth } from '@/hooks/use-customer-auth'

function SuccessContent() {
  const { tenantId } = useTenant()
  const { data: settings } = useSettings(tenantId || '')
  const [whatsappNumber, setWhatsappNumber] = useState('6285189307255')

  useEffect(() => {
    if (settings?.whatsapp_number) {
      setWhatsappNumber(settings.whatsapp_number)
    }
  }, [settings?.whatsapp_number])

  const searchParams = useSearchParams()
  const [code, setCode] = useState<string | null>(searchParams.get('voucher') || searchParams.get('code'))
  const orderId = searchParams.get('order_id')
  const [voucherData, setVoucherData] = useState<any>(null)
  const [bundleOrderData, setBundleOrderData] = useState<any>(null)
  const [bundleItems, setBundleItems] = useState<any[]>([])
  const [topupData, setTopupData] = useState<{
    order_id: string
    amount: number
    bonus_points_granted: number
    paid_at?: string | null
  } | null>(null)
  const [isChecking, setIsChecking] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [isClaiming, setIsClaiming] = useState(false)
  const [claimingItemCode, setClaimingItemCode] = useState<string | null>(null)
  const { addNotification, removePendingByOrderId, markVoucherAsClaimed } = useNotification()
  const { refreshProfile } = useCustomerAuth()
  const topupHandledRef = useRef<string | null>(null)

  // Polling for payment status if only orderId is present
  useEffect(() => {
    if (orderId && !code && !topupData) {
      setIsChecking(true)
      let active = true

      // Check immediately on mount first
      const checkStatus = async () => {
        try {
          const res = await api.get(`/public/payment/status/${orderId}`)
          if (!active) return true
          if (res.data.payment_status === 'PAID') {
            if (res.data?.is_topup) {
              const confirmedTopup = {
                order_id: res.data.order_id || orderId,
                amount: Number(res.data.amount || 0),
                bonus_points_granted: Number(res.data.bonus_points_granted || 0),
                paid_at: res.data.paid_at || null,
              }
              setTopupData(confirmedTopup)
              setIsChecking(false)
              if (topupHandledRef.current !== confirmedTopup.order_id) {
                topupHandledRef.current = confirmedTopup.order_id
                removePendingByOrderId(confirmedTopup.order_id)
                refreshProfile().catch(() => {})
                addNotification({
                  type: 'success',
                  title: 'Top Up Saldo Berhasil!',
                  message:
                    confirmedTopup.bonus_points_granted > 0
                      ? `Saldo ${formatCurrency(confirmedTopup.amount)} + Bonus ${confirmedTopup.bonus_points_granted.toLocaleString('id-ID')} Poin Lifetime masuk.`
                      : `Saldo ${formatCurrency(confirmedTopup.amount)} telah ditambahkan ke dompet.`,
                  data: {
                    orderId: confirmedTopup.order_id,
                    productName: 'Top Up Saldo Dompet',
                    price: confirmedTopup.amount,
                  },
                })
              }
              return true
            }
            setCode(res.data.voucher_code)
            setStatusError(null)
            setIsChecking(false)
            return true
          }
        } catch (err: unknown) {
          const status = (err as { response?: { status?: number } })?.response?.status
          const msg =
            (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
            'Pesanan tidak ditemukan'
          if (status === 404 || status === 400) {
            if (!active) return true
            setStatusError(msg)
            setIsChecking(false)
            return true
          }
          console.error('Gagal mengecek status pembayaran:', err)
        }
        return false
      }

      let interval: NodeJS.Timeout

      checkStatus().then((done) => {
        if (active && !done) {
          // If not confirmed yet, poll every 1 second
          interval = setInterval(async () => {
            const confirmed = await checkStatus()
            if (confirmed) {
              clearInterval(interval)
              toast.success('Pembayaran terkonfirmasi!', { id: `payment-confirmed-${orderId}` })
            }
          }, 1000)
        }
      })

      return () => {
        active = false
        clearInterval(interval)
      }
    }
  }, [orderId, code, topupData])

  // Fetch voucher / bundle details once code is available
  useEffect(() => {
    if (code) {
      api.get(`/public/voucher/${code}`)
        .then(res => {
          if (res.data?.is_bundle && res.data?.bundle_order) {
            const bundleOrder = res.data.bundle_order
            const items = res.data.items || []
            setBundleOrderData(bundleOrder)
            setBundleItems(items)
            setVoucherData(null)

            const targetOrderId = orderId || bundleOrder.id
            if (targetOrderId) {
              removePendingByOrderId(targetOrderId)
            }

            const bundleName = bundleOrder.bundle?.name || 'Paket Bundling'
            addNotification({
              type: 'success',
              title: res.data?.is_cart_order ? 'Pembayaran Keranjang Berhasil!' : 'Pembayaran Bundle Berhasil!',
              message: res.data?.is_cart_order
                ? `${bundleName} siap diklaim.`
                : `Kode bundle ${bundleName} siap diklaim.`,
              data: {
                orderId: targetOrderId || undefined,
                productName: bundleName,
                voucherCode: code,
                price: res.data?.order?.total_amount ?? bundleOrder.bundle?.bundle_price ?? 0,
              },
            })
            return
          }

          const voucher = res.data.voucher
          setVoucherData(voucher)
          setBundleOrderData(null)
          setBundleItems([])

          // 1. Bersihkan dulu notifikasi pending yang berkaitan
          const targetOrderId = orderId || voucher.payment_id
          if (targetOrderId) {
            removePendingByOrderId(targetOrderId)
          }

          const productName = voucher.product_variant ? `${voucher.product_variant.product?.name || 'Produk'} - ${voucher.product_variant.name}` : 'Produk'

          // 2. Tambahkan notifikasi sukses
          addNotification({
            type: 'success',
            title: 'Pembayaran Berhasil!',
            message: `Voucher untuk ${productName} siap digunakan.`,
            data: {
              orderId: targetOrderId || undefined,
              productName: productName,
              voucherCode: code,
              price: voucher.price,
            },
          })
        })
        .catch(err => console.error('Gagal mengambil data voucher:', err))
    }
  }, [code, orderId])

  const copyCode = (targetCode?: string) => {
    const value = targetCode || code
    if (value) {
      navigator.clipboard.writeText(value)
      toast.success('Kode voucher disalin!')
    }
  }

  const handleClaim = async () => {
    if (!code) return
    setIsClaiming(true)
    try {
      await api.post('/public/voucher/redeem', { voucher_code: code })
      markVoucherAsClaimed(code)
      toast.success(
        bundleOrderData
          ? 'Semua voucher bundle berhasil diklaim! Mengalihkan ke halaman akun...'
          : 'Voucher berhasil diklaim! Mengalihkan ke halaman akun...'
      )
      window.location.href = `/redeem?code=${encodeURIComponent(code)}`
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal mengklaim voucher. Coba gunakan halaman Redeem.')
      setIsClaiming(false)
    }
  }

  const handleClaimSingle = async (itemVoucherCode: string) => {
    if (!itemVoucherCode) return
    setClaimingItemCode(itemVoucherCode)
    try {
      await api.post('/public/voucher/redeem', { voucher_code: itemVoucherCode })
      markVoucherAsClaimed(itemVoucherCode)
      toast.success(`Voucher ${itemVoucherCode} berhasil diklaim!`)
      window.location.href = `/redeem?code=${encodeURIComponent(itemVoucherCode)}`
    } catch (error: any) {
      toast.error(error.response?.data?.message || `Gagal mengklaim ${itemVoucherCode}`)
      setClaimingItemCode(null)
    }
  }

  const activeExpiredAt = bundleOrderData?.expired_at || voucherData?.expired_at
  const unclaimedBundleItems = bundleItems.filter(item => item?.voucher?.status === 'UNUSED')
  const hasUnclaimedBundleItems = unclaimedBundleItems.length > 0

  return (
    <main className="min-h-screen flex flex-col pt-32 bg-muted/50">
      <Navbar />
      
      <div className="container mx-auto max-w-2xl px-6 flex-grow flex flex-col justify-center mb-32">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-background p-10 md:p-14 text-center rounded-3xl border border-border shadow-2xl relative overflow-hidden"
        >
          {/* Simple Verified Badge */}
          <div className="flex justify-center mb-6">
            <BadgeCheck className="size-16 text-primary" fill="currentColor" stroke="white" />
          </div>
          
          <h1 className="text-3xl md:text-4xl font-black mb-8 text-foreground tracking-tight text-center">
            {topupData ? (
              <>Top Up Saldo<br/>Berhasil</>
            ) : orderId?.startsWith('TOPUP-') ? (
              <>Memeriksa<br/>Top Up</>
            ) : (
              <>Pembayaran<br/>Berhasil</>
            )}
          </h1>

          <hr className="border-border mb-8" />

          {/* Top Up Success Section */}
          {topupData ? (
            <div className="flex flex-col items-center justify-center mb-8 space-y-5">
              <div className="w-full max-w-md rounded-2xl border border-border bg-muted/40 p-6 space-y-3">
                <p className="text-[11px] uppercase tracking-widest text-muted-foreground font-bold">
                  Saldo Dompet Masuk
                </p>
                <p className="text-3xl md:text-4xl font-black text-primary tracking-tight">
                  {formatCurrency(topupData.amount)}
                </p>

                {topupData.bonus_points_granted > 0 && (
                  <div className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-black">
                    <Sparkles className="size-4 shrink-0" />
                    <span>
                      + Bonus {topupData.bonus_points_granted.toLocaleString('id-ID')} Poin Lifetime!
                    </span>
                  </div>
                )}

                <div className="pt-3 border-t border-border/70 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>No. Invoice</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-foreground">{topupData.order_id}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(topupData.order_id)
                        toast.success('Nomor invoice disalin!')
                      }}
                      className="p-1 text-primary hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
                      title="Salin Nomor Invoice"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="w-full max-w-md grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Link
                  href="/account?tab=wallet"
                  className="py-3.5 px-5 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 shadow-md flex items-center justify-center gap-2 text-sm"
                >
                  <Wallet className="size-4" />
                  Cek Dompet &amp; Poin
                </Link>
                <Link
                  href="/product"
                  className="py-3.5 px-5 bg-background hover:bg-muted text-foreground border border-border font-bold rounded-xl transition-all duration-300 flex items-center justify-center gap-2 text-sm"
                >
                  <ShoppingBag className="size-4" />
                  Belanja Sekarang
                </Link>
              </div>
            </div>
          ) : bundleOrderData && bundleItems.length > 0 ? (
            <div className="flex flex-col items-center justify-center mb-6 space-y-5">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/10 border border-primary/20 text-xs font-bold text-primary uppercase tracking-wider">
                <Layers className="size-3.5" />
                <span>{bundleOrderData.bundle?.name || 'Paket Bundling'}</span>
                <span className="opacity-60">•</span>
                <button
                  type="button"
                  onClick={() => copyCode(code || undefined)}
                  className="font-mono hover:underline cursor-pointer"
                  title="Salin Kode Bundle"
                >
                  {code}
                </button>
              </div>

              <div className="w-full max-w-lg space-y-3 text-left">
                {bundleItems.map((item, idx) => {
                  const v = item?.voucher
                  const vCode = v?.id || '-'
                  const isUsed = v?.status === 'USED'
                  const isUnused = v?.status === 'UNUSED'
                  const isClaimingThis = claimingItemCode === vCode

                  return (
                    <div
                      key={vCode !== '-' ? vCode : idx}
                      className="p-4 rounded-2xl bg-muted/50 border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-muted-foreground truncate">
                          {v?.product_variant?.product?.name || 'Produk'} - {v?.product_variant?.name || 'Varian'}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-lg font-black text-primary font-mono tracking-tight">
                            {vCode}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyCode(vCode)}
                            className="p-1.5 text-primary hover:bg-primary/10 rounded-lg transition-colors cursor-pointer"
                            title={`Salin ${vCode}`}
                          >
                            <Copy className="size-4" />
                          </button>
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {isUnused && (
                          <button
                            type="button"
                            onClick={() => handleClaimSingle(vCode)}
                            disabled={isClaiming || isClaimingThis}
                            className="px-4 py-2 bg-background hover:bg-primary hover:text-primary-foreground text-primary border border-primary/30 font-bold rounded-xl transition-all text-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            {isClaimingThis ? (
                              <><Loader2 className="size-3.5 animate-spin" /> Klaim...</>
                            ) : (
                              <><Zap className="size-3.5" /> Claim</>
                            )}
                          </button>
                        )}
                        {isUsed && (
                          <Link
                            href={`/redeem?code=${encodeURIComponent(vCode)}`}
                            className="px-4 py-2 bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 font-bold rounded-xl text-xs inline-flex items-center gap-1.5 hover:bg-emerald-500/20 transition-colors"
                          >
                            <Check className="size-3.5" /> Lihat Akun
                          </Link>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {hasUnclaimedBundleItems ? (
                <button
                  type="button"
                  onClick={handleClaim}
                  disabled={isClaiming || !!claimingItemCode}
                  className="w-full max-w-lg py-3.5 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 shadow-md active:scale-95 flex items-center justify-center gap-2 text-sm disabled:opacity-50 cursor-pointer"
                >
                  {isClaiming ? (
                    <><Loader2 className="size-4 animate-spin" /> Memproses...</>
                  ) : (
                    <><Zap className="size-4" /> Claim Semua Voucher ({unclaimedBundleItems.length})</>
                  )}
                </button>
              ) : (
                <Link
                  href={`/redeem?code=${encodeURIComponent(code || '')}`}
                  className="w-full max-w-lg py-3.5 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 shadow-md flex items-center justify-center gap-2 text-sm"
                >
                  <Check className="size-4" /> Lihat Semua Akun
                </Link>
              )}
            </div>
          ) : statusError ? (
            <div className="flex flex-col items-center justify-center py-8 mb-6 space-y-3">
              <AlertCircle className="size-8 text-destructive" />
              <p className="text-sm font-bold text-foreground">{statusError}</p>
              {orderId && <p className="text-xs text-muted-foreground font-mono">{orderId}</p>}
            </div>
          ) : orderId?.startsWith('TOPUP-') && !topupData ? (
            <div className="flex flex-col items-center justify-center py-8 mb-6 space-y-3">
              <Loader2 className="size-8 text-primary animate-spin" />
              <p className="text-sm font-bold text-foreground">Mengonfirmasi pembayaran Top Up Anda...</p>
              <p className="text-xs text-muted-foreground font-mono">{orderId}</p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center mb-6">
              <p className="text-xs uppercase tracking-widest text-slate-500 font-bold mb-2">
                Kode Voucher
              </p>
              <div className="flex items-center gap-3 mb-6">
                <span className="text-2xl md:text-3xl font-black text-primary tracking-tight">
                  {code || (isChecking ? 'MENGECEK...' : 'VC-XXXXXXXX')}
                </span>
                <button
                  onClick={() => copyCode()}
                  className="p-2 text-primary hover:bg-primary/10 rounded-xl transition-all duration-300 active:scale-95 flex items-center justify-center"
                  title="Salin Kode"
                >
                  <Copy className="size-5" />
                </button>
              </div>

              {/* Primary: Claim directly from this page */}
              {code && voucherData?.status === 'UNUSED' && (
                <button
                  onClick={handleClaim}
                  disabled={isClaiming}
                  className="px-8 py-3 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-xl transition-all duration-300 shadow-md active:scale-95 flex items-center justify-center gap-2 text-sm"
                >
                  {isClaiming ? (
                    <><Loader2 className="size-4 animate-spin" /> Memproses...</>
                  ) : (
                    <><Zap className="size-4" /> Claim Sekarang</>
                  )}
                </button>
              )}
            </div>
          )}

          {!topupData && !orderId?.startsWith('TOPUP-') && (
            <p className="text-sm text-slate-500 mb-10 font-medium px-4 text-center">
              simpan kode voucher ini untuk Akses Akun dan Kode OTP Email
            </p>
          )}

          {activeExpiredAt && (
            <div className="mb-6 p-4 bg-orange-50 border border-orange-200 rounded-xl flex items-start gap-3 text-left">
              <AlertCircle className="size-5 text-orange-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-orange-600 uppercase tracking-widest mb-1">Peringatan Penting</p>
                <p className="text-xs text-orange-800 font-medium leading-relaxed">
                  Segera klaim kode Anda sebelum <span className="font-bold">{new Date(activeExpiredAt).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' })}</span> agar tidak hangus.
                </p>
              </div>
            </div>
          )}

          <div className="pt-6 border-t border-border flex flex-col items-center justify-center gap-4">
            <Link
              href="/"
              className="text-sm text-slate-400 font-bold hover:text-foreground transition-all flex items-center gap-2"
            >
              <Home className="size-4" />
              Kembali ke Beranda
            </Link>
            
            <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
              <span>Butuh bantuan?</span>
              <Link href={`https://wa.me/${whatsappNumber}`} className="text-primary font-bold hover:underline flex items-center gap-1">
                <MessageSquare className="size-3" />
                Support WhatsApp
              </Link>
            </div>
          </div>
        </motion.div>
      </div>

      <Footer />
    </main>
  )
}

export default function SuccessPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="size-12 text-primary animate-spin" />
      </div>
    }>
      <SuccessContent />
    </Suspense>
  )
}
