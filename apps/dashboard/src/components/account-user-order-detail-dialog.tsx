import type { AccountUserOrderDetail } from '@/dashboard/services/account.service'
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Mail,
  Phone,
  Receipt,
  RotateCcw,
  Settings2,
  Store,
  Ticket,
  User,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/dashboard/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'
import { Separator } from '@/dashboard/components/ui/separator'
import { Textarea } from '@/dashboard/components/ui/textarea'
import { formatRupiah } from '@/dashboard/lib/currency.util'

const FOLLOWUP_TEMPLATE_STORAGE_KEY = 'account_user_followup_template'

const DEFAULT_FOLLOWUP_TEMPLATE = `Halo Kak $$nama,

Masa aktif langganan *$$product* Kakak akan segera berakhir pada *$$expired*.

Apakah Kakak ingin memperpanjang langganannya? Balas pesan ini ya Kak biar langsung kami bantu proses 😊

Terima kasih!`

interface AccountUserOrderDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data?: AccountUserOrderDetail
  isLoading: boolean
  error?: Error | null
  isMarkingFollowup?: boolean
  onMarkFollowedUp: (accountUserId: string) => void
}

function formatDateShort(date?: string | null): string {
  if (!date) return '-'
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatDateLongWib(date?: string | null): string {
  if (!date) return '-'
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return '-'
  const formatted = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)
  return `${formatted.replace(' pukul', '')} WIB`
}

function formatRemainingText(remainingHours: number | null): string {
  if (remainingHours === null) return '-'
  if (remainingHours <= 0) {
    const absHours = Math.abs(remainingHours)
    if (absHours < 1) {
      return `Berakhir ${Math.max(1, Math.round(absHours * 60))} menit lalu`
    }
    if (absHours < 24) {
      return `Berakhir ${Math.floor(absHours)} jam lalu`
    }
    return `Berakhir ${Math.floor(absHours / 24)} hari lalu`
  }

  if (remainingHours < 1) {
    return `Sisa ${Math.max(1, Math.round(remainingHours * 60))} menit`
  }
  if (remainingHours < 24) {
    const hrs = Math.floor(remainingHours)
    const mins = Math.round((remainingHours - hrs) * 60)
    return mins > 0 ? `Sisa ${hrs} jam ${mins} menit` : `Sisa ${hrs} jam`
  }
  const days = Math.floor(remainingHours / 24)
  const hrs = Math.floor(remainingHours % 24)
  return hrs > 0 ? `Sisa ${days} hari ${hrs} jam` : `Sisa ${days} hari`
}

function getSourceBadgeClass(channel?: string): string {
  switch (channel) {
    case 'landing_voucher':
      return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
    case 'shopee_voucher':
    case 'shopee_direct':
      return 'bg-orange-500/15 text-orange-400 border-orange-500/30'
    case 'dashboard_voucher':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
    default:
      return 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30'
  }
}

export function AccountUserOrderDetailDialog({
  open,
  onOpenChange,
  data,
  isLoading,
  error,
  isMarkingFollowup,
  onMarkFollowedUp,
}: AccountUserOrderDetailDialogProps) {
  const [template, setTemplate] = useState<string>(() => {
    try {
      return localStorage.getItem(FOLLOWUP_TEMPLATE_STORAGE_KEY) || DEFAULT_FOLLOWUP_TEMPLATE
    }
    catch {
      return DEFAULT_FOLLOWUP_TEMPLATE
    }
  })
  const [showTemplateEditor, setShowTemplateEditor] = useState(false)
  const [draftTemplate, setDraftTemplate] = useState(template)

  useEffect(() => {
    if (!open) {
      setShowTemplateEditor(false)
    }
  }, [open])

  const handleSaveTemplate = () => {
    const cleaned = draftTemplate.trim() || DEFAULT_FOLLOWUP_TEMPLATE
    setTemplate(cleaned)
    setDraftTemplate(cleaned)
    try {
      localStorage.setItem(FOLLOWUP_TEMPLATE_STORAGE_KEY, cleaned)
    }
    catch {}
    setShowTemplateEditor(false)
    toast.success('Template pesan Follow Up berhasil disimpan.')
  }

  const handleResetTemplate = () => {
    setDraftTemplate(DEFAULT_FOLLOWUP_TEMPLATE)
    setTemplate(DEFAULT_FOLLOWUP_TEMPLATE)
    try {
      localStorage.removeItem(FOLLOWUP_TEMPLATE_STORAGE_KEY)
    }
    catch {}
    toast.success('Template pesan Follow Up dikembalikan ke default.')
  }

  const handleCopy = (value: string, label: string) => {
    navigator.clipboard.writeText(value)
    toast.success(`${label} berhasil disalin.`)
  }

  const handleFollowUpClick = () => {
    if (!data?.buyer.whatsapp_e164) {
      toast.error('Nomor WhatsApp pembeli tidak tersedia.')
      return
    }

    const productLabel = [data.account.product_name, data.account.variant_name]
      .filter(Boolean)
      .join(' - ') || 'Langganan'

    const expiredText = formatDateLongWib(data.user.expired_at)
    const voucherCode = data.voucher?.id || '-'

    const message = template
      .replace(/\$\$nama/g, data.buyer.name || 'Kak')
      .replace(/\$\$product/g, productLabel)
      .replace(/\$\$expired/g, expiredText)
      .replace(/\$\$voucher/g, voucherCode)

    const waUrl = `https://wa.me/${data.buyer.whatsapp_e164}?text=${encodeURIComponent(message)}`
    window.open(waUrl, '_blank', 'noopener,noreferrer')

    // Otomatis tandai sudah di-FU di database agar Muse tidak kirim dobel
    onMarkFollowedUp(data.user.id)
  }

  const productVariantLabel = data
    ? [data.account.product_name, data.account.variant_name].filter(Boolean).join(' - ')
    : '-'

  const statusLabel = !data
    ? '-'
    : data.user.is_expired || data.user.status === 'expired'
      ? 'EXPIRED'
      : data.user.is_expiring_soon
        ? 'SEGERA HABIS'
        : 'AKTIF'

  const statusColorClass = !data
    ? 'text-muted-foreground'
    : data.user.is_expired || data.user.status === 'expired'
      ? 'text-red-500'
      : data.user.is_expiring_soon
        ? 'text-amber-500'
        : 'text-emerald-500'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2">
              <Ticket className="size-5 text-primary" />
              <span>Detail Order User</span>
            </DialogTitle>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              onClick={() => {
                setDraftTemplate(template)
                setShowTemplateEditor(prev => !prev)
              }}
            >
              <Settings2 className="size-3.5" />
              Template FU
            </Button>
          </div>
          <DialogDescription className="sr-only">
            Detail order dan informasi pembeli untuk follow-up perpanjangan langganan.
          </DialogDescription>
        </DialogHeader>

        {showTemplateEditor && (
          <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Edit Template Pesan Follow Up WA
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] gap-1"
                onClick={handleResetTemplate}
              >
                <RotateCcw className="size-3" />
                Reset Default
              </Button>
            </div>
            <Textarea
              value={draftTemplate}
              onChange={e => setDraftTemplate(e.target.value)}
              rows={5}
              className="text-xs font-mono"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                Variabel: <code>$$nama</code>, <code>$$product</code>, <code>$$expired</code>, <code>$$voucher</code>
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setShowTemplateEditor(false)}
                >
                  Batal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={handleSaveTemplate}
                >
                  Simpan Template
                </Button>
              </div>
            </div>
          </div>
        )}

        {isLoading && (
          <div className="flex flex-col items-center justify-center py-10 gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-sm">Memuat detail order pengguna...</p>
          </div>
        )}

        {!isLoading && error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-400 flex items-start gap-2.5">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <span>{error.message || 'Gagal memuat detail order pengguna.'}</span>
          </div>
        )}

        {!isLoading && !error && data && (
          <div className="space-y-5 pt-1">
            {/* Status & Product Banner */}
            <div className="flex justify-between items-start gap-3 bg-muted/30 p-4 rounded-xl border border-border">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest">
                    Status Langganan
                  </p>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getSourceBadgeClass(data.order.source_channel)}`}
                  >
                    {data.order.source_label}
                  </span>
                </div>
                <p className={`text-lg font-black ${statusColorClass}`}>
                  {statusLabel}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatRemainingText(data.user.remaining_hours)}
                </p>
              </div>
              <div className="text-right space-y-1">
                <p className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest">
                  Varian Produk
                </p>
                <p className="font-bold text-sm">{productVariantLabel}</p>
                {data.account.profile_name && (
                  <p className="text-xs text-muted-foreground">
                    Profil: <span className="font-semibold text-foreground">{data.account.profile_name}</span>
                  </p>
                )}
              </div>
            </div>

            {/* Order Metadata Grid */}
            <div className="grid grid-cols-2 gap-4">
              {data.voucher ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Ticket className="size-3" />
                    <span className="text-[10px] font-bold uppercase">Kode Voucher</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-bold font-mono">{data.voucher.id}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6"
                      onClick={() => handleCopy(data.voucher!.id, 'Kode voucher')}
                    >
                      <Copy className="size-3" />
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Receipt className="size-3" />
                    <span className="text-[10px] font-bold uppercase">ID Transaksi</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-medium font-mono truncate max-w-[165px]" title={data.order.transaction_id || '-'}>
                      {data.order.transaction_id || '-'}
                    </p>
                    {data.order.transaction_id && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 shrink-0"
                        onClick={() => handleCopy(data.order.transaction_id!, 'ID Transaksi')}
                      >
                        <Copy className="size-3" />
                      </Button>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <Store className="size-3" />
                  <span className="text-[10px] font-bold uppercase">
                    {data.order.shop_name ? 'Toko / Platform' : 'Platform & Harga'}
                  </span>
                </div>
                <p className="text-sm font-medium">
                  {data.order.shop_name
                    ? `${data.order.platform || 'Shopee'} • ${data.order.shop_name}`
                    : data.order.total_price !== null
                      ? formatRupiah(data.order.total_price)
                      : data.order.platform || 'Manual'}
                </p>
                {data.order.shop_name && data.order.total_price !== null && (
                  <p className="text-[11px] text-muted-foreground">
                    {formatRupiah(data.order.total_price)}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <CalendarClock className="size-3" />
                  <span className="text-[10px] font-bold uppercase">Tanggal Order</span>
                </div>
                <p className="text-sm font-medium">{formatDateShort(data.order.ordered_at)}</p>
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <AlertTriangle className="size-3" />
                  <span className="text-[10px] font-bold uppercase">Berakhir</span>
                </div>
                <p className={`text-sm font-medium ${data.user.is_expired ? 'text-red-500' : ''}`}>
                  {formatDateShort(data.user.expired_at)}
                </p>
              </div>

              {data.voucher?.used_at && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Check className="size-3" />
                    <span className="text-[10px] font-bold uppercase">Digunakan</span>
                  </div>
                  <p className="text-sm font-medium">{formatDateShort(data.voucher.used_at)}</p>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <Clock className="size-3" />
                  <span className="text-[10px] font-bold uppercase">Durasi</span>
                </div>
                <p className="text-sm font-medium">
                  {data.account.duration_days ? `${data.account.duration_days} Hari` : '-'}
                </p>
              </div>
            </div>

            <Separator />

            {/* Buyer Info Section (matching Detail Voucher layout) */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                  Informasi Pembeli
                </h4>
                {data.user.followup_sent_at ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="size-3" />
                    Sudah di-FU ({data.user.followup_count}x)
                  </span>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    Belum di-follow up
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 bg-muted/10 p-4 rounded-xl border border-border/50">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-background border border-border shrink-0">
                    <User className="size-4 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] text-muted-foreground font-bold uppercase">Nama</p>
                    <p className="text-sm font-bold break-words">{data.buyer.name}</p>
                    {data.user.moved_from_note && (
                      <p className="text-[11px] text-amber-400 mt-0.5 break-words">
                        Pindahan dari {data.user.moved_from_note}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-background border border-border shrink-0">
                    <Mail className="size-4 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] text-muted-foreground font-bold uppercase">Email</p>
                    <p className="text-sm font-bold break-all">
                      {data.buyer.email || '-'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2 rounded-lg bg-background border border-border shrink-0">
                      <Phone className="size-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-muted-foreground font-bold uppercase">WhatsApp</p>
                      <p className="text-sm font-bold break-all">
                        {data.buyer.whatsapp || '-'}
                      </p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!data.followup.can_whatsapp || isMarkingFollowup}
                    className="h-8 gap-2 text-xs border-green-500/50 text-green-500 hover:bg-green-500/10 hover:text-green-400 font-bold shrink-0 cursor-pointer"
                    onClick={handleFollowUpClick}
                  >
                    {isMarkingFollowup ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Phone className="size-3.5" />
                    )}
                    Follow Up
                  </Button>
                </div>
              </div>

              {data.user.followup_sent_at && (
                <p className="text-[11px] text-muted-foreground px-1">
                  Terakhir di-FU: <span className="text-foreground font-medium">{formatDateShort(data.user.followup_sent_at)}</span>
                  {data.user.followup_channel ? ` (${data.user.followup_channel})` : ''}
                  {data.user.followup_note ? ` — ${data.user.followup_note}` : ''}
                </p>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
