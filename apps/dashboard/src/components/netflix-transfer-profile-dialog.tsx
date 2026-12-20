import type {
  NetflixLiveDetails,
  NetflixLiveProfile,
  NetflixTransferProfileResponse,
  NetflixTransferTarget,
} from '@/dashboard/services/account.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Crown,
  Loader2,
  Lock,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useDebouncedCallback } from 'use-debounce'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'
import { Input } from '@/dashboard/components/ui/input'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { AccountServiceGenerator } from '@/dashboard/services/account.service'

interface NetflixTransferProfileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sourceAccountId: string | null
  sourceEmail?: string
  profile: NetflixLiveProfile | null
  onTransferSuccess: (res: NetflixTransferProfileResponse) => void
  onSourcePinRemoved?: (profileGuid: string) => void
}

function formatExpiryShort(date?: string | null): string {
  if (!date) return '-'
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function NetflixTransferProfileDialog({
  open,
  onOpenChange,
  sourceAccountId,
  sourceEmail,
  profile,
  onTransferSuccess,
  onSourcePinRemoved,
}: NetflixTransferProfileDialogProps) {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const accountService = AccountServiceGenerator(API_URL, auth.tenant!.accessToken, auth.tenant!.id)

  const [searchInput, setSearchInput] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedTarget, setSelectedTarget] = useState<NetflixTransferTarget | null>(null)
  const [targetLiveDetails, setTargetLiveDetails] = useState<NetflixLiveDetails | null>(null)
  const [selectedDeleteGuid, setSelectedDeleteGuid] = useState<string | null>(null)
  const [skipPrecheckConfirmed, setSkipPrecheckConfirmed] = useState(false)
  const [onHoldTargets, setOnHoldTargets] = useState<Record<string, boolean>>({})
  const [sourcePinRemoved, setSourcePinRemoved] = useState(false)
  const [removeSourcePinFirst, setRemoveSourcePinFirst] = useState(true)

  const debouncedSetSearch = useDebouncedCallback((val: string) => {
    setSearchTerm(val)
  }, 250)

  useEffect(() => {
    if (!open) {
      setSearchInput('')
      setSearchTerm('')
      setSelectedTarget(null)
      setTargetLiveDetails(null)
      setSelectedDeleteGuid(null)
      setSkipPrecheckConfirmed(false)
      setOnHoldTargets({})
      setSourcePinRemoved(false)
      setRemoveSourcePinFirst(true)
    } else {
      setSourcePinRemoved(false)
      setRemoveSourcePinFirst(true)
    }
  }, [open, sourceAccountId, profile?.guid])

  const {
    data: targets = [],
    isLoading: isLoadingTargets,
    error: targetsError,
  } = useQuery({
    queryKey: ['netflixTransferTargets', sourceAccountId, searchTerm],
    queryFn: () => accountService.getNetflixTransferTargets(sourceAccountId!, searchTerm),
    enabled: open && Boolean(sourceAccountId),
  })

  const checkTargetDetailsMutation = useMutation({
    mutationFn: (targetId: string) => accountService.getNetflixLiveDetails(targetId, true),
    onSuccess: (data, targetId) => {
      setTargetLiveDetails(data)
      if (
        data.status === 'OK' &&
        (data.isMembershipActive === false || Boolean(data.paymentRetry?.available))
      ) {
        setOnHoldTargets((prev) => ({ ...prev, [targetId]: true }))
        queryClient.invalidateQueries({ queryKey: ['netflixTransferTargets', sourceAccountId] })
        toast.error(
          `Akun ${data.email} berstatus ON HOLD / Ditangguhkan dan tidak bisa menerima profil baru. Silakan cari email lain.`,
        )
      }
    },
    onError: (err: Error) => {
      setTargetLiveDetails({
        status: 'ERROR',
        message: err.message,
        email: selectedTarget?.email || '',
        fetchedAt: new Date().toISOString(),
      })
    },
  })

  const deleteTargetProfileMutation = useMutation({
    mutationFn: async (profileGuid: string) => {
      if (!selectedTarget) {
        throw new Error('Akun tujuan belum dipilih')
      }
      return accountService.deleteNetflixSingleProfile(selectedTarget.id, profileGuid)
    },
    onSuccess: (res) => {
      if (res.status !== 'OK') {
        toast.error(res.message)
        return
      }
      toast.success(res.message)
      setSelectedDeleteGuid(null)
      if (res.profiles) {
        setTargetLiveDetails((prev) => ({
          status: 'OK',
          email: selectedTarget?.email || prev?.email || '',
          profiles: res.profiles,
          fetchedAt: res.appliedAt,
        }))
      } else if (selectedTarget) {
        checkTargetDetailsMutation.mutate(selectedTarget.id)
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Gagal menghapus profil di akun tujuan')
    },
  })

  const isSourcePinLocked = Boolean(profile?.isPinLocked) && !sourcePinRemoved

  const removeSourcePinMutation = useMutation({
    mutationFn: async () => {
      if (!sourceAccountId || !profile) {
        throw new Error('Data profil sumber belum lengkap')
      }
      return accountService.updateNetflixProfilePin(sourceAccountId, profile.guid, '')
    },
    onSuccess: (res) => {
      if (res.status !== 'OK') {
        toast.error(res.message || 'Gagal menghapus PIN profil')
        return
      }
      setSourcePinRemoved(true)
      onSourcePinRemoved?.(profile!.guid)
      toast.success(res.message || 'PIN profil berhasil dihapus. Sekarang siap ditransfer!')
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Gagal menghapus PIN profil sumber')
    },
  })

  const transferMutation = useMutation({
    mutationFn: async () => {
      if (!sourceAccountId || !profile || !selectedTarget) {
        throw new Error('Data transfer belum lengkap')
      }
      return accountService.transferNetflixProfile(sourceAccountId, {
        profileGuid: profile.guid,
        profileName: profile.name,
        targetAccountId: selectedTarget.id,
        skipTargetSlotPrecheck: skipPrecheckConfirmed || undefined,
        removeSourcePinFirst: isSourcePinLocked && removeSourcePinFirst ? true : undefined,
      })
    },
    onSuccess: (res) => {
      if (res.status === 'TARGET_ON_HOLD') {
        if (selectedTarget) {
          setOnHoldTargets((prev) => ({ ...prev, [selectedTarget.id]: true }))
          queryClient.invalidateQueries({ queryKey: ['netflixTransferTargets', sourceAccountId] })
        }
        setTargetLiveDetails((prev) => (prev ? { ...prev, isMembershipActive: false } : prev))
        toast.error(res.message)
        return
      }
      if (res.status === 'TARGET_FULL' && res.targetProfiles) {
        toast.warning(res.message)
        setTargetLiveDetails((prev) => ({
          status: 'OK',
          email: selectedTarget?.email || prev?.email || '',
          profiles: res.targetProfiles,
          fetchedAt: res.appliedAt,
        }))
        return
      }
      if (res.status !== 'OK') {
        toast.error(res.message)
        return
      }
      if (res.sourceSessionExpired) {
        toast.warning(res.message)
      } else {
        toast.success(res.message)
      }
      onTransferSuccess(res)
      onOpenChange(false)
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Gagal memproses transfer profil')
    },
  })

  const handleSelectTarget = (target: NetflixTransferTarget) => {
    if (target.isOnHold || onHoldTargets[target.id]) {
      toast.error(
        `Akun ${target.email} berstatus ON HOLD / Ditangguhkan dan tidak dapat dipilih. Silakan cari email lain.`,
      )
      return
    }
    setSelectedTarget(target)
    setTargetLiveDetails(null)
    setSelectedDeleteGuid(null)
    setSkipPrecheckConfirmed(false)
    checkTargetDetailsMutation.mutate(target.id)
  }

  const targetProfiles = targetLiveDetails?.status === 'OK' ? (targetLiveDetails.profiles || []) : []
  const isTargetCheckedOk = targetLiveDetails?.status === 'OK'
  const isTargetOnHold =
    Boolean(selectedTarget && (selectedTarget.isOnHold || onHoldTargets[selectedTarget.id])) ||
    (isTargetCheckedOk &&
      (targetLiveDetails?.isMembershipActive === false || Boolean(targetLiveDetails?.paymentRetry?.available)))
  const isTargetFull = isTargetCheckedOk && !isTargetOnHold && targetProfiles.length >= 5
  const isTargetCheckFailed =
    Boolean(selectedTarget) &&
    !checkTargetDetailsMutation.isPending &&
    targetLiveDetails !== null &&
    targetLiveDetails.status !== 'OK'

  const canSubmit =
    Boolean(selectedTarget) &&
    !checkTargetDetailsMutation.isPending &&
    !deleteTargetProfileMutation.isPending &&
    !removeSourcePinMutation.isPending &&
    !transferMutation.isPending &&
    !isTargetOnHold &&
    (!isSourcePinLocked || removeSourcePinFirst) &&
    (
      (isTargetCheckedOk && !isTargetFull) ||
      (isTargetCheckFailed && skipPrecheckConfirmed)
    )

  const selectedDeleteProfile = targetProfiles.find((p) => p.guid === selectedDeleteGuid) || null
  const isSourceOwner = Boolean(profile?.isOwner)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ArrowRightLeft className="size-4 text-primary" />
            {isSourceOwner ? 'Salin Profil Utama Netflix' : 'Transfer Profil Netflix'}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isSourceOwner
              ? 'Salin profil utama beserta riwayat tontonannya ke akun Netflix tujuan via Live HTTP (profil di akun ini tetap ada).'
              : 'Pindahkan profil beserta riwayat tontonannya langsung ke akun Netflix tujuan via Live HTTP.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Ringkasan Sumber */}
          <div className="rounded-md border bg-muted/40 p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-muted-foreground">
                  {isSourceOwner ? 'Profil utama yang akan disalin' : 'Profil yang akan ditransfer'}
                </p>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  <p className="font-bold text-sm text-foreground">{profile?.name || '-'}</p>
                  {isSourceOwner && (
                    <Badge variant="outline" className="text-[10px] py-0">
                      Owner (Salin)
                    </Badge>
                  )}
                  {isSourcePinLocked ? (
                    <Badge variant="outline" className="text-[10px] py-0 gap-1 border-amber-500/40 bg-amber-500/10 text-amber-400">
                      <Lock className="size-2.5" />
                      PIN Aktif{profile?.pin ? ` (${profile.pin})` : ''}
                    </Badge>
                  ) : sourcePinRemoved ? (
                    <Badge variant="outline" className="text-[10px] py-0 gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                      <Unlock className="size-2.5" />
                      PIN Terhapus
                    </Badge>
                  ) : null}
                </div>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-muted-foreground">Dari akun sumber</p>
                <p className="font-medium text-foreground mt-0.5">{sourceEmail || '-'}</p>
              </div>
            </div>

            {isSourcePinLocked && (
              <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 space-y-2 text-amber-300">
                <div className="flex items-start gap-2">
                  <Lock className="size-3.5 shrink-0 mt-0.5 text-amber-400" />
                  <p className="leading-relaxed text-[11px]">
                    Profil ini memiliki <strong>PIN aktif</strong> sehingga tidak bisa langsung ditransfer di Netflix sebelum PIN dihapus.
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                  <label className="flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={removeSourcePinFirst}
                      disabled={removeSourcePinMutation.isPending || transferMutation.isPending}
                      onChange={e => setRemoveSourcePinFirst(e.target.checked)}
                      className="rounded border-border"
                    />
                    <span>Hapus PIN &amp; transfer profil sekarang</span>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={removeSourcePinMutation.isPending || transferMutation.isPending}
                    onClick={() => removeSourcePinMutation.mutate()}
                    className="h-7 px-2.5 text-[11px] border-amber-500/40 text-amber-300 hover:bg-amber-500/15 cursor-pointer gap-1"
                  >
                    {removeSourcePinMutation.isPending ? (
                      <>
                        <Loader2 className="size-3 animate-spin" />
                        Menghapus PIN...
                      </>
                    ) : (
                      <>
                        <Unlock className="size-3" />
                        Hapus PIN Saja Dulu
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Search & Rekomendasi Akun Tujuan */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Pilih Akun Tujuan (Rekomendasi Prioritas)
              </span>
              <span className="text-[11px] text-muted-foreground">
                {targets.length} akun tersedia
              </span>
            </div>

            <div className="relative">
              <Search className="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value)
                  debouncedSetSearch(e.target.value)
                }}
                placeholder="Cari email akun tujuan, label, atau nama varian..."
                className="pl-8 h-8 text-xs"
              />
            </div>

            <div className="rounded-md border max-h-56 overflow-y-auto divide-y">
              {isLoadingTargets ? (
                <div className="flex items-center justify-center py-8 gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Mencari rekomendasi akun tujuan...
                </div>
              ) : targetsError ? (
                <div className="p-4 text-xs text-destructive">
                  Gagal memuat daftar akun tujuan: {(targetsError as Error).message}
                </div>
              ) : targets.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  Tidak ada akun Netflix lain dengan status aktif/ready/freeze dan password tersimpan.
                </div>
              ) : (
                targets.map((t) => {
                  const isBlockedOnHold = Boolean(t.isOnHold || onHoldTargets[t.id])
                  const isSelected = selectedTarget?.id === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={isBlockedOnHold}
                      onClick={() => handleSelectTarget(t)}
                      className={`w-full text-left px-3 py-2.5 text-xs transition-colors flex items-center justify-between gap-3 ${
                        isBlockedOnHold
                          ? 'opacity-55 bg-destructive/5 cursor-not-allowed'
                          : isSelected
                            ? 'bg-primary/10 border-l-2 border-l-primary cursor-pointer'
                            : 'hover:bg-muted/50 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-foreground truncate">{t.email}</span>
                          {isBlockedOnHold ? (
                            <Badge variant="destructive" className="text-[10px] py-0 px-1.5">
                              ON HOLD
                            </Badge>
                          ) : t.isRecommended ? (
                            <Badge variant="secondary" className="text-[10px] py-0 px-1.5 gap-1 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              <Sparkles className="size-2.5" />
                              Prioritas
                            </Badge>
                          ) : null}
                          {t.label && (
                            <Badge variant="outline" className="text-[10px] py-0 px-1.5">
                              {t.label}
                            </Badge>
                          )}
                        </div>
                        {isBlockedOnHold ? (
                          <p className="text-[11px] text-destructive">
                            Akun sedang ditangguhkan (On Hold) — tidak bisa dipilih, silakan cari email lain
                          </p>
                        ) : (
                          <div className="flex items-center gap-2 text-[11px] text-muted-foreground flex-wrap">
                            <span>{t.variantName}</span>
                            <span>•</span>
                            <span>Exp: {formatExpiryShort(t.subscriptionExpiry)}</span>
                            <span>•</span>
                            <span>DB User: {t.activeUsersCount}/{t.maxUsersCapacity}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <Badge
                          variant="outline"
                          className={`text-[10px] py-0 uppercase ${
                            isBlockedOnHold
                              ? 'text-destructive border-destructive/40 bg-destructive/10'
                              : t.dbStatus === 'freeze'
                                ? 'text-sky-400 border-sky-500/40 bg-sky-500/10'
                                : t.dbStatus === 'active'
                                  ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
                                  : 'text-amber-400 border-amber-500/40 bg-amber-500/10'
                          }`}
                        >
                          {isBlockedOnHold ? 'ON HOLD' : t.dbStatus}
                        </Badge>
                        {!isBlockedOnHold && !t.hasSessionCookie && (
                          <span className="text-[10px] text-amber-400">Tanpa cookie</span>
                        )}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* Panel Pengecekan Slot Akun Tujuan */}
          {selectedTarget && (
            <div className="rounded-md border p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Users className="size-3.5 text-muted-foreground" />
                  <span>Cek Slot Profil Akun Tujuan ({selectedTarget.email})</span>
                </div>
                {(isTargetCheckedOk || isTargetOnHold) && !checkTargetDetailsMutation.isPending && (
                  <Badge
                    variant="outline"
                    className={`text-[10px] ${
                      isTargetOnHold || isTargetFull
                        ? 'text-destructive border-destructive/40 bg-destructive/10'
                        : 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
                    }`}
                  >
                    {isTargetOnHold ? 'ON HOLD' : `${targetProfiles.length}/5 Profil`}
                  </Badge>
                )}
              </div>

              {checkTargetDetailsMutation.isPending ? (
                <div className="flex items-center gap-2 py-2 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>Mengecek jumlah profil &amp; status akun di Netflix...</span>
                </div>
              ) : isTargetOnHold ? (
                <div className="rounded-md bg-destructive/10 border border-destructive/30 px-2.5 py-2 flex items-start gap-2 text-destructive">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Akun <strong>{selectedTarget.email}</strong> berstatus <strong>ON HOLD / Ditangguhkan</strong> di Netflix dan tidak dapat menerima profil baru. Email ini tidak bisa dipilih — silakan cari dan pilih email akun tujuan lain.
                  </p>
                </div>
              ) : isTargetCheckedOk && !isTargetFull ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-emerald-400 font-medium">
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>
                      Tersedia {Math.max(1, 5 - targetProfiles.length)} slot kosong di akun tujuan. Siap memproses transfer!
                    </span>
                  </div>
                  {targetProfiles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {targetProfiles.map(p => (
                        <Badge key={p.guid} variant="secondary" className="text-[10px]">
                          {p.name}
                          {p.isOwner ? ' (Owner)' : ''}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ) : isTargetFull ? (
                <div className="space-y-2.5">
                  <div className="rounded-md bg-destructive/10 border border-destructive/30 px-2.5 py-2 flex items-start gap-2 text-destructive">
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Akun tujuan sudah penuh (<strong>5/5 profil</strong>). Pilih 1 profil (Slot 2–5) lalu klik <strong>Hapus Profil</strong> lebih dulu. Setelah profil benar-benar terhapus, barulah transfer dapat diproses:
                    </p>
                  </div>

                  <div className="rounded-md border divide-y">
                    {targetProfiles.map((tp, idx) => {
                      const isOwner = tp.isOwner || idx === 0
                      const isChosen = selectedDeleteGuid === tp.guid
                      return (
                        <button
                          key={tp.guid}
                          type="button"
                          disabled={isOwner || deleteTargetProfileMutation.isPending || transferMutation.isPending}
                          onClick={() => setSelectedDeleteGuid(tp.guid)}
                          className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs transition-colors ${
                            isOwner
                              ? 'opacity-50 cursor-not-allowed bg-muted/20'
                              : isChosen
                                ? 'bg-destructive/15 text-destructive font-semibold cursor-pointer'
                                : 'hover:bg-muted/50 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            {isOwner ? (
                              <Crown className="size-3.5 text-amber-400" />
                            ) : (
                              <Trash2 className={`size-3.5 ${isChosen ? 'text-destructive' : 'text-muted-foreground'}`} />
                            )}
                            <span>{tp.name}</span>
                            {isOwner && (
                              <Badge variant="outline" className="text-[10px] py-0">
                                Owner (Terkunci)
                              </Badge>
                            )}
                          </div>
                          {!isOwner && (
                            <span className="text-[11px]">
                              {isChosen ? 'Dipilih untuk dihapus' : 'Pilih hapus'}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={!selectedDeleteGuid || deleteTargetProfileMutation.isPending || transferMutation.isPending}
                    onClick={() => {
                      if (selectedDeleteGuid) {
                        deleteTargetProfileMutation.mutate(selectedDeleteGuid)
                      }
                    }}
                    className="w-full cursor-pointer gap-1.5"
                  >
                    {deleteTargetProfileMutation.isPending ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" />
                        Menghapus Profil {selectedDeleteProfile ? `"${selectedDeleteProfile.name}"` : ''}...
                      </>
                    ) : selectedDeleteProfile ? (
                      <>
                        <Trash2 className="size-3.5" />
                        Hapus Profil &quot;{selectedDeleteProfile.name}&quot; Sekarang
                      </>
                    ) : (
                      <>
                        <Trash2 className="size-3.5" />
                        Pilih 1 Profil di Atas untuk Dihapus Dulu
                      </>
                    )}
                  </Button>
                </div>
              ) : isTargetCheckFailed ? (
                <div className="space-y-2">
                  <div className="rounded-md bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 flex items-start gap-2 text-amber-400">
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Jumlah profil live akun tujuan tidak bisa dicek ({targetLiveDetails?.message || 'cookie belum tersedia/kedaluwarsa'}). Perbarui cookie akun tujuan atau konfirmasi manual jika yakin slot &lt; 5.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={skipPrecheckConfirmed}
                      onChange={e => setSkipPrecheckConfirmed(e.target.checked)}
                      className="rounded border-border"
                    />
                    <span>Saya yakin slot akun tujuan masih &lt; 5 profil, tetap lanjutkan transfer</span>
                  </label>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={deleteTargetProfileMutation.isPending || removeSourcePinMutation.isPending || transferMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={!canSubmit}
            onClick={() => transferMutation.mutate()}
            className="cursor-pointer gap-1.5"
          >
            {transferMutation.isPending ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                {isSourcePinLocked && removeSourcePinFirst
                  ? isSourceOwner
                    ? 'Menghapus PIN & Menyalin Profil...'
                    : 'Menghapus PIN & Memproses Transfer...'
                  : isSourceOwner
                    ? 'Menyalin Profil...'
                    : 'Memproses Transfer...'}
              </>
            ) : isSourcePinLocked && removeSourcePinFirst ? (
              <>
                <ArrowRightLeft className="size-3.5" />
                {isSourceOwner
                  ? 'Hapus PIN & Salin Profil Sekarang'
                  : 'Hapus PIN & Transfer Profil Sekarang'}
              </>
            ) : (
              <>
                <ArrowRightLeft className="size-3.5" />
                {isSourceOwner ? 'Salin Profil ke Akun Tujuan' : 'Proses Transfer Profil'}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
