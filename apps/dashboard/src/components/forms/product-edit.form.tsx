import type { ProductCategory } from '@/dashboard/services/product-category.service'
import type { Product } from '@/dashboard/services/product.service'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { useAppForm } from '@/dashboard/hooks/form.hook'
import { cn } from '@/dashboard/lib/utils'

export const ProductEditFormSchema = z.object({
  name: z.string().nonempty(),
})

export type ProductEditFormSubmitData = z.infer<typeof ProductEditFormSchema> & {
  category_ids?: string[]
}

export function ProductEditForm({
  onSubmit,
  isPending,
  initialData,
  categories = [],
  submitButtonText,
}: {
  onSubmit: (values: ProductEditFormSubmitData) => void
  isPending: boolean
  initialData: Product
  categories?: ProductCategory[]
  submitButtonText?: string
}) {
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>(
    () => (initialData.categories || []).map(c => String(c.id)),
  )

  const toggleCategory = (catId: string) => {
    setSelectedCategoryIds(prev =>
      prev.includes(catId) ? prev.filter(id => id !== catId) : [...prev, catId],
    )
  }

  const form = useAppForm({
    validators: { onSubmit: ProductEditFormSchema },
    defaultValues: {
      name: initialData.name,
    },
    onSubmit: ({ value }) => {
      onSubmit({
        ...value,
        category_ids: selectedCategoryIds,
      })
    },
  })

  return (
    <form.AppForm>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          form.handleSubmit()
        }}
      >
        <div className="flex flex-col gap-6">
          <form.AppField
            name="name"
            children={field => (
              <field.TextField
                label="Nama Produk"
                placeholder="masukkan nama produk..."
              />
            )}
          />

          {categories.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Kategori Produk (Opsional)</p>
              <div className="flex flex-wrap gap-2">
                {categories.map((cat) => {
                  const isSelected = selectedCategoryIds.includes(String(cat.id))
                  return (
                    <button
                      type="button"
                      key={cat.id}
                      onClick={() => toggleCategory(String(cat.id))}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer',
                        isSelected
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-background text-muted-foreground border-border hover:border-primary/50',
                      )}
                    >
                      {isSelected && <Check className="size-3" />}
                      {cat.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <form.SubscribeButton
            isPending={isPending}
            label={submitButtonText}
          />
        </div>
      </form>
    </form.AppForm>
  )
}
