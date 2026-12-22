import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { House, LayoutTemplate, Loader2, BookOpen, FileText, Bot, CheckCircle2, RefreshCw, Gift, Save, Coins, Sparkles } from 'lucide-react'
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

interface FirstTopupBonusConfigForm {
  enabled: boolean
  bonus_percent: number
  min_topup_amount: number
  max_bonus_points: number | null
}

const DEFAULT_TOPUP_BONUS_FORM: FirstTopupBonusConfigForm = {
  enabled: true,
  bonus_percent: 20,
  min_topup_amount: 10000,
  max_bonus_points: 50000,
}

interface MemberPopupConfigForm {
  enabled: boolean
  delay_ms: number
  cooldown_hours: number
  title: string
  subtitle: string
  cta_label: string
  dismiss_label: string
}

const DEFAULT_MEMBER_POPUP_FORM: MemberPopupConfigForm = {
  enabled: true,
  delay_ms: 500,
  cooldown_hours: 0,
  title: 'Masuk Member, Checkout Lebih Murah!',
  subtitle: 'Cukup 1 klik pakai Google untuk buka semua diskon:',
  cta_label: 'Masuk Google & Dapat Diskon',
  dismiss_label: 'Gamau diskon, saya mau order sebagai tamu aja',
}

function RouteComponent() {
  const auth = useAuth()
  // savedBot = apa yang sudah tersimpan di localStorage
  const [savedBot, setSavedBot] = useState<string>('')
  // pendingBot = pilihan sementara sebelum dikonfirmasi
  const [pendingBot, setPendingBot] = useState<string>('')
  const [rewardForm, setRewardForm] = useState<ReviewRewardConfigForm>(DEFAULT_REVIEW_REWARD_FORM)
  const [isSavingReward, setIsSavingReward] = useState(false)
  const [topupBonusForm, setTopupBonusForm] = useState<FirstTopupBonusConfigForm>(DEFAULT_TOPUP_BONUS_FORM)
  const [isSavingTopupBonus, setIsSavingTopupBonus] = useState(false)
  const [memberPopupForm, setMemberPopupForm] = useState<MemberPopupConfigForm>(DEFAULT_MEMBER_POPUP_FORM)
  const [isSavingMemberPopup, setIsSavingMemberPopup] = useState(false)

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
    if (raw) {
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
    }

    const rawTopupBonus = settingsData?.STOREFRONT_TOPUP_BONUS_CONFIG
    if (rawTopupBonus) {
      try {
        const parsedBonus = JSON.parse(rawTopupBonus)
        const rawMax = parsedBonus?.max_bonus_points
        const maxBonus =
          rawMax === null || rawMax === '' || rawMax === undefined
            ? rawMax === undefined
              ? DEFAULT_TOPUP_BONUS_FORM.max_bonus_points
              : null
            : Number(rawMax) > 0
              ? Math.round(Number(rawMax))
              : null
        setTopupBonusForm({
          enabled: parsedBonus?.enabled === undefined ? DEFAULT_TOPUP_BONUS_FORM.enabled : Boolean(parsedBonus.enabled),
          bonus_percent: Math.min(200, Math.max(0, Number(parsedBonus?.bonus_percent ?? DEFAULT_TOPUP_BONUS_FORM.bonus_percent))),
          min_topup_amount: Math.max(10000, Math.round(Number(parsedBonus?.min_topup_amount ?? DEFAULT_TOPUP_BONUS_FORM.min_topup_amount))),
          max_bonus_points: maxBonus,
        })
      } catch {
        // ignore invalid JSON
      }
    }

    const rawMemberPopup = settingsData?.STOREFRONT_MEMBER_POPUP_CONFIG
    if (rawMemberPopup) {
      try {
        const parsedPopup = JSON.parse(rawMemberPopup)
        setMemberPopupForm({
          enabled: parsedPopup?.enabled === undefined ? DEFAULT_MEMBER_POPUP_FORM.enabled : Boolean(parsedPopup.enabled),
          delay_ms: Math.min(10000, Math.max(0, Math.round(Number(parsedPopup?.delay_ms ?? DEFAULT_MEMBER_POPUP_FORM.delay_ms)))),
          cooldown_hours: Math.min(720, Math.max(0, Math.round(Number(parsedPopup?.cooldown_hours ?? DEFAULT_MEMBER_POPUP_FORM.cooldown_hours)))),
          title: String(parsedPopup?.title || '').trim() || DEFAULT_MEMBER_POPUP_FORM.title,
          subtitle: String(parsedPopup?.subtitle || '').trim() || DEFAULT_MEMBER_POPUP_FORM.subtitle,
          cta_label: String(parsedPopup?.cta_label || '').trim() || DEFAULT_MEMBER_POPUP_FORM.cta_label,
          dismiss_label: String(parsedPopup?.dismiss_label || '').trim() || DEFAULT_MEMBER_POPUP_FORM.dismiss_label,
        })
      } catch {
        // ignore invalid JSON
      }
    }
  }, [settingsData])

  const handleSaveMemberPopup = async () => {
    setIsSavingMemberPopup(true)
    try {
      await settingService.updateSetting('STOREFRONT_MEMBER_POPUP_CONFIG', JSON.stringify(memberPopupForm))
      await refetchSettings()
      toast.success('Pengaturan Popup Ajakan Member berhasil disimpan!')
    } catch (err: any) {
      toast.error(err.message || 'Gagal menyimpan pengaturan popup member')
    } finally {
      setIsSavingMemberPopup(false)
    }
  }

  const handleSaveTopupBonus = async () => {
    setIsSavingTopupBonus(true)
    try {
      await settingService.updateSetting('STOREFRONT_TOPUP_BONUS_CONFIG', JSON.stringify(topupBonusForm))
      await refetchSettings()
      toast.success('Pengaturan Bonus Top Up Pertama berhasil disimpan!')
    } catch (err: any) {
      toast.error(err.message || 'Gagal menyimpan pengaturan bonus top up')
    } finally {
      setIsSavingTopupBonus(false)
    }
  }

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

        {hasSettingView && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Coins className="size-5 text-primary" />
                Promo Bonus Top Up Pertama (Poin Lifetime)
              </CardTitle>
              <CardDescription>
                Berikan bonus Poin Belanja (aktif selamanya / Lifetime) 1 kali saat customer Google melakukan top up saldo pertama kali yang sukses dibayar.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={topupBonusForm.enabled}
                  onChange={(e) => setTopupBonusForm({ ...topupBonusForm, enabled: e.target.checked })}
                  className="size-4"
                />
                <span>Aktifkan Promo Bonus Top Up Pertama</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">
                    Persentase Bonus (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    step={1}
                    value={topupBonusForm.bonus_percent}
                    onChange={(e) =>
                      setTopupBonusForm({
                        ...topupBonusForm,
                        bonus_percent: Math.min(200, Math.max(0, Number(e.target.value || 0))),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">
                    Minimal Top Up (Rp)
                  </label>
                  <input
                    type="number"
                    min={10000}
                    step={5000}
                    value={topupBonusForm.min_topup_amount}
                    onChange={(e) =>
                      setTopupBonusForm({
                        ...topupBonusForm,
                        min_topup_amount: Math.max(10000, Number(e.target.value || 10000)),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">
                    Maksimal Bonus Poin (0 = tanpa batas)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={topupBonusForm.max_bonus_points ?? 0}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value || 0))
                      setTopupBonusForm({
                        ...topupBonusForm,
                        max_bonus_points: val > 0 ? val : null,
                      })
                    }}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-border bg-muted/30 text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground">Simulasi Perhitungan Promo Saat Ini:</p>
                <p>
                  • Top Up{' '}
                  <span className="font-bold text-foreground">
                    Rp {topupBonusForm.min_topup_amount.toLocaleString('id-ID')}
                  </span>{' '}
                  → Saldo Rp {topupBonusForm.min_topup_amount.toLocaleString('id-ID')} +{' '}
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    +
                    {(topupBonusForm.enabled
                      ? topupBonusForm.max_bonus_points && topupBonusForm.max_bonus_points > 0
                        ? Math.min(
                            Math.floor((topupBonusForm.min_topup_amount * topupBonusForm.bonus_percent) / 100),
                            topupBonusForm.max_bonus_points,
                          )
                        : Math.floor((topupBonusForm.min_topup_amount * topupBonusForm.bonus_percent) / 100)
                      : 0
                    ).toLocaleString('id-ID')}{' '}
                    Poin Lifetime
                  </span>
                </p>
                <p>
                  • Top Up <span className="font-bold text-foreground">Rp 300.000</span> →{' '}
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    +
                    {(topupBonusForm.enabled && 300000 >= topupBonusForm.min_topup_amount
                      ? topupBonusForm.max_bonus_points && topupBonusForm.max_bonus_points > 0
                        ? Math.min(
                            Math.floor((300000 * topupBonusForm.bonus_percent) / 100),
                            topupBonusForm.max_bonus_points,
                          )
                        : Math.floor((300000 * topupBonusForm.bonus_percent) / 100)
                      : 0
                    ).toLocaleString('id-ID')}{' '}
                    Poin Lifetime
                  </span>
                  {topupBonusForm.max_bonus_points
                    ? ` (dibatasi maks. ${topupBonusForm.max_bonus_points.toLocaleString('id-ID')} Poin)`
                    : ' (tanpa batas maksimal)'}
                </p>
              </div>

              <Button onClick={handleSaveTopupBonus} disabled={isSavingTopupBonus} className="gap-2">
                {isSavingTopupBonus ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Simpan Promo Top Up Pertama
              </Button>
            </CardContent>
          </Card>
        )}

        {hasSettingView && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="size-5 text-primary" />
                Popup Ajakan Gabung Member (Storefront)
              </CardTitle>
              <CardDescription>
                Muncul otomatis sebagai popup utama bagi pengunjung yang belum login Google. Popup Flash Sale baru akan tampil setelah pengunjung menutup popup ini atau jika sudah login.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={memberPopupForm.enabled}
                  onChange={(e) => setMemberPopupForm({ ...memberPopupForm, enabled: e.target.checked })}
                  className="size-4"
                />
                <span>Aktifkan Popup Utama Ajakan Login Member (untuk Guest)</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">
                    Delay Muncul (ms)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    step={100}
                    value={memberPopupForm.delay_ms}
                    onChange={(e) =>
                      setMemberPopupForm({
                        ...memberPopupForm,
                        delay_ms: Math.min(10000, Math.max(0, Number(e.target.value || 0))),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">
                    Cooldown Setelah Ditolak (Jam, 0 = per sesi browser)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    step={1}
                    value={memberPopupForm.cooldown_hours}
                    onChange={(e) =>
                      setMemberPopupForm({
                        ...memberPopupForm,
                        cooldown_hours: Math.min(720, Math.max(0, Number(e.target.value || 0))),
                      })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Judul Popup</label>
                  <input
                    type="text"
                    value={memberPopupForm.title}
                    onChange={(e) => setMemberPopupForm({ ...memberPopupForm, title: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Subjudul Popup</label>
                  <input
                    type="text"
                    value={memberPopupForm.subtitle}
                    onChange={(e) => setMemberPopupForm({ ...memberPopupForm, subtitle: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-muted-foreground block mb-1">
                      Teks Tombol Utama (CTA Google)
                    </label>
                    <input
                      type="text"
                      value={memberPopupForm.cta_label}
                      onChange={(e) => setMemberPopupForm({ ...memberPopupForm, cta_label: e.target.value })}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-muted-foreground block mb-1">
                      Teks Tombol Penolakan (Guest)
                    </label>
                    <input
                      type="text"
                      value={memberPopupForm.dismiss_label}
                      onChange={(e) => setMemberPopupForm({ ...memberPopupForm, dismiss_label: e.target.value })}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              <Button onClick={handleSaveMemberPopup} disabled={isSavingMemberPopup} className="gap-2">
                {isSavingMemberPopup ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Simpan Pengaturan Popup Member
              </Button>
            </CardContent>
          </Card>
        )}
      </div>

    </div>
  )
}
