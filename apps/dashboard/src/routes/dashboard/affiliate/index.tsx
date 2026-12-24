import type { AffiliateConfig } from '@/dashboard/services/affiliate.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CoinsIcon,
  GiftIcon,
  SaveIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShoppingBagIcon,
  TrendingUpIcon,
  TrophyIcon,
  UsersIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { Input } from '@/dashboard/components/ui/input'
import { Label } from '@/dashboard/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/dashboard/components/ui/select'
import { Skeleton } from '@/dashboard/components/ui/skeleton'
import { Switch } from '@/dashboard/components/ui/switch'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { formatRupiah } from '@/dashboard/lib/currency.util'
import { affiliateServiceGenerator } from '@/dashboard/services/affiliate.service'

export const Route = createFileRoute('/dashboard/affiliate/')({
  component: AffiliateAdminPage,
})

function AffiliateAdminPage() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const affiliateService = affiliateServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const [configDraft, setConfigDraft] = useState<AffiliateConfig | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['affiliateOverview', search, statusFilter, page],
    queryFn: ({ signal }) =>
      affiliateService.getOverview(
        {
          search: search.trim() || undefined,
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          page,
          limit: 15,
        },
        signal,
      ),
  })

  useEffect(() => {
    if (data?.config && !configDraft) {
      setConfigDraft(data.config)
    }
  }, [data?.config, configDraft])

  const saveMutation = useMutation({
    mutationFn: (payload: AffiliateConfig) => affiliateService.updateConfig(payload),
    onSuccess: (updated) => {
      setConfigDraft(updated)
      queryClient.invalidateQueries({ queryKey: ['affiliateOverview'] })
      toast.success('Pengaturan affiliate berhasil disimpan')
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Gagal menyimpan pengaturan affiliate')
    },
  })

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault()
    if (!configDraft)
      return
    saveMutation.mutate(configDraft)
  }

  return (
    <PermissionGate permission="product.view">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
              <GiftIcon className="w-7 h-7 text-primary" />
              Affiliate &amp; Referral Poin
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Kelola komisi poin ketika member mengajak teman berbelanja lewat link referralnya.
            </p>
          </div>
        </div>

        {/* KPI Cards */}
        {isLoading && !data
          ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <Skeleton className="h-28 rounded-md" />
                <Skeleton className="h-28 rounded-md" />
                <Skeleton className="h-28 rounded-md" />
                <Skeleton className="h-28 rounded-md" />
              </div>
            )
          : data && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Teman Diajak</CardTitle>
                  <UsersIcon className="w-4 h-4 text-primary" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {data.stats.total_referred_customers.toLocaleString('id-ID')}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Akun Google terikat referral</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Order Affiliate Lunas</CardTitle>
                  <ShoppingBagIcon className="w-4 h-4 text-emerald-600" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {data.stats.total_credited_orders.toLocaleString('id-ID')}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                    <ShieldAlertIcon className="w-3 h-3 text-rose-500" />
                    {data.stats.total_rejected_orders}
                    {' '}
                    ditolak anti-fraud
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Omzet dari Affiliate</CardTitle>
                  <TrendingUpIcon className="w-4 h-4 text-emerald-600" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-emerald-600">
                    {formatRupiah(data.stats.total_revenue_driven)}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Nilai tunai/saldo order teman</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm font-medium text-muted-foreground">Total Poin Komisi</CardTitle>
                  <CoinsIcon className="w-4 h-4 text-amber-500" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-amber-600">
                    {data.stats.total_points_issued.toLocaleString('id-ID')}
                    {' '}
                    Pts
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">Siap dipakai belanja member</p>
                </CardContent>
              </Card>
            </div>
          )}

        {/* Config Form + Leaderboard */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle>Pengaturan Aturan Komisi</CardTitle>
              <CardDescription>
                Komisi dihitung dari uang tunai/saldo bersih yang dibayar teman (bukan potongan poin).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {configDraft && (
                <form onSubmit={handleSaveConfig} className="space-y-4">
                  <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/30">
                    <div>
                      <Label className="font-semibold">Aktifkan Program Affiliate</Label>
                      <p className="text-xs text-muted-foreground">
                        Matikan sementara jika ingin menghentikan pembagian poin referral
                      </p>
                    </div>
                    <Switch
                      checked={configDraft.enabled}
                      onCheckedChange={checked =>
                        setConfigDraft({ ...configDraft, enabled: checked })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Komisi Order Pertama (%)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={50}
                        step="0.5"
                        value={configDraft.first_order_percent}
                        onChange={e =>
                          setConfigDraft({
                            ...configDraft,
                            first_order_percent: Number(e.target.value || 0),
                          })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Komisi Order Ulang (%)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={50}
                        step="0.5"
                        value={configDraft.repeat_order_percent}
                        onChange={e =>
                          setConfigDraft({
                            ...configDraft,
                            repeat_order_percent: Number(e.target.value || 0),
                          })}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Maks Poin / Transaksi</Label>
                      <Input
                        type="number"
                        min={0}
                        value={configDraft.max_commission_points}
                        onChange={e =>
                          setConfigDraft({
                            ...configDraft,
                            max_commission_points: Number(e.target.value || 0),
                          })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Min. Belanja Teman (Rp)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={configDraft.min_order_amount}
                        onChange={e =>
                          setConfigDraft({
                            ...configDraft,
                            min_order_amount: Number(e.target.value || 0),
                          })}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Durasi Poin Komisi (Hari)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={365}
                        placeholder="0 = Lifetime"
                        value={configDraft.point_duration_days ?? 0}
                        onChange={(e) => {
                          const v = Number(e.target.value || 0)
                          setConfigDraft({
                            ...configDraft,
                            point_duration_days: v > 0 ? v : null,
                          })
                        }}
                      />
                      <p className="text-[11px] text-muted-foreground">Isi 0 untuk Lifetime</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Bonus Poin Teman Baru</Label>
                      <Input
                        type="number"
                        min={0}
                        value={configDraft.referee_bonus_points}
                        onChange={e =>
                          setConfigDraft({
                            ...configDraft,
                            referee_bonus_points: Number(e.target.value || 0),
                          })}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-end">
                    <div className="space-y-1.5">
                      <Label>Durasi Bonus Teman (Hari)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={365}
                        value={configDraft.referee_bonus_duration_days ?? 0}
                        onChange={(e) => {
                          const v = Number(e.target.value || 0)
                          setConfigDraft({
                            ...configDraft,
                            referee_bonus_duration_days: v > 0 ? v : null,
                          })
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between p-2.5 rounded-lg border">
                      <Label className="text-xs">Izinkan Ubah Kode 1×</Label>
                      <Switch
                        checked={configDraft.allow_custom_code_once}
                        onCheckedChange={checked =>
                          setConfigDraft({ ...configDraft, allow_custom_code_once: checked })}
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="w-full gap-2"
                    disabled={saveMutation.isPending}
                  >
                    <SaveIcon className="w-4 h-4" />
                    {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan Affiliate'}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrophyIcon className="w-5 h-5 text-amber-500" />
                Top Pengajak (Leaderboard)
              </CardTitle>
              <CardDescription>
                Member Google yang paling banyak membawa pembeli baru dan omzet.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data?.leaderboard && data.leaderboard.length > 0
                ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-xs text-muted-foreground">
                            <th className="py-2 text-left font-medium">Member</th>
                            <th className="py-2 text-left font-medium">Kode</th>
                            <th className="py-2 text-right font-medium">Teman</th>
                            <th className="py-2 text-right font-medium">Order</th>
                            <th className="py-2 text-right font-medium">Omzet</th>
                            <th className="py-2 text-right font-medium">Poin</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.leaderboard.map(item => (
                            <tr key={item.customer_id} className="border-b last:border-0 hover:bg-muted/40">
                              <td className="py-2.5 pr-2">
                                <div className="font-semibold">{item.full_name}</div>
                                <div className="text-xs text-muted-foreground">{item.email}</div>
                              </td>
                              <td className="py-2.5 font-mono text-xs font-bold text-primary">
                                {item.referral_code}
                              </td>
                              <td className="py-2.5 text-right tabular-nums">{item.total_referred}</td>
                              <td className="py-2.5 text-right tabular-nums">{item.credited_orders}</td>
                              <td className="py-2.5 text-right font-medium text-emerald-600 whitespace-nowrap tabular-nums">
                                {formatRupiah(item.revenue_driven)}
                              </td>
                              <td className="py-2.5 text-right font-bold text-amber-600 whitespace-nowrap tabular-nums">
                                +
                                {item.points_earned.toLocaleString('id-ID')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                : (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      Belum ada aktivitas referral dari member.
                    </div>
                  )}
            </CardContent>
          </Card>
        </div>

        {/* Commissions Table */}
        <Card>
          <CardHeader>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <CardTitle>Riwayat Komisi &amp; Audit Anti-Fraud</CardTitle>
                <CardDescription>
                  Semua komisi yang cair maupun yang ditolak oleh proteksi anti-tuyul.
                </CardDescription>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative">
                  <SearchIcon className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Cari order / email / kode..."
                    className="pl-9 w-full sm:w-[240px]"
                  />
                </div>
                <Select
                  value={statusFilter}
                  onValueChange={(val) => {
                    setStatusFilter(val)
                    setPage(1)
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[150px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Semua Status</SelectItem>
                    <SelectItem value="CREDITED">Cair (Credited)</SelectItem>
                    <SelectItem value="REJECTED">Ditolak Fraud</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {data?.commissions.items && data.commissions.items.length > 0
              ? (
                  <>
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                            <th className="px-3 py-2.5 text-left font-medium">Waktu</th>
                            <th className="px-3 py-2.5 text-left font-medium">Pengajak</th>
                            <th className="px-3 py-2.5 text-left font-medium">Pembeli (Teman)</th>
                            <th className="px-3 py-2.5 text-left font-medium">Order ID</th>
                            <th className="px-3 py-2.5 text-right font-medium">Nominal</th>
                            <th className="px-3 py-2.5 text-right font-medium">Poin</th>
                            <th className="px-3 py-2.5 text-right font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.commissions.items.map(row => (
                            <tr key={row.id} className="border-b last:border-0 hover:bg-muted/30">
                              <td className="px-3 py-2.5 text-xs whitespace-nowrap text-muted-foreground">
                                {new Date(row.created_at).toLocaleString('id-ID')}
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-xs">{row.referrer_name}</div>
                                <div className="text-[11px] font-mono text-primary">{row.referrer_code}</div>
                              </td>
                              <td className="px-3 py-2.5 text-xs">{row.referee_email}</td>
                              <td className="px-3 py-2.5 font-mono text-xs">{row.order_id}</td>
                              <td className="px-3 py-2.5 text-right text-xs font-medium whitespace-nowrap tabular-nums">
                                {formatRupiah(row.order_amount)}
                              </td>
                              <td className="px-3 py-2.5 text-right text-xs font-bold text-emerald-600 whitespace-nowrap tabular-nums">
                                {row.status === 'CREDITED'
                                  ? `+${row.commission_points.toLocaleString('id-ID')} Pts`
                                  : '0'}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {row.status === 'CREDITED'
                                  ? (
                                      <Badge className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/15">
                                        Masuk
                                      </Badge>
                                    )
                                  : (
                                      <Badge variant="destructive">
                                        {row.rejection_reason || 'Ditolak'}
                                      </Badge>
                                    )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {data.commissions.total > data.commissions.limit && (
                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-muted-foreground">
                          Halaman
                          {' '}
                          {data.commissions.page}
                          {' '}
                          dari
                          {' '}
                          {Math.ceil(data.commissions.total / data.commissions.limit)}
                        </span>
                        <div className="flex gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page <= 1}
                            onClick={() => setPage(p => p - 1)}
                          >
                            <ChevronLeftIcon className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page >= Math.ceil(data.commissions.total / data.commissions.limit)}
                            onClick={() => setPage(p => p + 1)}
                          >
                            <ChevronRightIcon className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )
              : (
                  <div className="py-10 text-center text-sm text-muted-foreground">
                    Belum ada riwayat komisi affiliate.
                  </div>
                )}
          </CardContent>
        </Card>
      </div>
    </PermissionGate>
  )
}
