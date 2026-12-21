'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, Minus, Plus, ShieldCheck, ShoppingCart, Trash2, Wallet, X, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { GoogleLoginButton } from '@/components/google-login-button'
import { useCart } from '@/hooks/use-cart'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { api } from '@/lib/api'
import { formatCurrency } from '@/lib/format'

export function CartDrawer() {
  const { items, totalAmount, totalItems, isOpen, setIsOpen, updateQuantity, removeItem, refreshCart } = useCart()
  const { customer, refreshProfile } = useCustomerAuth()

  const [buyerName, setBuyerName] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [buyerWhatsapp, setBuyerWhatsapp] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'WALLET' | 'GATEWAY' | 'SPLIT'>('GATEWAY')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    if (customer) {
      setBuyerName((prev) => prev || (customer.full_name !== '-' ? customer.full_name : ''))
      setBuyerEmail(customer.email || '')
      setBuyerWhatsapp((prev) => prev || customer.whatsapp || '')
      if (customer.wallet_balance >= totalAmount && totalAmount > 0) {
        setPaymentMethod('WALLET')
      } else if (customer.wallet_balance > 0) {
        setPaymentMethod('SPLIT')
      } else {
        setPaymentMethod('GATEWAY')
      }
    }
  }, [customer, totalAmount])

  const walletBalance = customer?.wallet_balance || 0
  const canPayFullWallet = Boolean(customer) && walletBalance >= totalAmount && totalAmount > 0
  const hasOutOfStock = items.some((i) => i.in_stock === false)

  const handleCheckout = async () => {
    if (!customer) {
      toast.error('Silakan login Google terlebih dahulu untuk checkout keranjang')
      return
    }
    if (!buyerName.trim() || !buyerEmail.trim() || !buyerWhatsapp.trim()) {
      toast.error('Lengkapi nama, email, dan nomor WhatsApp')
      return
    }
    if (!buyerWhatsapp.startsWith('08') && !buyerWhatsapp.startsWith('62')) {
      toast.error('Nomor WhatsApp harus diawali 08 atau 62')
      return
    }

    setIsSubmitting(true)
    try {
      const { data } = await api.post('/public/customer/cart/checkout', {
        buyer_name: buyerName.trim(),
        buyer_email: buyerEmail.trim(),
        buyer_whatsapp: buyerWhatsapp.trim(),
        payment_method: paymentMethod,
      })

      await Promise.all([refreshCart(), refreshProfile()])

      if (data.is_instant_paid) {
        toast.success(`${data.voucher_codes?.length || 1} voucher berhasil diterbitkan dengan Saldo Akun!`)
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
                <div className="text-center py-16 space-y-4">
                  <div className="size-16 rounded-full bg-muted/60 mx-auto flex items-center justify-center text-muted-foreground">
                    <ShoppingCart className="size-7" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground">Keranjang masih kosong</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Tambahkan paket produk atau bundle dari katalog untuk checkout sekaligus.
                    </p>
                  </div>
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
                      <div className="space-y-2.5">
                        <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                          Data Penerima Voucher
                        </label>
                        <input
                          type="text"
                          value={buyerName}
                          onChange={(e) => setBuyerName(e.target.value)}
                          placeholder="Nama Lengkap"
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-border bg-background focus:outline-none focus:border-primary"
                        />
                        <input
                          type="email"
                          value={buyerEmail}
                          onChange={(e) => setBuyerEmail(e.target.value)}
                          placeholder="Email"
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-border bg-background focus:outline-none focus:border-primary"
                        />
                        <input
                          type="tel"
                          value={buyerWhatsapp}
                          onChange={(e) => setBuyerWhatsapp(e.target.value.replace(/[^0-9]/g, ''))}
                          placeholder="No. WhatsApp (0812...)"
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-border bg-background focus:outline-none focus:border-primary"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                          Metode Pembayaran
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

                        {walletBalance > 0 && walletBalance < totalAmount && (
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
                                  Pakai {formatCurrency(walletBalance)} saldo + sisa {formatCurrency(totalAmount - walletBalance)} QRIS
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
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            {items.length > 0 && (
              <div className="p-6 border-t border-border bg-muted/20 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total Belanja</span>
                  <span className="text-2xl font-black text-primary">{formatCurrency(totalAmount)}</span>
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
