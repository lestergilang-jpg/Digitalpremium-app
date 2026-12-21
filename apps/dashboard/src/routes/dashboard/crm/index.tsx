import type {
  CrmCampaign,
  CrmCustomer,
  CrmPlaybookType,
  CrmQueueItem,
} from '@/dashboard/services/crm.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Crown,
  Download,
  ExternalLink,
  Filter,
  Loader2,
  Megaphone,
  MessageSquareHeart,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useDebouncedCallback } from 'use-debounce'
import {
  CrmCustomer360Drawer,
  getChannelLabel,
  getLifecycleBadgeClass,
  getLoyaltyBadgeClass,
} from '@/dashboard/components/crm-customer-360-drawer'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/dashboard/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/dashboard/components/ui/tabs'
import { Textarea } from '@/dashboard/components/ui/textarea'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { formatRupiah } from '@/dashboard/lib/currency.util'
import { usePermission } from '@/dashboard/lib/permission'
import { CrmServiceGenerator } from '@/dashboard/services/crm.service'

export const Route = createFileRoute('/dashboard/crm/')({
  component: CrmDashboardPage,
})

const PLAYBOOK_META: Array<{
  id: CrmPlaybookType
  label: string
  description: string
}> = [
  {
    id: 'expiring_soon',
    label: 'Langganan Mau Habis (Expiry)',
    description: 'Pelanggan dengan langganan aktif yang akan berakhir dalam waktu dekat (filter per produk seperti Netflix).',
  },
  {
    id: 'points_expiring',
    label: 'Poin Akan Hangus (FOMO)',
    description: 'Member Google yang punya Poin Belanja berdurasi (3 Hari / 7 Hari) yang akan segera hangus.',
  },
  {
    id: 'vip_churn_alert',
    label: 'VIP Churn Alert',
    description: 'Pelanggan VIP/Loyal yang mulai melewati ritme order normalnya.',
  },
  {
    id: 'shopee_to_landing',
    label: 'Migrasi Shopee -> Landing',
    description: 'Pembeli Shopee-Only untuk diarahkan repeat order langsung via web Landing.',
  },
  {
    id: 'winback_loyal',
    label: 'Win-Back Pelanggan Loyal',
    description: 'Pelanggan yang sudah pernah repeat (2x+) namun 8-90 hari belum order lagi.',
  },
  {
    id: 'cross_sell',
    label: 'Cross-Sell Produk Lain',
    description: 'Customer aktif yang sudah beli produk A, ditawarkan produk pelengkap B.',
  },
  {
    id: 'plan_upsell',
    label: 'Upsell Harian -> Mingguan/Bulanan',
    description: 'Pembeli paket harian 3x+ yang potensial naik ke paket durasi lebih lama.',
  },
  {
    id: 'abandoned_checkout',
    label: 'Penyelamatan Checkout Pending',
    description: 'Calon pembeli Landing yang sempat membuat invoice tapi belum menyelesaikan pembayaran.',
  },
]

function formatDateShort(date?: string | null): string {
  if (!date) return '-'
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function getExpiryPresetRange(preset: string): { withinHours: number; includeExpiredHours: number } {
  if (preset === '24h') return { withinHours: 24, includeExpiredHours: 0 }
  if (preset === '7d') return { withinHours: 168, includeExpiredHours: 0 }
  if (preset === 'due_3d') return { withinHours: 72, includeExpiredHours: 72 }
  if (preset === 'expired_3d') return { withinHours: 0, includeExpiredHours: 72 }
  return { withinHours: 72, includeExpiredHours: 0 }
}

const TEMPLATE_VARIABLES = [
  { key: '$$nama', desc: 'Nama customer' },
  { key: '$$produk', desc: 'Nama produk & varian' },
  { key: '$$tanggal_expired', desc: 'Tanggal habis saja (20 Des 2026)' },
  { key: '$$expired_at', desc: 'Tanggal + jam WIB' },
  { key: '$$sisa_hari', desc: 'Sisa waktu (2 hari lagi)' },
  { key: '$$promoLine', desc: 'Baris kode promo (jika ada)' },
  { key: '$$total_orders', desc: 'Total order customer' },
  { key: '$$offer_product', desc: 'Produk tawaran cross-sell' },
  { key: '$$expiring_points', desc: 'Nominal poin yang akan hangus' },
  { key: '$$points_balance', desc: 'Total poin aktif member Google' },
  { key: '$$points_expiry_text', desc: 'Sisa waktu poin (mis. 2 hari 3 jam lagi)' },
  { key: '$$wallet_balance', desc: 'Saldo dompet member' },
]

function renderPlaybookPreview(template: string, sample?: CrmQueueItem | null): string {
  const nama = sample?.display_name && sample.display_name !== '-' ? sample.display_name : 'Bella'
  const produk = sample?.sub_product_name
    ? `${sample.sub_product_name}${sample.sub_variant_name ? ` ${sample.sub_variant_name}` : ''}`
    : (sample?.last_product_name || 'Netflix Bulanan')

  let tanggalExpired = '20 Des 2026'
  let expiredAt = '20 Des 2026, 14.02 WIB'
  let sisaHari = '2 hari lagi'
  if (sample?.sub_expired_at) {
    const exp = new Date(sample.sub_expired_at)
    if (!Number.isNaN(exp.getTime())) {
      tanggalExpired = exp.toLocaleDateString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      expiredAt = `${exp.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })} WIB`
      const hoursLeft = (exp.getTime() - Date.now()) / (1000 * 60 * 60)
      if (hoursLeft < 0) {
        const absH = Math.abs(Math.round(hoursLeft))
        sisaHari = absH < 24 ? `sudah berakhir ${Math.max(1, absH)} jam lalu` : `sudah berakhir ${Math.max(1, Math.round(absH / 24))} hari lalu`
      }
      else if (hoursLeft <= 24) {
        sisaHari = `kurang dari ${Math.max(1, Math.ceil(hoursLeft))} jam lagi`
      }
      else {
        sisaHari = `${Math.ceil(hoursLeft / 24)} hari lagi`
      }
    }
  }

  return template
    .replace(/\$\$nama/g, nama)
    .replace(/\$\$produk/g, produk)
    .replace(/\$\$product/g, produk)
    .replace(/\$\$tanggal_expired/g, tanggalExpired)
    .replace(/\$\$expired_at/g, expiredAt)
    .replace(/\$\$sisa_hari/g, sisaHari)
    .replace(/\$\$total_orders/g, String(sample?.total_orders || 5))
    .replace(/\$\$promoLine/g, '')
    .replace(/\$\$promo/g, '-')
    .replace(/\$\$offer_product/g, 'CAPCUT')
    .replace(/\$\$expiring_points/g, String((sample?.expiring_points ?? sample?.storefront_account?.expiring_points ?? 300).toLocaleString('id-ID')))
    .replace(/\$\$points_balance/g, String((sample?.storefront_account?.points_balance ?? 800).toLocaleString('id-ID')))
    .replace(/\$\$points_expiry_text/g, '2 hari 3 jam lagi')
    .replace(/\$\$wallet_balance/g, String((sample?.storefront_account?.wallet_balance ?? 10000).toLocaleString('id-ID')))
    .trim()
}

function formatExpiryBadge(date?: string | null): { text: string; className: string } | null {
  if (!date) return null
  const exp = new Date(date)
  if (Number.isNaN(exp.getTime())) return null
  const hoursLeft = (exp.getTime() - Date.now()) / (1000 * 60 * 60)
  if (hoursLeft < 0) {
    const absHours = Math.abs(Math.round(hoursLeft))
    const label = absHours < 24 ? `Lewat ${Math.max(1, absHours)} jam` : `Lewat ${Math.max(1, Math.round(absHours / 24))} hari`
    return { text: label, className: 'text-red-400 border-red-500/40 bg-red-500/10' }
  }
  if (hoursLeft <= 24) {
    return {
      text: `${Math.max(1, Math.ceil(hoursLeft))} jam lagi`,
      className: 'text-amber-400 border-amber-500/40 bg-amber-500/10',
    }
  }
  return {
    text: `${Math.ceil(hoursLeft / 24)} hari lagi`,
    className: 'text-sky-400 border-sky-500/40 bg-sky-500/10',
  }
}

function CrmDashboardPage() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const crmService = CrmServiceGenerator(API_URL, auth.tenant!.accessToken, auth.tenant!.id)

  const canView = usePermission('crm.view')
  const canFollowup = usePermission('crm.followup')
  const canCampaign = usePermission('crm.campaign')
  const canManage = usePermission('crm.manage')
  const canExport = usePermission('crm.export')

  const [activeTab, setActiveTab] = useState<'overview' | 'queue' | 'directory' | 'campaigns'>('overview')

  // Drawer state
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null)

  // Queue state
  const [selectedPlaybook, setSelectedPlaybook] = useState<CrmPlaybookType>('expiring_soon')
  const [queueCampaignId, setQueueCampaignId] = useState<string>('none')
  const [queueOwnedSlug, setQueueOwnedSlug] = useState<string>('netflix')
  const [queueOfferSlug, setQueueOfferSlug] = useState<string>('capcut')
  const [queueExpiringProduct, setQueueExpiringProduct] = useState<string>('ALL')
  const [queueExpiringVariant, setQueueExpiringVariant] = useState<string>('ALL')
  const [queueExpiryPreset, setQueueExpiryPreset] = useState<string>('3d')
  const [queuePointsWindowHours, setQueuePointsWindowHours] = useState<string>('72')
  const [queueStorefrontLogin, setQueueStorefrontLogin] = useState<string>('ALL')
  const [queueExcludeDays, setQueueExcludeDays] = useState<number>(7)
  const [queuePage, setQueuePage] = useState<number>(1)

  // Directory filters
  const [dirSearchInput, setDirSearchInput] = useState<string>('')
  const [dirSearch, setDirSearch] = useState<string>('')
  const [dirTier, setDirTier] = useState<string>('ALL')
  const [dirLifecycle, setDirLifecycle] = useState<string>('ALL')
  const [dirChannel, setDirChannel] = useState<string>('ALL')
  const [dirStorefrontLogin, setDirStorefrontLogin] = useState<string>('ALL')
  const [dirProductSlug, setDirProductSlug] = useState<string>('ALL')
  const [dirVariantId, setDirVariantId] = useState<string>('ALL')
  const [dirExpiringDays, setDirExpiringDays] = useState<string>('ALL')
  const [dirSortBy, setDirSortBy] = useState<string>('total_spent')
  const [dirPage, setDirPage] = useState<number>(1)

  // Campaign dialog state
  const [campaignDialogOpen, setCampaignDialogOpen] = useState(false)
  const [editingCampaign, setEditingCampaign] = useState<CrmCampaign | null>(null)
  const [campName, setCampName] = useState('')
  const [campGoal, setCampGoal] = useState('shopee_to_landing')
  const [campStatus, setCampStatus] = useState<'ACTIVE' | 'PAUSED' | 'DRAFT' | 'COMPLETED'>('ACTIVE')
  const [campPromoId, setCampPromoId] = useState<string>('none')
  const [campCooldownDays, setCampCooldownDays] = useState<string>('7')
  const [campTemplate, setCampTemplate] = useState(
    'Halo Kak $$nama,\n\nTerima kasih sudah order *$$produk* bersama kami!$$promoLine\n\nBalas chat ini kalau butuh dibantu proses order berikutnya ya Kak.',
  )

  // Playbook template editor state
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [editingTemplatePlaybook, setEditingTemplatePlaybook] = useState<CrmPlaybookType>('expiring_soon')
  const [templateDraft, setTemplateDraft] = useState('')

  const debouncedSetSearch = useDebouncedCallback((val: string) => {
    setDirSearch(val)
    setDirPage(1)
  }, 350)

  // Queries
  const {
    data: overview,
    isLoading: isLoadingOverview,
  } = useQuery({
    queryKey: ['crmOverview'],
    queryFn: ({ signal }) => crmService.getOverview(signal),
    enabled: canView,
  })

  const {
    data: campaigns,
    isLoading: isLoadingCampaigns,
  } = useQuery({
    queryKey: ['crmCampaigns'],
    queryFn: ({ signal }) => crmService.listCampaigns(signal),
    enabled: canView,
  })

  const { data: promoOptions } = useQuery({
    queryKey: ['crmPromoOptions'],
    queryFn: ({ signal }) => crmService.getPromoOptions(signal),
    enabled: canView,
  })

  const { data: playbookTemplates } = useQuery({
    queryKey: ['crmPlaybookTemplates'],
    queryFn: ({ signal }) => crmService.getPlaybookTemplates(signal),
    enabled: canView,
  })

  const expiryRange = getExpiryPresetRange(queueExpiryPreset)
  const selectedQueueProductVariants = overview?.products?.find(
    p => (p.slug || p.name) === queueExpiringProduct,
  )?.variants || []
  const selectedDirProductVariants = overview?.products?.find(
    p => (p.slug || p.name) === dirProductSlug,
  )?.variants || []

  const {
    data: queueData,
    isLoading: isLoadingQueue,
  } = useQuery({
    queryKey: [
      'crmQueue',
      selectedPlaybook,
      queueCampaignId,
      queueOwnedSlug,
      queueOfferSlug,
      queueExpiringProduct,
      queueExpiringVariant,
      queueExpiryPreset,
      queuePointsWindowHours,
      queueStorefrontLogin,
      queueExcludeDays,
      queuePage,
    ],
    queryFn: ({ signal }) =>
      crmService.getPlaybookQueue(
        selectedPlaybook,
        {
          campaign_id: queueCampaignId !== 'none' ? queueCampaignId : undefined,
          storefront_login: queueStorefrontLogin !== 'ALL' ? queueStorefrontLogin : undefined,
          product_slug:
            selectedPlaybook === 'cross_sell'
              ? queueOwnedSlug
              : selectedPlaybook === 'expiring_soon' && queueExpiringProduct !== 'ALL'
                ? queueExpiringProduct
                : undefined,
          product_variant_id:
            selectedPlaybook === 'expiring_soon' && queueExpiringProduct !== 'ALL' && queueExpiringVariant !== 'ALL'
              ? queueExpiringVariant
              : undefined,
          exclude_product_slug: selectedPlaybook === 'cross_sell' ? queueOfferSlug : undefined,
          within_hours:
            selectedPlaybook === 'expiring_soon'
              ? expiryRange.withinHours
              : selectedPlaybook === 'points_expiring'
                ? Number(queuePointsWindowHours)
                : undefined,
          include_expired_hours: selectedPlaybook === 'expiring_soon' ? expiryRange.includeExpiredHours : undefined,
          exclude_contacted_days: queueExcludeDays,
          page: queuePage,
          limit: 25,
        },
        signal,
      ),
    enabled: canView && activeTab === 'queue',
  })

  const {
    data: directoryData,
    isLoading: isLoadingDirectory,
  } = useQuery({
    queryKey: [
      'crmCustomers',
      dirSearch,
      dirTier,
      dirLifecycle,
      dirChannel,
      dirStorefrontLogin,
      dirProductSlug,
      dirVariantId,
      dirExpiringDays,
      dirSortBy,
      dirPage,
    ],
    queryFn: ({ signal }) =>
      crmService.listCustomers(
        {
          search: dirSearch || undefined,
          loyalty_tier: dirTier !== 'ALL' ? dirTier : undefined,
          lifecycle_status: dirLifecycle !== 'ALL' ? dirLifecycle : undefined,
          channel_profile: dirChannel !== 'ALL' ? dirChannel : undefined,
          storefront_login: dirStorefrontLogin !== 'ALL' ? dirStorefrontLogin : undefined,
          product_slug: dirProductSlug !== 'ALL' ? dirProductSlug : undefined,
          product_variant_id: dirProductSlug !== 'ALL' && dirVariantId !== 'ALL' ? dirVariantId : undefined,
          expiring_days: dirExpiringDays !== 'ALL' ? dirExpiringDays : undefined,
          sort_by: dirSortBy,
          sort_dir: 'DESC',
          page: dirPage,
          limit: 25,
        },
        signal,
      ),
    enabled: canView && activeTab === 'directory',
  })

  const {
    data: customerDetail,
    isLoading: isLoadingDetail,
    error: detailError,
  } = useQuery({
    queryKey: ['crmCustomerDetail', selectedCustomerId],
    queryFn: ({ signal }) => crmService.getCustomerDetail(selectedCustomerId!, signal),
    enabled: canView && Boolean(selectedCustomerId),
  })

  // Mutations
  const syncMutation = useMutation({
    mutationFn: () => crmService.syncDirectory(),
    onSuccess: (res) => {
      toast.success(`Sinkronisasi selesai: ${res.synced_customers.toLocaleString('id-ID')} customer (${res.duration_ms}ms)`)
      queryClient.invalidateQueries({ queryKey: ['crmOverview'] })
      queryClient.invalidateQueries({ queryKey: ['crmCustomers'] })
      queryClient.invalidateQueries({ queryKey: ['crmQueue'] })
    },
    onError: (err: Error) => toast.error(`Sync gagal: ${err.message}`),
  })

  const createTouchpointMutation = useMutation({
    mutationFn: (payload: Parameters<typeof crmService.createTouchpoint>[0]) =>
      crmService.createTouchpoint(payload),
    onSuccess: () => {
      toast.success('Follow-up dicatat & disinkronkan ke CRM (Muse aman dari double-chat).')
      queryClient.invalidateQueries({ queryKey: ['crmOverview'] })
      queryClient.invalidateQueries({ queryKey: ['crmQueue'] })
      queryClient.invalidateQueries({ queryKey: ['crmCustomers'] })
      queryClient.invalidateQueries({ queryKey: ['crmCustomerDetail'] })
      queryClient.invalidateQueries({ queryKey: ['crmCampaigns'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateCustomerMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Parameters<typeof crmService.updateCustomer>[1] }) =>
      crmService.updateCustomer(id, payload),
    onSuccess: () => {
      toast.success('Profil customer diperbarui.')
      queryClient.invalidateQueries({ queryKey: ['crmCustomerDetail', selectedCustomerId] })
      queryClient.invalidateQueries({ queryKey: ['crmCustomers'] })
      queryClient.invalidateQueries({ queryKey: ['crmOverview'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateTpStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'REPLIED' | 'OPTED_OUT' }) =>
      crmService.updateTouchpointStatus(id, { status }),
    onSuccess: () => {
      toast.success('Status touchpoint diperbarui.')
      queryClient.invalidateQueries({ queryKey: ['crmCustomerDetail', selectedCustomerId] })
      queryClient.invalidateQueries({ queryKey: ['crmOverview'] })
      queryClient.invalidateQueries({ queryKey: ['crmCampaigns'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const saveCampaignMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: campName.trim(),
        goal: campGoal,
        status: campStatus,
        promo_code_id: campPromoId !== 'none' ? campPromoId : null,
        cooldown_days: Number(campCooldownDays) || 7,
        message_template: campTemplate.trim(),
      }
      if (editingCampaign) {
        return crmService.updateCampaign(editingCampaign.id, payload)
      }
      return crmService.createCampaign(payload)
    },
    onSuccess: () => {
      toast.success(editingCampaign ? 'Campaign diperbarui.' : 'Campaign baru dibuat.')
      queryClient.invalidateQueries({ queryKey: ['crmCampaigns'] })
      setCampaignDialogOpen(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const savePlaybookTemplateMutation = useMutation({
    mutationFn: ({ playbook, template }: { playbook: CrmPlaybookType; template: string | null }) =>
      crmService.updatePlaybookTemplate(playbook, template),
    onSuccess: (res) => {
      toast.success(
        res.is_custom
          ? 'Template custom berhasil disimpan.'
          : 'Template dikembalikan ke default.',
      )
      queryClient.invalidateQueries({ queryKey: ['crmPlaybookTemplates'] })
      queryClient.invalidateQueries({ queryKey: ['crmQueue'] })
      setTemplateDialogOpen(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const handleOpenTemplateEditor = (pb: CrmPlaybookType) => {
    const info = (playbookTemplates || []).find(t => t.playbook === pb)
    setEditingTemplatePlaybook(pb)
    setTemplateDraft(info?.effective_template || '')
    setTemplateDialogOpen(true)
  }

  const activePlaybookTemplateInfo = (playbookTemplates || []).find(t => t.playbook === selectedPlaybook)
  const editingPlaybookTemplateInfo = (playbookTemplates || []).find(t => t.playbook === editingTemplatePlaybook)

  const handleOpenCreateCampaign = () => {
    setEditingCampaign(null)
    setCampName('')
    setCampGoal('shopee_to_landing')
    setCampStatus('ACTIVE')
    setCampPromoId('none')
    setCampCooldownDays('7')
    setCampTemplate(
      'Halo Kak $$nama,\n\nTerima kasih sudah order *$$produk* bersama kami!$$promoLine\n\nBalas chat ini kalau butuh dibantu proses order berikutnya ya Kak 😊',
    )
    setCampaignDialogOpen(true)
  }

  const handleOpenEditCampaign = (c: CrmCampaign) => {
    setEditingCampaign(c)
    setCampName(c.name)
    setCampGoal(c.goal)
    setCampStatus(c.status)
    setCampPromoId(c.promo_code_id || 'none')
    setCampCooldownDays(String(c.cooldown_days ?? 7))
    setCampTemplate(c.message_template)
    setCampaignDialogOpen(true)
  }

  const handleQueueFollowUp = (item: CrmQueueItem) => {
    if (!canFollowup) {
      toast.error('Anda tidak memiliki izin crm.followup.')
      return
    }
    window.open(item.wa_url, '_blank', 'noopener,noreferrer')
    createTouchpointMutation.mutate({
      customer_id: item.customer_id,
      campaign_id: queueCampaignId !== 'none' ? queueCampaignId : undefined,
      account_user_id: item.account_user_id || undefined,
      goal: queueData?.goal || selectedPlaybook,
      actor: 'admin',
      channel: 'wa_manual',
      message_preview: item.suggested_message,
      promo_code_used: queueData?.campaign?.promo_code || undefined,
      status: 'SENT',
    })
  }

  const handleDrawerFollowUp = (customerId: string, waE164: string, message: string) => {
    const waUrl = `https://wa.me/${waE164}?text=${encodeURIComponent(message)}`
    window.open(waUrl, '_blank', 'noopener,noreferrer')
    createTouchpointMutation.mutate({
      customer_id: customerId,
      goal: 'manual',
      actor: 'admin',
      channel: 'wa_manual',
      message_preview: message,
      status: 'SENT',
      force: true,
    })
  }

  const handleExportCsv = async () => {
    try {
      const res = await crmService.exportCustomersCsv({
        search: dirSearch || undefined,
        loyalty_tier: dirTier !== 'ALL' ? dirTier : undefined,
        lifecycle_status: dirLifecycle !== 'ALL' ? dirLifecycle : undefined,
        channel_profile: dirChannel !== 'ALL' ? dirChannel : undefined,
        storefront_login: dirStorefrontLogin !== 'ALL' ? dirStorefrontLogin : undefined,
        product_slug: dirProductSlug !== 'ALL' ? dirProductSlug : undefined,
        product_variant_id: dirProductSlug !== 'ALL' && dirVariantId !== 'ALL' ? dirVariantId : undefined,
        expiring_days: dirExpiringDays !== 'ALL' ? dirExpiringDays : undefined,
      })
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `crm-customers-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`Berhasil mengekspor ${res.count} customer ke CSV.`)
    }
    catch (err: any) {
      toast.error(err.message || 'Gagal mengekspor CSV')
    }
  }

  const jumpToPlaybook = (pb: CrmPlaybookType) => {
    setSelectedPlaybook(pb)
    setQueuePage(1)
    setActiveTab('queue')
  }

  const jumpToDirectoryFilter = (opts: { tier?: string; lifecycle?: string; channel?: string }) => {
    setDirTier(opts.tier || 'ALL')
    setDirLifecycle(opts.lifecycle || 'ALL')
    setDirChannel(opts.channel || 'ALL')
    setDirPage(1)
    setActiveTab('directory')
  }

  return (
    <PermissionGate permission="crm.view" fallback={<div className="p-6 text-sm text-muted-foreground">Anda tidak memiliki izin melihat CRM Pelanggan.</div>}>
      <div className="p-4 sm:p-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
              <MessageSquareHeart className="size-7 text-primary" />
              CRM Pelanggan & Retensi
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Kelola {overview?.summary.total_customers.toLocaleString('id-ID') || '...'} profil pelanggan lintas Shopee & Landing Page untuk repeat order bersama Admin & Muse.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {canManage && (
              <Button
                variant="outline"
                size="sm"
                disabled={syncMutation.isPending}
                onClick={() => syncMutation.mutate()}
                className="gap-1.5 cursor-pointer"
              >
                {syncMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                Sinkronisasi Customer
              </Button>
            )}
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={v => setActiveTab(v as any)} className="space-y-5">
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto p-1">
            <TabsTrigger value="overview" className="gap-1.5 py-2 cursor-pointer">
              <BarChart3 className="size-4" />
              Overview & ROI
            </TabsTrigger>
            <TabsTrigger value="queue" className="gap-1.5 py-2 cursor-pointer">
              <Sparkles className="size-4" />
              Antrian Follow-Up
            </TabsTrigger>
            <TabsTrigger value="directory" className="gap-1.5 py-2 cursor-pointer">
              <Users className="size-4" />
              Direktori 360°
            </TabsTrigger>
            <TabsTrigger value="campaigns" className="gap-1.5 py-2 cursor-pointer">
              <Megaphone className="size-4" />
              Campaigns & Promo
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: OVERVIEW */}
          <TabsContent value="overview" className="space-y-6">
            {isLoadingOverview ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
                <Loader2 className="size-5 animate-spin" />
                Memuat statistik CRM...
              </div>
            ) : overview ? (
              <>
                {/* Top KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <Card className="cursor-pointer hover:border-primary/50 transition-colors" onClick={() => jumpToDirectoryFilter({})}>
                    <CardHeader className="pb-2">
                      <CardDescription>Total Customer Unik (WA)</CardDescription>
                      <CardTitle className="text-2xl font-black">
                        {overview.summary.total_customers.toLocaleString('id-ID')}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">
                      Total LTV: <span className="font-semibold text-foreground">{formatRupiah(overview.summary.total_customer_ltv)}</span>
                    </CardContent>
                  </Card>

                  <Card className="cursor-pointer hover:border-amber-500/50 transition-colors" onClick={() => jumpToDirectoryFilter({ tier: 'VIP' })}>
                    <CardHeader className="pb-2">
                      <CardDescription className="flex items-center gap-1.5">
                        <Crown className="size-3.5 text-amber-400" />
                        VIP (10+ Order) & Churn Risk
                      </CardDescription>
                      <CardTitle className="text-2xl font-black text-amber-400">
                        {overview.summary.vip_customers.toLocaleString('id-ID')}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-red-400 font-medium">
                      {overview.summary.vip_churn_risk_count.toLocaleString('id-ID')} pelanggan VIP/Loyal mulai telat repeat
                    </CardContent>
                  </Card>

                  <Card className="cursor-pointer hover:border-orange-500/50 transition-colors" onClick={() => jumpToPlaybook('shopee_to_landing')}>
                    <CardHeader className="pb-2">
                      <CardDescription>Potensi Migrasi Shopee -&gt; Landing</CardDescription>
                      <CardTitle className="text-2xl font-black text-orange-400">
                        {overview.summary.shopee_only_count.toLocaleString('id-ID')}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">
                      Klik untuk buka antrian Follow-Up Shopee-Only
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <CardDescription className="flex items-center gap-1.5">
                        <TrendingUp className="size-3.5 text-emerald-400" />
                        Performa Follow-Up (30 Hari)
                      </CardDescription>
                      <CardTitle className="text-2xl font-black text-emerald-400">
                        {formatRupiah(overview.roi.revenue_30d)}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">
                      {overview.roi.sent_30d} FU -&gt; {overview.roi.converted_30d} repeat ({overview.roi.conversion_rate_30d}%)
                    </CardContent>
                  </Card>
                </div>

                {/* Actionable Playbook Shortcuts */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <Card className="border-sky-500/30 bg-sky-500/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2 text-sky-400">
                        <Clock className="size-4" />
                        Langganan Mau Habis ({(overview.summary.expiring_soon_count ?? 0).toLocaleString('id-ID')})
                      </CardTitle>
                      <CardDescription>Akun aktif berakhir ≤ 3 hari lagi (bisa filter per produk, mis. Netflix).</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button size="sm" variant="outline" className="w-full cursor-pointer" onClick={() => jumpToPlaybook('expiring_soon')}>
                        Buka Reminder Expiry
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="border-red-500/30 bg-red-500/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2 text-red-400">
                        <AlertTriangle className="size-4" />
                        VIP Churn Alert ({overview.summary.vip_churn_risk_count.toLocaleString('id-ID')})
                      </CardTitle>
                      <CardDescription>Pelanggan loyal yang melewati 2x ritme belanjanya.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button size="sm" variant="outline" className="w-full cursor-pointer" onClick={() => jumpToPlaybook('vip_churn_alert')}>
                        Buka Antrian VIP Alert
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="border-indigo-500/30 bg-indigo-500/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2 text-indigo-400">
                        <Sparkles className="size-4" />
                        Win-Back Loyal ({overview.summary.winback_loyal_count.toLocaleString('id-ID')})
                      </CardTitle>
                      <CardDescription>Pernah repeat (2x+) namun 8-90 hari belum order lagi.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button size="sm" variant="outline" className="w-full cursor-pointer" onClick={() => jumpToPlaybook('winback_loyal')}>
                        Buka Antrian Win-Back
                      </Button>
                    </CardContent>
                  </Card>

                  <Card className="border-amber-500/30 bg-amber-500/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2 text-amber-400">
                        <Filter className="size-4" />
                        Checkout Pending ({overview.summary.pending_checkout_count.toLocaleString('id-ID')})
                      </CardTitle>
                      <CardDescription>Sudah isi data di web Landing tapi belum transfer.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Button size="sm" variant="outline" className="w-full cursor-pointer" onClick={() => jumpToPlaybook('abandoned_checkout')}>
                        Selamatkan Checkout
                      </Button>
                    </CardContent>
                  </Card>
                </div>

                {/* Channel Comparison & Segment Matrix */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Perbandingan Channel Pelanggan</CardTitle>
                      <CardDescription>Rata-rata frekuensi repeat order per channel pembelian.</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Channel</TableHead>
                            <TableHead className="text-right">Customer</TableHead>
                            <TableHead className="text-right">Order</TableHead>
                            <TableHead className="text-right">Avg Order</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {overview.channel_profiles.map(cp => (
                            <TableRow
                              key={cp.channel_profile}
                              className="cursor-pointer hover:bg-muted/40"
                              onClick={() => jumpToDirectoryFilter({ channel: cp.channel_profile })}
                            >
                              <TableCell className="font-medium">{getChannelLabel(cp.channel_profile)}</TableCell>
                              <TableCell className="text-right">{cp.customers.toLocaleString('id-ID')}</TableCell>
                              <TableCell className="text-right">{cp.orders.toLocaleString('id-ID')}</TableCell>
                              <TableCell className="text-right font-bold text-primary">{cp.avg_orders_per_customer}x</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Matriks Loyalitas x Lifecycle</CardTitle>
                      <CardDescription>Klik baris untuk langsung memfilter di Direktori Customer.</CardDescription>
                    </CardHeader>
                    <CardContent className="max-h-[340px] overflow-y-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Tier</TableHead>
                            <TableHead>Lifecycle</TableHead>
                            <TableHead className="text-right">Customer</TableHead>
                            <TableHead className="text-right">Total LTV</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {overview.segment_matrix.map(m => (
                            <TableRow
                              key={`${m.loyalty_tier}-${m.lifecycle_status}`}
                              className="cursor-pointer hover:bg-muted/40"
                              onClick={() => jumpToDirectoryFilter({ tier: m.loyalty_tier, lifecycle: m.lifecycle_status })}
                            >
                              <TableCell>
                                <Badge variant="outline" className={getLoyaltyBadgeClass(m.loyalty_tier)}>{m.loyalty_tier}</Badge>
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className={getLifecycleBadgeClass(m.lifecycle_status)}>{m.lifecycle_status}</Badge>
                              </TableCell>
                              <TableCell className="text-right font-medium">{m.customers.toLocaleString('id-ID')}</TableCell>
                              <TableCell className="text-right text-muted-foreground">{formatRupiah(m.revenue)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                </div>
              </>
            ) : null}
          </TabsContent>

          {/* TAB 2: PLAYBOOK ACTION QUEUE */}
          <TabsContent value="queue" className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <CardTitle className="text-base">Antrian Follow-Up Harian (Admin & Muse)</CardTitle>
                    <CardDescription>
                      {PLAYBOOK_META.find(p => p.id === selectedPlaybook)?.description}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Select
                      value={selectedPlaybook}
                      onValueChange={(v) => {
                        setSelectedPlaybook(v as CrmPlaybookType)
                        setQueuePage(1)
                      }}
                    >
                      <SelectTrigger className="w-[240px] h-9 text-xs">
                        <SelectValue placeholder="Pilih Playbook" />
                      </SelectTrigger>
                      <SelectContent>
                        {PLAYBOOK_META.map(p => (
                          <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select
                      value={queueCampaignId}
                      onValueChange={(v) => {
                        setQueueCampaignId(v)
                        setQueuePage(1)
                      }}
                    >
                      <SelectTrigger className="w-[220px] h-9 text-xs">
                        <SelectValue placeholder="Template Default" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          {activePlaybookTemplateInfo?.is_custom ? 'Template Custom Playbook' : 'Template Default Playbook'}
                        </SelectItem>
                        {(campaigns || []).map(c => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name} {c.promo_code?.code ? `(${c.promo_code.code})` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {canFollowup && queueCampaignId === 'none' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleOpenTemplateEditor(selectedPlaybook)}
                        className="h-9 gap-1.5 text-xs cursor-pointer"
                      >
                        <Pencil className="size-3.5" />
                        Edit Template
                        {activePlaybookTemplateInfo?.is_custom && (
                          <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[10px]">
                            Custom
                          </Badge>
                        )}
                      </Button>
                    )}

                    <Select
                      value={String(queueExcludeDays)}
                      onValueChange={(v) => {
                        setQueueExcludeDays(Number(v))
                        setQueuePage(1)
                      }}
                    >
                      <SelectTrigger className="w-[175px] h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="7">Cooldown 7 Hari</SelectItem>
                        <SelectItem value="14">Cooldown 14 Hari</SelectItem>
                        <SelectItem value="30">Cooldown 30 Hari</SelectItem>
                        <SelectItem value="0">Tanpa Cooldown</SelectItem>
                      </SelectContent>
                    </Select>

                    {selectedPlaybook !== 'points_expiring' && (
                      <Select
                        value={queueStorefrontLogin}
                        onValueChange={(v) => {
                          setQueueStorefrontLogin(v)
                          setQueuePage(1)
                        }}
                      >
                        <SelectTrigger className="w-[185px] h-9 text-xs">
                          <SelectValue placeholder="Status Akun Web" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ALL">Semua Akun Web</SelectItem>
                          <SelectItem value="LOGGED_IN">Sudah Login Google</SelectItem>
                          <SelectItem value="NOT_LOGGED_IN">Belum Login Web</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>

                {selectedPlaybook === 'points_expiring' && (
                  <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-border/60 mt-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Poin hangus dalam:</span>
                      <Select value={queuePointsWindowHours} onValueChange={v => { setQueuePointsWindowHours(v); setQueuePage(1) }}>
                        <SelectTrigger className="w-[180px] h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="24">≤ 24 Jam Lagi</SelectItem>
                          <SelectItem value="48">≤ 48 Jam (2 Hari)</SelectItem>
                          <SelectItem value="72">≤ 72 Jam (3 Hari)</SelectItem>
                          <SelectItem value="168">≤ 7 Hari Lagi</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {selectedPlaybook === 'expiring_soon' && (
                  <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-border/60 mt-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Produk:</span>
                      <Select
                        value={queueExpiringProduct}
                        onValueChange={(v) => {
                          setQueueExpiringProduct(v)
                          setQueueExpiringVariant('ALL')
                          setQueuePage(1)
                        }}
                      >
                        <SelectTrigger className="w-[175px] h-8 text-xs">
                          <SelectValue placeholder="Semua Produk" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ALL">Semua Produk</SelectItem>
                          {(overview?.products || []).map(p => (
                            <SelectItem key={p.id} value={p.slug || p.name}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {queueExpiringProduct !== 'ALL' && selectedQueueProductVariants.length > 0 && (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">Varian:</span>
                        <Select value={queueExpiringVariant} onValueChange={v => { setQueueExpiringVariant(v); setQueuePage(1) }}>
                          <SelectTrigger className="w-[195px] h-8 text-xs">
                            <SelectValue placeholder="Semua Varian" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ALL">Semua Varian</SelectItem>
                            {selectedQueueProductVariants.map(v => (
                              <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Masa aktif habis:</span>
                      <Select value={queueExpiryPreset} onValueChange={v => { setQueueExpiryPreset(v); setQueuePage(1) }}>
                        <SelectTrigger className="w-[195px] h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="24h">≤ 24 Jam Lagi</SelectItem>
                          <SelectItem value="3d">≤ 3 Hari Lagi</SelectItem>
                          <SelectItem value="7d">≤ 7 Hari Lagi</SelectItem>
                          <SelectItem value="due_3d">Baru Habis (±3 Hari)</SelectItem>
                          <SelectItem value="expired_3d">Sudah Lewat (≤ 3 Hari Lalu)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {selectedPlaybook === 'cross_sell' && overview?.products && (
                  <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-border/60 mt-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Sudah beli:</span>
                      <Select value={queueOwnedSlug} onValueChange={v => { setQueueOwnedSlug(v); setQueuePage(1) }}>
                        <SelectTrigger className="w-[160px] h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {overview.products.map(p => (
                            <SelectItem key={p.id} value={p.slug || p.name}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Belum pernah beli:</span>
                      <Select value={queueOfferSlug} onValueChange={v => { setQueueOfferSlug(v); setQueuePage(1) }}>
                        <SelectTrigger className="w-[160px] h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {overview.products.map(p => (
                            <SelectItem key={p.id} value={p.slug || p.name}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
              </CardHeader>
              <CardContent>
                {isLoadingQueue ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
                    <Loader2 className="size-5 animate-spin" />
                    Memuat antrian follow-up...
                  </div>
                ) : !queueData?.items.length ? (
                  <div className="text-center py-12 text-sm text-muted-foreground">
                    Tidak ada customer yang memenuhi antrian playbook ini (atau masih dalam masa cooldown).
                  </div>
                ) : (
                  <>
                    <div className="text-xs text-muted-foreground mb-3">
                      Total ditemukan: <span className="font-bold text-foreground">{queueData.pagination.total.toLocaleString('id-ID')}</span> customer siap di-follow up.
                    </div>
                    <div className="rounded-lg border border-border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Customer</TableHead>
                            <TableHead>Segmen</TableHead>
                            <TableHead>
                              {selectedPlaybook === 'expiring_soon'
                                ? 'Langganan Aktif'
                                : selectedPlaybook === 'points_expiring'
                                  ? 'Poin & Akun Google'
                                  : 'Channel & Produk Terakhir'}
                            </TableHead>
                            <TableHead className="text-right">Order / LTV</TableHead>
                            <TableHead>
                              {selectedPlaybook === 'expiring_soon'
                                ? 'Masa Aktif Habis'
                                : selectedPlaybook === 'points_expiring'
                                  ? 'Poin Hangus'
                                  : 'Order Terakhir'}
                            </TableHead>
                            <TableHead className="text-right">Aksi</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {queueData.items.map((item) => {
                            const expiryBadge = selectedPlaybook === 'expiring_soon'
                              ? formatExpiryBadge(item.sub_expired_at)
                              : selectedPlaybook === 'points_expiring'
                                ? formatExpiryBadge(item.points_expires_at)
                                : null
                            return (
                              <TableRow key={`${item.customer_id}-${item.account_user_id || 'row'}`}>
                                <TableCell>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedCustomerId(item.customer_id)}
                                    className="text-left hover:underline hover:text-primary cursor-pointer"
                                  >
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <p className="font-semibold">{item.display_name}</p>
                                      {item.is_storefront_member && (
                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-emerald-500/10 text-emerald-400 border-emerald-500/30">
                                          Google
                                        </Badge>
                                      )}
                                    </div>
                                    <p className="text-xs text-muted-foreground font-mono">{item.wa_e164}</p>
                                  </button>
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-1 flex-wrap">
                                    <Badge variant="outline" className={getLoyaltyBadgeClass(item.loyalty_tier)}>{item.loyalty_tier}</Badge>
                                    <Badge variant="outline" className={getLifecycleBadgeClass(item.lifecycle_status)}>{item.lifecycle_status}</Badge>
                                  </div>
                                </TableCell>
                                <TableCell>
                                  {selectedPlaybook === 'expiring_soon' ? (
                                    <>
                                      <p className="text-xs font-medium">
                                        {item.sub_product_name || '-'} {item.sub_variant_name || ''}
                                      </p>
                                      <p className="text-[11px] text-muted-foreground">
                                        {item.sub_account_email || getChannelLabel(item.channel_profile)}
                                        {item.sub_profile_name ? ` • ${item.sub_profile_name}` : ''}
                                      </p>
                                    </>
                                  ) : selectedPlaybook === 'points_expiring' ? (
                                    <>
                                      <p className="text-xs font-bold text-amber-400">
                                        {Number(item.expiring_points || 0).toLocaleString('id-ID')} Poin mau hangus
                                      </p>
                                      <p className="text-[11px] text-muted-foreground">
                                        {item.storefront_account?.email || item.email || '-'}
                                      </p>
                                    </>
                                  ) : (
                                    <>
                                      <p className="text-xs font-medium">{item.last_product_name || '-'} {item.last_variant_name || ''}</p>
                                      <p className="text-[11px] text-muted-foreground">{getChannelLabel(item.channel_profile)}</p>
                                    </>
                                  )}
                                </TableCell>
                                <TableCell className="text-right">
                                  <p className="font-bold">{item.total_orders}x</p>
                                  <p className="text-xs text-emerald-400">{formatRupiah(item.total_spent)}</p>
                                </TableCell>
                                <TableCell className="text-xs">
                                  {selectedPlaybook === 'expiring_soon' ? (
                                    <div className="space-y-1">
                                      <p className="font-medium">{formatDateShort(item.sub_expired_at)}</p>
                                      {expiryBadge && (
                                        <Badge variant="outline" className={`text-[10px] ${expiryBadge.className}`}>
                                          {expiryBadge.text}
                                        </Badge>
                                      )}
                                    </div>
                                  ) : selectedPlaybook === 'points_expiring' ? (
                                    <div className="space-y-1">
                                      <p className="font-medium">{formatDateShort(item.points_expires_at)}</p>
                                      {expiryBadge && (
                                        <Badge variant="outline" className={`text-[10px] ${expiryBadge.className}`}>
                                          {expiryBadge.text}
                                        </Badge>
                                      )}
                                    </div>
                                  ) : (
                                    <>
                                      <p>{formatDateShort(item.last_order_at || item.last_pending_at)}</p>
                                      {item.days_since_last_order !== null && (
                                        <p className="text-[11px] text-muted-foreground">{item.days_since_last_order} hari lalu</p>
                                      )}
                                    </>
                                  )}
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex justify-end gap-1.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setSelectedCustomerId(item.customer_id)}
                                      className="h-8 px-2 text-xs cursor-pointer"
                                    >
                                      <ExternalLink className="size-3.5" />
                                    </Button>
                                    {canFollowup && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={createTouchpointMutation.isPending}
                                        onClick={() => handleQueueFollowUp(item)}
                                        className="h-8 gap-1.5 text-xs border-green-500/50 text-green-500 hover:bg-green-500/10 cursor-pointer"
                                      >
                                        <Phone className="size-3.5" />
                                        {selectedPlaybook === 'expiring_soon' ? 'Reminder WA' : 'Follow Up WA'}
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Pagination */}
                    <div className="flex items-center justify-between pt-4 text-xs">
                      <span className="text-muted-foreground">
                        Halaman {queueData.pagination.page} dari {Math.max(1, queueData.pagination.total_pages)}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={queuePage <= 1}
                          onClick={() => setQueuePage(p => Math.max(1, p - 1))}
                        >
                          Sebelumnya
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={queuePage >= queueData.pagination.total_pages}
                          onClick={() => setQueuePage(p => p + 1)}
                        >
                          Berikutnya
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 3: CUSTOMER 360 DIRECTORY */}
          <TabsContent value="directory" className="space-y-4">
            <Card>
              <CardHeader className="pb-3 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-md">
                    <Search className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={dirSearchInput}
                      onChange={(e) => {
                        setDirSearchInput(e.target.value)
                        debouncedSetSearch(e.target.value)
                      }}
                      placeholder="Cari nama, no WA (08.../628...), email, username Shopee..."
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                  {canExport && (
                    <Button size="sm" variant="outline" onClick={handleExportCsv} className="gap-1.5 text-xs cursor-pointer">
                      <Download className="size-3.5" />
                      Export CSV
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Select value={dirTier} onValueChange={v => { setDirTier(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[150px] h-8 text-xs">
                      <SelectValue placeholder="Loyalty Tier" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Tier</SelectItem>
                      <SelectItem value="VIP">VIP (10+ Order)</SelectItem>
                      <SelectItem value="LOYAL">LOYAL (4-9 Order)</SelectItem>
                      <SelectItem value="REPEAT">REPEAT (2-3 Order)</SelectItem>
                      <SelectItem value="ONE_TIME">ONE_TIME (1 Order)</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={dirLifecycle} onValueChange={v => { setDirLifecycle(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[150px] h-8 text-xs">
                      <SelectValue placeholder="Lifecycle" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Lifecycle</SelectItem>
                      <SelectItem value="ACTIVE">ACTIVE (0-7 hari)</SelectItem>
                      <SelectItem value="WARM">WARM (8-30 hari)</SelectItem>
                      <SelectItem value="DORMANT">DORMANT (31-90 hari)</SelectItem>
                      <SelectItem value="LOST">LOST (90+ hari)</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={dirChannel} onValueChange={v => { setDirChannel(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[165px] h-8 text-xs">
                      <SelectValue placeholder="Channel" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Channel</SelectItem>
                      <SelectItem value="shopee_only">Shopee-Only</SelectItem>
                      <SelectItem value="landing_only">Landing-Only</SelectItem>
                      <SelectItem value="migrated">Shopee + Landing</SelectItem>
                      <SelectItem value="manual_only">Manual / WA</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={dirStorefrontLogin} onValueChange={v => { setDirStorefrontLogin(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[175px] h-8 text-xs">
                      <SelectValue placeholder="Akun Google Web" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Akun Web</SelectItem>
                      <SelectItem value="LOGGED_IN">Sudah Login Google</SelectItem>
                      <SelectItem value="NOT_LOGGED_IN">Belum Login Web</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select
                    value={dirProductSlug}
                    onValueChange={(v) => {
                      setDirProductSlug(v)
                      setDirVariantId('ALL')
                      setDirPage(1)
                    }}
                  >
                    <SelectTrigger className="w-[165px] h-8 text-xs">
                      <SelectValue placeholder="Produk" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Produk</SelectItem>
                      {(overview?.products || []).map(p => (
                        <SelectItem key={p.id} value={p.slug || p.name}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {dirProductSlug !== 'ALL' && selectedDirProductVariants.length > 0 && (
                    <Select value={dirVariantId} onValueChange={v => { setDirVariantId(v); setDirPage(1) }}>
                      <SelectTrigger className="w-[185px] h-8 text-xs">
                        <SelectValue placeholder="Semua Varian" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">Semua Varian</SelectItem>
                        {selectedDirProductVariants.map(v => (
                          <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}

                  <Select value={dirExpiringDays} onValueChange={v => { setDirExpiringDays(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[185px] h-8 text-xs">
                      <SelectValue placeholder="Status Langganan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Status Langganan</SelectItem>
                      <SelectItem value="1">Mau Habis ≤ 24 Jam</SelectItem>
                      <SelectItem value="3">Mau Habis ≤ 3 Hari</SelectItem>
                      <SelectItem value="7">Mau Habis ≤ 7 Hari</SelectItem>
                      <SelectItem value="expired_3d">Baru Expired ≤ 3 Hari</SelectItem>
                      <SelectItem value="active">Punya Langganan Aktif</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={dirSortBy} onValueChange={v => { setDirSortBy(v); setDirPage(1) }}>
                    <SelectTrigger className="w-[165px] h-8 text-xs">
                      <SelectValue placeholder="Urutkan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="total_spent">Urut: LTV Tertinggi</SelectItem>
                      <SelectItem value="total_orders">Urut: Order Terbanyak</SelectItem>
                      <SelectItem value="last_order_at">Urut: Order Terbaru</SelectItem>
                      <SelectItem value="last_contacted_at">Urut: Terakhir di-FU</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent>
                {isLoadingDirectory ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
                    <Loader2 className="size-5 animate-spin" />
                    Memuat direktori customer...
                  </div>
                ) : !directoryData?.items.length ? (
                  <div className="text-center py-12 text-sm text-muted-foreground">
                    Tidak ada customer yang cocok dengan filter ini.
                  </div>
                ) : (
                  <>
                    <div className="text-xs text-muted-foreground mb-3">
                      Menampilkan {directoryData.items.length} dari{' '}
                      <span className="font-bold text-foreground">{directoryData.pagination.total.toLocaleString('id-ID')}</span> customer. Klik baris untuk buka Profil 360°.
                    </div>
                    <div className="rounded-lg border border-border overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Customer</TableHead>
                            <TableHead>Tier & Lifecycle</TableHead>
                            <TableHead>Channel</TableHead>
                            <TableHead>Produk Terakhir</TableHead>
                            <TableHead className="text-right">Order</TableHead>
                            <TableHead className="text-right">Total LTV</TableHead>
                            <TableHead>Terakhir Order</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {directoryData.items.map((c: CrmCustomer) => (
                            <TableRow
                              key={c.id}
                              onClick={() => setSelectedCustomerId(c.id)}
                              className="cursor-pointer hover:bg-muted/40"
                            >
                              <TableCell>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-semibold">{c.display_name}</p>
                                  {c.is_storefront_member && (
                                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-emerald-500/10 text-emerald-400 border-emerald-500/30">
                                      Google
                                    </Badge>
                                  )}
                                </div>
                                <p className="text-xs text-muted-foreground font-mono">
                                  {c.wa_e164}
                                  {c.storefront_account?.email
                                    ? ` • ${c.storefront_account.email}`
                                    : c.email
                                      ? ` • ${c.email}`
                                      : ''}
                                </p>
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1 flex-wrap">
                                  <Badge variant="outline" className={getLoyaltyBadgeClass(c.loyalty_tier)}>{c.loyalty_tier}</Badge>
                                  <Badge variant="outline" className={getLifecycleBadgeClass(c.lifecycle_status)}>{c.lifecycle_status}</Badge>
                                  {c.do_not_contact && (
                                    <Badge variant="outline" className="bg-red-500/15 text-red-400 border-red-500/40">Opt-Out</Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="text-xs">{getChannelLabel(c.channel_profile)}</TableCell>
                              <TableCell className="text-xs">
                                <p>{c.last_product_name || '-'}</p>
                                {c.next_expiring_at && (
                                  <p className="text-[11px] text-amber-400">
                                    {c.next_expiring_product || 'Aktif'} • Habis {formatDateShort(c.next_expiring_at)}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="text-right font-bold">{c.total_orders}x</TableCell>
                              <TableCell className="text-right font-semibold text-emerald-400">{formatRupiah(c.total_spent)}</TableCell>
                              <TableCell className="text-xs">{formatDateShort(c.last_order_at)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    <div className="flex items-center justify-between pt-4 text-xs">
                      <span className="text-muted-foreground">
                        Halaman {directoryData.pagination.page} dari {Math.max(1, directoryData.pagination.total_pages)}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={dirPage <= 1}
                          onClick={() => setDirPage(p => Math.max(1, p - 1))}
                        >
                          Sebelumnya
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={dirPage >= directoryData.pagination.total_pages}
                          onClick={() => setDirPage(p => p + 1)}
                        >
                          Berikutnya
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 4: CAMPAIGNS & PROMO ATTRIBUTION */}
          <TabsContent value="campaigns" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-base">Campaign & Promo Attribution</CardTitle>
                  <CardDescription>
                    Buat template pesan & pasangkan kode PromoCode agar konversi repeat order terukur otomatis.
                  </CardDescription>
                </div>
                {canCampaign && (
                  <Button size="sm" onClick={handleOpenCreateCampaign} className="gap-1.5 cursor-pointer">
                    <Plus className="size-4" />
                    Buat Campaign
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {isLoadingCampaigns ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
                    <Loader2 className="size-5 animate-spin" />
                    Memuat campaigns...
                  </div>
                ) : !campaigns?.length ? (
                  <div className="text-center py-12 space-y-2 text-sm text-muted-foreground">
                    <p>Belum ada campaign CRM.</p>
                    <p className="text-xs">Klik &quot;Buat Campaign&quot; untuk memasangkan PromoCode & template follow-up khusus.</p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Campaign</TableHead>
                          <TableHead>Goal & Status</TableHead>
                          <TableHead>Promo Terhubung</TableHead>
                          <TableHead className="text-right">Terkirim</TableHead>
                          <TableHead className="text-right">Konversi</TableHead>
                          <TableHead className="text-right">Omzet CRM</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {campaigns.map(c => (
                          <TableRow key={c.id}>
                            <TableCell>
                              <p className="font-semibold">{c.name}</p>
                              <p className="text-xs text-muted-foreground line-clamp-1">{c.message_template}</p>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1.5">
                                <Badge variant="outline">{c.goal}</Badge>
                                <Badge variant="outline" className={c.status === 'ACTIVE' ? 'text-emerald-400 border-emerald-500/40' : ''}>
                                  {c.status}
                                </Badge>
                              </div>
                            </TableCell>
                            <TableCell>
                              {c.promo_code ? (
                                <span className="font-mono text-xs font-bold text-amber-400">{c.promo_code.code}</span>
                              ) : (
                                <span className="text-xs text-muted-foreground">-</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-medium">{c.total_sent}</TableCell>
                            <TableCell className="text-right">
                              <span className="font-bold">{c.total_converted}</span>
                              <span className="text-xs text-muted-foreground ml-1">({c.conversion_rate}%)</span>
                            </TableCell>
                            <TableCell className="text-right font-bold text-emerald-400">{formatRupiah(c.total_revenue)}</TableCell>
                            <TableCell className="text-right">
                              {canCampaign && (
                                <Button size="sm" variant="outline" onClick={() => handleOpenEditCampaign(c)} className="h-7 text-xs cursor-pointer">
                                  Edit
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Customer 360 Drawer */}
        <CrmCustomer360Drawer
          open={Boolean(selectedCustomerId)}
          onOpenChange={(open) => {
            if (!open) setSelectedCustomerId(null)
          }}
          data={customerDetail}
          isLoading={isLoadingDetail}
          error={detailError as Error | null}
          canFollowup={canFollowup}
          canManage={canManage}
          isSavingProfile={updateCustomerMutation.isPending}
          isLoggingFollowup={createTouchpointMutation.isPending}
          onSaveProfile={(id, payload) => updateCustomerMutation.mutate({ id, payload })}
          onFollowUp={handleDrawerFollowUp}
          onUpdateTouchpointStatus={(id, status) => updateTpStatusMutation.mutate({ id, status })}
        />

        {/* Create/Edit Campaign Dialog */}
        <Dialog open={campaignDialogOpen} onOpenChange={setCampaignDialogOpen}>
          <DialogContent className="sm:max-w-[540px]">
            <DialogHeader>
              <DialogTitle>{editingCampaign ? 'Edit Campaign CRM' : 'Buat Campaign CRM Baru'}</DialogTitle>
              <DialogDescription>
                Pasangkan template pesan & kode promo agar Admin dan Muse dapat melacak ROI follow-up.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="space-y-1">
                <Label className="text-xs">Nama Campaign</Label>
                <Input
                  value={campName}
                  onChange={e => setCampName(e.target.value)}
                  placeholder="Contoh: Migrasi Shopee ke Web Desember"
                  className="h-9 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Tujuan (Goal)</Label>
                  <Select value={campGoal} onValueChange={setCampGoal}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="shopee_to_landing">Shopee -&gt; Landing</SelectItem>
                      <SelectItem value="winback">Win-Back Dormant</SelectItem>
                      <SelectItem value="vip_care">VIP Care / Churn Alert</SelectItem>
                      <SelectItem value="cross_sell">Cross-Sell Produk</SelectItem>
                      <SelectItem value="renewal">Renewal / Upsell</SelectItem>
                      <SelectItem value="abandoned_cart">Checkout Pending</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Status</Label>
                  <Select value={campStatus} onValueChange={v => setCampStatus(v as any)}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                      <SelectItem value="PAUSED">PAUSED</SelectItem>
                      <SelectItem value="DRAFT">DRAFT</SelectItem>
                      <SelectItem value="COMPLETED">COMPLETED</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Kode Promo (Opsional)</Label>
                  <Select value={campPromoId} onValueChange={setCampPromoId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Tanpa Promo" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Tanpa Promo</SelectItem>
                      {(promoOptions || []).map(p => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.code} ({p.type === 'PERCENTAGE' ? `${p.value}%` : formatRupiah(p.value)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Cooldown Follow-Up (Hari)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={90}
                    value={campCooldownDays}
                    onChange={e => setCampCooldownDays(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Template Pesan WA</Label>
                <Textarea
                  value={campTemplate}
                  onChange={e => setCampTemplate(e.target.value)}
                  rows={5}
                  className="text-xs font-mono"
                />
                <p className="text-[11px] text-muted-foreground">
                  Variabel: <code>$$nama</code>, <code>$$produk</code>, <code>$$tanggal_expired</code>, <code>$$expired_at</code>, <code>$$sisa_hari</code>, <code>$$promoLine</code>, <code>$$promo</code>, <code>$$total_orders</code>
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCampaignDialogOpen(false)}>Batal</Button>
              <Button
                disabled={saveCampaignMutation.isPending || !campName.trim() || !campTemplate.trim()}
                onClick={() => saveCampaignMutation.mutate()}
                className="cursor-pointer"
              >
                {saveCampaignMutation.isPending && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                Simpan Campaign
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Custom Playbook Template Editor Dialog */}
        <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
          <DialogContent className="sm:max-w-[640px]">
            <DialogHeader>
              <DialogTitle>Atur Template Pesan Follow-Up</DialogTitle>
              <DialogDescription>
                Sesuaikan kata-kata otomatis untuk setiap jenis follow-up. Kosongkan atau klik Reset ke Default jika ingin memakai template bawaan.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Jenis Follow-Up (Playbook)</Label>
                <Select
                  value={editingTemplatePlaybook}
                  onValueChange={(v) => {
                    const pb = v as CrmPlaybookType
                    const info = (playbookTemplates || []).find(t => t.playbook === pb)
                    setEditingTemplatePlaybook(pb)
                    setTemplateDraft(info?.effective_template || '')
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLAYBOOK_META.map((p) => {
                      const isCustom = (playbookTemplates || []).find(t => t.playbook === p.id)?.is_custom
                      return (
                        <SelectItem key={p.id} value={p.id}>
                          {p.label} {isCustom ? '(Custom)' : '(Default)'}
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Isi Pesan WhatsApp</Label>
                  {editingPlaybookTemplateInfo?.is_custom && (
                    <Badge variant="outline" className="text-[10px] text-amber-400 border-amber-500/40">
                      Menggunakan Custom Template
                    </Badge>
                  )}
                </div>
                <Textarea
                  value={templateDraft}
                  onChange={e => setTemplateDraft(e.target.value)}
                  rows={6}
                  className="text-xs font-mono"
                  placeholder="Tulis template pesan WhatsApp di sini..."
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {TEMPLATE_VARIABLES.map(v => (
                    <button
                      key={v.key}
                      type="button"
                      title={v.desc}
                      onClick={() => setTemplateDraft(prev => `${prev}${prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : ''}${v.key}`)}
                      className="px-2 py-0.5 rounded bg-muted hover:bg-muted/80 text-[11px] font-mono border border-border cursor-pointer"
                    >
                      {v.key}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Klik variabel di atas untuk menambahkan ke pesan. <code>$$tanggal_expired</code> menampilkan tanggal saja (mis. <i>20 Des 2026</i>), sedangkan <code>$$expired_at</code> menampilkan tanggal & jam WIB.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Preview Hasil Pesan</Label>
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap leading-relaxed">
                  {renderPlaybookPreview(
                    templateDraft || editingPlaybookTemplateInfo?.default_template || '',
                    queueData?.items?.[0] || null,
                  )}
                </div>
              </div>
            </div>
            <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={savePlaybookTemplateMutation.isPending || !editingPlaybookTemplateInfo?.default_template}
                onClick={() => {
                  const defText = editingPlaybookTemplateInfo?.default_template || ''
                  setTemplateDraft(defText)
                  savePlaybookTemplateMutation.mutate({
                    playbook: editingTemplatePlaybook,
                    template: null,
                  })
                }}
                className="gap-1.5 text-xs cursor-pointer"
              >
                <RotateCcw className="size-3.5" />
                Reset ke Default
              </Button>
              <div className="flex gap-2 justify-end">
                <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>
                  Batal
                </Button>
                <Button
                  type="button"
                  disabled={savePlaybookTemplateMutation.isPending || !templateDraft.trim()}
                  onClick={() =>
                    savePlaybookTemplateMutation.mutate({
                      playbook: editingTemplatePlaybook,
                      template: templateDraft.trim(),
                    })
                  }
                  className="cursor-pointer"
                >
                  {savePlaybookTemplateMutation.isPending && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                  Simpan Template Custom
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </PermissionGate>
  )
}
