import type { CrmCustomerDetailResponse } from '@/dashboard/services/crm.service'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Loader2,
  Mail,
  MessageSquare,
  Package,
  Phone,
  Plus,
  Receipt,
  Save,
  Sparkles,
  Tag,
  Wallet,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import { Input } from '@/dashboard/components/ui/input'
import { Label } from '@/dashboard/components/ui/label'
import { Separator } from '@/dashboard/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/dashboard/components/ui/sheet'
import { Switch } from '@/dashboard/components/ui/switch'
import { Textarea } from '@/dashboard/components/ui/textarea'
import { formatRupiah } from '@/dashboard/lib/currency.util'

interface CrmCustomer360DrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data?: CrmCustomerDetailResponse
  isLoading: boolean
  error?: Error | null
  canFollowup: boolean
  canManage: boolean
  isSavingProfile?: boolean
  isLoggingFollowup?: boolean
  onSaveProfile: (customerId: string, payload: { tags?: string[]; notes?: string | null; do_not_contact?: boolean; do_not_contact_reason?: string | null }) => void
  onFollowUp: (customerId: string, waE164: string, message: string) => void
  onUpdateTouchpointStatus: (touchpointId: string, status: 'REPLIED' | 'OPTED_OUT') => void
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

export function getLoyaltyBadgeClass(tier?: string): string {
  switch (tier) {
    case 'VIP':
      return 'bg-amber-500/15 text-amber-400 border-amber-500/40'
    case 'LOYAL':
      return 'bg-indigo-500/15 text-indigo-400 border-indigo-500/40'
    case 'REPEAT':
      return 'bg-sky-500/15 text-sky-400 border-sky-500/40'
    default:
      return 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30'
  }
}

export function getLifecycleBadgeClass(lifecycle?: string): string {
  switch (lifecycle) {
    case 'ACTIVE':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
    case 'WARM':
      return 'bg-yellow-500/15 text-yellow-400 border-yellow-500/40'
    case 'DORMANT':
      return 'bg-orange-500/15 text-orange-400 border-orange-500/40'
    case 'LOST':
      return 'bg-red-500/15 text-red-400 border-red-500/40'
    default:
      return 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30'
  }
}

export function getChannelLabel(channel?: string): string {
  switch (channel) {
    case 'shopee_only':
      return 'Shopee-Only'
    case 'landing_only':
      return 'Landing-Only'
    case 'migrated':
      return 'Shopee + Landing'
    default:
      return 'Manual / WA'
  }
}

export function CrmCustomer360Drawer({
  open,
  onOpenChange,
  data,
  isLoading,
  error,
  canFollowup,
  canManage,
  isSavingProfile,
  isLoggingFollowup,
  onSaveProfile,
  onFollowUp,
  onUpdateTouchpointStatus,
}: CrmCustomer360DrawerProps) {
  const customer = data?.customer
  const [notesDraft, setNotesDraft] = useState('')
  const [tagsDraft, setTagsDraft] = useState<string[]>([])
  const [newTagInput, setNewTagInput] = useState('')
  const [dncDraft, setDncDraft] = useState(false)
  const [dncReasonDraft, setDncReasonDraft] = useState('')
  const [customWaMessage, setCustomWaMessage] = useState('')

  useEffect(() => {
    if (customer) {
      setNotesDraft(customer.notes || '')
      setTagsDraft(Array.isArray(customer.tags) ? customer.tags : [])
      setDncDraft(Boolean(customer.do_not_contact))
      setDncReasonDraft(customer.do_not_contact_reason || '')
      const nama = customer.display_name && customer.display_name !== '-' ? customer.display_name : 'Kak'
      const produk = customer.last_product_name || 'Akun Premium'
      setCustomWaMessage(
        `Halo Kak ${nama}, terima kasih sudah pernah order *${produk}* bersama kami 😊\nLagi mau perpanjang atau butuh akun digital lainnya hari ini Kak?`,
      )
    }
  }, [customer])

  const handleAddTag = () => {
    const clean = newTagInput.trim()
    if (!clean) return
    if (!tagsDraft.includes(clean)) {
      setTagsDraft(prev => [...prev, clean])
    }
    setNewTagInput('')
  }

  const handleRemoveTag = (tag: string) => {
    setTagsDraft(prev => prev.filter(t => t !== tag))
  }

  const handleSave = () => {
    if (!customer) return
    const payload: { tags?: string[]; notes?: string | null; do_not_contact?: boolean; do_not_contact_reason?: string | null } = {
      tags: tagsDraft,
      notes: notesDraft.trim() || null,
    }
    if (canManage) {
      payload.do_not_contact = dncDraft
      payload.do_not_contact_reason = dncDraft ? (dncReasonDraft.trim() || 'Opt-out via CRM Drawer') : null
    }
    onSaveProfile(customer.id, payload)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-[600px] overflow-y-auto p-6">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 flex-wrap">
            <span>Profil Customer 360°</span>
            {customer && (
              <>
                <Badge variant="outline" className={getLoyaltyBadgeClass(customer.loyalty_tier)}>
                  {customer.loyalty_tier}
                </Badge>
                <Badge variant="outline" className={getLifecycleBadgeClass(customer.lifecycle_status)}>
                  {customer.lifecycle_status}
                </Badge>
                {customer.is_vip_churn_risk && (
                  <Badge variant="outline" className="bg-red-500/15 text-red-400 border-red-500/40">
                    Churn Risk
                  </Badge>
                )}
                {customer.is_storefront_member ? (
                  <Badge variant="outline" className="bg-emerald-500/15 text-emerald-400 border-emerald-500/40">
                    Member Google
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30">
                    Belum Login Web
                  </Badge>
                )}
                {customer.storefront_account?.member_level_name && (
                  <Badge variant="outline" className="bg-amber-500/15 text-amber-400 border-amber-500/40">
                    {customer.storefront_account.member_level_name}
                    {customer.storefront_account.member_level_discount_percent
                      ? ` (-${customer.storefront_account.member_level_discount_percent}%)`
                      : ''}
                  </Badge>
                )}
              </>
            )}
          </SheetTitle>
          <SheetDescription className="sr-only">
            Detail riwayat belanja, langganan aktif, dan touchpoint follow-up customer.
          </SheetDescription>
        </SheetHeader>

        {isLoading && (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-sm">Memuat profil customer...</p>
          </div>
        )}

        {!isLoading && error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-400 flex items-start gap-2.5">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <span>{error.message}</span>
          </div>
        )}

        {!isLoading && !error && customer && data && (
          <div className="space-y-5 mt-5">
            {/* Identity Card */}
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold break-words">{customer.display_name}</h3>
                  <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(customer.wa_e164)
                        toast.success('Nomor WA disalin')
                      }}
                      className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer font-mono"
                    >
                      <Phone className="size-3" />
                      {customer.wa_e164}
                      <Copy className="size-2.5" />
                    </button>
                    {customer.email && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="size-3" />
                        {customer.email}
                      </span>
                    )}
                  </div>
                  {customer.shopee_usernames?.length > 0 && (
                    <p className="text-[11px] text-orange-400 mt-1">
                      Username Shopee: {customer.shopee_usernames.join(', ')}
                    </p>
                  )}
                </div>
                <Badge variant="outline">{getChannelLabel(customer.channel_profile)}</Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-border/60">
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Total Order</p>
                  <p className="text-base font-bold">{customer.total_orders}x</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Total Belanja (LTV)</p>
                  <p className="text-base font-bold text-emerald-400">{formatRupiah(customer.total_spent)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Ritme Order</p>
                  <p className="text-sm font-semibold">
                    {customer.avg_repeat_days ? `~${customer.avg_repeat_days} hari` : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Order Terakhir</p>
                  <p className="text-xs font-medium">{formatDateShort(customer.last_order_at)}</p>
                </div>
              </div>
            </div>

            {/* Storefront Google Member Card */}
            {customer.is_storefront_member && customer.storefront_account ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5" />
                      {customer.storefront_account.member_level_name || 'Member Google Storefront'}
                      {customer.storefront_account.member_level_discount_percent
                        ? ` (Diskon ${customer.storefront_account.member_level_discount_percent}%)`
                        : ''}
                    </p>
                    <p className="text-xs text-foreground font-medium mt-1">
                      {customer.storefront_account.email}
                      {customer.storefront_account.whatsapp_locked ? ' • WA Terkunci' : ''}
                    </p>
                    {customer.storefront_account.is_downgrade_warning && customer.storefront_account.days_until_downgrade !== null && (
                      <p className="text-[11px] text-amber-400 mt-1">
                        Level akan turun 1 tingkat dalam {customer.storefront_account.days_until_downgrade} hari jika belum ada order.
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground text-right shrink-0">
                    Login terakhir:<br />
                    {formatDateShort(customer.storefront_account.last_login_at)}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-emerald-500/20">
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-semibold flex items-center gap-1">
                      <Wallet className="size-3" /> Saldo Dompet
                    </p>
                    <p className="text-sm font-bold text-primary">
                      {formatRupiah(customer.storefront_account.wallet_balance)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-semibold flex items-center gap-1">
                      <Coins className="size-3 text-amber-400" /> Poin Aktif
                    </p>
                    <p className="text-sm font-bold text-amber-400">
                      {customer.storefront_account.points_balance.toLocaleString('id-ID')} Pts
                    </p>
                    {customer.storefront_account.expiring_points > 0 && customer.storefront_account.nearest_expires_at && (
                      <p className="text-[10px] text-amber-300">
                        {customer.storefront_account.expiring_points.toLocaleString('id-ID')} hangus {formatDateShort(customer.storefront_account.nearest_expires_at)}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-muted-foreground font-semibold">Ulasan</p>
                    <p className="text-sm font-bold">
                      {customer.storefront_account.reviews_count} ulasan
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border/70 bg-muted/15 px-4 py-3 flex items-start gap-2.5 text-xs text-muted-foreground">
                <Sparkles className="size-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Belum login Google di Storefront web. Saat follow up, ajak login Google 1 klik untuk sinkronisasi riwayat order &amp; klaim bonus <strong className="text-foreground">+500 Poin</strong> ulasan pertama.
                </span>
              </div>
            )}

            {/* Purchased Products */}
            {customer.purchased_products?.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Package className="size-3.5" />
                  Produk Pernah Dibeli
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {customer.purchased_products.map(p => (
                    <Badge key={p.id} variant="secondary" className="text-xs">
                      {p.name} ({p.orders}x)
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Follow Up WA Box */}
            {canFollowup && (
              <div className="rounded-xl border border-green-500/30 bg-green-500/5 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-green-400 flex items-center gap-1.5">
                    <MessageSquare className="size-3.5" />
                    Kirim Follow Up WhatsApp (Opsi A)
                  </p>
                  {customer.last_contacted_at && (
                    <span className="text-[11px] text-muted-foreground">
                      Terakhir FU: {formatDateShort(customer.last_contacted_at)} ({customer.total_touchpoints}x)
                    </span>
                  )}
                </div>

                {customer.do_not_contact ? (
                  <div className="text-xs text-red-400 flex items-center gap-1.5 py-1">
                    <Ban className="size-4" />
                    Customer masuk daftar Opt-Out (Jangan Hubungi). Nonaktifkan Opt-Out di bawah jika ingin follow up lagi.
                  </div>
                ) : (
                  <>
                    <Textarea
                      value={customWaMessage}
                      onChange={e => setCustomWaMessage(e.target.value)}
                      rows={3}
                      className="text-xs"
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        disabled={isLoggingFollowup}
                        className="bg-green-600 hover:bg-green-700 text-white gap-1.5 text-xs cursor-pointer"
                        onClick={() => onFollowUp(customer.id, customer.wa_e164, customWaMessage)}
                      >
                        {isLoggingFollowup ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Phone className="size-3.5" />
                        )}
                        Buka WA & Catat Touchpoint
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Active Subscriptions */}
            {data.active_subscriptions.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Clock className="size-3.5" />
                  Langganan Sedang Aktif ({data.active_subscriptions.length})
                </p>
                <div className="space-y-1.5">
                  {data.active_subscriptions.map(sub => (
                    <div key={sub.user_id} className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2 text-xs">
                      <div>
                        <p className="font-semibold">
                          {sub.product_name} {sub.variant_name} • {sub.profile_name || '-'}
                        </p>
                        <p className="text-muted-foreground">{sub.account_email}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-medium">Berakhir: {formatDateShort(sub.expired_at)}</p>
                        {sub.followup_sent_at && (
                          <span className="text-[10px] text-emerald-400">Sudah FU Expiry</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Notes, Tags & Opt-Out */}
            <div className="rounded-xl border border-border p-4 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Tag className="size-3.5" />
                Tags, Catatan & Opt-Out
              </p>

              <div className="flex flex-wrap gap-1.5">
                {tagsDraft.map(t => (
                  <Badge key={t} variant="secondary" className="gap-1 text-xs">
                    {t}
                    {canFollowup && (
                      <button type="button" onClick={() => handleRemoveTag(t)} className="cursor-pointer hover:text-red-400">
                        <X className="size-3" />
                      </button>
                    )}
                  </Badge>
                ))}
              </div>

              {canFollowup && (
                <div className="flex gap-2">
                  <Input
                    value={newTagInput}
                    onChange={e => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleAddTag()
                      }
                    }}
                    placeholder="Tambah tag (misal: reseller, prioritas)"
                    className="h-8 text-xs"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={handleAddTag} className="h-8 text-xs gap-1">
                    <Plus className="size-3" />
                    Tag
                  </Button>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">Catatan Admin / Muse</Label>
                <Textarea
                  value={notesDraft}
                  onChange={e => setNotesDraft(e.target.value)}
                  disabled={!canFollowup}
                  rows={2}
                  placeholder="Catatan preferensi atau kendala customer..."
                  className="text-xs"
                />
              </div>

              {canManage && (
                <div className="pt-2 border-t border-border/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-red-400">Opt-Out (Jangan Hubungi Lagi)</p>
                      <p className="text-[11px] text-muted-foreground">
                        Mencegah Admin & Muse mengirim promo ke nomor ini.
                      </p>
                    </div>
                    <Switch checked={dncDraft} onCheckedChange={setDncDraft} />
                  </div>
                  {dncDraft && (
                    <Input
                      value={dncReasonDraft}
                      onChange={e => setDncReasonDraft(e.target.value)}
                      placeholder="Alasan opt-out..."
                      className="h-8 text-xs"
                    />
                  )}
                </div>
              )}

              {(canFollowup || canManage) && (
                <div className="flex justify-end pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSavingProfile}
                    onClick={handleSave}
                    className="gap-1.5 text-xs cursor-pointer"
                  >
                    {isSavingProfile ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
                    Simpan Profil CRM
                  </Button>
                </div>
              )}
            </div>

            <Separator />

            {/* Touchpoints History */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Riwayat Follow-Up ({data.touchpoints.length})
              </p>
              {data.touchpoints.length === 0 ? (
                <p className="text-xs text-muted-foreground italic">Belum pernah di-follow up.</p>
              ) : (
                <div className="space-y-2">
                  {data.touchpoints.map(tp => (
                    <div key={tp.id} className="rounded-lg border border-border/70 p-3 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {tp.actor_name || tp.actor} • {tp.goal}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              tp.status === 'CONVERTED'
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                                : tp.status === 'REPLIED'
                                  ? 'bg-sky-500/15 text-sky-400 border-sky-500/40'
                                  : tp.status === 'OPTED_OUT'
                                    ? 'bg-red-500/15 text-red-400 border-red-500/40'
                                    : ''
                            }`}
                          >
                            {tp.status}
                          </Badge>
                          {tp.promo_code_used && (
                            <span className="font-mono text-[10px] text-amber-400">#{tp.promo_code_used}</span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground">{formatDateShort(tp.created_at)}</span>
                      </div>

                      {tp.campaign_name && (
                        <p className="text-[11px] text-muted-foreground">Campaign: {tp.campaign_name}</p>
                      )}
                      {tp.message_preview && (
                        <p className="text-muted-foreground line-clamp-2 whitespace-pre-wrap">{tp.message_preview}</p>
                      )}
                      {tp.status === 'CONVERTED' && (
                        <p className="text-emerald-400 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 className="size-3" />
                          Repeat Order {formatRupiah(tp.converted_revenue)} ({tp.converted_transaction_id})
                        </p>
                      )}

                      {canFollowup && tp.status === 'SENT' && (
                        <div className="flex gap-2 pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] px-2"
                            onClick={() => onUpdateTouchpointStatus(tp.id, 'REPLIED')}
                          >
                            Tandai Dibalas
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 text-[10px] px-2 text-red-400 border-red-500/30"
                            onClick={() => onUpdateTouchpointStatus(tp.id, 'OPTED_OUT')}
                          >
                            Customer Opt-Out
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Transactions */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Receipt className="size-3.5" />
                25 Transaksi Terakhir ({data.recent_transactions.length})
              </p>
              <div className="space-y-1.5">
                {data.recent_transactions.map(t => (
                  <div key={t.transaction_id} className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2 text-xs">
                    <div className="min-w-0 pr-2">
                      <p className="font-medium truncate">
                        {t.product_name ? `${t.product_name} ${t.variant_name || ''}` : 'Order'}
                        {' '}
                        <span className="text-muted-foreground">• {t.platform || '-'} {t.shop_name ? `(${t.shop_name})` : ''}</span>
                      </p>
                      <p className="text-[11px] text-muted-foreground font-mono truncate">
                        {t.voucher_id || t.transaction_id} • {formatDateShort(t.created_at)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold">{formatRupiah(t.total_price)}</p>
                      {t.payment_status && t.payment_status !== 'PAID' && (
                        <span className="text-[10px] text-amber-400">{t.payment_status}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
