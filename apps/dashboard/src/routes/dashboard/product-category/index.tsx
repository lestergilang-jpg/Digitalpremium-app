import type { ProductCategory } from '@/dashboard/services/product-category.service'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Loader2,
  Package,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/dashboard/components/ui/dialog'
import { Input } from '@/dashboard/components/ui/input'
import { Label } from '@/dashboard/components/ui/label'
import { API_URL } from '@/dashboard/constants/api-url.cont'
import { useGlobalAlertDialog } from '@/dashboard/context-providers/alert-dialog.provider'
import { useAuth } from '@/dashboard/context-providers/auth.provider'
import { cn } from '@/dashboard/lib/utils'
import { ProductCategoryServiceGenerator } from '@/dashboard/services/product-category.service'
import { ProductServiceGenerator } from '@/dashboard/services/product.service'

export const Route = createFileRoute('/dashboard/product-category/')({
  component: RouteComponent,
})

function RouteComponent() {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const { showAlertDialog, hideAlertDialog } = useGlobalAlertDialog()

  const categoryService = ProductCategoryServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )
  const productService = ProductServiceGenerator(
    API_URL,
    auth.tenant!.accessToken,
    auth.tenant!.id,
  )

  // Create / Edit Category Form State (sort_order is automatic)
  const [editingCategory, setEditingCategory] = useState<ProductCategory | null>(null)
  const [name, setName] = useState('')

  // Optimistic ordered list + drag-and-drop state
  const [orderedCategories, setOrderedCategories] = useState<ProductCategory[]>([])
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  // Assign Products Dialog State
  const [assignCategory, setAssignCategory] = useState<ProductCategory | null>(null)
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([])
  const [productSearch, setProductSearch] = useState('')

  const { data: categoriesData, isLoading: isCategoriesLoading } = useQuery({
    queryKey: ['product-categories'],
    queryFn: () => categoryService.getAll(),
  })

  useEffect(() => {
    if (categoriesData?.items) {
      setOrderedCategories(categoriesData.items)
    }
  }, [categoriesData])

  const { data: allProductsData, isLoading: isProductsLoading } = useQuery({
    queryKey: ['product', 'all-for-category'],
    queryFn: () => productService.getAllProduct({ limit: 200 }),
  })

  const resetForm = () => {
    setEditingCategory(null)
    setName('')
  }

  const createMutation = useMutation({
    mutationFn: (payload: { name: string }) => categoryService.create(payload),
    onSuccess: () => {
      toast.success('Kategori berhasil dibuat!')
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
    },
    onError: (err: any) => toast.error(err.message),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: { name: string } }) =>
      categoryService.update(id, payload),
    onSuccess: () => {
      toast.success('Kategori berhasil diperbarui!')
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
      queryClient.invalidateQueries({ queryKey: ['product'] })
    },
    onError: (err: any) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => categoryService.remove(id),
    onSuccess: () => {
      toast.success('Kategori berhasil dihapus!')
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
      queryClient.invalidateQueries({ queryKey: ['product'] })
      hideAlertDialog()
    },
    onError: (err: any) => {
      toast.error(err.message)
      hideAlertDialog()
    },
  })

  const assignMutation = useMutation({
    mutationFn: ({ id, productIds }: { id: string; productIds: string[] }) =>
      categoryService.assignProducts(id, productIds),
    onSuccess: () => {
      toast.success('Daftar produk kategori berhasil diperbarui!')
      setAssignCategory(null)
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
      queryClient.invalidateQueries({ queryKey: ['product'] })
    },
    onError: (err: any) => toast.error(err.message),
  })

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => categoryService.reorder(orderedIds),
    onSuccess: () => {
      toast.success('Urutan kategori berhasil disimpan!')
      queryClient.invalidateQueries({ queryKey: ['product-categories'] })
      queryClient.invalidateQueries({ queryKey: ['product'] })
    },
    onError: (err: any) => {
      toast.error(`Gagal mengubah urutan: ${err.message}`)
      if (categoriesData?.items) {
        setOrderedCategories(categoriesData.items)
      }
    },
  })

  const applyNewOrder = (nextList: ProductCategory[]) => {
    setOrderedCategories(nextList)
    reorderMutation.mutate(nextList.map(c => String(c.id)))
  }

  const handleDropOnCategory = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }
    const fromIndex = orderedCategories.findIndex(c => String(c.id) === draggedId)
    const toIndex = orderedCategories.findIndex(c => String(c.id) === targetId)
    if (fromIndex === -1 || toIndex === -1) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }

    const next = [...orderedCategories]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)

    setDraggedId(null)
    setDragOverId(null)
    applyNewOrder(next)
  }

  const handleMoveByOffset = (index: number, offset: -1 | 1) => {
    const targetIndex = index + offset
    if (targetIndex < 0 || targetIndex >= orderedCategories.length) return
    const next = [...orderedCategories]
    const [moved] = next.splice(index, 1)
    next.splice(targetIndex, 0, moved)
    applyNewOrder(next)
  }

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error('Nama kategori wajib diisi')
      return
    }

    if (editingCategory) {
      updateMutation.mutate({
        id: editingCategory.id,
        payload: { name: trimmed },
      })
    } else {
      createMutation.mutate({ name: trimmed })
    }
  }

  const handleStartEdit = (category: ProductCategory) => {
    setEditingCategory(category)
    setName(category.name)
  }

  const handleDelete = (category: ProductCategory) => {
    showAlertDialog({
      title: 'Hapus Kategori Produk',
      description: `Hapus kategori "${category.name}"? Produk di dalam kategori ini tidak akan ikut terhapus.`,
      confirmText: 'Hapus',
      cancelText: 'Batal',
      onConfirm: () => deleteMutation.mutate(category.id),
    })
  }

  const handleOpenAssign = (category: ProductCategory) => {
    setAssignCategory(category)
    setSelectedProductIds((category.products || []).map(p => String(p.id)))
    setProductSearch('')
  }

  const toggleProductSelection = (productId: string) => {
    setSelectedProductIds(prev =>
      prev.includes(productId)
        ? prev.filter(id => id !== productId)
        : [...prev, productId],
    )
  }

  const filteredProducts = (allProductsData?.items || []).filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase().trim()),
  )

  const isSaving = createMutation.isPending || updateMutation.isPending

  return (
    <div className="flex flex-col gap-8 pb-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight">
          Kategori Produk
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          Kelola kategori untuk mengelompokkan produk di halaman katalog. Geser (drag &amp; drop) baris kategori untuk mengubah urutan tampilnya.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form Tambah / Edit Kategori */}
        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {editingCategory ? <Pencil className="size-4" /> : <Plus className="size-4" />}
              {editingCategory ? 'Edit Kategori' : 'Tambah Kategori Baru'}
            </CardTitle>
            <CardDescription className="text-xs">
              Urutan dibuat otomatis dan dapat diatur dengan menggeser (drag &amp; drop) di daftar kategori.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmitForm} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="cat-name">Nama Kategori</Label>
                <Input
                  id="cat-name"
                  placeholder="Contoh: Streaming Video, Editing"
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
              </div>

              <div className="flex gap-2">
                <ProtectedButton
                  permission={editingCategory ? 'product.edit' : 'product.create'}
                  type="submit"
                  className="flex-1 cursor-pointer"
                  disabled={isSaving || !name.trim()}
                >
                  {isSaving ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : editingCategory ? (
                    'Simpan Perubahan'
                  ) : (
                    'Buat Kategori'
                  )}
                </ProtectedButton>
                {editingCategory && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    <X className="size-4" />
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Daftar Kategori (Drag & Drop Sortable) */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Tags className="size-5 text-primary" />
                Daftar Kategori ({orderedCategories.length})
              </CardTitle>
              {reorderMutation.isPending && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Menyimpan urutan...
                </span>
              )}
            </div>
            <CardDescription className="text-xs">
              Tarik ikon grip di kiri untuk menggeser urutan tampil di landing page, atau klik <strong>Atur Produk</strong> untuk memilih produk.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isCategoriesLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : orderedCategories.length ? (
              <div className="space-y-2.5">
                {orderedCategories.map((cat, idx) => {
                  const catId = String(cat.id)
                  const isDragging = draggedId === catId
                  const isDragOver = dragOverId === catId && draggedId !== catId

                  return (
                    <div
                      key={cat.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggedId(catId)
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', catId)
                      }}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (dragOverId !== catId) setDragOverId(catId)
                      }}
                      onDragLeave={() => {
                        if (dragOverId === catId) setDragOverId(null)
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        handleDropOnCategory(catId)
                      }}
                      onDragEnd={() => {
                        setDraggedId(null)
                        setDragOverId(null)
                      }}
                      className={cn(
                        'p-4 rounded-xl border bg-background flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all select-none',
                        isDragging && 'opacity-40 scale-[0.99] border-dashed border-primary',
                        isDragOver && 'border-primary bg-primary/5 ring-2 ring-primary/20',
                        !isDragging && !isDragOver && 'border-border hover:border-primary/40',
                      )}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {/* Drag Handle */}
                        <div
                          title="Geser untuk mengubah urutan"
                          className="mt-0.5 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-grab active:cursor-grabbing shrink-0"
                        >
                          <GripVertical className="size-4" />
                        </div>

                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                              #{idx + 1}
                            </span>
                            <span className="font-bold text-base">{cat.name}</span>
                            <span
                              className={cn(
                                'text-[10px] font-bold px-2.5 py-0.5 rounded-full',
                                (cat.product_count ?? 0) > 0
                                  ? 'bg-primary/10 text-primary'
                                  : 'bg-muted text-muted-foreground',
                              )}
                            >
                              {cat.product_count ?? 0} Produk
                              {(cat.product_count ?? 0) === 0 ? ' (Tersembunyi di Web)' : ''}
                            </span>
                          </div>

                          {cat.products && cat.products.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {cat.products.map(p => (
                                <span
                                  key={p.id}
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-secondary text-secondary-foreground text-xs font-medium"
                                >
                                  <Package className="size-3" />
                                  {p.name}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground italic">
                              Belum ada produk di kategori ini.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 pl-7 sm:pl-0">
                        <div className="flex items-center mr-1">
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
                            disabled={idx === orderedCategories.length - 1 || reorderMutation.isPending}
                            onClick={() => handleMoveByOffset(idx, 1)}
                            title="Geser ke bawah"
                          >
                            <ArrowDown className="size-3.5" />
                          </Button>
                        </div>

                        <ProtectedButton
                          permission="product.edit"
                          size="sm"
                          variant="secondary"
                          className="h-8 text-xs cursor-pointer"
                          onClick={() => handleOpenAssign(cat)}
                        >
                          <Package className="size-3.5 mr-1.5" />
                          Atur Produk
                        </ProtectedButton>
                        <ProtectedButton
                          permission="product.edit"
                          size="icon"
                          variant="ghost"
                          className="size-8 cursor-pointer"
                          onClick={() => handleStartEdit(cat)}
                        >
                          <Pencil className="size-3.5" />
                        </ProtectedButton>
                        <ProtectedButton
                          permission="product.delete"
                          size="icon"
                          variant="ghost"
                          className="size-8 text-destructive hover:text-destructive cursor-pointer"
                          onClick={() => handleDelete(cat)}
                        >
                          <Trash2 className="size-3.5" />
                        </ProtectedButton>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="text-center py-12 border border-dashed rounded-xl">
                <Tags className="size-10 mx-auto text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-muted-foreground">
                  Belum ada kategori produk. Buat kategori pertamamu di sebelah kiri.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Dialog Atur Produk dalam Kategori */}
      <Dialog
        open={!!assignCategory}
        onOpenChange={(open) => {
          if (!open) setAssignCategory(null)
        }}
      >
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Tags className="size-5 text-primary" />
              Atur Produk: {assignCategory?.name}
            </DialogTitle>
            <DialogDescription>
              Pilih produk yang ingin dimasukkan ke kategori ini. Produk tetap bisa berada di kategori lain juga.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder="Cari produk..."
                className="pl-9 h-9 text-sm"
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
              />
            </div>

            <div className="max-h-[320px] overflow-y-auto space-y-2 pr-1">
              {isProductsLoading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="size-5 animate-spin" />
                </div>
              ) : filteredProducts.length > 0 ? (
                filteredProducts.map((product) => {
                  const isChecked = selectedProductIds.includes(String(product.id))
                  return (
                    <button
                      type="button"
                      key={product.id}
                      onClick={() => toggleProductSelection(String(product.id))}
                      className={cn(
                        'w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer',
                        isChecked
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-background hover:bg-muted/50',
                      )}
                    >
                      <div className="min-w-0 pr-3">
                        <p className="font-bold text-sm truncate">{product.name}</p>
                        {product.categories && product.categories.length > 0 && (
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            Kategori saat ini: {product.categories.map(c => c.name).join(', ')}
                          </p>
                        )}
                      </div>
                      <div
                        className={cn(
                          'size-5 rounded-md border flex items-center justify-center shrink-0',
                          isChecked
                            ? 'bg-primary border-primary text-primary-foreground'
                            : 'border-muted-foreground/40',
                        )}
                      >
                        {isChecked && <Check className="size-3.5" />}
                      </div>
                    </button>
                  )
                })
              ) : (
                <p className="text-center text-xs text-muted-foreground py-6">
                  Produk tidak ditemukan.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <span className="text-xs font-medium text-muted-foreground">
                {selectedProductIds.length} produk dipilih
              </span>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setAssignCategory(null)}>
                  Batal
                </Button>
                <Button
                  size="sm"
                  disabled={assignMutation.isPending}
                  onClick={() => {
                    if (assignCategory) {
                      assignMutation.mutate({
                        id: assignCategory.id,
                        productIds: selectedProductIds,
                      })
                    }
                  }}
                >
                  {assignMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin mr-1.5" />
                  ) : null}
                  Simpan Penugasan
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
