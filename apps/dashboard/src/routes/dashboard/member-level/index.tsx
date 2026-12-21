import type {
  GoogleMemberLevelRow,
  MemberLevelBadgeTheme,
  MemberLevelDefinition,
  MemberLevelRulesConfig,
} from '@/dashboard/services/member-level.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Crown,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/dashboard/components/ui/badge'
import { Button } from '@/dashboard/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/dashboard/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'
import { Input } from '@/dashboard/components/ui/input'
import { Label } from '@/dashboard/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/dashboard/components/ui/select'
import { Switch } from '@/dashboard/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/dashboard/components/ui/tabs'
import { Textarea } from '@/dashboard/components/ui/textarea'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { formatRupiah } from '@/dashboard/lib/currency.util'
import { can } from '@/dashboard/lib/permission'
import { MemberLevelServiceGenerator } from '@/dashboard/services/member-level.service'

export const Route = createFileRoute('/dashboard/member-level/')({
  component: MemberLevelPage,
})

const THEME_OPTIONS: Array<{
  value: MemberLevelBadgeTheme
  label: string
  badgeClass: string
  cardClass: string
}> = [
  {
    value: 'white',
    label: 'Default Tema (Normal Terang / Gelap)',
    badgeClass: 'bg-white/10 text-zinc-200 border-zinc-400/35',
    cardClass: 'bg-muted/40 border-border text-foreground',
  },
  {
    value: 'slate',
    label: 'Slate',
    badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
    cardClass: 'bg-gradient-to-br from-zinc-800 via-zinc-900 to-slate-950 border-zinc-700/60 text-white',
  },
  {
    value: 'amber',
    label: 'Amber Gold (Prioritas)',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/35',
    cardClass: 'bg-gradient-to-br from-amber-600/90 via-amber-800 to-stone-950 border-amber-500/50 text-white',
  },
  {
    value: 'emerald',
    label: 'Emerald (Solitaire)',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35',
    cardClass: 'bg-gradient-to-br from-emerald-700 via-teal-900 to-slate-950 border-emerald-500/50 text-white',
  },
  {
    value: 'violet',
    label: 'Violet Obsidian (Private)',
    badgeClass: 'bg-violet-500/15 text-violet-400 border-violet-500/35',
    cardClass: 'bg-gradient-to-br from-violet-700 via-purple-950 to-slate-950 border-violet-500/50 text-white',
  },
  {
    value: 'blue',
    label: 'Sapphire Blue',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/35',
    cardClass: 'bg-gradient-to-br from-sky-700 via-blue-900 to-slate-950 border-sky-500/50 text-white',
  },
]

function getThemeMeta(theme?: string | null) {
  return THEME_OPTIONS.find(t => t.value === theme) || THEME_OPTIONS[0]
}

interface LevelFormState {
  name: string
  description: string
  min_orders: number
  max_orders: string
  discount_percent: number
  max_discount_amount: string
  review_bonus_percent: number
  allow_stack_promo: boolean
  allow_stack_flash_sale: boolean
  badge_theme: MemberLevelBadgeTheme
  custom_benefits: string[]
  sort_order: number
  is_active: boolean
}

const EMPTY_LEVEL_FORM: LevelFormState = {
  name: '',
  description: '',
  min_orders: 0,
  max_orders: '',
  discount_percent: 0,
  max_discount_amount: '',
  review_bonus_percent: 0,
  allow_stack_promo: true,
  allow_stack_flash_sale: false,
  badge_theme: 'emerald',
  custom_benefits: [''],
  sort_order: 1,
  is_active: true,
}

function MemberLevelPage() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const canEdit = can('product.edit', auth.tenant)
  const canCreate = can('product.create', auth.tenant)
  const canDelete = can('product.delete', auth.tenant)
  const accessToken = auth.tenant?.accessToken || ''
  const tenantId = auth.tenant?.id || ''

  const service = useMemo(
    () => MemberLevelServiceGenerator(API_URL, accessToken, tenantId),
    [accessToken, tenantId],
  )

  const [activeTab, setActiveTab] = useState<'levels' | 'rules' | 'members'>('levels')
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [levelForm, setLevelForm] = useState<LevelFormState>(EMPTY_LEVEL_FORM)
  const [newBenefitDraft, setNewBenefitDraft] = useState('')

  const [rulesForm, setRulesForm] = useState<MemberLevelRulesConfig>({
    enabled: true,
    count_basis: 'ORDER',
    min_paid_amount_to_count: 1,
    inactivity_downgrade_enabled: true,
    inactivity_downgrade_days: 35,
    inactivity_warning_days: 7,
    inactivity_recovery_mode: 'INSTANT_REACTIVATE',
  })

  // Member override search & dialog
  const [memberSearch, setMemberSearch] = useState('')
  const [memberLevelFilter, setMemberLevelFilter] = useState('ALL')
  const [memberPage, setMemberPage] = useState(1)
  const [overrideTarget, setOverrideTarget] = useState<GoogleMemberLevelRow | null>(null)
  const [overrideLevelId, setOverrideLevelId] = useState<string>('AUTO')
  const [overrideExempt, setOverrideExempt] = useState<boolean>(true)

  const { data: overview, isLoading } = useQuery({
    queryKey: ['memberLevelsOverview', tenantId],
    queryFn: ({ signal }) => service.getOverview(signal),
    enabled: Boolean(accessToken && tenantId),
  })

  useEffect(() => {
    if (overview?.rules) {
      setRulesForm(overview.rules)
    }
  }, [overview?.rules])

  const { data: membersData, isLoading: isLoadingMembers } = useQuery({
    queryKey: ['memberLevelsMembers', tenantId, memberSearch, memberLevelFilter, memberPage],
    queryFn: ({ signal }) =>
      service.listMembers(
        {
          search: memberSearch.trim() || undefined,
          level_id: memberLevelFilter !== 'ALL' ? memberLevelFilter : undefined,
          page: memberPage,
          limit: 20,
        },
        signal,
      ),
    enabled: Boolean(accessToken && tenantId && activeTab === 'members'),
  })

  const saveLevelMutation = useMutation({
    mutationFn: async () => {
      const minOrd = Math.max(0, Number(levelForm.min_orders || 0))
      const maxOrd = levelForm.max_orders.trim() ? Number(levelForm.max_orders) : null
      if (maxOrd !== null && maxOrd < minOrd) {
        throw new Error('Maksimal order tidak boleh lebih kecil dari minimal order')
      }
      const cleanBenefits = levelForm.custom_benefits.map(b => b.trim()).filter(Boolean)
      const payload: Partial<MemberLevelDefinition> = {
        name: levelForm.name.trim(),
        description: levelForm.description.trim() || null,
        min_orders: minOrd,
        max_orders: maxOrd,
        discount_percent: Math.min(50, Math.max(0, Number(levelForm.discount_percent || 0))),
        max_discount_amount: levelForm.max_discount_amount.trim()
          ? Number(levelForm.max_discount_amount)
          : null,
        review_bonus_percent: Math.max(0, Number(levelForm.review_bonus_percent || 0)),
        allow_stack_promo: levelForm.allow_stack_promo,
        allow_stack_flash_sale: levelForm.allow_stack_flash_sale,
        badge_theme: levelForm.badge_theme,
        custom_benefits: cleanBenefits,
        sort_order: Math.max(1, Number(levelForm.sort_order || 1)),
        is_active: levelForm.is_active,
      }
      if (editingLevelId) {
        return service.updateLevel(editingLevelId, payload)
      }
      return service.createLevel(payload)
    },
    onSuccess: () => {
      toast.success(editingLevelId ? 'Level nasabah diperbarui!' : 'Level nasabah baru ditambahkan!')
      setIsDialogOpen(false)
      queryClient.invalidateQueries({ queryKey: ['memberLevelsOverview'] })
      queryClient.invalidateQueries({ queryKey: ['memberLevelsMembers'] })
    },
    onError: (err: any) => {
      toast.error(err.message || 'Gagal menyimpan level nasabah')
    },
  })

  const deleteLevelMutation = useMutation({
    mutationFn: (id: string) => service.deleteLevel(id),
    onSuccess: () => {
      toast.success('Level nasabah berhasil dihapus')
      queryClient.invalidateQueries({ queryKey: ['memberLevelsOverview'] })
    },
    onError: (err: any) => {
      toast.error(err.message || 'Gagal menghapus level')
    },
  })

  const saveRulesMutation = useMutation({
    mutationFn: () => service.updateRules(rulesForm),
    onSuccess: () => {
      toast.success('Aturan perhitungan order & downgrade 35 hari disimpan!')
      queryClient.invalidateQueries({ queryKey: ['memberLevelsOverview'] })
      queryClient.invalidateQueries({ queryKey: ['memberLevelsMembers'] })
    },
    onError: (err: any) => {
      toast.error(err.message || 'Gagal menyimpan aturan level')
    },
  })

  const overrideMutation = useMutation({
    mutationFn: () => {
      if (!overrideTarget) throw new Error('Customer tidak dipilih')
      return service.overrideMemberLevel(overrideTarget.id, {
        manual_member_level_id: overrideLevelId === 'AUTO' ? null : overrideLevelId,
        manual_level_exempt_downgrade: overrideExempt,
        reset_penalty: true,
      })
    },
    onSuccess: () => {
      toast.success('Level member berhasil diperbarui!')
      setOverrideTarget(null)
      queryClient.invalidateQueries({ queryKey: ['memberLevelsMembers'] })
      queryClient.invalidateQueries({ queryKey: ['memberLevelsOverview'] })
    },
    onError: (err: any) => {
      toast.error(err.message || 'Gagal mengubah level member')
    },
  })

  const openCreateDialog = () => {
    const nextSort = (overview?.levels?.length || 0) + 1
    setEditingLevelId(null)
    setLevelForm({
      ...EMPTY_LEVEL_FORM,
      sort_order: nextSort,
      custom_benefits: ['Diskon spesial semua produk otomatis saat checkout'],
    })
    setNewBenefitDraft('')
    setIsDialogOpen(true)
  }

  const openEditDialog = (lv: MemberLevelDefinition) => {
    setEditingLevelId(lv.id)
    setLevelForm({
      name: lv.name,
      description: lv.description || '',
      min_orders: lv.min_orders,
      max_orders: lv.max_orders !== null && lv.max_orders !== undefined ? String(lv.max_orders) : '',
      discount_percent: lv.discount_percent,
      max_discount_amount:
        lv.max_discount_amount !== null && lv.max_discount_amount !== undefined
          ? String(lv.max_discount_amount)
          : '',
      review_bonus_percent: lv.review_bonus_percent || 0,
      allow_stack_promo: lv.allow_stack_promo,
      allow_stack_flash_sale: lv.allow_stack_flash_sale,
      badge_theme: lv.badge_theme,
      custom_benefits: lv.custom_benefits.length > 0 ? [...lv.custom_benefits] : [],
      sort_order: lv.sort_order,
      is_active: lv.is_active,
    })
    setNewBenefitDraft('')
    setIsDialogOpen(true)
  }

  const handleAddBenefit = () => {
    const clean = newBenefitDraft.trim()
    if (!clean) return
    setLevelForm(prev => ({
      ...prev,
      custom_benefits: [...prev.custom_benefits, clean],
    }))
    setNewBenefitDraft('')
  }

  const levels = overview?.levels || []
  const stats = overview?.stats

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight flex items-center gap-2.5">
            <Crown className="size-6 text-amber-500" />
            Level Nasabah (Google Member Tiers)
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Kelola tingkatan loyalitas member Google, diskon otomatis semua produk, custom benefit, dan aturan turun level 35 hari.
          </p>
        </div>
        {canCreate && (
          <Button onClick={openCreateDialog} className="gap-2 cursor-pointer shrink-0">
            <Plus className="size-4" />
            Tambah Level Baru
          </Button>
        )}
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-semibold">Total Member Google</p>
            <p className="text-2xl font-black mt-1">{(stats?.total_google_members ?? 0).toLocaleString('id-ID')}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-semibold">Total Diskon Level</p>
            <p className="text-2xl font-black text-emerald-400 mt-1">
              {formatRupiah(stats?.total_member_discount_given ?? 0)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-semibold">Order Pakai Diskon</p>
            <p className="text-2xl font-black mt-1">{(stats?.discounted_voucher_count ?? 0).toLocaleString('id-ID')}x</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-semibold">H-7 Turun Level</p>
            <p className="text-2xl font-black text-amber-400 mt-1">
              {(stats?.warning_downgrade_count ?? 0).toLocaleString('id-ID')}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-semibold">Sedang Turun Level</p>
            <p className="text-2xl font-black text-rose-400 mt-1">
              {(stats?.downgraded_count ?? 0).toLocaleString('id-ID')}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={v => setActiveTab(v as any)}>
        <TabsList>
          <TabsTrigger value="levels" className="gap-1.5 cursor-pointer">
            <Award className="size-4" /> Tingkatan &amp; Custom Benefit
          </TabsTrigger>
          <TabsTrigger value="rules" className="gap-1.5 cursor-pointer">
            <Clock className="size-4" /> Aturan Order &amp; 35 Hari
          </TabsTrigger>
          <TabsTrigger value="members" className="gap-1.5 cursor-pointer">
            <Users className="size-4" /> Member &amp; Manual Override
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: LEVELS & CUSTOM BENEFITS */}
        <TabsContent value="levels" className="mt-4">
          {isLoading ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="size-8 animate-spin text-primary" />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {levels.map((lv) => {
                const theme = getThemeMeta(lv.badge_theme)
                return (
                  <Card key={lv.id} className={!lv.is_active ? 'opacity-60' : ''}>
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="outline" className={theme.badgeClass}>
                              {lv.name}
                            </Badge>
                            {!lv.is_active && (
                              <Badge variant="secondary">Nonaktif</Badge>
                            )}
                            <span className="text-xs text-muted-foreground font-semibold">
                              • {(lv.member_count ?? 0).toLocaleString('id-ID')} member
                            </span>
                          </div>
                          <CardDescription className="text-xs">
                            {lv.description || '-'}
                          </CardDescription>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {canEdit && (
                            <Button
                              size="icon"
                              variant="outline"
                              className="size-8 cursor-pointer"
                              onClick={() => openEditDialog(lv)}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                          )}
                          {canDelete && lv.min_orders > 0 && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-8 text-rose-400 hover:text-rose-300 cursor-pointer"
                              onClick={() => deleteLevelMutation.mutate(lv.id)}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {/* Visual Mini Card Preview */}
                      <div className={`rounded-2xl p-4 bg-gradient-to-br border shadow-sm ${theme.cardClass}`}>
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-[10px] uppercase tracking-widest opacity-75 font-bold">Kartu Member</p>
                            <p className="text-lg font-black">{lv.name}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-2xl font-black">
                              {lv.discount_percent > 0 ? `-${lv.discount_percent}%` : '0%'}
                            </p>
                            <p className="text-[10px] opacity-80 uppercase">Semua Produk</p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-xs mt-3 pt-2.5 border-t border-white/15">
                          <span>
                            Syarat Order:{' '}
                            <strong>
                              {lv.max_orders !== null
                                ? `${lv.min_orders} – ${lv.max_orders} order`
                                : `≥ ${lv.min_orders} order`}
                            </strong>
                          </span>
                          {lv.review_bonus_percent > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-bold">
                              +{lv.review_bonus_percent}% Poin Ulasan
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Rules badges */}
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <Badge variant="secondary">
                          Promo: {lv.allow_stack_promo ? 'Boleh Gabung' : 'Tidak Gabung'}
                        </Badge>
                        <Badge variant="secondary">
                          Flash Sale: {lv.allow_stack_flash_sale ? 'Boleh Gabung' : 'Tidak Gabung'}
                        </Badge>
                        {lv.max_discount_amount ? (
                          <Badge variant="secondary">
                            Maks Potongan: {formatRupiah(lv.max_discount_amount)}
                          </Badge>
                        ) : null}
                      </div>

                      {/* Custom Benefits */}
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Daftar Custom Benefit:
                        </p>
                        {lv.custom_benefits.length === 0 ? (
                          <p className="text-xs text-muted-foreground italic">Belum ada custom benefit.</p>
                        ) : (
                          <ul className="space-y-1">
                            {lv.custom_benefits.map((b, idx) => (
                              <li key={idx} className="text-xs flex items-start gap-2">
                                <CheckCircle2 className="size-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                <span>{b}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 2: RULES & 35-DAY DOWNGRADE */}
        <TabsContent value="rules" className="mt-4">
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="size-5 text-primary" />
                Aturan Perhitungan Order &amp; Penurunan Level 35 Hari
              </CardTitle>
              <CardDescription>
                Atur bagaimana jumlah order dihitung, anti-farming order gratis, serta aturan turun 1 tingkat saat customer tidak order.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex items-center justify-between p-3.5 rounded-xl border border-border">
                <div>
                  <p className="text-sm font-bold">Aktifkan Sistem Level Nasabah</p>
                  <p className="text-xs text-muted-foreground">
                    Jika dimatikan, diskon otomatis member tidak diberlakukan saat checkout.
                  </p>
                </div>
                <Switch
                  checked={rulesForm.enabled}
                  onCheckedChange={checked => setRulesForm(prev => ({ ...prev, enabled: checked }))}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Basis Perhitungan Order</Label>
                  <Select
                    value={rulesForm.count_basis}
                    onValueChange={v => setRulesForm(prev => ({ ...prev, count_basis: v as 'VOUCHER' | 'ORDER' }))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="VOUCHER">Per Voucher Item (PAID)</SelectItem>
                      <SelectItem value="ORDER">Per Invoice / Transaksi (PAID)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Min. Harga Bayar Terhitung (Rp)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={rulesForm.min_paid_amount_to_count}
                    onChange={e =>
                      setRulesForm(prev => ({
                        ...prev,
                        min_paid_amount_to_count: Math.max(0, Number(e.target.value || 0)),
                      }))
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Set `1` agar order gratis Rp 0 tidak dihitung farming level.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold flex items-center gap-1.5">
                      <AlertTriangle className="size-4 text-amber-400" />
                      Turun 1 Tingkat Jika Tidak Ada Order
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Customer di atas Reguler otomatis turun 1 tingkat tiap kelipatan hari inaktif.
                    </p>
                  </div>
                  <Switch
                    checked={rulesForm.inactivity_downgrade_enabled}
                    onCheckedChange={checked =>
                      setRulesForm(prev => ({ ...prev, inactivity_downgrade_enabled: checked }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Hari Inaktif (Default 35)</Label>
                    <Input
                      type="number"
                      min={7}
                      max={365}
                      value={rulesForm.inactivity_downgrade_days}
                      onChange={e =>
                        setRulesForm(prev => ({
                          ...prev,
                          inactivity_downgrade_days: Math.max(7, Number(e.target.value || 35)),
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Banner FOMO H-?</Label>
                    <Input
                      type="number"
                      min={1}
                      max={30}
                      value={rulesForm.inactivity_warning_days}
                      onChange={e =>
                        setRulesForm(prev => ({
                          ...prev,
                          inactivity_warning_days: Math.max(1, Number(e.target.value || 7)),
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Mode Naik Kembali</Label>
                    <Select
                      value={rulesForm.inactivity_recovery_mode}
                      onValueChange={v =>
                        setRulesForm(prev => ({
                          ...prev,
                          inactivity_recovery_mode: v as 'INSTANT_REACTIVATE' | 'STRICT_STEP',
                        }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="INSTANT_REACTIVATE">Reaktivasi 1x Order</SelectItem>
                        <SelectItem value="STRICT_STEP">Kumpul Order Ulang</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {canEdit && (
                <Button
                  onClick={() => saveRulesMutation.mutate()}
                  disabled={saveRulesMutation.isPending}
                  className="gap-2 cursor-pointer"
                >
                  {saveRulesMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                  Simpan Aturan Level
                </Button>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: MEMBERS & MANUAL OVERRIDE */}
        <TabsContent value="members" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Member Google &amp; Manual Override</CardTitle>
                  <CardDescription>
                    Lihat tingkatan nasabah tiap akun Google saat ini atau atur/pin level secara manual untuk Reseller &amp; VIP.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="relative w-56">
                    <Search className="size-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                    <Input
                      placeholder="Cari nama/email/WA..."
                      value={memberSearch}
                      onChange={e => {
                        setMemberSearch(e.target.value)
                        setMemberPage(1)
                      }}
                      className="pl-8 h-9 text-xs"
                    />
                  </div>
                  <Select value={memberLevelFilter} onValueChange={v => { setMemberLevelFilter(v); setMemberPage(1) }}>
                    <SelectTrigger className="w-44 h-9 text-xs">
                      <SelectValue placeholder="Filter Level" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Level</SelectItem>
                      {levels.map(lv => (
                        <SelectItem key={lv.id} value={lv.id}>{lv.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {isLoadingMembers ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="size-6 animate-spin text-primary" />
                </div>
              ) : !membersData?.items?.length ? (
                <p className="text-sm text-muted-foreground text-center py-10">
                  Belum ada member Google yang cocok.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {membersData.items.map((m) => {
                    const st = m.level_status
                    const lv = st.current_level
                    const theme = getThemeMeta(lv?.badge_theme)
                    return (
                      <div
                        key={m.id}
                        className="p-3.5 rounded-xl border border-border bg-muted/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm truncate">{m.full_name}</span>
                            {lv && (
                              <Badge variant="outline" className={theme.badgeClass}>
                                {lv.name} ({lv.discount_percent}%)
                              </Badge>
                            )}
                            {st.is_manual_override && (
                              <Badge variant="secondary" className="text-[10px]">
                                Manual Pin
                              </Badge>
                            )}
                            {st.is_downgraded && (
                              <Badge variant="outline" className="bg-rose-500/15 text-rose-400 border-rose-500/35 text-[10px]">
                                Turun {st.downgrade_steps} Tingkat
                              </Badge>
                            )}
                            {st.is_downgrade_warning && st.days_until_downgrade !== null && (
                              <Badge variant="outline" className="bg-amber-500/15 text-amber-400 border-amber-500/35 text-[10px]">
                                Turun dlm {st.days_until_downgrade}h
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground truncate">
                            {m.email} {m.whatsapp ? `• ${m.whatsapp}` : ''} • Order Lunas: <strong>{st.paid_orders_count}x</strong> • Belanja: {formatRupiah(m.total_spent)}
                          </p>
                        </div>

                        {canEdit && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="shrink-0 text-xs cursor-pointer gap-1.5"
                            onClick={() => {
                              setOverrideTarget(m)
                              setOverrideLevelId(m.manual_member_level_id || 'AUTO')
                              setOverrideExempt(m.manual_level_exempt_downgrade !== false)
                            }}
                          >
                            <Sparkles className="size-3.5" />
                            Atur Level
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog Create/Edit Level + Live Preview */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingLevelId ? 'Edit Level Nasabah' : 'Tambah Level Nasabah Baru'}</DialogTitle>
            <DialogDescription>
              Atur nama tingkatan, syarat order, potongan harga otomatis, serta daftar custom benefit.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Live Preview */}
            <div className={`rounded-2xl p-4 border ${getThemeMeta(levelForm.badge_theme).cardClass}`}>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[10px] uppercase tracking-widest opacity-80">Preview Kartu Customer</p>
                  <p className="text-lg font-black">{levelForm.name || 'Nama Level'}</p>
                </div>
                <p className="text-2xl font-black">-{levelForm.discount_percent || 0}%</p>
              </div>
              {levelForm.custom_benefits.filter(Boolean).length > 0 && (
                <p className="text-xs opacity-90 mt-2 truncate">
                  ✓ {levelForm.custom_benefits.filter(Boolean)[0]}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Nama Level</Label>
                <Input
                  value={levelForm.name}
                  onChange={e => setLevelForm(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="cth: Nasabah Solitaire"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Tema Warna Kartu</Label>
                <Select
                  value={levelForm.badge_theme}
                  onValueChange={v => setLevelForm(prev => ({ ...prev, badge_theme: v as MemberLevelBadgeTheme }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {THEME_OPTIONS.map(opt => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Deskripsi Singkat</Label>
              <Textarea
                rows={2}
                value={levelForm.description}
                onChange={e => setLevelForm(prev => ({ ...prev, description: e.target.value }))}
                placeholder="Penjelasan singkat syarat & keuntungan level ini..."
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Min. Order</Label>
                <Input
                  type="number"
                  min={0}
                  value={levelForm.min_orders}
                  onChange={e => setLevelForm(prev => ({ ...prev, min_orders: Number(e.target.value || 0) }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Maks. Order (Opsional)</Label>
                <Input
                  type="number"
                  min={0}
                  value={levelForm.max_orders}
                  onChange={e => setLevelForm(prev => ({ ...prev, max_orders: e.target.value }))}
                  placeholder="Tak terbatas"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Diskon Produk (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  value={levelForm.discount_percent}
                  onChange={e => setLevelForm(prev => ({ ...prev, discount_percent: Number(e.target.value || 0) }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Bonus Poin Ulasan (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={500}
                  value={levelForm.review_bonus_percent}
                  onChange={e => setLevelForm(prev => ({ ...prev, review_bonus_percent: Number(e.target.value || 0) }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Maks. Potongan per Transaksi (Rp, opsional)</Label>
                <Input
                  type="number"
                  min={0}
                  value={levelForm.max_discount_amount}
                  onChange={e => setLevelForm(prev => ({ ...prev, max_discount_amount: e.target.value }))}
                  placeholder="Kosongkan = tanpa batas"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Urutan Tampil</Label>
                <Input
                  type="number"
                  min={1}
                  value={levelForm.sort_order}
                  onChange={e => setLevelForm(prev => ({ ...prev, sort_order: Number(e.target.value || 1) }))}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={levelForm.allow_stack_promo}
                  onChange={e => setLevelForm(prev => ({ ...prev, allow_stack_promo: e.target.checked }))}
                />
                <span>Boleh digabung dengan Kode Promo</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={levelForm.allow_stack_flash_sale}
                  onChange={e => setLevelForm(prev => ({ ...prev, allow_stack_flash_sale: e.target.checked }))}
                />
                <span>Boleh digabung dengan Harga Flash Sale</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={levelForm.is_active}
                  onChange={e => setLevelForm(prev => ({ ...prev, is_active: e.target.checked }))}
                />
                <span>Aktifkan Level Ini</span>
              </label>
            </div>

            {/* Custom Benefits Editor */}
            <div className="space-y-2 pt-2 border-t border-border">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Custom Benefit Tampilan Pembeli
              </Label>
              <div className="space-y-2">
                {levelForm.custom_benefits.map((benefit, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Input
                      value={benefit}
                      onChange={e => {
                        const next = [...levelForm.custom_benefits]
                        next[idx] = e.target.value
                        setLevelForm(prev => ({ ...prev, custom_benefits: next }))
                      }}
                      className="text-xs"
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8 text-rose-400 shrink-0 cursor-pointer"
                      onClick={() =>
                        setLevelForm(prev => ({
                          ...prev,
                          custom_benefits: prev.custom_benefits.filter((_, i) => i !== idx),
                        }))
                      }
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  value={newBenefitDraft}
                  onChange={e => setNewBenefitDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleAddBenefit()
                    }
                  }}
                  placeholder="Tambah benefit baru (cth: Prioritas CS 24 Jam)..."
                  className="text-xs"
                />
                <Button type="button" variant="outline" size="sm" onClick={handleAddBenefit} className="cursor-pointer shrink-0">
                  + Tambah
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>Batal</Button>
            <Button
              onClick={() => saveLevelMutation.mutate()}
              disabled={saveLevelMutation.isPending || !levelForm.name.trim()}
              className="gap-2 cursor-pointer"
            >
              {saveLevelMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              Simpan Level
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Manual Override Customer */}
      <Dialog open={Boolean(overrideTarget)} onOpenChange={open => { if (!open) setOverrideTarget(null) }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Manual Override Level Member</DialogTitle>
            <DialogDescription>
              {overrideTarget?.full_name} ({overrideTarget?.email})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Pilih Level</Label>
              <Select value={overrideLevelId} onValueChange={setOverrideLevelId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AUTO">Otomatis Sesuai Jumlah Order</SelectItem>
                  {levels.map(lv => (
                    <SelectItem key={lv.id} value={lv.id}>
                      {lv.name} (Diskon {lv.discount_percent}%)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {overrideLevelId !== 'AUTO' && (
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideExempt}
                  onChange={e => setOverrideExempt(e.target.checked)}
                />
                <span>Bebaskan dari aturan turun level 35 hari inaktif</span>
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOverrideTarget(null)}>Batal</Button>
            <Button
              onClick={() => overrideMutation.mutate()}
              disabled={overrideMutation.isPending}
              className="gap-2 cursor-pointer"
            >
              {overrideMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              Terapkan Level
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
