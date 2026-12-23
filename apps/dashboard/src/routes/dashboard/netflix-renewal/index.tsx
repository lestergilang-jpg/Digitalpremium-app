import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PermissionGate } from '@/dashboard/components/permission-gate'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/dashboard/components/ui/card'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export const Route = createFileRoute('/dashboard/netflix-renewal/')({
  component: NetflixRenewalPage,
})

interface RenewalJobRow {
  id: string
  voucher_id: string
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'
  current_step: string
  source_profile_name: string | null
  pin_removed: boolean
  pin_restored: boolean
  deleted_target_profile_name: string | null
  error_message: string | null
  attempts: number
  created_at: string
  updated_at: string
  completed_at: string | null
  customer_email: string | null
  customer_name: string | null
  source_email: string | null
  target_email: string | null
}

function NetflixRenewalPage() {
  const auth = useAuth()
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [retryingCode, setRetryingCode] = useState<string | null>(null)

  const { data: jobs = [], isLoading, refetch, isFetching } = useQuery<RenewalJobRow[]>({
    queryKey: ['netflix-renewal-jobs', statusFilter],
    queryFn: async () => {
      const res = await generateApiFetch(
        API_URL,
        auth.tenant!.accessToken,
        auth.tenant!.id,
        '/netflix-renewal/jobs',
        statusFilter ? { status: statusFilter } : undefined,
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal memuat job perpanjangan')
      return data as RenewalJobRow[]
    },
    enabled: !!auth.tenant?.accessToken,
    refetchInterval: 8000,
  })

  const handleRetry = async (voucherCode: string) => {
    setRetryingCode(voucherCode)
    try {
      const res = await generateApiFetch(
        API_URL,
        auth.tenant!.accessToken,
        auth.tenant!.id,
        `/netflix-renewal/jobs/${encodeURIComponent(voucherCode)}/retry`,
        undefined,
        { method: 'POST' },
      )
      const data = await parseApiResponse(res)
      if (!res.ok) throw new Error(data.message || 'Gagal mengulang transfer')
      toast.success(`Transfer ulang untuk ${voucherCode} dijalankan!`)
      await refetch()
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengulang transfer')
    } finally {
      setRetryingCode(null)
    }
  }

  return (
    <PermissionGate permission="account.view">
      <div className="p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <RefreshCw className="size-6 text-primary" />
              Monitor Perpanjangan &amp; Transfer Profil Netflix
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Antrean otomatis transfer/salin profil, penghapusan slot tujuan non-Owner, serta auto-lepas &amp; pasang ulang PIN member.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="gap-2 w-fit"
          >
            <RefreshCw className={`size-4 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {[
            { value: '', label: 'Semua' },
            { value: 'FAILED', label: 'Gagal' },
            { value: 'RUNNING', label: 'Diproses' },
            { value: 'QUEUED', label: 'Antrean' },
            { value: 'COMPLETED', label: 'Selesai' },
          ].map((tab) => (
            <Button
              key={tab.value || 'ALL'}
              size="sm"
              variant={statusFilter === tab.value ? 'default' : 'outline'}
              onClick={() => setStatusFilter(tab.value)}
            >
              {tab.label}
            </Button>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Daftar Job Transfer Perpanjangan</CardTitle>
            <CardDescription>
              Jika status Gagal karena cookie akun sumber/tujuan kedaluwarsa, perbarui cookie di menu Akun lalu klik Retry Transfer.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-5 animate-spin" />
                Memuat data job perpanjangan...
              </div>
            ) : jobs.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Belum ada job perpanjangan Netflix untuk filter ini.
              </p>
            ) : (
              <div className="space-y-3">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="p-4 rounded-xl border border-border bg-muted/20 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-primary">{job.voucher_id}</span>
                        {job.status === 'COMPLETED' ? (
                          <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 gap-1">
                            <CheckCircle2 className="size-3" /> COMPLETED ({job.current_step})
                          </Badge>
                        ) : job.status === 'FAILED' ? (
                          <Badge variant="destructive" className="gap-1">
                            <AlertCircle className="size-3" /> FAILED ({job.current_step})
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="gap-1">
                            <Clock className="size-3" /> {job.status} ({job.current_step})
                          </Badge>
                        )}
                        <span className="text-xs text-muted-foreground">
                          Percobaan: {job.attempts}x
                        </span>
                      </div>

                      <p className="text-sm font-medium">
                        <span className="font-mono">{job.source_email || '-'}</span>{' '}
                        <span className="text-muted-foreground">({job.source_profile_name || 'Profil'})</span>{' '}
                        → <span className="font-mono text-primary">{job.target_email || '-'}</span>
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        {job.customer_email && (
                          <span>
                            Member: <strong className="text-foreground">{job.customer_name || '-'}</strong> ({job.customer_email})
                          </span>
                        )}
                        {job.deleted_target_profile_name && (
                          <span>Slot dihapus di tujuan: {job.deleted_target_profile_name}</span>
                        )}
                        {job.pin_removed && (
                          <span className="inline-flex items-center gap-1 text-foreground font-medium">
                            <Lock className="size-3" />
                            {job.pin_restored ? 'PIN dilepas & dipasang ulang otomatis' : 'PIN dilepas saat transfer'}
                          </span>
                        )}
                        <span>{new Date(job.created_at).toLocaleString('id-ID')}</span>
                      </div>

                      {job.error_message && (
                        <p className="text-xs text-destructive font-medium pt-1">
                          {job.error_message}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <PermissionGate permission="account.edit">
                        {job.status !== 'COMPLETED' && (
                          <Button
                            size="sm"
                            onClick={() => handleRetry(job.voucher_id)}
                            disabled={retryingCode === job.voucher_id || job.status === 'RUNNING'}
                            className="gap-1.5"
                          >
                            {retryingCode === job.voucher_id ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="size-3.5" />
                            )}
                            Retry Transfer
                          </Button>
                        )}
                      </PermissionGate>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PermissionGate>
  )
}
