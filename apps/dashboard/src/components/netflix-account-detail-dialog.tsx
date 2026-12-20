import type { NetflixLiveDetails, NetflixLiveProfile } from '@/dashboard/services/account.service'
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  Globe,
  Info,
  Loader2,
  Lock,
  MonitorPlay,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Unlock,
  Users,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { PermissionGate } from '@/dashboard/components/permission-gate'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'
import { Input } from '@/dashboard/components/ui/input'

interface NetflixAccountDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  email?: string
  dbSubsEnd?: string
  data: NetflixLiveDetails | null
  isLoading: boolean
  isSavingProfiles: boolean
  savingPinGuid?: string | null
  savingLanguageGuid?: string | null
  isRetryingPayment?: boolean
  onRefresh: () => void
  onSaveProfiles: (names: string[]) => Promise<boolean>
  onSaveProfilePin?: (profileGuid: string, pin: string) => Promise<boolean>
  onSaveProfileLanguage?: (payload: {
    profileGuid: string
    primaryLanguage: string
    secondaryLanguages: string[]
  }) => Promise<boolean>
  onRetryPayment?: () => Promise<boolean>
  onTransferProfile?: (profile: NetflixLiveProfile) => void
}

const NETFLIX_DISPLAY_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'id-ID', label: 'Bahasa Indonesia' },
  { code: 'en-ID', label: 'English' },
  { code: 'ms-ID', label: 'Melayu' },
  { code: 'ja-ID', label: '日本語 (Jepang)' },
  { code: 'ko-ID', label: '한국어 (Korea)' },
  { code: 'zh-ID', label: '中文 (Mandarin)' },
  { code: 'th-ID', label: 'ไทย (Thai)' },
  { code: 'vi-ID', label: 'Tiếng Việt' },
  { code: 'ar-ID', label: 'العربية (Arab)' },
  { code: 'hi-ID', label: 'हिन्दी (Hindi)' },
  { code: 'fil-ID', label: 'Filipino' },
  { code: 'es-ID', label: 'Español' },
  { code: 'pt-ID', label: 'Português' },
  { code: 'fr-ID', label: 'Français' },
  { code: 'de-ID', label: 'Deutsch' },
  { code: 'it-ID', label: 'Italiano' },
  { code: 'nl-ID', label: 'Nederlands' },
  { code: 'ru-ID', label: 'Русский' },
  { code: 'tr-ID', label: 'Türkçe' },
  { code: 'pl-ID', label: 'Polski' },
  { code: 'sv-ID', label: 'Svenska' },
  { code: 'nb-ID', label: 'Norsk bokmål' },
  { code: 'da-ID', label: 'Dansk' },
  { code: 'fi-ID', label: 'Suomi' },
  { code: 'cs-ID', label: 'Čeština' },
  { code: 'hu-ID', label: 'Magyar' },
  { code: 'ro-ID', label: 'Română' },
  { code: 'el-ID', label: 'Ελληνικά' },
  { code: 'he-ID', label: 'עברית' },
  { code: 'hr-ID', label: 'Hrvatski' },
  { code: 'uk-ID', label: 'Українська' },
]

const NETFLIX_SECONDARY_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'id', label: 'Indonesia' },
  { code: 'en', label: 'English' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'ms', label: 'Melayu' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh', label: '中文' },
  { code: 'yue', label: '粵語' },
  { code: 'th', label: 'ไทย' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'ar', label: 'العربية' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
]

function formatLangShort(lang?: string | null): string {
  if (!lang) return ''
  return lang.split('-')[0]?.toUpperCase() || lang.toUpperCase()
}

type FiveSlots = [string, string, string, string, string]

function buildSlotsFromProfiles(data: NetflixLiveDetails | null): FiveSlots {
  const list = data?.profiles || []
  return [
    list[0]?.name || '',
    list[1]?.name || '',
    list[2]?.name || '',
    list[3]?.name || '',
    list[4]?.name || '',
  ]
}

export function NetflixAccountDetailDialog({
  open,
  onOpenChange,
  email,
  dbSubsEnd,
  data,
  isLoading,
  isSavingProfiles,
  savingPinGuid = null,
  savingLanguageGuid = null,
  isRetryingPayment = false,
  onRefresh,
  onSaveProfiles,
  onSaveProfilePin,
  onSaveProfileLanguage,
  onRetryPayment,
  onTransferProfile,
}: NetflixAccountDetailDialogProps) {
  const [isEditingProfiles, setIsEditingProfiles] = useState(false)
  const [draftNames, setDraftNames] = useState<FiveSlots>(['', '', '', '', ''])
  const [editingPinGuid, setEditingPinGuid] = useState<string | null>(null)
  const [draftPin, setDraftPin] = useState('')
  const [editingLangGuid, setEditingLangGuid] = useState<string | null>(null)
  const [draftPrimaryLang, setDraftPrimaryLang] = useState('id-ID')
  const [draftSecondaryLangs, setDraftSecondaryLangs] = useState<string[]>(['id', 'en'])

  const isSavingAnyPin = Boolean(savingPinGuid)
  const isSavingAnyLanguage = Boolean(savingLanguageGuid)

  const initialSlots = useMemo(() => buildSlotsFromProfiles(data), [data])

  // Reset edit mode ketika modal ditutup atau pindah akun
  useEffect(() => {
    if (!open) {
      setIsEditingProfiles(false)
      setEditingPinGuid(null)
      setDraftPin('')
      setEditingLangGuid(null)
    }
  }, [open, email])

  const handleEnterEdit = () => {
    setEditingPinGuid(null)
    setDraftPin('')
    setEditingLangGuid(null)
    setDraftNames(buildSlotsFromProfiles(data))
    setIsEditingProfiles(true)
  }

  const handleTogglePinEditor = (guid: string) => {
    if (isSavingAnyPin) return
    setEditingLangGuid(null)
    if (editingPinGuid === guid) {
      setEditingPinGuid(null)
      setDraftPin('')
      return
    }
    setEditingPinGuid(guid)
    setDraftPin('')
  }

  const handleToggleLangEditor = (prof: NetflixLiveProfile) => {
    if (isSavingAnyLanguage) return
    setEditingPinGuid(null)
    setDraftPin('')
    if (editingLangGuid === prof.guid) {
      setEditingLangGuid(null)
      return
    }
    const primary = prof.primaryLanguage || 'id-ID'
    const secondary = Array.isArray(prof.secondaryLanguages) && prof.secondaryLanguages.length > 0
      ? prof.secondaryLanguages
      : primary.startsWith('en')
        ? ['en']
        : ['id', 'en']
    setDraftPrimaryLang(primary)
    setDraftSecondaryLangs(secondary)
    setEditingLangGuid(prof.guid)
  }

  const handleSubmitLanguage = async (guid: string) => {
    if (!onSaveProfileLanguage || isSavingAnyLanguage) return
    const ok = await onSaveProfileLanguage({
      profileGuid: guid,
      primaryLanguage: draftPrimaryLang,
      secondaryLanguages: draftSecondaryLangs,
    })
    if (ok) {
      setEditingLangGuid(null)
    }
  }

  const handleSubmitPin = async (guid: string, currentlyLocked: boolean) => {
    if (!onSaveProfilePin || isSavingAnyPin) return
    const clean = draftPin.replace(/\D/g, '').slice(0, 4)
    if (clean.length > 0 && clean.length < 4) return
    if (clean.length === 0 && !currentlyLocked) return
    const ok = await onSaveProfilePin(guid, clean)
    if (ok) {
      setEditingPinGuid(null)
      setDraftPin('')
    }
  }

  const handleSlotChange = (index: number, value: string) => {
    setDraftNames((prev) => {
      const next = [...prev] as FiveSlots
      next[index] = value
      return next
    })
  }

  const slotStatuses = useMemo(() => {
    return draftNames.map((raw, idx) => {
      const curr = raw.trim()
      const orig = (initialSlots[idx] || '').trim()
      if (orig && !curr && idx > 0) return 'delete' as const
      if (!orig && curr && idx > 0) return 'add' as const
      if (orig && curr && orig !== curr) return 'rename' as const
      return 'same' as const
    })
  }, [draftNames, initialSlots])

  const hasChanges = slotStatuses.some(s => s !== 'same')
  const deleteCount = slotStatuses.filter(s => s === 'delete').length
  const ownerEmpty = draftNames[0].trim().length === 0

  const handleApply = async () => {
    if (ownerEmpty || !hasChanges || isSavingProfiles) return
    const ok = await onSaveProfiles(draftNames.map(n => n.trim()))
    if (ok) {
      setIsEditingProfiles(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="text-base">Detail Akun Netflix (Live)</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {email || data?.email}
              </DialogDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={isLoading || isSavingProfiles || isSavingAnyPin || isSavingAnyLanguage}
              onClick={() => {
                setIsEditingProfiles(false)
                setEditingPinGuid(null)
                setDraftPin('')
                setEditingLangGuid(null)
                onRefresh()
              }}
              className="cursor-pointer"
            >
              <RefreshCw className={`size-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </DialogHeader>

        {isLoading
          ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3 text-muted-foreground">
                <Loader2 className="size-6 animate-spin" />
                <p className="text-sm">Menghubungi Netflix via HTTP cookie...</p>
              </div>
            )
          : !data
              ? null
              : data.status !== 'OK'
                ? (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-destructive font-semibold text-sm">
                        {data.status === 'SESSION_EXPIRED' || data.status === 'NO_SESSION'
                          ? <ShieldAlert className="size-4" />
                          : <AlertTriangle className="size-4" />}
                        <span>
                          {data.status === 'NO_SESSION' && 'Cookie Belum Tersedia'}
                          {data.status === 'SESSION_EXPIRED' && 'Cookie Sesi Kedaluwarsa'}
                          {data.status === 'RATE_LIMITED' && 'Rate Limit Netflix'}
                          {data.status === 'ERROR' && 'Gagal Membaca Detail Akun'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {data.message || 'Terjadi kesalahan saat mengambil data dari Netflix.'}
                      </p>
                    </div>
                  )
                : (
                    <div className="space-y-4">
                      {/* Status Banner */}
                      <div className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="size-4 text-emerald-500" />
                          <span className="font-medium">
                            {data.isMembershipActive ? 'Keanggotaan Aktif' : 'Status Tidak Aktif / Berakhir'}
                          </span>
                        </div>
                        <Badge variant="secondary" className="text-[10px]">
                          {data.source === 'cache' ? 'Cache (< 3 mnt)' : 'Live HTTP'}
                        </Badge>
                      </div>

                      {/* Tombol Coba Lagi Pembayaran (hanya muncul jika akun sedang gagal bayar di Netflix) */}
                      {data.paymentRetry?.available && (
                        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5">
                          <div className="space-y-1">
                            <div className="flex items-start gap-2 text-xs font-semibold text-amber-400">
                              <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                              <span>{data.paymentRetry.title || 'Pembayaran terakhir tidak berhasil'}</span>
                            </div>
                            {data.paymentRetry.description && (
                              <p className="text-[11px] text-muted-foreground leading-relaxed pl-6">
                                {data.paymentRetry.description}
                              </p>
                            )}
                          </div>
                          {onRetryPayment && (
                            <PermissionGate permission="account.edit">
                              <Button
                                type="button"
                                size="sm"
                                disabled={isRetryingPayment || isLoading || isSavingProfiles || isSavingAnyPin}
                                onClick={() => onRetryPayment()}
                                className="w-full h-8 text-xs cursor-pointer"
                              >
                                {isRetryingPayment
                                  ? (
                                      <>
                                        <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                                        Memproses Pembayaran...
                                      </>
                                    )
                                  : (
                                      <>
                                        <RefreshCw className="size-3.5 mr-1.5" />
                                        {data.paymentRetry.buttonLabel || 'Coba Lagi Pembayaran'}
                                      </>
                                    )}
                              </Button>
                            </PermissionGate>
                          )}
                        </div>
                      )}

                      {data.message && (
                        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
                          {data.message}
                        </div>
                      )}

                      {/* Grid Detail Paket & Billing */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-md border p-3 space-y-1">
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <CreditCard className="size-3.5" />
                            Paket & Harga
                          </div>
                          <p className="font-semibold text-sm">
                            {data.planName || '-'}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {data.planPrice || '-'}
                            {data.planId ? ` (ID: ${data.planId})` : ''}
                          </p>
                        </div>

                        <div className="rounded-md border p-3 space-y-1">
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <MonitorPlay className="size-3.5" />
                            Kualitas Video
                          </div>
                          <p className="font-semibold text-sm">{data.videoQuality || '-'}</p>
                          <p className="text-xs text-muted-foreground">Real-time dari /settings</p>
                        </div>

                        {data.pendingPlanChange && (
                          <div className="rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-2.5 flex items-start gap-2 text-xs text-sky-400 col-span-2">
                            <Info className="size-4 shrink-0 mt-0.5" />
                            <p className="leading-relaxed">
                              Paketmu akan berubah menjadi
                              {' '}
                              <span className="font-semibold">{data.pendingPlanChange.planName}</span>
                              {data.pendingPlanChange.effectiveDate ? ` pada ${data.pendingPlanChange.effectiveDate}` : ''}
                              .
                              {data.pendingPlanChange.planPrice ? ` (${data.pendingPlanChange.planPrice})` : ''}
                            </p>
                          </div>
                        )}

                        <div className="rounded-md border p-3 space-y-1 col-span-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <Calendar className="size-3.5" />
                              Tanggal Tagihan Berikutnya (Netflix)
                            </div>
                            {dbSubsEnd && (
                              <span className="text-[11px] text-muted-foreground">
                                DB Subs End:
                                {' '}
                                <strong className="text-foreground">{dbSubsEnd}</strong>
                              </span>
                            )}
                          </div>
                          <p className="font-bold text-base">
                            {data.nextBillingDate || 'Tidak ada tagihan terjadwal'}
                          </p>
                        </div>
                      </div>

                      {/* Bagian Profil Aktif / Mode Edit Profil */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            <Users className="size-3.5" />
                            {isEditingProfiles
                              ? 'Edit Profil Netflix (5 Slot)'
                              : `Profil Aktif di Netflix (${data.profiles?.length || 0})`}
                          </div>

                          <PermissionGate permission="account.edit">
                            {!isEditingProfiles
                              ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={handleEnterEdit}
                                    className="h-7 px-2.5 text-xs cursor-pointer"
                                  >
                                    <Pencil className="size-3 mr-1" />
                                    Edit Profil
                                  </Button>
                                )
                              : (
                                  <div className="flex items-center gap-1.5">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={isSavingProfiles}
                                      onClick={() => setDraftNames(['A', 'B', 'C', 'D', 'E'])}
                                      className="h-7 px-2 text-xs cursor-pointer"
                                    >
                                      <RotateCcw className="size-3 mr-1" />
                                      Reset A–E
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={isSavingProfiles}
                                      onClick={() => setIsEditingProfiles(false)}
                                      className="h-7 px-2 text-xs cursor-pointer"
                                    >
                                      <X className="size-3 mr-1" />
                                      Batal
                                    </Button>
                                  </div>
                                )}
                          </PermissionGate>
                        </div>

                        {!isEditingProfiles
                          ? (
                              data.profiles && data.profiles.length > 0
                                ? (
                                    <div className="rounded-md border divide-y">
                                      {data.profiles.map((prof, idx) => {
                                        const isOwnerProfile = Boolean(prof.isOwner || idx === 0)
                                        const canTransferThisProfile = Boolean(onTransferProfile)
                                        const isEditingThisPin = editingPinGuid === prof.guid
                                        const isSavingThisPin = savingPinGuid === prof.guid
                                        const isEditingThisLang = editingLangGuid === prof.guid
                                        const isSavingThisLang = savingLanguageGuid === prof.guid
                                        const shortLang = formatLangShort(prof.primaryLanguage)
                                        const isDeletingPin = draftPin.length === 0 && prof.isPinLocked
                                        const canSubmitPin =
                                          !isSavingAnyPin &&
                                          (draftPin.length === 4 || isDeletingPin)

                                        const staticPinBadge = prof.isPinLocked
                                          ? (
                                              <Badge variant="secondary" className="text-[10px] gap-1">
                                                <Lock className="size-3" />
                                                <span>PIN Aktif</span>
                                                {prof.pin && (
                                                  <span className="font-mono font-semibold text-foreground">
                                                    {prof.pin}
                                                  </span>
                                                )}
                                              </Badge>
                                            )
                                          : (
                                              <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                                                <Unlock className="size-3" />
                                                Tanpa PIN
                                              </span>
                                            )

                                        return (
                                          <div key={prof.guid} className="px-3 py-2 text-xs space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                              <div className="flex items-center gap-2">
                                                <span className="font-medium">{prof.name}</span>
                                                {prof.isOwner && (
                                                  <Badge variant="outline" className="text-[10px] py-0">
                                                    Owner
                                                  </Badge>
                                                )}
                                              </div>
                                              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                                {onSaveProfileLanguage && (
                                                  <PermissionGate permission="account.edit">
                                                    <button
                                                      type="button"
                                                      disabled={isSavingAnyPin || isSavingProfiles || isSavingAnyLanguage}
                                                      onClick={() => handleToggleLangEditor(prof)}
                                                      title={`Ganti bahasa profil ${prof.name}${prof.primaryLanguage ? ` (Saat ini: ${prof.primaryLanguage})` : ''}`}
                                                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
                                                        isEditingThisLang
                                                          ? 'border-primary ring-1 ring-primary text-primary bg-primary/10'
                                                          : 'border-border/70 bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                                      }`}
                                                    >
                                                      {isSavingThisLang
                                                        ? <Loader2 className="size-3 animate-spin" />
                                                        : <Globe className="size-3" />}
                                                      <span>{shortLang || 'Bahasa'}</span>
                                                    </button>
                                                  </PermissionGate>
                                                )}
                                                {canTransferThisProfile && (
                                                  <PermissionGate permission="account.edit">
                                                    <button
                                                      type="button"
                                                      disabled={isSavingAnyPin || isSavingProfiles}
                                                      onClick={() => onTransferProfile!(prof)}
                                                      title={
                                                        isOwnerProfile
                                                          ? `Salin profil utama ${prof.name} ke akun Netflix lain (profil di akun ini tetap ada)`
                                                          : `Transfer profil ${prof.name} ke akun Netflix lain`
                                                      }
                                                      className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/60 px-2 py-1 text-[11px] text-muted-foreground hover:bg-primary/10 hover:text-primary hover:border-primary/40 transition-colors cursor-pointer"
                                                    >
                                                      <ArrowRightLeft className="size-3" />
                                                      <span>{isOwnerProfile ? 'Salin' : 'Transfer'}</span>
                                                    </button>
                                                  </PermissionGate>
                                                )}
                                                {onSaveProfilePin
                                                  ? (
                                                      <PermissionGate
                                                        permission="account.edit"
                                                        fallback={staticPinBadge}
                                                      >
                                                        <button
                                                          type="button"
                                                          disabled={isSavingAnyPin}
                                                          onClick={() => handleTogglePinEditor(prof.guid)}
                                                          title="Klik untuk pasang, ganti, atau hapus PIN profil"
                                                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
                                                            prof.isPinLocked
                                                              ? 'border-border bg-secondary text-secondary-foreground hover:bg-secondary/80 font-medium'
                                                              : 'border-border/70 bg-background/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                                                          } ${isEditingThisPin ? 'ring-1 ring-primary border-primary' : ''}`}
                                                        >
                                                          {isSavingThisPin
                                                            ? <Loader2 className="size-3 animate-spin" />
                                                            : prof.isPinLocked
                                                              ? <Lock className="size-3" />
                                                              : <Unlock className="size-3" />}
                                                          <span>{prof.isPinLocked ? 'PIN Aktif' : 'Tanpa PIN'}</span>
                                                          {prof.isPinLocked && prof.pin && (
                                                            <span className="font-mono font-semibold tracking-wider text-foreground">
                                                              {prof.pin}
                                                            </span>
                                                          )}
                                                          <Pencil className="size-2.5 opacity-60" />
                                                        </button>
                                                      </PermissionGate>
                                                    )
                                                  : staticPinBadge}
                                              </div>
                                            </div>

                                            {isEditingThisPin && (
                                              <div className="rounded-md bg-muted/40 border p-2.5 space-y-2">
                                                <div className="flex items-center gap-2">
                                                  <Input
                                                    type="text"
                                                    inputMode="numeric"
                                                    autoFocus
                                                    disabled={isSavingAnyPin}
                                                    value={draftPin}
                                                    onChange={e => setDraftPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                                    onKeyDown={(e) => {
                                                      if (e.key === 'Enter' && canSubmitPin) {
                                                        e.preventDefault()
                                                        handleSubmitPin(prof.guid, prof.isPinLocked)
                                                      }
                                                      else if (e.key === 'Escape' && !isSavingAnyPin) {
                                                        setEditingPinGuid(null)
                                                        setDraftPin('')
                                                      }
                                                    }}
                                                    placeholder={
                                                      prof.isPinLocked
                                                        ? (prof.pin ? `PIN saat ini ${prof.pin} (kosong = hapus)` : '4 digit baru (kosong = hapus PIN)')
                                                        : 'Masukkan 4 digit PIN'
                                                    }
                                                    className="h-8 text-xs font-mono tracking-widest"
                                                  />
                                                  <Button
                                                    type="button"
                                                    size="sm"
                                                    variant={isDeletingPin ? 'destructive' : 'default'}
                                                    disabled={!canSubmitPin}
                                                    onClick={() => handleSubmitPin(prof.guid, prof.isPinLocked)}
                                                    className="h-8 px-2.5 text-xs shrink-0 cursor-pointer"
                                                  >
                                                    {isSavingThisPin
                                                      ? (
                                                          <>
                                                            <Loader2 className="size-3 mr-1 animate-spin" />
                                                            Proses...
                                                          </>
                                                        )
                                                      : isDeletingPin
                                                        ? 'Hapus PIN'
                                                        : prof.isPinLocked
                                                          ? 'Ganti PIN'
                                                          : 'Pasang PIN'}
                                                  </Button>
                                                  <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={isSavingAnyPin}
                                                    onClick={() => {
                                                      setEditingPinGuid(null)
                                                      setDraftPin('')
                                                    }}
                                                    className="h-8 px-2 text-xs shrink-0 cursor-pointer"
                                                  >
                                                    Batal
                                                  </Button>
                                                </div>
                                                <p className="text-[11px] text-muted-foreground">
                                                  {isSavingThisPin
                                                    ? 'Memverifikasi MFA Netflix & menyimpan PIN (bisa butuh 10–25 dtk jika perlu OTP email GAS)...'
                                                    : draftPin.length > 0 && draftPin.length < 4
                                                      ? 'PIN harus tepat 4 digit angka.'
                                                      : prof.isPinLocked
                                                        ? 'Isi 4 digit untuk ganti PIN, atau biarkan kosong lalu klik Hapus PIN.'
                                                        : 'Isi 4 digit angka untuk mengunci profil ini dengan PIN.'}
                                                </p>
                                              </div>
                                            )}

                                            {isEditingThisLang && (
                                              <div className="rounded-md bg-muted/40 border p-2.5 space-y-2.5">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                  <span className="text-[11px] font-medium text-foreground">
                                                    Bahasa Profil ({prof.name})
                                                  </span>
                                                  <div className="flex items-center gap-1.5">
                                                    <Button
                                                      type="button"
                                                      size="sm"
                                                      variant={draftPrimaryLang === 'id-ID' ? 'default' : 'outline'}
                                                      disabled={isSavingAnyLanguage}
                                                      onClick={() => {
                                                        setDraftPrimaryLang('id-ID')
                                                        setDraftSecondaryLangs(['id', 'en'])
                                                      }}
                                                      className="h-6 px-2 text-[10px] cursor-pointer"
                                                    >
                                                      Indonesia (id-ID)
                                                    </Button>
                                                    <Button
                                                      type="button"
                                                      size="sm"
                                                      variant={draftPrimaryLang === 'en-ID' ? 'default' : 'outline'}
                                                      disabled={isSavingAnyLanguage}
                                                      onClick={() => {
                                                        setDraftPrimaryLang('en-ID')
                                                        setDraftSecondaryLangs(['en'])
                                                      }}
                                                      className="h-6 px-2 text-[10px] cursor-pointer"
                                                    >
                                                      English (en-ID)
                                                    </Button>
                                                  </div>
                                                </div>

                                                <div className="flex items-center gap-2">
                                                  <select
                                                    value={draftPrimaryLang}
                                                    disabled={isSavingAnyLanguage}
                                                    onChange={e => setDraftPrimaryLang(e.target.value)}
                                                    className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                  >
                                                    {NETFLIX_DISPLAY_LANGUAGES.map(opt => (
                                                      <option key={opt.code} value={opt.code}>
                                                        {opt.label} ({opt.code})
                                                      </option>
                                                    ))}
                                                  </select>
                                                  <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={isSavingAnyLanguage}
                                                    onClick={() => handleSubmitLanguage(prof.guid)}
                                                    className="h-8 px-3 text-xs shrink-0 cursor-pointer"
                                                  >
                                                    {isSavingThisLang
                                                      ? (
                                                          <>
                                                            <Loader2 className="size-3 mr-1 animate-spin" />
                                                            Simpan...
                                                          </>
                                                        )
                                                      : 'Simpan Bahasa'}
                                                  </Button>
                                                  <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={isSavingAnyLanguage}
                                                    onClick={() => setEditingLangGuid(null)}
                                                    className="h-8 px-2 text-xs shrink-0 cursor-pointer"
                                                  >
                                                    Batal
                                                  </Button>
                                                </div>

                                                <div className="space-y-1">
                                                  <p className="text-[10px] text-muted-foreground">
                                                    Bahasa Audio &amp; Subtitle Tambahan (opsional):
                                                  </p>
                                                  <div className="flex flex-wrap gap-1">
                                                    {NETFLIX_SECONDARY_LANGUAGES.map((sec) => {
                                                      const active = draftSecondaryLangs.includes(sec.code)
                                                      return (
                                                        <button
                                                          key={sec.code}
                                                          type="button"
                                                          disabled={isSavingAnyLanguage}
                                                          onClick={() => {
                                                            setDraftSecondaryLangs(prev =>
                                                              prev.includes(sec.code)
                                                                ? prev.filter(c => c !== sec.code)
                                                                : [...prev, sec.code],
                                                            )
                                                          }}
                                                          className={`px-2 py-0.5 rounded border text-[10px] transition-colors cursor-pointer ${
                                                            active
                                                              ? 'border-primary bg-primary/15 text-primary font-medium'
                                                              : 'border-border/60 bg-background/50 text-muted-foreground hover:text-foreground'
                                                          }`}
                                                        >
                                                          {sec.label}
                                                        </button>
                                                      )
                                                    })}
                                                  </div>
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        )
                                      })}
                                    </div>
                                  )
                                : (
                                    <p className="text-xs text-muted-foreground border rounded-md p-3">
                                      Daftar profil tidak tersedia.
                                    </p>
                                  )
                            )
                          : (
                              <div className="rounded-md border p-3 space-y-3 bg-muted/20">
                                <div className="space-y-2">
                                  {draftNames.map((val, idx) => {
                                    const status = slotStatuses[idx]
                                    const isOwner = idx === 0
                                    return (
                                      <div key={idx} className="flex items-center gap-2">
                                        <span className="w-24 shrink-0 text-xs text-muted-foreground">
                                          {isOwner ? 'Slot 1 (Owner)' : `Slot ${idx + 1}`}
                                        </span>
                                        <Input
                                          value={val}
                                          disabled={isSavingProfiles}
                                          onChange={e => handleSlotChange(idx, e.target.value)}
                                          placeholder={
                                            isOwner
                                              ? 'Wajib diisi (Owner)'
                                              : 'Kosongkan untuk hapus profil'
                                          }
                                          className={`h-8 text-xs ${
                                            isOwner && ownerEmpty
                                              ? 'border-destructive'
                                              : status === 'delete'
                                                ? 'border-destructive/60'
                                                : ''
                                          }`}
                                        />
                                        <div className="w-24 shrink-0 flex justify-end">
                                          {isOwner && ownerEmpty && (
                                            <Badge variant="destructive" className="text-[10px] py-0">
                                              Wajib diisi
                                            </Badge>
                                          )}
                                          {status === 'rename' && (
                                            <Badge variant="secondary" className="text-[10px] py-0 text-sky-400">
                                              Rename
                                            </Badge>
                                          )}
                                          {status === 'delete' && (
                                            <Badge variant="destructive" className="text-[10px] py-0">
                                              Akan dihapus
                                            </Badge>
                                          )}
                                          {status === 'add' && (
                                            <Badge variant="secondary" className="text-[10px] py-0 text-emerald-400">
                                              Tambah baru
                                            </Badge>
                                          )}
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>

                                <div className="rounded-md bg-muted/60 px-2.5 py-2 text-[11px] text-muted-foreground space-y-1">
                                  <p>
                                    • Mengosongkan kolom Slot 2–5 akan
                                    {' '}
                                    <strong className="text-foreground">menghapus</strong>
                                    {' '}
                                    profil tersebut di Netflix.
                                  </p>
                                  <p>
                                    • Mengisi slot yang sebelumnya kosong akan
                                    {' '}
                                    <strong className="text-foreground">menambah</strong>
                                    {' '}
                                    profil baru otomatis.
                                  </p>
                                </div>

                                <div className="flex items-center justify-end gap-2 pt-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={isSavingProfiles}
                                    onClick={() => setIsEditingProfiles(false)}
                                    className="cursor-pointer"
                                  >
                                    Batal
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={deleteCount > 0 ? 'destructive' : 'default'}
                                    disabled={isSavingProfiles || ownerEmpty || !hasChanges}
                                    onClick={handleApply}
                                    className="cursor-pointer"
                                  >
                                    {isSavingProfiles
                                      ? (
                                          <>
                                            <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                                            Menerapkan...
                                          </>
                                        )
                                      : (
                                          <>
                                            <Check className="size-3.5 mr-1.5" />
                                            {deleteCount > 0
                                              ? `Terapkan & Hapus ${deleteCount} Profil`
                                              : 'Terapkan'}
                                          </>
                                        )}
                                  </Button>
                                </div>
                              </div>
                            )}
                      </div>

                      <p className="text-[11px] text-muted-foreground text-right">
                        Dicek:
                        {' '}
                        {new Date(data.fetchedAt).toLocaleString('id-ID')}
                      </p>
                    </div>
                  )}
      </DialogContent>
    </Dialog>
  )
}
