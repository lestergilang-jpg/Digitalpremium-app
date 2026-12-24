'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { Coins, Loader2, Minus, Plus, ShieldCheck, ShoppingBag, ShoppingCart, Trash2, Wallet, X, Zap } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CustomerRecipientCard } from '@/components/customer-recipient-card'
import { GoogleLoginButton } from '@/components/google-login-button'
import { useCart } from '@/hooks/use-cart'
import { trackBeginCheckout } from '@/lib/traffic-tracker'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { calculateMemberLevelPreviewDiscount } from '@/lib/member-level'

export function CartDrawer() {
  const { items, totalAmount, totalItems, isOpen, setIsOpen, updateQuantity, removeItem, refreshCart } = useCart()
  const { customer, refreshProfile } = useCustomerAuth()

  const [buyerName, setBuyerName] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [buyerWhatsapp, setBuyerWhatsapp] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'WALLET' | 'GATEWAY' | 'SPLIT'>('GATEWAY')
  const [usePoints, setUsePoints] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const initializedMethodRef = useRef(false)
  const trackedOpenRef = useRef(false)

  const walletBalance = customer?.wallet_balance || 0
  const memberLevel = customer?.member_level?.current_level || null
  const allowStackFlash = Boolean(memberLevel?.allow_stack_flash_sale)
  const levelEligibleSubtotal = items.reduce((sum, item) => {
    if (item.is_flash_sale && !allowStackFlash) return sum
    return sum + Number(item.subtotal || 0)
  }, 0)
  const memberDiscountInfo = calculateMemberLevelPreviewDiscount({
    subtotal: levelEligibleSubtotal,
    hasFlashSale: false,
    level: memberLevel,
  })
  const totalAfterMemberLevel = Math.max(0, totalAmount - memberDiscountInfo.discountAmount)

  const pointsBalance = customer?.points_balance || 0
  const maxDiscountPct = customer?.max_points_discount_percent ?? 100
  const minOrderForPoints = customer?.min_order_for_points ?? 0
  const eligibleForPoints =
    Boolean(customer) && pointsBalance > 0 && totalAfterMemberLevel >= minOrderForPoints && totalAfterMemberLevel > 0
  const maxUsablePoints = eligibleForPoints
    ? Math.min(pointsBalance, Math.floor((totalAfterMemberLevel * maxDiscountPct) / 100))
    : 0
  const appliedPoints = usePoints && eligibleForPoints ? maxUsablePoints : 0
  const payableAfterPoints = Math.max(0, totalAfterMemberLevel - appliedPoints)

  useEffect(() => {
    if (!isOpen) {
      trackedOpenRef.current = false
      initializedMethodRef.current = false
      setUsePoints(false)
      return
    }
    if (!trackedOpenRef.current && items.length > 0) {
      trackedOpenRef.current = true
      trackBeginCheckout()
    }
    if (customer) {
      setBuyerName(customer.full_name && customer.full_name !== '-' ? customer.full_name : '')
      setBuyerEmail(customer.email || '')
      if (customer.whatsapp) {
        setBuyerWhatsapp(customer.whatsapp)
      }
      if (!initializedMethodRef.current) {
        initializedMethodRef.current = true
        if (customer.wallet_balance >= payableAfterPoints && payableAfterPoints > 0) {
          setPaymentMethod('WALLET')
        } else if (customer.wallet_balance > 0 && payableAfterPoints > 0) {
          setPaymentMethod('SPLIT')
        } else {
          setPaymentMethod('GATEWAY')
        }
      } else if (paymentMethod === 'WALLET' && customer.wallet_balance < payableAfterPoints) {
        setPaymentMethod(customer.wallet_balance > 0 ? 'SPLIT' : 'GATEWAY')
      }
    }
  }, [isOpen, customer, payableAfterPoints, paymentMethod, items.length])

  const canPayFullWallet = Boolean(customer) && walletBalance >= payableAfterPoints && payableAfterPoints > 0
  const hasOutOfStock = items.some((i) => i.in_stock === false)

  const handleCheckout = async () => {
    if (!customer) {
      toast.error('Silakan login Google terlebih dahulu untuk checkout keranjang')
      return
    }
    const finalName = (customer.full_name && customer.full_name !== '-' ? customer.full_name : buyerName).trim()
    const finalEmail = (customer.email || buyerEmail).trim()
    const finalWa = (customer.whatsapp || buyerWhatsapp).trim()

    if (!finalName || !finalEmail || !finalWa) {
      toast.error('Lengkapi nomor WhatsApp Anda terlebih dahulu')
      return
    }
    if (!finalWa.startsWith('08') && !finalWa.startsWith('62')) {
      toast.error('Nomor WhatsApp harus diawali 08 atau 62')
      return
    }

    setIsSubmitting(true)
    try {
      const { data } = await api.post('/public/customer/cart/checkout', {
        buyer_name: finalName,
        buyer_email: finalEmail,
        buyer_whatsapp: finalWa,
        payment_method: payableAfterPoints === 0 ? 'GATEWAY' : paymentMethod,
        use_points: Boolean(usePoints && appliedPoints > 0),
      })

      await Promise.all([refreshCart(), refreshProfile()])

      if (data.is_instant_paid) {
        toast.success(`${data.voucher_codes?.length || 1} voucher berhasil diterbitkan secara instan!`)
        setIsOpen(false)
        window.location.href = `/success?order_id=${encodeURIComponent(data.order_id)}&voucher=${encodeURIComponent(data.order_id)}`
        return
      }

      if (data.payment_url) {
        setIsOpen(false)
        window.location.href = data.payment_url
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gagal memproses checkout keranjang')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[120] flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
          />

          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 280 }}
            className="relative z-10 w-full max-w-md bg-background border-l border-border h-full flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="p-6 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="size-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                  <ShoppingCart className="size-5" />
                </div>
                <div>
                  <h2 className="text-base font-black text-foreground">Keranjang Belanja</h2>
                  <p className="text-xs text-muted-foreground">{totalItems} item dipilih</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="size-9 rounded-xl bg-muted hover:bg-muted/80 flex items-center justify-center text-muted-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {items.length === 0 ? (
                <div className="text-center py-16 space-y-5">
                  <div className="size-16 rounded-full bg-muted/60 mx-auto flex items-center justify-center text-muted-foreground">
                    <ShoppingCart className="size-7" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground">Keranjang masih kosong</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Tambahkan paket produk atau bundle dari katalog untuk checkout sekaligus.
                    </p>
                  </div>
                  <Link
                    href="/product"
                    onClick={() => setIsOpen(false)}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all"
                  >
                    <ShoppingBag className="size-4" />
                    Beli Produk
                  </Link>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        className="p-4 rounded-2xl border border-border bg-muted/30 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="font-bold text-sm text-foreground truncate">{item.product_name}</p>
                          <p className="text-xs text-primary font-semibold">{item.variant_name}</p>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-black text-foreground">{formatCurrency(item.unit_price)}</span>
                            {item.is_flash_sale && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 text-[10px] font-bold">
                                <Zap className="size-2.5 fill-current" /> Flash Sale
                              </span>
                            )}
                          </div>
                          {item.in_stock === false && (
                            <p className="text-[11px] font-bold text-red-500">
                              Stok tidak mencukupi (tersedia {item.available_stock ?? 0})
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="text-muted-foreground hover:text-red-500 p-1 cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 className="size-4" />
                          </button>
                          <div className="flex items-center gap-1.5 border border-border rounded-xl bg-background px-1.5 py-1">
                            <button
                              type="button"
                              onClick={() => item.quantity > 1 ? updateQuantity(item.id, item.quantity - 1) : removeItem(item.id)}
                              className="size-6 flex items-center justify-center rounded-lg hover:bg-muted cursor-pointer"
                            >
                              <Minus className="size-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-black">{item.quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.id, item.quantity + 1)}
                              className="size-6 flex items-center justify-center rounded-lg hover:bg-muted cursor-pointer"
                            >
                              <Plus className="size-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    <Link
                      href="/product"
                      onClick={() => setIsOpen(false)}
                      className="w-full py-2.5 rounded-xl border border-dashed border-border hover:border-primary/40 hover:bg-primary/5 text-xs font-bold text-muted-foreground hover:text-primary flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Plus className="size-3.5" />
                      Tambah Produk Lain
                    </Link>
                  </div>

                  {!customer ? (
                    <div className="p-4 rounded-2xl border border-primary/20 bg-primary/5 space-y-3 text-center">
                      <p className="text-xs font-bold text-foreground">
                        Masuk dengan Google untuk Checkout Keranjang &amp; Bayar Pakai Saldo Akun
                      </p>
                      <GoogleLoginButton
                        label="Masuk dengan Google Sekarang"
                        returnPath="/product"
                        className="w-full"
                      />
                    </div>
                  ) : (
                    <div className="space-y-4 pt-2 border-t border-border">
                      <CustomerRecipientCard
                        customer={customer}
                        whatsappValue={buyerWhatsapp}
                        onWhatsappChange={setBuyerWhatsapp}
                        onEditClick={() => setIsOpen(false)}
                        title="Penerima Voucher (Sesuai Profil)"
                        compact
                      />

                      {pointsBalance > 0 && (
                        <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 space-y-2">
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <div className="flex items-center gap-2.5">
                              <Coins className="size-4 text-amber-500 shrink-0" />
                              <div>
                                <p className="text-xs font-black text-foreground">
                                  Gunakan Poin Belanja ({pointsBalance.toLocaleString('id-ID')} Poin)
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {eligibleForPoints
                                    ? `Potong hingga ${formatCurrency(maxUsablePoints)} otomatis (FEFO)`
                                    : `Minimal transaksi ${formatCurrency(minOrderForPoints)}`}
                                </p>
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              disabled={!eligibleForPoints}
                              checked={usePoints && eligibleForPoints}
                              onChange={(e) => setUsePoints(e.target.checked)}
                              className="size-4 accent-amber-500 cursor-pointer"
                            />
                          </label>
                        </div>
                      )}

                      {payableAfterPoints === 0 ? (
                        <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          100% total belanja terbayar dengan Poin Belanja! Voucher langsung diterbitkan instan.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                            Sisa Metode Pembayaran
                          </label>

                          <button
                            type="button"
                            disabled={!canPayFullWallet}
                            onClick={() => setPaymentMethod('WALLET')}
                            className={`w-full p-3 rounded-xl border text-left transition-all flex items-center justify-between cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              paymentMethod === 'WALLET'
                                ? 'border-primary bg-primary/10'
                                : 'border-border bg-background hover:bg-muted/40'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <Wallet className="size-4 text-primary" />
                              <div>
                                <p className="text-xs font-black text-foreground">Saldo Akun (Instan 0 Detik)</p>
                                <p className="text-[11px] text-muted-foreground">
                                  Saldo: {formatCurrency(walletBalance)}
                                </p>
                              </div>
                            </div>
                            {canPayFullWallet && (
                              <span className="text-[10px] font-bold text-emerald-500">Cukup</span>
                            )}
                          </button>

                          {walletBalance > 0 && walletBalance < payableAfterPoints && (
                            <button
                              type="button"
                              onClick={() => setPaymentMethod('SPLIT')}
                              className={`w-full p-3 rounded-xl border text-left transition-all flex items-center justify-between cursor-pointer ${
                                paymentMethod === 'SPLIT'
                                  ? 'border-primary bg-primary/10'
                                  : 'border-border bg-background hover:bg-muted/40'
                              }`}
                            >
                              <div className="flex items-center gap-2.5">
                                <ShieldCheck className="size-4 text-primary" />
                                <div>
                                  <p className="text-xs font-black text-foreground">Split (Saldo + QRIS DOKU)</p>
                                  <p className="text-[11px] text-muted-foreground">
                                    Pakai {formatCurrency(walletBalance)} saldo + sisa {formatCurrency(payableAfterPoints - walletBalance)} QRIS
                                  </p>
                                </div>
                              </div>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setPaymentMethod('GATEWAY')}
                            className={`w-full p-3 rounded-xl border text-left transition-all flex items-center justify-between cursor-pointer ${
                              paymentMethod === 'GATEWAY'
                                ? 'border-primary bg-primary/10'
                                : 'border-border bg-background hover:bg-muted/40'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <ShieldCheck className="size-4 text-primary" />
                              <div>
                                <p className="text-xs font-black text-foreground">QRIS / DOKU Gateway</p>
                                <p className="text-[11px] text-muted-foreground">Dukung semua bank &amp; e-wallet</p>
                              </div>
                            </div>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            {items.length > 0 && (
              <div className="p-6 border-t border-border bg-muted/20 space-y-3">
                {memberDiscountInfo.discountAmount > 0 && (
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    <span>
                      Diskon {memberDiscountInfo.levelName} (-{memberDiscountInfo.discountPercent}%)
                    </span>
                    <span>-{formatCurrency(memberDiscountInfo.discountAmount)}</span>
                  </div>
                )}
                {appliedPoints > 0 && (
                  <div className="flex items-center justify-between text-xs font-bold text-amber-600 dark:text-amber-400">
                    <span>Diskon Poin ({appliedPoints.toLocaleString('id-ID')} Pts)</span>
                    <span>-{formatCurrency(appliedPoints)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total Bayar</span>
                  <span className="text-2xl font-black text-primary">{formatCurrency(payableAfterPoints)}</span>
                </div>
                {customer && (
                  <button
                    type="button"
                    disabled={isSubmitting || hasOutOfStock}
                    onClick={handleCheckout}
                    className="w-full py-4 bg-primary text-primary-foreground rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-primary/90 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Memproses...
                      </>
                    ) : payableAfterPoints === 0 ? (
                      <>
                        <Coins className="size-4" />
                        Bayar Instan Pakai Poin
                      </>
                    ) : paymentMethod === 'WALLET' ? (
                      <>
                        <Wallet className="size-4" />
                        Bayar Instan Pakai Saldo
                      </>
                    ) : (
                      'Checkout Keranjang Sekarang'
                    )}
                  </button>
                )}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  )
}
