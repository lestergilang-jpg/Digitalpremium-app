import type {
  ProductBundle,
  SaveProductBundlePayload,
} from '@/dashboard/services/product-bundle.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  GripVertical,
  Layers,
  Loader2,
  Package,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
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
import { cn } from '@/dashboard/lib/utils'
import { ProductBundleServiceGenerator } from '@/dashboard/services/product-bundle.service'
import { ProductServiceGenerator } from '@/dashboard/services/product.service'

export const Route = createFileRoute('/dashboard/product-bundle/')({
  component: RouteComponent,
})

interface DraftBundleItem {
  product_variant_id: string
  quantity: number
}

function RouteComponent() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const { showAlertDialog, hideAlertDialog } = useGlobalAlertDialog()

  const bundleService = ProductBundleServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )
  const productService = ProductServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )

  // Form State
  const [editingBundle, setEditingBundle] = useState<ProductBundle | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [badgeText, setBadgeText] = useState('PAKET HEMAT')
  const [bundlePrice, setBundlePrice] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [allowPromo, setAllowPromo] = useState(false)
  const [draftItems, setDraftItems] = useState<DraftBundleItem[]>([
    { product_variant_id: '', quantity: 1 },
    { product_variant_id: '', quantity: 1 },
  ])

  // Drag & Drop Ordering State
  const [orderedBundles, setOrderedBundles] = useState<ProductBundle[]>([])
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  const { data: bundlesData, isLoading: isBundlesLoading } = useQuery({
    queryKey: ['product-bundles'],
    queryFn: () => bundleService.getAll(),
  })

  useEffect(() => {
    if (bundlesData?.items) {
      setOrderedBundles(bundlesData.items)
    }
  }, [bundlesData])

  const { data: productsData, isLoading: isProductsLoading } = useQuery({
    queryKey: ['product', 'all-for-bundle'],
    queryFn: () => productService.getAllProduct({ limit: 200 }),
  })

  const variantOptions = useMemo(() => {
    const list: Array<{
      id: string
      label: string
      price: number
      productName: string
      variantName: string
    }> = []
    for (const p of productsData?.items || []) {
      for (const v of p.variants || []) {
        list.push({
          id: String(v.id),
          label: `${p.name} - ${v.name} (Rp ${Number(v.price || 0).toLocaleString('id-ID')})`,
          price: Number(v.price || 0),
          productName: p.name,
          variantName: v.name,
        })
      }
    }
    return list
  }, [productsData])

  const variantMap = useMemo(() => {
    const map = new Map<string, (typeof variantOptions)[number]>()
    for (const opt of variantOptions) {
      map.set(opt.id, opt)
    }
    return map
  }, [variantOptions])

  const liveNormalPrice = useMemo(() => {
    return draftItems.reduce((sum, item) => {
      const v = variantMap.get(String(item.product_variant_id))
      return sum + (v ? v.price : 0) * Math.max(1, Number(item.quantity || 1))
    }, 0)
  }, [draftItems, variantMap])

  const parsedBundlePrice = Number.parseInt(bundlePrice || '0', 10) || 0
  const liveSavings = Math.max(0, liveNormalPrice - parsedBundlePrice)
  const liveSavingsPercent =
    liveNormalPrice > 0 && liveSavings > 0
      ? Math.round((liveSavings / liveNormalPrice) * 1000) / 10
      : 0

  const resetForm = () => {
    setEditingBundle(null)
    setName('')
    setDescription('')
    setBadgeText('PAKET HEMAT')
    setBundlePrice('')
    setIsActive(true)
    setAllowPromo(false)
    setDraftItems([
      { product_variant_id: '', quantity: 1 },
      { product_variant_id: '', quantity: 1 },
    ])
  }

  const createMutation = useMutation({
    mutationFn: (payload: SaveProductBundlePayload) =>
      bundleService.create(payload),
    onSuccess: () => {
      toast.success('Paket bundling berhasil dibuat!')
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['product-bundles'] })
    },
    onError: (err: any) => toast.error(err.message),
  })

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: Partial<SaveProductBundlePayload>
    }) => bundleService.update(id, payload),
    onSuccess: () => {
      toast.success('Paket bundling berhasil diperbarui!')
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['product-bundles'] })
    },
    onError: (err: any) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => bundleService.remove(id),
    onSuccess: (res: any) => {
      toast.success(
        res?.deactivated
          ? 'Paket bundle dinonaktifkan karena sudah memiliki transaksi.'
          : 'Paket bundle berhasil dihapus!',
      )
      queryClient.invalidateQueries({ queryKey: ['product-bundles'] })
      hideAlertDialog()
    },
    onError: (err: any) => {
      toast.error(err.message)
      hideAlertDialog()
    },
  })

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => bundleService.reorder(orderedIds),
    onSuccess: () => {
      toast.success('Urutan paket bundle disimpan!')
      queryClient.invalidateQueries({ queryKey: ['product-bundles'] })
    },
    onError: (err: any) => {
      toast.error(err.message)
      if (bundlesData?.items) {
        setOrderedBundles(bundlesData.items)
      }
    },
  })

  const handleStartEdit = (bundle: ProductBundle) => {
    setEditingBundle(bundle)
    setName(bundle.name)
    setDescription(bundle.description || '')
    setBadgeText(bundle.badge_text || '')
    setBundlePrice(String(bundle.bundle_price ?? 0))
    setIsActive(Boolean(bundle.is_active))
    setAllowPromo(Boolean(bundle.allow_promo))
    setDraftItems(
      bundle.items.length > 0
        ? bundle.items.map(i => ({
            product_variant_id: String(i.product_variant_id),
            quantity: Number(i.quantity || 1),
          }))
        : [
            { product_variant_id: '', quantity: 1 },
            { product_variant_id: '', quantity: 1 },
          ],
    )
  }

  const handleToggleActive = (bundle: ProductBundle) => {
    updateMutation.mutate({
      id: bundle.id,
      payload: { is_active: !bundle.is_active },
    })
  }

  const handleDelete = (bundle: ProductBundle) => {
    showAlertDialog({
      title: 'Hapus Paket Bundling',
      description: `Hapus paket "${bundle.name}"? Jika sudah pernah dibeli buyer, paket akan dinonaktifkan agar riwayat pesanan tetap aman.`,
      confirmText: 'Hapus',
      cancelText: 'Batal',
      onConfirm: () => deleteMutation.mutate(bundle.id),
    })
  }

  const handleAddDraftItem = () => {
    setDraftItems(prev => [...prev, { product_variant_id: '', quantity: 1 }])
  }

  const handleRemoveDraftItem = (idx: number) => {
    if (draftItems.length <= 1) return
    setDraftItems(prev => prev.filter((_, i) => i !== idx))
  }

  const handleUpdateDraftItem = (
    idx: number,
    patch: Partial<DraftBundleItem>,
  ) => {
    setDraftItems(prev =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    )
  }

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      toast.error('Nama paket bundling wajib diisi')
      return
    }
    const validItems = draftItems.filter(i => Boolean(i.product_variant_id))
    const totalQty = validItems.reduce(
      (sum, i) => sum + Math.max(1, Number(i.quantity || 1)),
      0,
    )
    if (totalQty < 2) {
      toast.error('Pilih minimal 2 item varian layanan untuk bundling')
      return
    }
    if (bundlePrice === '' || parsedBundlePrice < 0) {
      toast.error('Masukkan harga bundle yang valid')
      return
    }

    const payload: SaveProductBundlePayload = {
      name: name.trim(),
      description: description.trim() || null,
      bundle_price: parsedBundlePrice,
      is_active: isActive,
      allow_promo: allowPromo,
      badge_text: badgeText.trim() || null,
      items: validItems.map(i => ({
        product_variant_id: String(i.product_variant_id),
        quantity: Math.max(1, Number(i.quantity || 1)),
      })),
    }

    if (editingBundle) {
      updateMutation.mutate({ id: editingBundle.id, payload })
    } else {
      createMutation.mutate(payload)
    }
  }

  const applyNewOrder = (nextList: ProductBundle[]) => {
    setOrderedBundles(nextList)
    reorderMutation.mutate(nextList.map(b => String(b.id)))
  }

  const handleDropOnBundle = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }
    const fromIdx = orderedBundles.findIndex(b => String(b.id) === draggedId)
    const toIdx = orderedBundles.findIndex(b => String(b.id) === targetId)
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }
    const next = [...orderedBundles]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    setDraggedId(null)
    setDragOverId(null)
    applyNewOrder(next)
  }

  const handleMoveByOffset = (idx: number, offset: -1 | 1) => {
    const targetIdx = idx + offset
    if (targetIdx < 0 || targetIdx >= orderedBundles.length) return
    const next = [...orderedBundles]
    const [moved] = next.splice(idx, 1)
    next.splice(targetIdx, 0, moved)
    applyNewOrder(next)
  }

  const isSaving = createMutation.isPending || updateMutation.isPending

  return (
    <div className="flex flex-col gap-8 pb-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight">
          Paket Bundling
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          Gabungkan beberapa varian layanan menjadi paket kombo hemat. Buyer membayar 1 harga, mendapat 1 kode bundle, dan langsung bisa mengaktifkan semua layanan sekaligus.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Form Builder Bundle */}
        <Card className="lg:col-span-2 h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {editingBundle ? <Pencil className="size-4" /> : <Plus className="size-4" />}
              {editingBundle ? 'Edit Paket Bundling' : 'Buat Paket Bundling Baru'}
            </CardTitle>
            <CardDescription className="text-xs">
              Pilih minimal 2 layanan dan tentukan harga khusus bundle.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmitForm} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="bundle-name">Nama Paket Bundle</Label>
                <Input
                  id="bundle-name"
                  placeholder="Contoh: Paket Nonton Hemat (Netflix + Disney+)"
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="bundle-badge">Badge (Opsional)</Label>
                  <Input
                    id="bundle-badge"
                    placeholder="PAKET HEMAT"
                    value={badgeText}
                    onChange={e => setBadgeText(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bundle-price">Harga Bundle (Rp)</Label>
                  <Input
                    id="bundle-price"
                    type="number"
                    min={0}
                    placeholder="85000"
                    value={bundlePrice}
                    onChange={e => setBundlePrice(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="bundle-desc">Deskripsi Singkat (Opsional)</Label>
                <Textarea
                  id="bundle-desc"
                  rows={2}
                  placeholder="Nonton puas Netflix & Disney+ selama 1 bulan dengan harga lebih hemat."
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                />
              </div>

              {/* Item Variants Builder */}
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between">
                  <Label>Isi Layanan Bundle</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={handleAddDraftItem}
                  >
                    <Plus className="size-3.5 mr-1" />
                    Tambah Item
                  </Button>
                </div>

                <div className="space-y-2">
                  {draftItems.map((item, idx) => (
                    <div
                      key={`draft-${idx}`}
                      className="flex items-center gap-2 p-2.5 rounded-xl border border-border bg-muted/20"
                    >
                      <div className="flex-1 min-w-0">
                        <Select
                          value={item.product_variant_id}
                          onValueChange={val =>
                            handleUpdateDraftItem(idx, { product_variant_id: val })
                          }
                          disabled={isProductsLoading}
                        >
                          <SelectTrigger className="h-9 text-xs">
                            <SelectValue placeholder="Pilih Varian Produk..." />
                          </SelectTrigger>
                          <SelectContent>
                            {variantOptions.map(opt => (
                              <SelectItem key={opt.id} value={opt.id}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <Input
                        type="number"
                        min={1}
                        className="w-16 h-9 text-xs text-center"
                        title="Jumlah voucher"
                        value={item.quantity}
                        onChange={e =>
                          handleUpdateDraftItem(idx, {
                            quantity: Math.max(1, Number.parseInt(e.target.value || '1', 10) || 1),
                          })
                        }
                      />
                      {draftItems.length > 1 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8 text-destructive shrink-0"
                          onClick={() => handleRemoveDraftItem(idx)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Price & Savings Calculator */}
              <div className="p-4 rounded-xl border border-border bg-muted/30 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Harga Normal:</span>
                  <span className="font-bold">
                    Rp {liveNormalPrice.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Harga Bundling:</span>
                  <span className="font-black text-primary">
                    Rp {parsedBundlePrice.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-border">
                  <span className="font-bold">Buyer Hemat:</span>
                  {liveSavings > 0 ? (
                    <span className="font-black text-emerald-600 dark:text-emerald-400">
                      Rp {liveSavings.toLocaleString('id-ID')} ({liveSavingsPercent}%)
                    </span>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400 font-bold inline-flex items-center gap-1">
                      <AlertTriangle className="size-3.5" />
                      Belum lebih murah dari harga normal
                    </span>
                  )}
                </div>
              </div>

              {/* Switches */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between p-3 rounded-xl border border-border">
                  <div>
                    <p className="text-xs font-bold">Tampilkan di Katalog</p>
                    <p className="text-[11px] text-muted-foreground">
                      Aktifkan agar buyer dapat membeli paket ini.
                    </p>
                  </div>
                  <Switch checked={isActive} onCheckedChange={setIsActive} />
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl border border-border">
                  <div>
                    <p className="text-xs font-bold">Izinkan Kode Promo Diskon</p>
                    <p className="text-[11px] text-muted-foreground">
                      Saldo kode promo refund tetap bisa dipakai meski ini mati.
                    </p>
                  </div>
                  <Switch checked={allowPromo} onCheckedChange={setAllowPromo} />
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <ProtectedButton
                  permission={editingBundle ? 'product.edit' : 'product.create'}
                  type="submit"
                  className="flex-1 cursor-pointer"
                  disabled={isSaving}
                >
                  {isSaving ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : editingBundle ? (
                    'Simpan Perubahan'
                  ) : (
                    'Buat Paket Bundling'
                  )}
                </ProtectedButton>
                {editingBundle && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    <X className="size-4" />
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* List Bundles */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Layers className="size-5 text-primary" />
                Daftar Paket Bundling ({orderedBundles.length})
              </CardTitle>
              {reorderMutation.isPending && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Menyimpan urutan...
                </span>
              )}
            </div>
            <CardDescription className="text-xs">
              Stok bundle otomatis mengikuti stok terkecil dari varian penyusunnya. Geser (drag &amp; drop) untuk mengatur urutan tampil.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isBundlesLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : orderedBundles.length > 0 ? (
              <div className="space-y-3">
                {orderedBundles.map((bundle, idx) => {
                  const bId = String(bundle.id)
                  const isDragging = draggedId === bId
                  const isDragOver = dragOverId === bId && draggedId !== bId

                  return (
                    <div
                      key={bundle.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggedId(bId)
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', bId)
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (dragOverId !== bId) setDragOverId(bId)
                      }}
                      onDragLeave={() => {
                        if (dragOverId === bId) setDragOverId(null)
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        handleDropOnBundle(bId)
                      }}
                      onDragEnd={() => {
                        setDraggedId(null)
                        setDragOverId(null)
                      }}
                      className={cn(
                        'p-4 rounded-xl border bg-background flex flex-col gap-4 transition-all select-none',
                        isDragging && 'opacity-40 scale-[0.99] border-dashed border-primary',
                        isDragOver && 'border-primary bg-primary/5 ring-2 ring-primary/20',
                        !isDragging && !isDragOver && 'border-border hover:border-primary/40',
                      )}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            title="Geser untuk mengubah urutan"
                            className="mt-1 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-grab active:cursor-grabbing shrink-0"
                          >
                            <GripVertical className="size-4" />
                          </div>

                          <div className="space-y-2 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                                #{idx + 1}
                              </span>
                              <span className="font-bold text-base">{bundle.name}</span>
                              {bundle.badge_text && (
                                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-primary/10 text-primary uppercase">
                                  {bundle.badge_text}
                                </span>
                              )}
                              <span
                                className={cn(
                                  'text-[10px] font-bold px-2 py-0.5 rounded-full',
                                  bundle.is_active
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                    : 'bg-muted text-muted-foreground',
                                )}
                              >
                                {bundle.is_active ? 'Aktif' : 'Nonaktif'}
                              </span>
                            </div>

                            {bundle.description && (
                              <p className="text-xs text-muted-foreground">
                                {bundle.description}
                              </p>
                            )}

                            {/* Bundle Items Chips */}
                            <div className="flex flex-wrap gap-1.5">
                              {bundle.items.map(item => (
                                <span
                                  key={`${bundle.id}-${item.id}`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-secondary text-secondary-foreground text-xs font-medium"
                                >
                                  <Package className="size-3" />
                                  {item.quantity > 1 ? `${item.quantity}x ` : ''}
                                  {item.product_name} - {item.variant_name}
                                  <span className="text-[10px] text-muted-foreground">
                                    (stok: {item.stock ?? 0})
                                  </span>
                                </span>
                              ))}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-1">
                              <span>
                                Harga:{' '}
                                <strong className="text-primary text-sm">
                                  Rp {Number(bundle.bundle_price).toLocaleString('id-ID')}
                                </strong>
                                {bundle.savings_amount > 0 && (
                                  <span className="text-muted-foreground line-through ml-1.5">
                                    Rp {Number(bundle.normal_price).toLocaleString('id-ID')}
                                  </span>
                                )}
                              </span>
                              {bundle.savings_amount > 0 && (
                                <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                                  <Sparkles className="size-3.5" />
                                  Hemat Rp {Number(bundle.savings_amount).toLocaleString('id-ID')} ({bundle.savings_percent}%)
                                </span>
                              )}
                              <span
                                className={cn(
                                  'font-bold',
                                  bundle.stock > 0 ? 'text-foreground' : 'text-destructive',
                                )}
                              >
                                Stok Bundle: {bundle.stock}
                              </span>
                              <span className="text-muted-foreground">
                                Terjual: {bundle.order_count}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 pl-7 sm:pl-0">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7 cursor-pointer"
                            disabled={idx === 0 || reorderMutation.isPending}
                            onClick={() => handleMoveByOffset(idx, -1)}
                            title="Geser ke atas"
                          >
                            <ArrowUp className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7 cursor-pointer"
                            disabled={idx === orderedBundles.length - 1 || reorderMutation.isPending}
                            onClick={() => handleMoveByOffset(idx, 1)}
                            title="Geser ke bawah"
                          >
                            <ArrowDown className="size-3.5" />
                          </Button>
                          <Switch
                            checked={bundle.is_active}
                            onCheckedChange={() => handleToggleActive(bundle)}
                            title="Aktif/Nonaktif"
                          />
                          <ProtectedButton
                            permission="product.edit"
                            size="icon"
                            variant="ghost"
                            className="size-8 cursor-pointer"
                            onClick={() => handleStartEdit(bundle)}
                          >
                            <Pencil className="size-3.5" />
                          </ProtectedButton>
                          <ProtectedButton
                            permission="product.delete"
                            size="icon"
                            variant="ghost"
                            className="size-8 text-destructive hover:text-destructive cursor-pointer"
                            onClick={() => handleDelete(bundle)}
                          >
                            <Trash2 className="size-3.5" />
                          </ProtectedButton>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="text-center py-12 border border-dashed rounded-xl">
                <Layers className="size-10 mx-auto text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-muted-foreground">
                  Belum ada paket bundling. Buat paket hemat pertamamu di sebelah kiri.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
