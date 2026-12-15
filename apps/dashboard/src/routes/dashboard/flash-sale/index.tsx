import type {
  FlashSaleCampaign,
  FlashSaleDiscountType,
  FlashSaleItemType,
  SaveFlashSalePayload,
} from '@/dashboard/services/flash-sale.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Layers,
  Loader2,
  Package,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ProtectedButton } from '@/dashboard/components/protected-button'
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
import { Switch } from '@/dashboard/components/ui/switch'
import { Textarea } from '@/dashboard/components/ui/textarea'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useGlobalAlertDialog } from '@/dashboard/context-providers/alert-dialog.provider'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { FlashSaleServiceGenerator } from '@/dashboard/services/flash-sale.service'
import { ProductBundleServiceGenerator } from '@/dashboard/services/product-bundle.service'
import { ProductServiceGenerator } from '@/dashboard/services/product.service'

export const Route = createFileRoute('/dashboard/flash-sale/')({
  component: RouteComponent,
})

interface DraftFlashSaleItem {
  item_type: FlashSaleItemType
  product_variant_id?: string | null
  product_bundle_id?: string | null
  discount_type: FlashSaleDiscountType
  discount_value: number
  quota: number
}

const DURATION_PRESETS = [1, 2, 6, 12, 24, 48]

function formatRupiah(amount: number) {
  return `Rp ${Math.round(amount || 0).toLocaleString('id-ID')}`
}

function toLocalDateTimeInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatDateTimeId(iso: string) {
  return new Date(iso).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function computePreviewPrice(
  basePrice: number,
  discountType: FlashSaleDiscountType,
  discountValue: number,
) {
  const normal = Math.max(0, Math.round(basePrice || 0))
  const val = Math.max(0, Math.round(discountValue || 0))
  let flash = normal
  if (discountType === 'FIXED_PRICE') {
    flash = Math.max(0, Math.min(normal, val))
  }
  else if (discountType === 'PERCENT') {
    flash = Math.max(0, Math.round((normal * (100 - Math.min(100, val))) / 100))
  }
  else {
    flash = Math.max(0, normal - val)
  }
  const savings = Math.max(0, normal - flash)
  const pct = normal > 0 ? Number(((savings / normal) * 100).toFixed(1)) : 0
  return { normal, flash, savings, pct }
}

function RouteComponent() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const { showAlertDialog, hideAlertDialog } = useGlobalAlertDialog()

  const flashSaleService = FlashSaleServiceGenerator(
    API_URL,
    auth.tenant?.accessToken || '',
    auth.tenant?.id || '',
  )
  const productService = ProductServiceGenerator(
    API_URL,
    auth.tenant?.accessToken || '',
    auth.tenant?.id || '',
  )
  const bundleService = ProductBundleServiceGenerator(
    API_URL,
    auth.tenant?.accessToken || '',
    auth.tenant?.id || '',
  )

  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [startNow, setStartNow] = useState(true)
  const [startAtInput, setStartAtInput] = useState(() => toLocalDateTimeInput(new Date()))
  const [durationHours, setDurationHours] = useState('6')
  const [isActive, setIsActive] = useState(true)
  const [allowPromo, setAllowPromo] = useState(false)

  const [itemTypePicker, setItemTypePicker] = useState<FlashSaleItemType>('VARIANT')
  const [selectedVariantId, setSelectedVariantId] = useState('')
  const [selectedBundleId, setSelectedBundleId] = useState('')
  const [discountTypePicker, setDiscountTypePicker] = useState<FlashSaleDiscountType>('FIXED_PRICE')
  const [discountValuePicker, setDiscountValuePicker] = useState('')
  const [quotaPicker, setQuotaPicker] = useState('0')
  const [draftItems, setDraftItems] = useState<DraftFlashSaleItem[]>([])

  const { data: campaigns, isLoading: isCampaignsLoading } = useQuery({
    queryKey: ['flash-sales', auth.tenant?.id],
    queryFn: () => flashSaleService.getAll(),
    enabled: !!auth.tenant?.id,
  })

  const { data: productsData } = useQuery({
    queryKey: ['products-all-for-flashsale', auth.tenant?.id],
    queryFn: () => productService.getAllProduct({ limit: 500 }),
    enabled: !!auth.tenant?.id,
  })

  const { data: bundlesData } = useQuery({
    queryKey: ['bundles-all-for-flashsale', auth.tenant?.id],
    queryFn: () => bundleService.getAll(),
    enabled: !!auth.tenant?.id,
  })

  const variantOptions = useMemo(() => {
    const list: Array<{
      id: string
      label: string
      productName: string
      variantName: string
      price: number
    }> = []
    for (const product of productsData?.items || []) {
      for (const variant of product.variants || []) {
        list.push({
          id: String(variant.id),
          label: `${product.name} - ${variant.name} (${formatRupiah(Number(variant.price || 0))})`,
          productName: product.name,
          variantName: variant.name,
          price: Number(variant.price || 0),
        })
      }
    }
    return list
  }, [productsData])

  const bundleOptions = useMemo(() => {
    return (bundlesData?.items || []).map(b => ({
      id: String(b.id),
      label: `${b.name} (${formatRupiah(Number(b.bundle_price || 0))})`,
      name: b.name,
      price: Number(b.bundle_price || 0),
      stock: b.stock,
    }))
  }, [bundlesData])

  const variantById = useMemo(() => {
    const map = new Map<string, (typeof variantOptions)[number]>()
    for (const v of variantOptions) map.set(v.id, v)
    return map
  }, [variantOptions])

  const bundleById = useMemo(() => {
    const map = new Map<string, (typeof bundleOptions)[number]>()
    for (const b of bundleOptions) map.set(b.id, b)
    return map
  }, [bundleOptions])

  const activePickerBasePrice = useMemo(() => {
    if (itemTypePicker === 'VARIANT') {
      return variantById.get(selectedVariantId)?.price ?? 0
    }
    return bundleById.get(selectedBundleId)?.price ?? 0
  }, [itemTypePicker, selectedVariantId, selectedBundleId, variantById, bundleById])

  const pickerPreview = useMemo(() => {
    return computePreviewPrice(
      activePickerBasePrice,
      discountTypePicker,
      Number(discountValuePicker || 0),
    )
  }, [activePickerBasePrice, discountTypePicker, discountValuePicker])

  const computedEndDatePreview = useMemo(() => {
    const hours = Number(durationHours || 0)
    if (!hours || hours <= 0) return null
    const base = startNow ? new Date() : new Date(startAtInput)
    if (Number.isNaN(base.getTime())) return null
    return new Date(base.getTime() + hours * 3600 * 1000)
  }, [startNow, startAtInput, durationHours])

  const resetForm = () => {
    setEditingId(null)
    setTitle('')
    setDescription('')
    setStartNow(true)
    setStartAtInput(toLocalDateTimeInput(new Date()))
    setDurationHours('6')
    setIsActive(true)
    setAllowPromo(false)
    setItemTypePicker('VARIANT')
    setSelectedVariantId('')
    setSelectedBundleId('')
    setDiscountTypePicker('FIXED_PRICE')
    setDiscountValuePicker('')
    setQuotaPicker('0')
    setDraftItems([])
  }

  const saveMutation = useMutation({
    mutationFn: async (payload: SaveFlashSalePayload) => {
      if (editingId) {
        return flashSaleService.update(editingId, payload)
      }
      return flashSaleService.create(payload)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flash-sales'] })
      toast.success(editingId ? 'Flash Sale diperbarui' : 'Flash Sale dibuat')
      resetForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, nextActive }: { id: string; nextActive: boolean }) =>
      flashSaleService.toggle(id, nextActive),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flash-sales'] })
      toast.success('Status flash sale diperbarui')
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => flashSaleService.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['flash-sales'] })
      hideAlertDialog()
      toast.success('Flash Sale dihapus')
    },
    onError: (err: Error) => {
      hideAlertDialog()
      toast.error(err.message)
    },
  })

  const buildValidatedDraftItem = (): DraftFlashSaleItem | null => {
    const targetId = itemTypePicker === 'VARIANT' ? selectedVariantId : selectedBundleId
    if (!targetId) {
      toast.error(itemTypePicker === 'VARIANT' ? 'Pilih varian produk dulu' : 'Pilih paket bundle dulu')
      return null
    }

    const exists = draftItems.some(i =>
      i.item_type === itemTypePicker &&
      (itemTypePicker === 'VARIANT'
        ? i.product_variant_id === targetId
        : i.product_bundle_id === targetId),
    )
    if (exists) {
      toast.error('Item ini sudah ada di daftar flash sale')
      return null
    }

    const val = Number(discountValuePicker)
    if (Number.isNaN(val) || val < 0 || !discountValuePicker) {
      toast.error('Masukkan nilai harga/diskon yang valid')
      return null
    }
    if (discountTypePicker === 'PERCENT' && val > 100) {
      toast.error('Diskon persen maksimal 100%')
      return null
    }
    if (pickerPreview.flash >= pickerPreview.normal) {
      toast.error('Harga flash sale harus lebih murah dari harga normal')
      return null
    }

    return {
      item_type: itemTypePicker,
      product_variant_id: itemTypePicker === 'VARIANT' ? targetId : null,
      product_bundle_id: itemTypePicker === 'BUNDLE' ? targetId : null,
      discount_type: discountTypePicker,
      discount_value: Math.round(val),
      quota: Math.max(0, Math.round(Number(quotaPicker || 0))),
    }
  }

  const handleAddItem = () => {
    const nextItem = buildValidatedDraftItem()
    if (!nextItem) return

    setDraftItems(prev => [...prev, nextItem])
    setSelectedVariantId('')
    setSelectedBundleId('')
    setDiscountValuePicker('')
    setQuotaPicker('0')
  }

  const handleUpdateDraftItem = (index: number, patch: Partial<DraftFlashSaleItem>) => {
    setDraftItems(prev =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    )
  }

  const handleMoveDraftItem = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= draftItems.length) return
    const copy = [...draftItems]
    const [moved] = copy.splice(index, 1)
    copy.splice(nextIdx, 0, moved)
    setDraftItems(copy)
  }

  const handleStartEdit = (campaign: FlashSaleCampaign) => {
    setEditingId(campaign.id)
    setTitle(campaign.title)
    setDescription(campaign.description || '')
    setStartNow(false)
    const startDate = new Date(campaign.start_at)
    const endDate = new Date(campaign.end_at)
    setStartAtInput(toLocalDateTimeInput(startDate))
    const diffHours = Math.max(0.5, Number(((endDate.getTime() - startDate.getTime()) / 3600000).toFixed(1)))
    setDurationHours(String(diffHours))
    setIsActive(campaign.is_active)
    setAllowPromo(campaign.allow_promo)
    setSelectedVariantId('')
    setSelectedBundleId('')
    setDiscountValuePicker('')
    setQuotaPicker('0')
    setDraftItems(
      campaign.items.map(item => ({
        item_type: item.item_type,
        product_variant_id: item.product_variant_id || null,
        product_bundle_id: item.product_bundle_id || null,
        discount_type: item.discount_type,
        discount_value: item.discount_value,
        quota: item.quota,
      })),
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) {
      toast.error('Judul flash sale wajib diisi')
      return
    }
    const hours = Number(durationHours)
    if (!hours || hours <= 0) {
      toast.error('Durasi jam flash sale harus lebih dari 0')
      return
    }
    let itemsToSubmit = draftItems
    if (itemsToSubmit.length === 0) {
      const autoItem = buildValidatedDraftItem()
      if (!autoItem) {
        return
      }
      itemsToSubmit = [autoItem]
    }
    else {
      for (const item of itemsToSubmit) {
        const info =
          item.item_type === 'VARIANT'
            ? variantById.get(item.product_variant_id || '')
            : bundleById.get(item.product_bundle_id || '')
        const base = info?.price || 0
        if (item.discount_type === 'PERCENT' && item.discount_value > 100) {
          toast.error('Diskon persen maksimal 100%')
          return
        }
        if (base > 0) {
          const preview = computePreviewPrice(base, item.discount_type, item.discount_value)
          if (preview.flash >= preview.normal) {
            toast.error(`Harga flash sale "${info?.label || 'item'}" harus lebih murah dari harga normal`)
            return
          }
        }
      }
    }

    if (!startNow) {
      const startDate = new Date(startAtInput)
      if (Number.isNaN(startDate.getTime())) {
        toast.error('Waktu mulai tidak valid')
        return
      }
      const endDate = new Date(startDate.getTime() + hours * 3600 * 1000)

      saveMutation.mutate({
        title: title.trim(),
        description: description.trim() || null,
        start_now: false,
        start_at: startDate.toISOString(),
        end_at: endDate.toISOString(),
        duration_hours: hours,
        is_active: isActive,
        allow_promo: allowPromo,
        items: itemsToSubmit.map((item, idx) => ({
          ...item,
          discount_value: Math.max(0, Math.round(Number(item.discount_value || 0))),
          quota: Math.max(0, Math.round(Number(item.quota || 0))),
          sort_order: idx,
        })),
      })
      return
    }

    saveMutation.mutate({
      title: title.trim(),
      description: description.trim() || null,
      start_now: true,
      duration_hours: hours,
      is_active: isActive,
      allow_promo: allowPromo,
      items: itemsToSubmit.map((item, idx) => ({
        ...item,
        discount_value: Math.max(0, Math.round(Number(item.discount_value || 0))),
        quota: Math.max(0, Math.round(Number(item.quota || 0))),
        sort_order: idx,
      })),
    })
  }

  const handleDelete = (campaign: FlashSaleCampaign) => {
    showAlertDialog({
      title: 'Hapus Flash Sale?',
      description: `Flash Sale "${campaign.title}" akan dihapus permanen. Lanjutkan?`,
      confirmText: 'Ya, Hapus',
      isConfirming: deleteMutation.isPending,
      onConfirm: () => deleteMutation.mutate(campaign.id),
    })
  }

  const getStatusBadge = (status: FlashSaleCampaign['status']) => {
    if (status === 'ACTIVE') {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
          Sedang Berjalan
        </span>
      )
    }
    if (status === 'SCHEDULED') {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400">
          Terjadwal
        </span>
      )
    }
    if (status === 'INACTIVE') {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
          Nonaktif
        </span>
      )
    }
    return (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
        Berakhir
      </span>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
          <Zap className="size-7 text-amber-500" />
          Flash Sale
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Atur promo kilat untuk varian produk maupun paket bundling. Saat aktif, popup penawaran otomatis muncul untuk pengunjung website.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-lg">
              <span className="flex items-center gap-2">
                <Plus className="size-5 text-primary" />
                {editingId ? 'Edit Flash Sale' : 'Buat Flash Sale Baru'}
              </span>
              {editingId && (
                <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                  Batal Edit
                </Button>
              )}
            </CardTitle>
            <CardDescription>
              Tentukan durasi jam serta daftar produk/bundle yang didiskon.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="fs-title">Judul Flash Sale</Label>
                <Input
                  id="fs-title"
                  placeholder="Contoh: Flash Sale Harian Hemat"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="fs-desc">Deskripsi Singkat (Opsional)</Label>
                <Textarea
                  id="fs-desc"
                  rows={2}
                  placeholder="Contoh: Harga spesial terbatas sebelum timer habis!"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                />
              </div>

              <div className="p-3.5 rounded-xl border bg-muted/30 space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Clock className="size-3.5" />
                    Durasi & Jadwal
                  </Label>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Mulai Sekarang</span>
                    <Switch checked={startNow} onCheckedChange={setStartNow} />
                  </div>
                </div>

                {!startNow && (
                  <div className="space-y-1.5">
                    <Label htmlFor="fs-start" className="text-xs">Waktu Mulai</Label>
                    <Input
                      id="fs-start"
                      type="datetime-local"
                      value={startAtInput}
                      onChange={e => setStartAtInput(e.target.value)}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="fs-duration" className="text-xs">Berapa Jam Flash Sale Berjalan?</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {DURATION_PRESETS.map(h => (
                      <Button
                        key={h}
                        type="button"
                        size="sm"
                        variant={Number(durationHours) === h ? 'default' : 'outline'}
                        className="h-7 px-2.5 text-xs cursor-pointer"
                        onClick={() => setDurationHours(String(h))}
                      >
                        {h} Jam
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      id="fs-duration"
                      type="number"
                      min={0.5}
                      step={0.5}
                      placeholder="6"
                      value={durationHours}
                      onChange={e => setDurationHours(e.target.value)}
                      className="w-28"
                    />
                    <span className="text-xs text-muted-foreground">jam</span>
                    {computedEndDatePreview && (
                      <span className="text-xs text-muted-foreground ml-auto">
                        Berakhir: <strong className="text-foreground">{formatDateTimeId(computedEndDatePreview.toISOString())}</strong>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Item Picker */}
              <div className="p-3.5 rounded-xl border bg-muted/20 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground">
                    Tambah Produk / Bundle Flash Sale
                  </Label>
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant={itemTypePicker === 'VARIANT' ? 'default' : 'outline'}
                      className="h-7 px-2.5 text-xs cursor-pointer"
                      onClick={() => {
                        setItemTypePicker('VARIANT')
                        setSelectedBundleId('')
                      }}
                    >
                      <Package className="size-3 mr-1" />
                      Varian Produk
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={itemTypePicker === 'BUNDLE' ? 'default' : 'outline'}
                      className="h-7 px-2.5 text-xs cursor-pointer"
                      onClick={() => {
                        setItemTypePicker('BUNDLE')
                        setSelectedVariantId('')
                      }}
                    >
                      <Layers className="size-3 mr-1" />
                      Bundle
                    </Button>
                  </div>
                </div>

                {itemTypePicker === 'VARIANT' ? (
                  <Select value={selectedVariantId} onValueChange={setSelectedVariantId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih varian produk (mis. Netflix Harian)..." />
                    </SelectTrigger>
                    <SelectContent>
                      {variantOptions.map(v => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Select value={selectedBundleId} onValueChange={setSelectedBundleId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Pilih paket bundling..." />
                    </SelectTrigger>
                    <SelectContent>
                      {bundleOptions.map(b => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.label} (Stok: {b.stock})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-1 space-y-1">
                    <Label className="text-[11px]">Mode Harga</Label>
                    <Select
                      value={discountTypePicker}
                      onValueChange={v => setDiscountTypePicker(v as FlashSaleDiscountType)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="FIXED_PRICE">Harga Jadi</SelectItem>
                        <SelectItem value="PERCENT">Diskon %</SelectItem>
                        <SelectItem value="FIXED_AMOUNT">Potongan Rp</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-1 space-y-1">
                    <Label className="text-[11px]">
                      {discountTypePicker === 'FIXED_PRICE'
                        ? 'Harga Flash Sale'
                        : discountTypePicker === 'PERCENT'
                          ? 'Diskon (%)'
                          : 'Potongan (Rp)'}
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      placeholder={discountTypePicker === 'PERCENT' ? '20' : '4000'}
                      value={discountValuePicker}
                      onChange={e => setDiscountValuePicker(e.target.value)}
                    />
                  </div>
                  <div className="col-span-1 space-y-1">
                    <Label className="text-[11px]">Kuota (0=Stok)</Label>
                    <Input
                      type="number"
                      min={0}
                      placeholder="0"
                      value={quotaPicker}
                      onChange={e => setQuotaPicker(e.target.value)}
                    />
                  </div>
                </div>

                {activePickerBasePrice > 0 && discountValuePicker !== '' && (
                  <div className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-background border">
                    <span className="text-muted-foreground">
                      Normal: <span className="line-through">{formatRupiah(pickerPreview.normal)}</span>
                    </span>
                    <span className="font-bold text-amber-500 flex items-center gap-1.5">
                      <Sparkles className="size-3.5" />
                      Jadi {formatRupiah(pickerPreview.flash)} (Hemat {pickerPreview.pct}%)
                    </span>
                  </div>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  className="w-full cursor-pointer"
                  onClick={handleAddItem}
                >
                  <Plus className="size-4 mr-1.5" />
                  Tambah ke Daftar Popup
                </Button>
                <p className="text-[11px] text-muted-foreground text-center">
                  Jika hanya 1 item, boleh langsung klik tombol simpan di bawah tanpa klik tombol ini. Gunakan tombol di atas jika ingin menambah lebih dari 1 item.
                </p>

                {draftItems.length > 0 && (
                  <div className="space-y-2 pt-2 border-t">
                    <p className="text-xs font-semibold text-muted-foreground">
                      Item Dipilih ({draftItems.length})
                    </p>
                    {draftItems.map((di, idx) => {
                      const info =
                        di.item_type === 'VARIANT'
                          ? variantById.get(di.product_variant_id || '')
                          : bundleById.get(di.product_bundle_id || '')
                      const base = info?.price || 0
                      const preview = computePreviewPrice(base, di.discount_type, di.discount_value)
                      const label = info?.label || (di.item_type === 'VARIANT' ? `Varian #${di.product_variant_id}` : `Bundle #${di.product_bundle_id}`)

                      return (
                        <div
                          key={`${di.item_type}-${di.product_variant_id || di.product_bundle_id}`}
                          className="p-3 rounded-lg border bg-background text-xs space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-semibold">
                                  {di.item_type === 'BUNDLE' ? 'BUNDLE' : 'VARIAN'}
                                </span>
                                <span className="font-semibold truncate">{label}</span>
                              </div>
                              <p className="text-muted-foreground mt-0.5">
                                Flash Sale: <strong className="text-amber-500">{formatRupiah(preview.flash)}</strong>
                                {' • '}
                                Hemat {formatRupiah(preview.savings)} ({preview.pct}%)
                                {di.quota > 0 ? ` • Kuota ${di.quota}` : ' • Ikuti stok'}
                              </p>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-7"
                                disabled={idx === 0}
                                onClick={() => handleMoveDraftItem(idx, -1)}
                              >
                                <ArrowUp className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-7"
                                disabled={idx === draftItems.length - 1}
                                onClick={() => handleMoveDraftItem(idx, 1)}
                              >
                                <ArrowDown className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-7 text-destructive"
                                onClick={() =>
                                  setDraftItems(prev => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <X className="size-3.5" />
                              </Button>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border/60">
                            <div className="space-y-1">
                              <Label className="text-[10px] text-muted-foreground">Mode Harga</Label>
                              <Select
                                value={di.discount_type}
                                onValueChange={v =>
                                  handleUpdateDraftItem(idx, {
                                    discount_type: v as FlashSaleDiscountType,
                                  })
                                }
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="FIXED_PRICE">Harga Jadi</SelectItem>
                                  <SelectItem value="PERCENT">Diskon %</SelectItem>
                                  <SelectItem value="FIXED_AMOUNT">Potongan Rp</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] text-muted-foreground">
                                {di.discount_type === 'FIXED_PRICE'
                                  ? 'Harga Jadi (Rp)'
                                  : di.discount_type === 'PERCENT'
                                    ? 'Diskon (%)'
                                    : 'Potongan (Rp)'}
                              </Label>
                              <Input
                                type="number"
                                min={0}
                                max={di.discount_type === 'PERCENT' ? 100 : undefined}
                                className="h-8 text-xs"
                                value={String(di.discount_value)}
                                onChange={e =>
                                  handleUpdateDraftItem(idx, {
                                    discount_value: Math.max(0, Number(e.target.value || 0)),
                                  })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] text-muted-foreground">Kuota (0=Stok)</Label>
                              <Input
                                type="number"
                                min={0}
                                className="h-8 text-xs"
                                value={String(di.quota)}
                                onChange={e =>
                                  handleUpdateDraftItem(idx, {
                                    quota: Math.max(0, Math.round(Number(e.target.value || 0))),
                                  })
                                }
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between rounded-lg border p-3">
                  <div>
                    <p className="text-sm font-medium">Aktifkan Flash Sale</p>
                    <p className="text-xs text-muted-foreground">
                      Tampilkan popup di landing page selama jadwal aktif.
                    </p>
                  </div>
                  <Switch checked={isActive} onCheckedChange={setIsActive} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-3">
                  <div>
                    <p className="text-sm font-medium">Izinkan Promo Diskon Reguler</p>
                    <p className="text-xs text-muted-foreground">
                      Kode promo saldo refund tetap bisa digunakan walaupun ini mati.
                    </p>
                  </div>
                  <Switch checked={allowPromo} onCheckedChange={setAllowPromo} />
                </div>
              </div>

              <ProtectedButton
                type="submit"
                permission={editingId ? 'product.edit' : 'product.create'}
                className="w-full cursor-pointer"
                disabled={saveMutation.isPending}
              >
                {saveMutation.isPending && <Loader2 className="size-4 mr-2 animate-spin" />}
                {editingId ? 'Simpan Perubahan Flash Sale' : 'Buat & Jalankan Flash Sale'}
              </ProtectedButton>
            </form>
          </CardContent>
        </Card>

        <Card className="xl:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Zap className="size-5 text-amber-500" />
              Daftar Campaign Flash Sale ({campaigns?.length || 0})
            </CardTitle>
            <CardDescription>
              Jika ada lebih dari 1 item aktif, popup landing page otomatis menampilkan slider geser.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isCampaignsLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : !campaigns || campaigns.length === 0 ? (
              <div className="text-center py-12 border border-dashed rounded-xl text-sm text-muted-foreground">
                Belum ada campaign flash sale. Buat flash sale pertamamu di sebelah kiri.
              </div>
            ) : (
              <div className="space-y-4">
                {campaigns.map(campaign => (
                  <div
                    key={campaign.id}
                    className="p-4 rounded-xl border bg-card space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-base">{campaign.title}</h3>
                          {getStatusBadge(campaign.status)}
                          <span className="text-[11px] text-muted-foreground">
                            Terjual: <strong className="text-foreground">{campaign.total_sold}</strong>
                          </span>
                        </div>
                        {campaign.description && (
                          <p className="text-xs text-muted-foreground">{campaign.description}</p>
                        )}
                        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                          <Clock className="size-3.5" />
                          {formatDateTimeId(campaign.start_at)} — {formatDateTimeId(campaign.end_at)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <Switch
                          checked={campaign.is_active}
                          onCheckedChange={next =>
                            toggleMutation.mutate({ id: campaign.id, nextActive: next })
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          onClick={() => handleStartEdit(campaign)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive"
                          onClick={() => handleDelete(campaign)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {campaign.items.map(item => (
                        <div
                          key={item.id}
                          className="p-3 rounded-lg border bg-muted/30 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-bold">
                                {item.item_type}
                              </span>
                              <span className="font-semibold truncate">
                                {item.product_name}
                                {item.item_type === 'VARIANT' ? ` - ${item.variant_name}` : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="line-through text-muted-foreground">
                                {formatRupiah(item.normal_price)}
                              </span>
                              <span className="font-bold text-amber-500">
                                {formatRupiah(item.flash_price)}
                              </span>
                              <span className="text-emerald-500 font-semibold">
                                (-{item.savings_percent}%)
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0 text-[11px] text-muted-foreground">
                            <p>Stok: <strong className="text-foreground">{item.stock}</strong></p>
                            <p>
                              Terjual: <strong className="text-foreground">{item.sold_count}</strong>
                              {item.quota > 0 ? `/${item.quota}` : ''}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
