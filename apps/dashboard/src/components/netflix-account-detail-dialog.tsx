import type { NetflixLiveDetails } from '@/dashboard/services/account.service'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  MonitorPlay,
  RefreshCw,
  ShieldAlert,
  Unlock,
  Users,
} from 'lucide-react'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'

interface NetflixAccountDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  email?: string
  dbSubsEnd?: string
  data: NetflixLiveDetails | null
  isLoading: boolean
  onRefresh: () => void
}

export function NetflixAccountDetailDialog({
  open,
  onOpenChange,
  email,
  dbSubsEnd,
  data,
  isLoading,
  onRefresh,
}: NetflixAccountDetailDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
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
              disabled={isLoading}
              onClick={onRefresh}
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

                      {data.message && (
                        <p className="text-xs text-amber-500">{data.message}</p>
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

                      {/* Daftar Profil Real-Time */}
                      {data.profiles && data.profiles.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            <Users className="size-3.5" />
                            Profil Aktif di Netflix (
                            {data.profiles.length}
                            )
                          </div>
                          <div className="rounded-md border divide-y">
                            {data.profiles.map(prof => (
                              <div
                                key={prof.guid}
                                className="flex items-center justify-between px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-medium">{prof.name}</span>
                                  {prof.isOwner && (
                                    <Badge variant="outline" className="text-[10px] py-0">
                                      Owner
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {prof.isPinLocked
                                    ? (
                                        <Badge variant="secondary" className="text-[10px] gap-1">
                                          <Lock className="size-3" />
                                          PIN Aktif
                                        </Badge>
                                      )
                                    : (
                                        <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                                          <Unlock className="size-3" />
                                          Tanpa PIN
                                        </span>
                                      )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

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
