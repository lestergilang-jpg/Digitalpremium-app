'use client'

import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ShieldCheck, Loader2, AlertCircle, Shield, ReceiptText, Zap, Wallet, Coins, Crown, RefreshCw, Lock } from 'lucide-react'
import { Product, ProductVariant } from '@/hooks/use-products'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import { CustomerRecipientCard } from '@/components/customer-recipient-card'
import { GoogleLoginButton } from '@/components/google-login-button'
import { GuestEmailInput } from '@/components/guest-email-input'
import { api } from '@/lib/api'
import { trackBeginCheckout } from '@/lib/traffic-tracker'
import { validateCheckoutEmail } from '@/lib/email-validation'
import { calculateMemberLevelPreviewDiscount } from '@/lib/member-level'
import { QrisModal } from './qris-modal'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/format'
import { useNotification } from '@/hooks/use-notification'

declare global {
  interface Window {
    loadJokulCheckout: (url: string) => void;
  }
}

interface RenewableOrderItem {
  voucher_id: string
  product_id: string
  product_name: string
  variant_id: string
  variant_name: string
  account_id: string | null
  account_email: string
  profile_id: string | null
  profile_name: string
  expired_at: string
  ms_remaining: number
  already_renewed: boolean
  renewal_stock: number | null
  eligible: boolean
  ineligible_reason: string | null
}

interface CheckoutModalProps {
  isOpen: boolean
  onClose: () => void
  product: Product | null
  variant: ProductVariant | null
  initialData?: any
  initialRenewSourceVoucherId?: string | null
}

export function CheckoutModal({ isOpen, onClose, product, variant, initialData, initialRenewSourceVoucherId }: CheckoutModalProps) {
  const [step, setStep] = useState(1)
  const [formData, setFormData] = useState({ name: '', email: '', whatsapp: '' })
  const [isLoading, setIsLoading] = useState(false)
  const [isShaking, setIsShaking] = useState(false)
  const [paymentUrl, setPaymentUrl] = useState<string | null>(initialData?.paymentUrl || null)
  const [promoCode, setPromoCode] = useState(initialData?.promoCode || '')
  const [promoData, setPromoData] = useState<{
    id: string
    discount_amount: number
    is_balance_mode?: boolean
    initial_balance?: number | null
    remaining_balance?: number | null
    remaining_after_purchase?: number | null
  } | null>(null)
  const [isPromoLoading, setIsPromoLoading] = useState(false)
  const [promoError, setPromoError] = useState('')
  const [showCloseConfirm, setShowCloseConfirm] = useState(false)
  const [qrisData, setQrisData] = useState<{ isOpen: boolean; qrString: string; orderId: string; amount: number; productName: string } | null>(null)
  const [paymentMethod, setPaymentMethod] = useState<'WALLET' | 'GATEWAY'>('GATEWAY')
  const [usePoints, setUsePoints] = useState(false)
  const [renewalMode, setRenewalMode] = useState<'NEW' | 'RENEW_TRANSFER'>('NEW')
  const [renewalSourceVoucherId, setRenewalSourceVoucherId] = useState<string>(initialRenewSourceVoucherId || '')
  const [renewableOrders, setRenewableOrders] = useState<RenewableOrderItem[]>([])
  const [isLoadingRenewables, setIsLoadingRenewables] = useState(false)
  const { addNotification } = useNotification()
  const { customer, refreshProfile, updateProfile } = useCustomerAuth()

  const isNetflixProduct = /netflix/i.test(product?.name || '')
  const isRenewableVariant = (() => {
    const clean = String(variant?.name || '').trim().toLowerCase()
    if (!clean) return false
    if (clean.includes('sharing') || clean.includes('harian') || clean.includes('daily')) return false
    return (
      clean.includes('mingguan') ||
      clean.includes('bulanan') ||
      clean.includes('weekly') ||
      clean.includes('monthly')
    )
  })()
  
  useEffect(() => {
    if (isOpen) {
      trackBeginCheckout(product?.slug)
    }
  }, [isOpen, product?.slug])

  // Handle initial data population and local storage / logged-in Google account
  useEffect(() => {
    if (isOpen) {
      if (initialData?.formData) {
        setFormData(initialData.formData);
      } else if (customer) {
        setFormData(prev => ({
          name: (customer.full_name && customer.full_name !== '-') ? customer.full_name : prev.name,
          email: customer.email || prev.email,
          whatsapp: customer.whatsapp || prev.whatsapp,
        }))
      } else {
        const saved = localStorage.getItem('checkout_buyer_info');
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            setFormData(prev => ({
              ...prev,
              name: parsed.name || prev.name,
              email: parsed.email || prev.email,
              whatsapp: parsed.whatsapp || prev.whatsapp
            }));
          } catch (e) {
            console.error('Failed to parse saved buyer info', e);
          }
        }
      }

      if (initialData?.paymentUrl) {
        setPaymentUrl(initialData.paymentUrl);
        setStep(2);
      }
    }
  }, [isOpen, initialData, customer])

  // Reset state when variant changes or modal opens
  useEffect(() => {
    if (isOpen && !initialData) {
      setPromoCode('')
      setPromoData(null)
      setPromoError('')
      setUsePoints(false)
      setStep(1)
      if (!isRenewableVariant) {
        setRenewalMode('NEW')
      }
    }
  }, [variant?.id, isOpen, initialData, isRenewableVariant])

  useEffect(() => {
    if (!isOpen || !customer || !isNetflixProduct || !variant?.id) {
      setRenewableOrders([])
      setRenewalMode('NEW')
      return
    }
    let active = true
    setIsLoadingRenewables(true)
    api
      .get('/public/customer/netflix-renewable-orders', {
        params: { variantId: variant.id },
      })
      .then((res) => {
        if (!active) return
        const items: RenewableOrderItem[] = Array.isArray(res.data?.items) ? res.data.items : []
        setRenewableOrders(items)
        if (isRenewableVariant) {
          const preferred = initialRenewSourceVoucherId
            ? items.find((it) => it.voucher_id === initialRenewSourceVoucherId && it.eligible)
            : null
          if (preferred) {
            setRenewalMode('RENEW_TRANSFER')
            setRenewalSourceVoucherId(preferred.voucher_id)
          } else {
            const firstEligible = items.find((it) => it.eligible)
            if (firstEligible && !renewalSourceVoucherId) {
              setRenewalSourceVoucherId(firstEligible.voucher_id)
            }
          }
        }
      })
      .catch(() => {
        if (active) setRenewableOrders([])
      })
      .finally(() => {
        if (active) setIsLoadingRenewables(false)
      })
    return () => {
      active = false
    }
  }, [isOpen, customer, isNetflixProduct, variant?.id, isRenewableVariant, initialRenewSourceVoucherId])

  const selectedRenewalOrder =
    renewalMode === 'RENEW_TRANSFER'
      ? renewableOrders.find((it) => it.voucher_id === renewalSourceVoucherId) || null
      : null


  const flashSale = variant?.flash_sale ?? null
  const effectivePrice = flashSale ? flashSale.flash_price : (variant?.price || 0)
  const memberDiscountInfo = calculateMemberLevelPreviewDiscount({
    subtotal: effectivePrice,
    hasFlashSale: Boolean(flashSale),
    level: customer?.member_level?.current_level ?? null,
  })
  const priceAfterMember = Math.max(0, effectivePrice - memberDiscountInfo.discountAmount)
  const promoDisabledByMemberLevel = memberDiscountInfo.discountAmount > 0 && !memberDiscountInfo.allowStackPromo
  const activePromoDiscount = promoDisabledByMemberLevel ? 0 : (promoData?.discount_amount || 0)
  const baseAfterPromo = Math.max(0, priceAfterMember - activePromoDiscount)
  const pointsBalance = customer?.points_balance || 0
  const maxDiscountPct = customer?.max_points_discount_percent ?? 100
  const minOrderForPoints = customer?.min_order_for_points ?? 0
  const eligibleForPoints =
    Boolean(customer) && pointsBalance > 0 && baseAfterPromo >= minOrderForPoints && baseAfterPromo > 0
  const maxUsablePoints = eligibleForPoints
    ? Math.min(pointsBalance, Math.floor((baseAfterPromo * maxDiscountPct) / 100))
    : 0
  const appliedPoints = usePoints && eligibleForPoints ? maxUsablePoints : 0
  const finalTotal = Math.max(0, baseAfterPromo - appliedPoints)
  const canPayWithWallet = Boolean(customer) && (customer?.wallet_balance || 0) >= finalTotal && finalTotal > 0

  useEffect(() => {
    if (!canPayWithWallet && paymentMethod === 'WALLET') {
      setPaymentMethod('GATEWAY')
    }
  }, [canPayWithWallet, paymentMethod])

  const shakeAnimation = {
    x: [0, -10, 10, -10, 10, 0],
    transition: { duration: 0.4 }
  }

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault()

    const resolvedName = (
      customer && customer.full_name && customer.full_name !== '-'
        ? customer.full_name
        : formData.name
    ).trim()
    const resolvedEmail = (customer?.email || formData.email).trim()
    const resolvedWhatsapp = (customer?.whatsapp || formData.whatsapp).trim()

    if (!resolvedName || !resolvedEmail || !resolvedWhatsapp) {
      setIsShaking(true)
      toast.error(customer ? 'Mohon lengkapi nomor WhatsApp Anda terlebih dahulu' : 'Silahkan isi form terlebih dahulu', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
      setTimeout(() => setIsShaking(false), 500)
      return
    }

    if (!customer) {
      const emailCheck = validateCheckoutEmail(resolvedEmail)
      if (!emailCheck.valid) {
        setIsShaking(true)
        toast.error(emailCheck.errorMessage || 'Mohon isi email dengan benar', {
          position: 'top-center',
          className: 'font-bold uppercase text-[10px] tracking-widest'
        })
        setTimeout(() => setIsShaking(false), 500)
        return
      }
    }

    if (!resolvedWhatsapp.startsWith('08') && !resolvedWhatsapp.startsWith('62')) {
      setIsShaking(true)
      toast.error('Nomor WhatsApp harus diawali 08 atau 62', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
      setTimeout(() => setIsShaking(false), 500)
      return
    }

    if (customer && !customer.whatsapp) {
      try {
        await updateProfile({ whatsapp: resolvedWhatsapp })
      } catch (err: any) {
        toast.error(err.response?.data?.message || 'Gagal menyimpan nomor WhatsApp ke profil')
        return
      }
    }

    const nextFormData = {
      name: resolvedName,
      email: resolvedEmail,
      whatsapp: resolvedWhatsapp,
    }
    setFormData(nextFormData)

    if (!customer) {
      localStorage.setItem('checkout_buyer_info', JSON.stringify(nextFormData))
    }

    if (renewalMode === 'RENEW_TRANSFER') {
      if (!selectedRenewalOrder) {
        setIsShaking(true)
        toast.error('Pilih akun Netflix lama yang ingin diperpanjang terlebih dahulu')
        setTimeout(() => setIsShaking(false), 500)
        return
      }
      if (!selectedRenewalOrder.eligible) {
        setIsShaking(true)
        toast.error(selectedRenewalOrder.ineligible_reason || 'Akun lama ini tidak memenuhi syarat perpanjang')
        setTimeout(() => setIsShaking(false), 500)
        return
      }
    }

    setStep(2)
  }

  const handleValidatePromo = async () => {
    if (!promoCode || !variant) return
    if (promoDisabledByMemberLevel) {
      const msg = `Diskon ${memberDiscountInfo.levelName} tidak dapat digabung dengan kode promo`
      setPromoError(msg)
      toast.error(msg)
      return
    }
    
    setIsPromoLoading(true)
    setPromoError('')
    setPromoData(null)
    
    try {
      const { data } = await api.post('/public/promo/validate', {
        code: promoCode,
        total_purchase: priceAfterMember,
        product_variant_id: variant.id
      })

      if (flashSale && !flashSale.allow_promo && !data.is_balance_mode) {
        const message = 'Promo Flash Sale tidak dapat digabung dengan kode promo diskon'
        setPromoError(message)
        toast.error(message, {
          position: 'top-center',
          className: 'font-bold uppercase text-[10px] tracking-widest'
        })
        return
      }

      setPromoData(data)
      toast.success('Kode promo berhasil dipasang!', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
    } catch (error: any) {
      setPromoError(error.response?.data?.message || 'Kode promo tidak valid')
      toast.error(error.response?.data?.message || 'Kode promo tidak valid', {
        position: 'top-center',
        className: 'font-bold uppercase text-[10px] tracking-widest'
      })
    } finally {
      setIsPromoLoading(false)
    }
  }

  const handleFinalCheckout = async () => {
    if (!product || !variant) return

    if (paymentUrl) {
      setIsLoading(true);
      window.location.href = paymentUrl;
      return;
    }

    setIsLoading(true)
    
    const finalVariantId = variant.id;
    const finalPromoCode = (!promoDisabledByMemberLevel && promoData && promoCode) ? promoCode : undefined;

    try {
      const { data } = await api.post(`/public/payment/create?t=${Date.now()}`, {
        product_variant_id: finalVariantId,
        buyer_name: formData.name,
        buyer_email: formData.email,
        buyer_whatsapp: formData.whatsapp,
        promo_code: finalPromoCode,
        flash_sale_item_id: variant.flash_sale?.flash_sale_item_id,
        payment_method: canPayWithWallet ? paymentMethod : 'GATEWAY',
        use_points: Boolean(usePoints && appliedPoints > 0),
        renewal_mode: renewalMode === 'RENEW_TRANSFER' && isRenewableVariant ? 'RENEW_TRANSFER' : 'NEW',
        renewal_source_voucher_id:
          renewalMode === 'RENEW_TRANSFER' && isRenewableVariant && selectedRenewalOrder
            ? selectedRenewalOrder.voucher_id
            : undefined,
      })

      if (data.is_free_checkout && data.voucher_code) {
        if (data.is_wallet_payment || data.is_points_payment) {
          await refreshProfile()
          toast.success(
            data.is_wallet_payment
              ? 'Pembayaran saldo & poin berhasil! Voucher instan diterbitkan.'
              : 'Voucher berhasil diterbitkan 100% menggunakan Poin Belanja!',
          )
        } else {
          toast.success('Voucher berhasil diterbitkan menggunakan saldo promo!')
        }
        if (typeof data.promo_remaining_balance === 'number' && data.promo_remaining_balance > 0) {
          toast.info(`Sisa saldo kode promo Anda: ${formatCurrency(data.promo_remaining_balance)}`)
        }
        window.location.href = `/success?order_id=${encodeURIComponent(data.order_id)}&voucher=${encodeURIComponent(data.voucher_code)}`
      } else if (data.qris_string) {
        if (customer && !customer.whatsapp) {
          await refreshProfile()
        }
        setQrisData({
          isOpen: true,
          qrString: data.qris_string,
          orderId: data.order_id,
          amount: finalTotal,
          productName: `${product.name} - ${variant.name}`
        });
        setIsLoading(false);
      } else if (data.payment_url) {
        addNotification({
          type: 'pending',
          title: 'Pembayaran Tertunda',
          message: `Segera selesaikan pembayaran untuk ${product.name} (${variant.name})`,
          data: {
            orderId: data.order_id, 
            productId: product.id,
            variantId: variant.id,
            productName: product.name,
            variantName: variant.name,
            price: finalTotal,
            paymentUrl: data.payment_url,
            formData: formData,
            promoCode: finalPromoCode
          }
        });

        window.location.href = data.payment_url
      } else {
        toast.error('Gagal mendapatkan link pembayaran')
        setIsLoading(false);
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal membuat pesanan')
      setIsLoading(false);
    }
  }

  const handleClose = () => {
    if (step === 2 && !isLoading) {
      setShowCloseConfirm(true)
      return
    }

    onClose()
  }

  return (
    <>
    <AnimatePresence>
      {isOpen && (
        <div key="modal-portal" className="fixed inset-0 z-[200] flex items-center justify-center p-4 md:p-6 overflow-y-auto">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="fixed inset-0 bg-primary/40 backdrop-blur-md"
          />
          
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.9, opacity: 0, y: 20 }}
            className={`relative bg-background w-full rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[95vh] transition-all duration-300 ${step === 1 ? 'max-w-6xl' : 'max-w-md'}`}
          >
            <div className="p-6 md:px-12 border-b border-border flex items-center justify-between sticky top-0 bg-background z-20 rounded-t-[2rem]">
              <div className="flex items-center gap-3">
                <div className="bg-primary p-2 rounded-lg">
                  {step === 1 ? (
                    <ReceiptText className="size-5 text-primary-foreground" />
                  ) : (
                    <ShieldCheck className="size-5 text-primary-foreground" />
                  )}
                </div>
                <h2 className="text-xl font-semibold text-foreground">
                  {step === 1 ? 'Detail Pesanan' : 'Pembayaran Aman'}
                </h2>
              </div>
              <button onClick={handleClose} className="text-slate-400 hover:text-foreground transition-colors p-2">
                <X className="size-6" />
              </button>
            </div>

            <div className="flex-grow overflow-y-auto">
              <AnimatePresence mode="wait">
                {step === 1 ? (
                  <motion.div 
                    key="step1"
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    className="p-6 md:p-12"
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-5 gap-12 lg:gap-16">
                      <motion.div 
                        animate={isShaking ? shakeAnimation : {}}
                        className="lg:col-span-3 space-y-6"
                      >
                        {customer && isNetflixProduct && (
                          <div className="p-4 sm:p-5 rounded-2xl border border-border bg-muted/25 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <RefreshCw className="size-4 text-primary" />
                                <span className="text-xs font-black uppercase tracking-wider text-foreground">
                                  Mode Pembelian Netflix
                                </span>
                              </div>
                              {isLoadingRenewables && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
                            </div>

                            {!isRenewableVariant ? (
                              <p className="text-xs text-muted-foreground leading-relaxed">
                                Varian <span className="font-bold text-foreground">{variant?.name}</span> hanya mendukung{' '}
                                <span className="font-bold text-foreground">Beli Akun Baru</span>. Pilih varian{' '}
                                <span className="font-bold text-foreground">Mingguan</span> atau{' '}
                                <span className="font-bold text-foreground">Bulanan</span> untuk perpanjang &amp; bawa profil lama.
                              </p>
                            ) : renewableOrders.length === 0 && !isLoadingRenewables ? (
                              <p className="text-xs text-muted-foreground">
                                Belum ada langganan Netflix Mingguan/Bulanan sebelumnya pada akun Google Anda. Order ini diproses sebagai <span className="font-bold text-foreground">Akun Baru</span>.
                              </p>
                            ) : (
                              <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => setRenewalMode('NEW')}
                                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                                      renewalMode === 'NEW'
                                        ? 'border-primary bg-primary/10'
                                        : 'border-border bg-background hover:bg-muted/40'
                                    }`}
                                  >
                                    <p className="text-xs font-black text-foreground">Beli Akun Baru</p>
                                    <p className="text-[11px] text-muted-foreground mt-0.5">
                                      Dapat akun &amp; profil baru
                                    </p>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenewalMode('RENEW_TRANSFER')
                                      if (!renewalSourceVoucherId) {
                                        const first = renewableOrders.find((o) => o.eligible) || renewableOrders[0]
                                        if (first) setRenewalSourceVoucherId(first.voucher_id)
                                      }
                                    }}
                                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                                      renewalMode === 'RENEW_TRANSFER'
                                        ? 'border-emerald-500 bg-emerald-500/10'
                                        : 'border-border bg-background hover:bg-muted/40'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <p className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                                        Perpanjang &amp; Bawa Profil
                                      </p>
                                    </div>
                                    <p className="text-[11px] text-muted-foreground mt-0.5">
                                      Riwayat tontonan &amp; PIN ikut pindah otomatis
                                    </p>
                                  </button>
                                </div>

                                {renewalMode === 'RENEW_TRANSFER' && (
                                  <div className="space-y-2 pt-1">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                                      Pilih Akun Lama yang Akan Diperpanjang (Wajib Sebelum Jatuh Tempo):
                                    </p>
                                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                                      {renewableOrders.map((ord) => {
                                        const selected = renewalSourceVoucherId === ord.voucher_id
                                        return (
                                          <button
                                            key={ord.voucher_id}
                                            type="button"
                                            disabled={!ord.eligible}
                                            onClick={() => setRenewalSourceVoucherId(ord.voucher_id)}
                                            className={`w-full p-3 rounded-xl border text-left transition-all ${
                                              !ord.eligible
                                                ? 'border-border/60 bg-muted/30 opacity-60 cursor-not-allowed'
                                                : selected
                                                  ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30 cursor-pointer'
                                                  : 'border-border bg-background hover:border-emerald-500/40 cursor-pointer'
                                            }`}
                                          >
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="text-xs font-black text-foreground truncate">
                                                {ord.account_email} • Profil {ord.profile_name}
                                              </span>
                                              <span
                                                className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                                                  ord.eligible
                                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                                    : 'bg-rose-500/15 text-rose-500'
                                                }`}
                                              >
                                                {ord.eligible ? 'Aktif' : 'Terkunci'}
                                              </span>
                                            </div>
                                            <p className="text-[11px] text-muted-foreground mt-0.5">
                                              {ord.variant_name} • Jatuh tempo:{' '}
                                              {new Date(ord.expired_at).toLocaleString('id-ID', {
                                                day: '2-digit',
                                                month: 'short',
                                                hour: '2-digit',
                                                minute: '2-digit',
                                              })}
                                            </p>
                                            {!ord.eligible && ord.ineligible_reason && (
                                              <p className="text-[11px] font-semibold text-rose-500 mt-1 flex items-center gap-1">
                                                <Lock className="size-3 shrink-0" />
                                                <span>{ord.ineligible_reason}</span>
                                              </p>
                                            )}
                                          </button>
                                        )
                                      })}
                                    </div>
                                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                                      Sistem otomatis melepas PIN profil lama sementara untuk proses transfer lalu{' '}
                                      <span className="font-bold text-foreground">memasang ulang PIN yang sama</span> di akun baru.
                                    </p>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}

                        <div className="space-y-6">
                          <h3 className="text-xl font-medium text-foreground">Data Pemesan</h3>

                          {customer ? (
                            <CustomerRecipientCard
                              customer={customer}
                              whatsappValue={formData.whatsapp}
                              onWhatsappChange={(val) => setFormData({ ...formData, whatsapp: val })}
                              onEditClick={onClose}
                              title="Sesuai Pengaturan Profil Akun"
                            />
                          ) : (
                            <div className="space-y-4">
                              <div className="space-y-2">
                                <label className="text-sm font-semibold text-slate-700 ml-1">
                                  Nama Lengkap
                                </label>
                                <input 
                                  type="text"
                                  className="w-full bg-background border-2 border-border rounded-2xl py-4 px-5 text-foreground focus:outline-none focus:border-primary focus:bg-background transition-all font-medium placeholder:text-slate-400 text-base"
                                  placeholder="Masukkan nama Anda"
                                  value={formData.name}
                                  onChange={e => setFormData({...formData, name: e.target.value})}
                                />
                              </div>

                              <GuestEmailInput
                                value={formData.email}
                                onChange={(val) => setFormData({ ...formData, email: val })}
                                placeholder="email@gmail.com (Untuk kirim kode)"
                              />

                              <div className="space-y-2">
                                <label className="text-sm font-semibold text-slate-700 ml-1">
                                  Nomor WhatsApp
                                </label>
                                <input 
                                  type="tel"
                                  className="w-full bg-background border-2 border-border rounded-2xl py-4 px-5 text-foreground focus:outline-none focus:border-primary focus:bg-background transition-all font-medium placeholder:text-slate-400 text-base"
                                  placeholder="0812..."
                                  value={formData.whatsapp}
                                  onChange={e => setFormData({...formData, whatsapp: e.target.value.replace(/[^0-9]/g, '')})}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {!customer ? (
                          <div className="p-4 bg-muted/40 rounded-2xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <p className="text-xs text-muted-foreground font-medium">
                              Masuk dengan Google agar data terisi otomatis &amp; bisa bayar instan pakai Saldo Akun.
                            </p>
                            <GoogleLoginButton label="Masuk Google" className="shrink-0" />
                          </div>
                        ) : (
                          <div className="p-4 bg-primary/5 rounded-2xl border border-primary/20 space-y-3">
                            {pointsBalance > 0 && (
                              <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-amber-500/25 bg-amber-500/10 cursor-pointer">
                                <div className="flex items-center gap-2.5">
                                  <Coins className="size-4 text-amber-500 shrink-0" />
                                  <div>
                                    <p className="text-xs font-black text-foreground">
                                      Gunakan Poin Belanja ({pointsBalance.toLocaleString('id-ID')} Poin)
                                    </p>
                                    <p className="text-[11px] text-muted-foreground">
                                      {eligibleForPoints
                                        ? `Kurangi tagihan hingga ${formatCurrency(maxUsablePoints)} (FEFO)`
                                        : `Minimal belanja ${formatCurrency(minOrderForPoints)}`}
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
                            )}

                            {finalTotal > 0 ? (
                              <>
                                <p className="text-xs font-black uppercase tracking-wider text-foreground">
                                  Pilih Metode Pembayaran
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <button
                                    type="button"
                                    disabled={!canPayWithWallet}
                                    onClick={() => setPaymentMethod('WALLET')}
                                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                      paymentMethod === 'WALLET'
                                        ? 'border-primary bg-primary/10'
                                        : 'border-border bg-background hover:bg-muted/40'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2">
                                      <Wallet className="size-4 text-primary" />
                                      <span className="text-xs font-black text-foreground">Saldo Akun (Instan)</span>
                                    </div>
                                    <p className="text-[11px] text-muted-foreground mt-1">
                                      Saldo: {formatCurrency(customer.wallet_balance || 0)}
                                    </p>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPaymentMethod('GATEWAY')}
                                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                                      paymentMethod === 'GATEWAY'
                                        ? 'border-primary bg-primary/10'
                                        : 'border-border bg-background hover:bg-muted/40'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2">
                                      <ShieldCheck className="size-4 text-primary" />
                                      <span className="text-xs font-black text-foreground">QRIS / DOKU</span>
                                    </div>
                                    <p className="text-[11px] text-muted-foreground mt-1">
                                      Semua Bank &amp; E-Wallet
                                    </p>
                                  </button>
                                </div>
                              </>
                            ) : (
                              <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                Tagihan 100% terbayar dengan Poin/Promo. Voucher akan terbit seketika!
                              </p>
                            )}
                          </div>
                        )}
                      </motion.div>

                      <div className="lg:col-span-2">
                        <div className="bg-muted/50/50 rounded-2xl p-6 border border-border h-full flex flex-col">
                          <h4 className="text-lg font-semibold text-foreground mb-6">Ringkasan</h4>
                          
                          <div className="bg-background rounded-xl p-4 border border-border shadow-sm mb-6">
                            <div className="flex items-center gap-5">
                              <div className="bg-primary/10 p-3 rounded-2xl">
                                <ShieldCheck className="size-6 text-primary" />
                              </div>
                              <div>
                                <p className="text-xl font-black text-foreground leading-tight">{product?.name}</p>
                                <p className="text-xs font-black text-primary uppercase tracking-[0.2em] mt-1">{variant?.name}</p>
                                {selectedRenewalOrder && (
                                  <span className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-black">
                                    <RefreshCw className="size-3" />
                                    Perpanjang: {selectedRenewalOrder.account_email} ({selectedRenewalOrder.profile_name})
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-4 flex-grow">
                            {flashSale && (
                              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-bold">
                                  <Zap className="size-3.5 fill-current" />
                                  Harga Normal
                                </span>
                                <span className="line-through">
                                  {formatCurrency(flashSale.normal_price || variant?.price || 0)}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between text-base font-medium text-muted-foreground">
                              <span>{flashSale ? 'Harga Flash Sale' : 'Harga Paket'}</span>
                              <span className={flashSale ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-foreground'}>
                                {formatCurrency(effectivePrice)}
                              </span>
                            </div>
                            <div className="flex justify-between text-base font-medium text-muted-foreground">
                              <span>Biaya Admin</span>
                              <span className="text-accent-foreground font-medium">GRATIS</span>
                            </div>

                            <div className="pt-6 border-t border-border">
                              <p className="text-xs font-medium text-slate-400 uppercase tracking-widest mb-3">
                                Punya Kode Promo?
                              </p>
                              <div className="flex items-stretch border-2 border-border rounded-2xl overflow-hidden focus-within:border-primary transition-all bg-background">
                                <input 
                                  type="text" 
                                  placeholder={promoDisabledByMemberLevel ? 'Tidak dapat digabung diskon level' : 'Masukkan kode...'}
                                  disabled={promoDisabledByMemberLevel}
                                  className="flex-1 min-w-0 px-5 py-4 text-sm font-medium focus:outline-none uppercase placeholder:text-slate-300 disabled:opacity-50"
                                  value={promoCode}
                                  onChange={(e) => {
                                    setPromoCode(e.target.value)
                                    if (promoError) setPromoError('')
                                    if (promoData) setPromoData(null)
                                  }}
                                />
                                <button 
                                  onClick={handleValidatePromo}
                                  disabled={promoDisabledByMemberLevel || isPromoLoading || !promoCode || !!promoData}
                                  className="bg-primary text-primary-foreground px-8 font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 shrink-0 flex items-center justify-center border-l-2 border-border text-xs"
                                >
                                  {isPromoLoading ? <Loader2 className="size-4 animate-spin" /> : (promoData ? 'OK' : 'Gunakan')}
                                </button>
                              </div>
                              {promoDisabledByMemberLevel && (
                                <p className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-2 ml-1">
                                  Diskon {memberDiscountInfo.levelName} (-{memberDiscountInfo.discountPercent}%) sudah aktif dan tidak digabung dengan kode promo.
                                </p>
                              )}
                              {promoError && (
                                <p className="text-[10px] text-red-500 font-bold mt-2 ml-1 uppercase tracking-wider">{promoError}</p>
                              )}
                              {promoData?.is_balance_mode && (
                                <div className="mt-3 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-xs space-y-1">
                                  <p className="font-black text-emerald-600 dark:text-emerald-400">
                                    Kode Promo Bersaldo Aktif
                                  </p>
                                  <p className="text-muted-foreground font-medium">
                                    Saldo tersedia: <strong className="text-foreground">{formatCurrency(promoData.remaining_balance || 0)}</strong> • Sisa setelah transaksi:{' '}
                                    <strong className="text-foreground">{formatCurrency(promoData.remaining_after_purchase || 0)}</strong>
                                  </p>
                                </div>
                              )}
                            </div>

                            <div className="pt-6 border-t-2 border-border border-dashed space-y-4">
                              {memberDiscountInfo.discountAmount > 0 && (
                                <div className="flex justify-between text-sm font-bold text-emerald-600 dark:text-emerald-400">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Crown className="size-3.5" />
                                    Diskon {memberDiscountInfo.levelName} (-{memberDiscountInfo.discountPercent}%)
                                  </span>
                                  <span>-{formatCurrency(memberDiscountInfo.discountAmount)}</span>
                                </div>
                              )}
                              {!promoDisabledByMemberLevel && promoData && (
                                <div className="flex justify-between text-sm font-medium text-muted-foreground">
                                  <span>Potongan Promo</span>
                                  <span className="text-red-500">-{formatCurrency(promoData.discount_amount)}</span>
                                </div>
                              )}
                              {appliedPoints > 0 && (
                                <div className="flex justify-between text-sm font-bold text-amber-600 dark:text-amber-400">
                                  <span>Pakai Poin ({appliedPoints.toLocaleString('id-ID')} Pts)</span>
                                  <span>-{formatCurrency(appliedPoints)}</span>
                                </div>
                              )}
                              <div className="flex justify-between items-center py-2">
                                <span className="text-lg font-medium text-slate-400">Total Bayar</span>
                                <span className="text-3xl font-bold text-primary tracking-tight">
                                  {formatCurrency(finalTotal)}
                                </span>
                              </div>
                            </div>
                          </div>

                          <button 
                            onClick={handleStep1Submit}
                            className="w-full mt-6 py-5 bg-gradient-to-r from-primary to-primary/80 text-primary-foreground font-black rounded-2xl transition-all flex items-center justify-center gap-3 text-base shadow-xl shadow-primary/20 active:scale-95"
                          >
                            <ShieldCheck className="size-5" />
                            {finalTotal === 0
                              ? 'Klaim Gratis dengan Saldo Promo'
                              : 'Bayar Sekarang'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div 
                    key="step2"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="p-8 md:p-10 flex flex-col items-center text-center space-y-8"
                  >
                    <div className="relative">
                      <div className="absolute inset-0 bg-primary/100/20 blur-[40px] rounded-full animate-pulse" />
                      <div className="relative bg-background border border-border p-8 rounded-full shadow-xl">
                        <Shield className="size-16 text-primary" />
                      </div>
                    </div>

                    <div className="max-w-md space-y-4">
                      <h3 className="text-2xl font-black text-foreground tracking-tight">
                        {finalTotal === 0
                          ? 'Klaim Voucher Gratis'
                          : paymentMethod === 'WALLET' && canPayWithWallet
                            ? 'Bayar Instan dengan Saldo Akun'
                            : 'Pembayaran Aman'}
                      </h3>
                      <p className="text-muted-foreground text-sm font-medium leading-relaxed">
                        {finalTotal === 0
                          ? appliedPoints > 0
                            ? 'Pesanan ini 100% ditanggung Poin Belanja / Promo Anda. Voucher akan langsung diterbitkan tanpa pembayaran DOKU.'
                            : 'Pesanan ini 100% ditanggung saldo kode promo Anda. Voucher akan langsung diterbitkan tanpa pembayaran DOKU.'
                          : paymentMethod === 'WALLET' && canPayWithWallet
                            ? 'Saldo dompet akun Anda mencukupi. Klik tombol di bawah untuk memotong saldo dan menerbitkan voucher secara instan!'
                            : 'Anda akan dialihkan ke DOKU Gateway untuk menyelesaikan pembayaran secara aman.'}
                      </p>
                    </div>

                    <div className="w-full max-w-sm bg-muted/30 border border-border rounded-2xl p-6 space-y-2">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Tagihan</p>
                      <p className="text-3xl font-black text-foreground tracking-tighter">
                        {formatCurrency(finalTotal)}
                      </p>
                    </div>

                    <div className="w-full max-w-sm space-y-4">
                      <button 
                        onClick={handleFinalCheckout}
                        disabled={isLoading}
                        className="w-full py-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-sm rounded-xl flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isLoading ? <Loader2 className="size-5 animate-spin" /> : (
                          finalTotal === 0
                            ? 'Terbitkan Voucher Sekarang'
                            : paymentMethod === 'WALLET' && canPayWithWallet
                              ? `Bayar Instan (${formatCurrency(finalTotal)})`
                              : 'Lanjutkan'
                        )}
                      </button>
                      <button 
                        onClick={() => setStep(1)}
                        className="w-full py-4 text-slate-400 hover:text-muted-foreground font-bold text-sm transition-colors"
                      >
                        Batalkan
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      )}

      <AnimatePresence>
        {showCloseConfirm && (
          <div key="confirm-portal" className="fixed inset-0 z-[300] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-primary/60 backdrop-blur-sm"
              onClick={() => setShowCloseConfirm(false)}
            />
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="relative bg-background p-8 rounded-[2.5rem] shadow-2xl max-w-sm w-full text-center space-y-6 overflow-hidden"
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-primary/100/5 blur-3xl -mr-16 -mt-16" />
              
              <div className="bg-primary/10 w-20 h-20 rounded-full flex items-center justify-center mx-auto relative">
                <div className="absolute inset-0 bg-primary/20 animate-ping rounded-full" />
                <AlertCircle className="size-10 text-primary relative" />
              </div>

              <div className="space-y-2">
                <h3 className="text-2xl font-black text-foreground">Batalkan Pesanan?</h3>
                <p className="text-muted-foreground font-medium leading-relaxed">
                  Proses pembayaran Anda sedang berlangsung. Apakah Anda yakin ingin membatalkan?
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 pt-2">
                <button 
                  onClick={() => window.location.reload()}
                  className="w-full py-4 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-black rounded-2xl transition-all shadow-lg active:scale-95"
                >
                  Ya, Batalkan Sekarang
                </button>
                <button 
                  onClick={() => setShowCloseConfirm(false)}
                  className="w-full py-4 bg-muted/50 hover:bg-muted text-muted-foreground font-bold rounded-2xl transition-colors"
                >
                  Lanjutkan Pembayaran
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </AnimatePresence>
    {qrisData && (
      <QrisModal
        isOpen={qrisData.isOpen}
        onClose={() => setQrisData({ ...qrisData, isOpen: false })}
        qrString={qrisData.qrString}
        orderId={qrisData.orderId}
        amount={qrisData.amount}
        productName={qrisData.productName}
      />
    )}
    </>
  )
}
