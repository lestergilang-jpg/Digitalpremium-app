import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { House, LayoutTemplate, Loader2, BookOpen, FileText, Bot, CheckCircle2, RefreshCw, Gift, Save } from 'lucide-react'
import { useState, useEffect } from 'react'
import { toast } from 'sonner'

import { Button } from '@/dashboard/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/dashboard/components/ui/card'

import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { SettingServiceGenerator } from '@/dashboard/services/setting.service'
import { PermissionGate } from '@/dashboard/components/permission-gate'

export const Route = createFileRoute('/dashboard/setting/')({
  component: RouteComponent,
})

interface ReviewRewardTierForm {
  min_price: number
  max_price: number | null
  reward: number
}

interface ReviewRewardConfigForm {
  enabled: boolean
  multiplier: number
  min_comment_length: number
  require_used_status: boolean
  daily_reward_limit: number
  first_review_bonus: number
  max_points_discount_percent: number
  min_order_for_points: number
  eligible_after_iso: string | null
  tiers: ReviewRewardTierForm[]
}

const DEFAULT_REVIEW_REWARD_FORM: ReviewRewardConfigForm = {
  enabled: true,
  multiplier: 1,
  min_comment_length: 15,
  require_used_status: true,
  daily_reward_limit: 5,
  first_review_bonus: 500,
  max_points_discount_percent: 100,
  min_order_for_points: 0,
  eligible_after_iso: '2026-12-21T00:00:00.000Z',
  tiers: [
    { min_price: 1, max_price: 9999, reward: 100 },
    { min_price: 10000, max_price: 14999, reward: 200 },
    { min_price: 15000, max_price: 19999, reward: 300 },
    { min_price: 20000, max_price: 34999, reward: 400 },
    { min_price: 35000, max_price: 49999, reward: 500 },
    { min_price: 50000, max_price: null, reward: 1000 },
  ],
}

function RouteComponent() {
  const auth = useAuth()
  // savedBot = apa yang sudah tersimpan di localStorage
  const [savedBot, setSavedBot] = useState<string>('')
  // pendingBot = pilihan sementara sebelum dikonfirmasi
  const [pendingBot, setPendingBot] = useState<string>('')
  const [rewardForm, setRewardForm] = useState<ReviewRewardConfigForm>(DEFAULT_REVIEW_REWARD_FORM)
  const [isSavingReward, setIsSavingReward] = useState(false)

  const settingService = SettingServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )

  const hasSettingView = auth.tenant?.role === 'TENANT_OWNER' || auth.tenant?.permissions?.includes('setting.view')

  const { data: settingsData, isLoading, refetch: refetchSettings } = useQuery({
    queryKey: ['settings'],
    queryFn: () => settingService.getSettings(),
    enabled: !!auth.tenant?.accessToken && hasSettingView,
  })

  useEffect(() => {
    const raw = settingsData?.STOREFRONT_REVIEW_REWARD_CONFIG
    if (!raw) return
    try {
      const parsed = JSON.parse(raw)
      setRewardForm({
        ...DEFAULT_REVIEW_REWARD_FORM,
        ...parsed,
        tiers: Array.isArray(parsed?.tiers) && parsed.tiers.length > 0 ? parsed.tiers : DEFAULT_REVIEW_REWARD_FORM.tiers,
      })
    } catch {
      // ignore invalid JSON
    }
  }, [settingsData])

  const handleSaveReviewReward = async () => {
    setIsSavingReward(true)
    try {
      await settingService.updateSetting('STOREFRONT_REVIEW_REWARD_CONFIG', JSON.stringify(rewardForm))
      await refetchSettings()
      toast.success('Pengaturan Bonus Saldo Ulasan berhasil disimpan!')
    } catch (err: any) {
      toast.error(err.message || 'Gagal menyimpan pengaturan bonus ulasan')
    } finally {
      setIsSavingReward(false)
    }
  }

  const { data: activeBots, refetch: refetchBots, isFetching: isFetchingBots } = useQuery({
    queryKey: ['active-bots'],
    queryFn: () => settingService.getActiveBots(),
    enabled: !!auth.tenant?.accessToken,
    refetchInterval: 5000,
  })

  useEffect(() => {
    const saved = localStorage.getItem('local_target_bot') || ''
    setSavedBot(saved)
    setPendingBot(saved)
  }, [])

  const hasUnsavedChange = pendingBot !== savedBot

  const handleSaveBot = () => {
    if (pendingBot) {
      localStorage.setItem('local_target_bot', pendingBot)
    } else {
      localStorage.removeItem('local_target_bot')
    }
    setSavedBot(pendingBot)
    toast.success(
      pendingBot
        ? `Bot "${pendingBot}" berhasil dipilih sebagai eksekutor lokal.`
        : 'Pilihan bot direset ke Default (beban terendah).'
    )
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8 max-w-4xl">
      <div className="flex items-center gap-2">
        <House className="size-6 text-primary" />
        <h1 className="scroll-m-20 text-4xl font-extrabold tracking-tight">Pengaturan Aplikasi</h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <PermissionGate permission="landing.view">
          <Card className="border-primary/50 bg-primary/5 flex flex-col">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-primary">
                <LayoutTemplate className="size-5" />
                Landing Page CMS
              </CardTitle>
              <CardDescription>Kustomisasi hero, fitur, testimoni, FAQ, navbar, dan footer website Anda.</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <Button asChild className="w-full">
                <Link to="/dashboard/setting/landing">Buka Pengaturan Landing Page</Link>
              </Button>
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate permission="content.view">
          <Card className="border-primary/50 bg-primary/5 flex flex-col">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-primary">
                <BookOpen className="size-5" />
                Tutorial
              </CardTitle>
              <CardDescription>Kelola video tutorial dan panduan penggunaan untuk ditampilkan ke user.</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <Button asChild className="w-full">
                <Link to="/dashboard/setting/tutorial">Kelola Tutorial</Link>
              </Button>
            </CardContent>
          </Card>

          <Card className="border-primary/50 bg-primary/5 flex flex-col">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-primary">
                <FileText className="size-5" />
                Artikel / Blog
              </CardTitle>
              <CardDescription>Buat dan kelola artikel atau blog post untuk ditampilkan di landing page.</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto">
              <Button asChild className="w-full">
                <Link to="/dashboard/setting/article">Kelola Artikel</Link>
              </Button>
            </CardContent>
          </Card>
        </PermissionGate>
      </div>

      <div className="border-t pt-8 mt-4">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="size-5 text-primary" />
              Pengeksekusi Bot Lokal
            </CardTitle>
            <CardDescription>
              Pilih perangkat bot lokal yang sedang berjalan di komputer ini untuk menangani aksi manual (Reset Password, TV PIN, dll.).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-3">

              {/* Badge bot yang sedang aktif tersimpan */}
              {savedBot ? (
                <div className="flex items-center gap-2 rounded-md bg-primary/10 border border-primary/30 px-3 py-2 text-sm">
                  <CheckCircle2 className="size-4 text-primary shrink-0" />
                  <span>Bot aktif di browser ini: <strong>{savedBot}</strong></span>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-md bg-muted/50 border border-border px-3 py-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="size-4 shrink-0" />
                  <span>Bot aktif di browser ini: <strong>Default (Bot Utama / Beban Terendah)</strong></span>
                </div>
              )}

              {/* Dropdown pilihan */}
              <div className="flex items-center gap-2">
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  value={pendingBot}
                  onChange={(e) => setPendingBot(e.target.value)}
                >
                  <option value="">Default (Bot Utama / Beban Terendah)</option>
                  {activeBots?.map((bot) => (
                    <option key={bot.name} value={bot.name}>
                      {bot.name}{bot.is_primary ? ' 👑 (Primary)' : ''}
                    </option>
                  ))}
                </select>
                <button
                  title="Refresh daftar bot aktif"
                  onClick={() => refetchBots()}
                  className="shrink-0 p-2 rounded-md border border-input hover:bg-muted transition-colors"
                >
                  <RefreshCw className={`size-4 ${isFetchingBots ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <p className="text-xs text-muted-foreground">
                Bot harus terhubung ke server agar muncul di pilihan. Tekan tombol refresh jika baru saja menyalakan bot.
              </p>

              {/* Tombol simpan */}
              <Button
                onClick={handleSaveBot}
                disabled={!hasUnsavedChange}
                className="w-full"
              >
                {hasUnsavedChange ? 'Simpan Pilihan' : 'Pilihan Sudah Tersimpan ✓'}
              </Button>

              {hasUnsavedChange && (
                <p className="text-xs text-amber-500 text-center">
                  ⚠ Pilihan belum disimpan. Klik "Simpan Pilihan" untuk mengkonfirmasi.
                </p>
              )}

            </div>
          </CardContent>
        </Card>

        {hasSettingView && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Gift className="size-5 text-primary" />
                Program Bonus Poin Ulasan (Review-to-Earn)
              </CardTitle>
              <CardDescription>
                Atur nominal dasar Poin Belanja (1 Poin = Rp 1) saat customer menulis ulasan. Customer bebas memilih 1x Lifetime, 2x (7 Hari), atau 3x (3 Hari) + ekstra pertama Lifetime.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex flex-wrap items-center gap-6">
                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rewardForm.enabled}
                    onChange={(e) => setRewardForm({ ...rewardForm, enabled: e.target.checked })}
                    className="size-4"
                  />
                  <span>Aktifkan Bonus Poin Ulasan</span>
                </label>

                <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rewardForm.require_used_status}
                    onChange={(e) => setRewardForm({ ...rewardForm, require_used_status: e.target.checked })}
                    className="size-4"
                  />
                  <span>Wajib Voucher Sudah Diredeem (USED)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Pengali Event Dasar</label>
                  <select
                    value={rewardForm.multiplier}
                    onChange={(e) => setRewardForm({ ...rewardForm, multiplier: Number(e.target.value) })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value={1}>1x (Normal)</option>
                    <option value={2}>2x (Double Reward Event)</option>
                    <option value={3}>3x (Super Event)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Min. Karakter Komentar</label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={rewardForm.min_comment_length}
                    onChange={(e) => setRewardForm({ ...rewardForm, min_comment_length: Number(e.target.value || 0) })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Batas Harian / Akun</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={rewardForm.daily_reward_limit}
                    onChange={(e) => setRewardForm({ ...rewardForm, daily_reward_limit: Number(e.target.value || 1) })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Ekstra Ulasan Pertama (Poin Lifetime)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={rewardForm.first_review_bonus}
                    onChange={(e) => setRewardForm({ ...rewardForm, first_review_bonus: Number(e.target.value || 0) })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Maks. Diskon Pakai Poin (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={rewardForm.max_points_discount_percent}
                    onChange={(e) =>
                      setRewardForm({
                        ...rewardForm,
                        max_points_discount_percent: Math.min(100, Math.max(1, Number(e.target.value || 100))),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Min. Belanja Pakai Poin (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={rewardForm.min_order_for_points}
                    onChange={(e) =>
                      setRewardForm({
                        ...rewardForm,
                        min_order_for_points: Math.max(0, Number(e.target.value || 0)),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-2">Nominal Dasar Poin 1x (Lifetime) per Tier Harga Bayar</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {rewardForm.tiers.map((tier, idx) => (
                    <div key={idx} className="p-3 rounded-lg border border-border bg-muted/30 space-y-1.5">
                      <p className="text-xs font-semibold text-muted-foreground">
                        {tier.max_price === null
                          ? `>= Rp ${tier.min_price.toLocaleString('id-ID')}`
                          : `Rp ${tier.min_price.toLocaleString('id-ID')} - Rp ${tier.max_price.toLocaleString('id-ID')}`}
                      </p>
                      <input
                        type="number"
                        min={0}
                        step={50}
                        value={tier.reward}
                        onChange={(e) => {
                          const next = [...rewardForm.tiers]
                          next[idx] = { ...next[idx], reward: Number(e.target.value || 0) }
                          setRewardForm({ ...rewardForm, tiers: next })
                        }}
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-bold"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-1">
                  Cut-off Tanggal Transaksi (ISO UTC, kosongkan jika semua pesanan lama boleh dapat bonus)
                </label>
                <input
                  type="text"
                  value={rewardForm.eligible_after_iso || ''}
                  onChange={(e) =>
                    setRewardForm({
                      ...rewardForm,
                      eligible_after_iso: e.target.value.trim() || null,
                    })
                  }
                  placeholder="2026-12-21T00:00:00.000Z"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-mono"
                />
              </div>

              <Button onClick={handleSaveReviewReward} disabled={isSavingReward} className="gap-2">
                {isSavingReward ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Simpan Pengaturan Bonus Ulasan
              </Button>
            </CardContent>
          </Card>
        )}
      </div>

    </div>
  )
}
