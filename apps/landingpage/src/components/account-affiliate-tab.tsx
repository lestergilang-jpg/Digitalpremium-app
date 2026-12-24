'use client'

import {
  Check,
  Coins,
  Copy,
  Gift,
  Pencil,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'

export interface AffiliateSummaryData {
  enabled: boolean
  referral_code: string
  referral_link: string
  can_customize_code: boolean
  config: {
    first_order_percent: number
    repeat_order_percent: number
    max_commission_points: number
    min_order_amount: number
    point_duration_days: number | null
    referee_bonus_points: number
    referee_bonus_duration_days: number | null
  }
  referred_by?: { code: string | null; name: string } | null
  stats: {
    total_referred: number
    total_orders: number
    total_points_earned: number
    rejected_count: number
  }
  commissions: Array<{
    id: string
    referee_label: string
    order_id: string
    order_amount: number
    commission_percent: number
    commission_points: number
    status: string
    rejection_reason: string | null
    created_at: string
  }>
}

export function AccountAffiliateTab({
  data,
  loading = false,
  error = null,
  onReload,
}: {
  data: AffiliateSummaryData | null
  loading?: boolean
  error?: string | null
  onReload: () => Promise<void>
}) {
  const [copied, setCopied] = useState(false)
  const [isEditingCode, setIsEditingCode] = useState(false)
  const [customCode, setCustomCode] = useState('')
  const [isSavingCode, setIsSavingCode] = useState(false)

  if (!data) {
    if (loading) {
      return (
        <div className="rounded-3xl border border-border bg-background p-10 text-center text-sm text-muted-foreground">
          Memuat data affiliate...
        </div>
      )
    }
    return (
      <div className="rounded-3xl border border-border bg-background p-10 text-center space-y-3">
        <p className="text-sm font-semibold text-foreground">
          {error || 'Data affiliate belum dapat dimuat.'}
        </p>
        <p className="text-xs text-muted-foreground">
          Pastikan layanan API sudah aktif dan versi terbaru, lalu coba muat ulang.
        </p>
        <button
          type="button"
          onClick={() => void onReload()}
          className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90"
        >
          Muat Ulang
        </button>
      </div>
    )
  }

  const shareText = `Yuk langganan layanan premium murah & instan di sini! Daftar pakai link aku dan dapatkan bonus poin belanja: ${data.referral_link}`

  const handleCopyLink = () => {
    navigator.clipboard.writeText(data.referral_link)
    setCopied(true)
    toast.success('Link referral berhasil disalin!')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleSaveCustomCode = async () => {
    const cleaned = customCode.trim().toUpperCase()
    if (!/^[A-Z0-9_-]{4,16}$/.test(cleaned)) {
      toast.error('Kode harus 4–16 karakter (huruf, angka, - atau _)')
      return
    }
    setIsSavingCode(true)
    try {
      await api.patch('/public/customer/affiliate/code', { referral_code: cleaned })
      toast.success(`Kode referral diubah menjadi ${cleaned}`)
      setIsEditingCode(false)
      await onReload()
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        'Gagal mengubah kode referral'
      toast.error(msg)
    } finally {
      setIsSavingCode(false)
    }
  }

  return (
    <div className="space-y-6">
      {!data.enabled && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-600 dark:text-amber-400 font-semibold">
          Program affiliate sedang dinonaktifkan sementara oleh admin.
        </div>
      )}

      {/* Hero Share Card */}
      <div className="rounded-3xl border border-border bg-background p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 text-primary text-[11px] font-black uppercase tracking-wider">
              <Gift className="size-3.5" />
              Ajak Teman Dapat Poin
            </div>
            <h2 className="text-xl font-black text-foreground">
              Bagikan Link &amp; Kumpulkan Komisi {data.config.first_order_percent}%
            </h2>
            <p className="text-xs text-muted-foreground max-w-xl leading-relaxed">
              Setiap teman yang belanja lewat link kamu (min. order Rp{' '}
              {data.config.min_order_amount.toLocaleString('id-ID')}) akan memberimu komisi{' '}
              <strong className="text-foreground">
                {data.config.first_order_percent}% dalam bentuk Poin Belanja
              </strong>{' '}
              (maks. +{data.config.max_commission_points.toLocaleString('id-ID')} Poin/transaksi).
              {data.config.referee_bonus_points > 0 && (
                <>
                  {' '}
                  Temanmu juga langsung dapat bonus sambutan{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    +{data.config.referee_bonus_points.toLocaleString('id-ID')} Poin
                  </strong>
                  !
                </>
              )}
            </p>
          </div>
          <Link
            href="/product"
            className="shrink-0 h-10 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-2 hover:bg-primary/90"
          >
            <ShoppingBag className="size-3.5" />
            <span>Tukar Poin Belanja</span>
          </Link>
        </div>

        {/* Link Box */}
        <div className="p-4 rounded-2xl bg-muted/40 border border-border space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              value={data.referral_link}
              className="flex-1 h-11 px-4 rounded-xl border border-border bg-background font-mono text-xs font-bold text-foreground"
            />
            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyLink}
                className="h-11 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 hover:bg-primary/90 cursor-pointer"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Tersalin' : 'Salin Link'}</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5"
              >
                <Share2 className="size-3.5" />
                <span>Share WA</span>
              </a>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Kode Anda:</span>
              <span className="font-mono font-black text-primary px-2.5 py-0.5 rounded-lg bg-primary/10 border border-primary/20">
                {data.referral_code}
              </span>
              {data.can_customize_code && !isEditingCode && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomCode(data.referral_code)
                    setIsEditingCode(true)
                  }}
                  className="text-xs font-bold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="size-3" /> Ubah (1×)
                </button>
              )}
            </div>

            <span className="text-[11px] text-muted-foreground flex items-center gap-1">
              <ShieldCheck className="size-3.5 text-emerald-500" />
              Poin langsung bisa ditukar di modal checkout / keranjang
            </span>
          </div>

          {isEditingCode && (
            <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-border/60">
              <input
                type="text"
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))}
                maxLength={16}
                placeholder="Contoh: BIMA24"
                className="h-10 px-3 rounded-xl border border-border bg-background font-mono text-xs font-bold uppercase"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isSavingCode}
                  onClick={handleSaveCustomCode}
                  className="h-10 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {isSavingCode ? 'Menyimpan...' : 'Simpan Kode'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingCode(false)}
                  className="h-10 px-3 rounded-xl border border-border text-xs font-bold cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3 Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-4 rounded-2xl border border-border bg-muted/20">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Users className="size-3.5 text-primary" /> Teman Bergabung
            </p>
            <p className="text-2xl font-black text-foreground mt-1">
              {data.stats.total_referred.toLocaleString('id-ID')}
            </p>
          </div>
          <div className="p-4 rounded-2xl border border-border bg-muted/20">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-amber-500" /> Order Berhasil
            </p>
            <p className="text-2xl font-black text-foreground mt-1">
              {data.stats.total_orders.toLocaleString('id-ID')}
            </p>
          </div>
          <div className="p-4 rounded-2xl border border-border bg-muted/20">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Coins className="size-3.5 text-emerald-500" /> Total Poin Komisi
            </p>
            <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              +{data.stats.total_points_earned.toLocaleString('id-ID')} Pts
            </p>
          </div>
        </div>
      </div>

      {/* History */}
      <div className="rounded-3xl border border-border bg-background p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-foreground">Riwayat Komisi Affiliate</h3>
            <p className="text-xs text-muted-foreground">
              Komisi dihitung dari nominal tunai/saldo yang dibayar teman saat transaksi lunas.
            </p>
          </div>
          {data.referred_by && (
            <span className="px-3 py-1 rounded-full bg-muted text-[11px] font-bold text-muted-foreground">
              Diundang oleh: {data.referred_by.name}
            </span>
          )}
        </div>

        {data.commissions.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl">
            Belum ada komisi tercatat. Bagikan link referral kamu ke teman atau media sosial!
          </div>
        ) : (
          <div className="space-y-2.5">
            {data.commissions.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-2xl border border-border bg-muted/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-foreground">{item.referee_label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{item.order_id}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {new Date(item.created_at).toLocaleString('id-ID')} • Belanja Rp{' '}
                    {item.order_amount.toLocaleString('id-ID')} ({item.commission_percent}%)
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.status === 'CREDITED' ? (
                    <span className="px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-black">
                      +{item.commission_points.toLocaleString('id-ID')} Poin Masuk
                    </span>
                  ) : (
                    <span className="px-3 py-1 rounded-full bg-rose-500/10 text-rose-500 font-bold">
                      Ditolak ({item.rejection_reason || 'Tidak memenuhi syarat'})
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
