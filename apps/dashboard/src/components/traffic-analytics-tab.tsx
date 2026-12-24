import type { TrafficAnalyticsResponse } from '@/dashboard/services/traffic.service'
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EyeIcon,
  GlobeIcon,
  Link2Icon,
  MinusIcon,
  MonitorIcon,
  ShoppingBagIcon,
  SmartphoneIcon,
  TabletIcon,
  TrendingUpIcon,
  UsersIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { TrafficTrendChart } from '@/dashboard/components/chart/traffic-trend-chart'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/dashboard/components/ui/select'
import { Skeleton } from '@/dashboard/components/ui/skeleton'
import { formatRupiah } from '@/dashboard/lib/currency.util'

const CHANNEL_META: Record<string, { label: string, colorClass: string }> = {
  TIKTOK: { label: 'TikTok', colorClass: 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' },
  INSTAGRAM: { label: 'Instagram', colorClass: 'bg-pink-500/15 text-pink-600 dark:text-pink-400' },
  GOOGLE: { label: 'Google / Search', colorClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
  WHATSAPP: { label: 'WhatsApp', colorClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  TELEGRAM: { label: 'Telegram', colorClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
  DISCORD: { label: 'Discord', colorClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400' },
  FACEBOOK: { label: 'Facebook / Threads', colorClass: 'bg-blue-600/15 text-blue-700 dark:text-blue-300' },
  TWITTER_X: { label: 'X / Twitter', colorClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300' },
  YOUTUBE: { label: 'YouTube', colorClass: 'bg-red-500/15 text-red-600 dark:text-red-400' },
  SHORTLINK: { label: 'Short Link (/l/)', colorClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  DIRECT: { label: 'Direct / Langsung', colorClass: 'bg-muted text-muted-foreground' },
  REFERRAL: { label: 'Referral Lainnya', colorClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-400' },
}

const UTM_SOURCE_PRESETS = [
  { value: 'tiktok', label: 'TikTok Bio / Konten', medium: 'social' },
  { value: 'instagram', label: 'Instagram Bio / Story', medium: 'social' },
  { value: 'whatsapp', label: 'WhatsApp Broadcast', medium: 'broadcast' },
  { value: 'telegram', label: 'Telegram Channel', medium: 'social' },
  { value: 'facebook', label: 'Facebook Ads / Post', medium: 'social' },
  { value: 'google', label: 'Google Ads', medium: 'cpc' },
]

function renderTrendBadge(percentage?: number) {
  if (percentage === undefined || percentage === null)
    return null
  if (percentage === 0) {
    return (
      <span className="flex items-center text-xs text-muted-foreground mt-1">
        <MinusIcon className="w-3 h-3 mr-1" />
        0% vs sblm
      </span>
    )
  }
  const isPositive = percentage > 0
  return (
    <span className={`flex items-center text-xs mt-1 font-medium ${isPositive ? 'text-emerald-600' : 'text-rose-600'}`}>
      {isPositive ? <ArrowUpIcon className="w-3 h-3 mr-1" /> : <ArrowDownIcon className="w-3 h-3 mr-1" />}
      {Math.abs(percentage).toFixed(1)}
      % vs sblm
    </span>
  )
}

export function TrafficAnalyticsTab({
  data,
  isLoading,
  storefrontBaseUrl,
}: {
  data?: TrafficAnalyticsResponse
  isLoading: boolean
  storefrontBaseUrl: string
}) {
  const [utmSource, setUtmSource] = useState('tiktok')
  const [utmCampaign, setUtmCampaign] = useState('promo_harian')
  const [utmPath, setUtmPath] = useState('/')

  const selectedPreset = UTM_SOURCE_PRESETS.find(p => p.value === utmSource) || UTM_SOURCE_PRESETS[0]

  const generatedUtmUrl = useMemo(() => {
    const cleanBase = storefrontBaseUrl.replace(/\/$/, '')
    const cleanPath = utmPath.trim().startsWith('/') ? utmPath.trim() : `/${utmPath.trim() || ''}`
    const params = new URLSearchParams()
    params.set('utm_source', utmSource)
    params.set('utm_medium', selectedPreset.medium)
    if (utmCampaign.trim()) {
      params.set('utm_campaign', utmCampaign.trim().toLowerCase().replace(/\s+/g, '_'))
    }
    return `${cleanBase}${cleanPath}?${params.toString()}`
  }, [storefrontBaseUrl, utmPath, utmSource, utmCampaign, selectedPreset.medium])

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Skeleton className="h-32 rounded-md" />
        <Skeleton className="h-32 rounded-md" />
        <Skeleton className="h-32 rounded-md" />
        <Skeleton className="h-32 rounded-md" />
        <Skeleton className="h-72 md:col-span-2 rounded-md" />
        <Skeleton className="h-72 md:col-span-2 rounded-md" />
      </div>
    )
  }

  if (!data) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Belum ada data traffic untuk periode ini.
        </CardContent>
      </Card>
    )
  }

  const { summary, funnel, charts, sources, top_pages: topPages, devices } = data
  const totalDeviceSessions = devices.device_types.reduce((sum, d) => sum + d.sessions, 0)
  const inAppSessions = devices.browsers
    .filter(b => b.is_in_app_browser)
    .reduce((sum, b) => sum + b.sessions, 0)

  const funnelSteps = [
    { label: '1. Masuk Website', count: funnel.visit_sessions, color: 'bg-blue-500' },
    { label: '2. Lihat Halaman Produk', count: funnel.product_sessions, color: 'bg-indigo-500' },
    { label: '3. Buka Modal Checkout / Keranjang', count: funnel.checkout_sessions, color: 'bg-amber-500' },
    { label: '4. Order Lunas', count: funnel.paid_orders, color: 'bg-emerald-500' },
  ]
  const funnelMax = Math.max(1, funnel.visit_sessions)

  return (
    <div className="flex flex-col gap-4">
      {/* Row 1: KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Pengunjung Unik</CardTitle>
            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15 gap-1.5">
              <span className="inline-block size-2 rounded-full bg-emerald-500 animate-pulse" />
              {summary.online_now}
              {' '}
              Online
            </Badge>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold flex items-center gap-2">
              <UsersIcon className="w-5 h-5 text-primary" />
              {summary.unique_visitors.toLocaleString('id-ID')}
            </div>
            {renderTrendBadge(summary.visitors_percentage)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Sesi &amp; Pageviews</CardTitle>
            <EyeIcon className="w-4 h-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary.total_sessions.toLocaleString('id-ID')}</div>
            <p className="text-xs text-muted-foreground mt-1">
              {summary.total_pageviews.toLocaleString('id-ID')}
              {' '}
              pageviews •
              {' '}
              {summary.avg_pages_per_session}
              {' '}
              hal/sesi
            </p>
            {renderTrendBadge(summary.sessions_percentage)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Conversion Rate Web</CardTitle>
            <ActivityIcon className="w-4 h-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-primary">
              {summary.conversion_rate}
              %
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Dari
              {' '}
              {summary.converted_orders.toLocaleString('id-ID')}
              {' '}
              order lunas teratribusi
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Omzet dari Web Traffic</CardTitle>
            <TrendingUpIcon className="w-4 h-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">
              {formatRupiah(summary.converted_revenue)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Rata-rata
              {' '}
              {formatRupiah(summary.revenue_per_visitor)}
              {' '}
              / pengunjung
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Trend Chart + Traffic Sources */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Tren Pengunjung &amp; Order</CardTitle>
            <CardDescription>
              Pengunjung unik, sesi, dan order lunas berdasarkan
              {' '}
              {data.meta.granularity}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {charts.traffic.length > 0
              ? (
                  <TrafficTrendChart data={charts.traffic} />
                )
              : (
                  <div className="h-[260px] flex items-center justify-center text-sm text-muted-foreground">
                    Belum ada trafik pada rentang waktu ini
                  </div>
                )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sumber Traffic &amp; Performa Omzet</CardTitle>
            <CardDescription>
              Asal pengunjung beserta konversi pembelian per channel
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sources.length > 0
              ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-xs text-muted-foreground">
                          <th className="py-2 text-left font-medium">Sumber</th>
                          <th className="py-2 text-right font-medium">Pengunjung</th>
                          <th className="py-2 text-right font-medium">Sesi</th>
                          <th className="py-2 text-right font-medium">Order</th>
                          <th className="py-2 text-right font-medium">Conv.</th>
                          <th className="py-2 text-right font-medium">Omzet</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sources.map((src) => {
                          const meta = CHANNEL_META[src.channel] || {
                            label: src.channel,
                            colorClass: 'bg-muted text-foreground',
                          }
                          return (
                            <tr key={src.channel} className="border-b last:border-0 hover:bg-muted/40">
                              <td className="py-2.5 pr-2">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${meta.colorClass}`}>
                                  {meta.label}
                                </span>
                              </td>
                              <td className="py-2.5 text-right font-medium tabular-nums">
                                {src.visitors.toLocaleString('id-ID')}
                              </td>
                              <td className="py-2.5 text-right text-muted-foreground tabular-nums">
                                {src.sessions.toLocaleString('id-ID')}
                              </td>
                              <td className="py-2.5 text-right font-semibold tabular-nums">
                                {src.orders.toLocaleString('id-ID')}
                              </td>
                              <td className="py-2.5 text-right text-xs tabular-nums">
                                {src.conversion_rate}
                                %
                              </td>
                              <td className="py-2.5 text-right font-semibold text-emerald-600 tabular-nums whitespace-nowrap">
                                {formatRupiah(src.revenue)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              : (
                  <div className="h-[260px] flex items-center justify-center text-sm text-muted-foreground">
                    Belum ada sumber traffic tercatat
                  </div>
                )}
          </CardContent>
        </Card>
      </div>

      {/* Row 3: Funnel + Top Pages + Devices/Browser/Countries */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShoppingBagIcon className="w-4 h-4 text-primary" />
              Funnel Konversi Storefront
            </CardTitle>
            <CardDescription>
              Alur pengunjung dari masuk web sampai bayar lunas
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {funnelSteps.map((step) => {
              const pct = Math.min(100, Math.round((step.count / funnelMax) * 100))
              return (
                <div key={step.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{step.label}</span>
                    <span className="font-semibold tabular-nums">
                      {step.count.toLocaleString('id-ID')}
                      {' '}
                      <span className="text-muted-foreground font-normal">
                        (
                        {pct}
                        %)
                      </span>
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${step.color}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Halaman &amp; Produk Terpopuler</CardTitle>
            <CardDescription>
              10 halaman paling sering dibuka pengunjung
            </CardDescription>
          </CardHeader>
          <CardContent>
            {topPages.length > 0
              ? (
                  <div className="space-y-2.5">
                    {topPages.map(page => (
                      <div
                        key={page.path}
                        className="flex items-center justify-between gap-2 text-xs border-b last:border-0 pb-2 last:pb-0"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-medium truncate" title={page.path}>
                            {page.path}
                          </div>
                          <div className="text-muted-foreground">
                            {page.unique_visitors.toLocaleString('id-ID')}
                            {' '}
                            pengunjung unik
                          </div>
                        </div>
                        <Badge variant="secondary" className="shrink-0 tabular-nums">
                          {page.views.toLocaleString('id-ID')}
                          {' '}
                          views
                        </Badge>
                      </div>
                    ))}
                  </div>
                )
              : (
                  <p className="text-sm text-muted-foreground py-8 text-center">
                    Belum ada kunjungan halaman
                  </p>
                )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Perangkat, Browser &amp; Negara</CardTitle>
            <CardDescription>
              Deteksi perangkat serta WebView TikTok/Instagram
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {inAppSessions > 0 && (
              <div className="p-2.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs flex items-start gap-2 text-amber-700 dark:text-amber-300">
                <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <strong>{inAppSessions}</strong>
                  {' '}
                  sesi berasal dari In-App Browser (TikTok/IG/FB). Pastikan pembeli diarahkan membuka Chrome/Safari jika login Google terkendala.
                </span>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Perangkat</p>
              <div className="grid grid-cols-3 gap-2">
                {['mobile', 'desktop', 'tablet'].map((type) => {
                  const found = devices.device_types.find(d => d.device_type === type)
                  const count = found?.sessions || 0
                  const pct = totalDeviceSessions > 0 ? Math.round((count / totalDeviceSessions) * 100) : 0
                  const Icon = type === 'mobile' ? SmartphoneIcon : type === 'tablet' ? TabletIcon : MonitorIcon
                  return (
                    <div key={type} className="p-2.5 rounded-md border bg-muted/30 text-center">
                      <Icon className="w-4 h-4 mx-auto mb-1 text-muted-foreground" />
                      <div className="text-xs font-medium capitalize">{type}</div>
                      <div className="text-sm font-bold tabular-nums">
                        {pct}
                        %
                      </div>
                      <div className="text-[11px] text-muted-foreground">{count}</div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Browser</p>
                <div className="space-y-1 text-xs">
                  {devices.browsers.slice(0, 5).map(b => (
                    <div key={b.browser_name} className="flex justify-between gap-2">
                      <span className="truncate">{b.browser_name}</span>
                      <span className="font-semibold tabular-nums">{b.sessions}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5 flex items-center gap-1">
                  <GlobeIcon className="w-3 h-3" />
                  Negara
                </p>
                <div className="space-y-1 text-xs">
                  {devices.countries.slice(0, 5).map(c => (
                    <div key={c.country_code} className="flex justify-between gap-2">
                      <span>{c.country_code === 'UNKNOWN' ? 'Lainnya' : c.country_code}</span>
                      <span className="font-semibold tabular-nums">{c.sessions}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Row 4: Mini UTM Link Builder */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Link2Icon className="w-4 h-4 text-primary" />
            Buat Link Tracking Kampanye (UTM Builder)
          </CardTitle>
          <CardDescription>
            Gunakan link ini di bio TikTok, IG Story, atau broadcast WA agar asal traffic &amp; omzetnya terlacak akurat
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Sumber Platform</label>
              <Select value={utmSource} onValueChange={setUtmSource}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UTM_SOURCE_PRESETS.map(preset => (
                    <SelectItem key={preset.value} value={preset.value}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Nama Campaign</label>
              <Input
                value={utmCampaign}
                onChange={e => setUtmCampaign(e.target.value)}
                placeholder="misal: flash_sale_gajian"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Halaman Tujuan</label>
              <Input
                value={utmPath}
                onChange={e => setUtmPath(e.target.value)}
                placeholder="/ atau /product/netflix"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <Input readOnly value={generatedUtmUrl} className="font-mono text-xs bg-muted/40" />
            <Button
              type="button"
              variant="outline"
              className="shrink-0 gap-1.5"
              onClick={() => {
                navigator.clipboard.writeText(generatedUtmUrl)
                toast.success('Link tracking UTM disalin!')
              }}
            >
              <CopyIcon className="w-4 h-4" />
              Salin Link
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
