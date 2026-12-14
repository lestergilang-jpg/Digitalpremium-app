// @ts-nocheck
import type { TimeUnit } from '@/dashboard/lib/time-converter.util'
import type { ProductCategory } from '@/dashboard/services/product-category.service'
import type { Product } from '@/dashboard/services/product.service'
import { Check, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { useAppForm } from '@/dashboard/hooks/form.hook'
import { convertTimeUnit } from '@/dashboard/lib/time-converter.util'
import { cn } from '@/dashboard/lib/utils'
import { Button } from '../ui/button'
import { DurationFieldGroup } from './common/fields/duration-field-group'
import { ProductVariantFormSchema } from './common/schemas/product-variant-form.schema'

export const ProductFormSchema = z.object({
  name: z.string().nonempty(),
  variants: z.array(ProductVariantFormSchema).min(1),
})

export type ProductFormSubmitData = z.infer<typeof ProductFormSchema>

function getInitialData(data?: Product): ProductFormSubmitData {
  if (!data) {
    return {
      name: '',
      variants: [
        {
          name: '',
          cooldown: '',
          cooldown_unit: 'millisecond',
          duration: '',
          duration_unit: 'millisecond',
          interval: '',
          interval_unit: 'millisecond',
          copy_template: '',
          price: '0',
          voucher_expiry_hours: '',
          show_email: true,
          show_password: true,
          show_profile_name: true,
          show_expired_at: true,
          show_copy_template: true,
          show_buyer_portal: true,
          description: '',
          income_coa_id: '',
          expense_coa_id: '',
          inventory_coa_id: '',
          deferred_revenue_coa_id: '',
          revenue_coa_id: '',
          tutorial_id: '__none__',
          low_stock_threshold: '5',
          strike_price: '',
          reminder_before_hours: '',
          custom_fields: [],
        },
      ],
    }
  }

  const variants = data.variants.map((v) => {
    return {
      name: v.name,
      duration: v.duration.toString(),
      duration_unit: v.duration_unit as TimeUnit,
      interval: v.interval.toString(),
      interval_unit: v.interval_unit as TimeUnit,
      cooldown: v.cooldown.toString(),
      cooldown_unit: v.cooldown_unit as TimeUnit,
      copy_template: v.copy_template || '',
      price: v.price?.toString() ?? '0',
      voucher_expiry_hours: v.voucher_expiry_hours?.toString() ?? '',
      low_stock_threshold: v.low_stock_threshold?.toString() ?? '5',
      strike_price: v.strike_price?.toString() ?? '',
      reminder_before_hours: v.reminder_before_hours?.toString() ?? '',
      description: v.description ?? '',
      tutorial_id: v.tutorial_id ?? '__none__',
      show_email: v.redeem_display_config?.show_email ?? true,
      show_password: v.redeem_display_config?.show_password ?? true,
      show_profile_name: v.redeem_display_config?.show_profile_name ?? true,
      show_expired_at: v.redeem_display_config?.show_expired_at ?? true,
      show_copy_template: v.redeem_display_config?.show_copy_template ?? true,
      show_buyer_portal: v.redeem_display_config?.show_buyer_portal ?? true,
      custom_fields: v.redeem_display_config?.custom_fields ?? [],
    }
  })

  return {
    name: data.name,
    variants,
  }
}

export function ProductForm({
  onSubmit,
  isPending,
  initialData,
  categories = [],
  submitButtonText,
}: {
  onSubmit: (values: any) => void
  isPending: boolean
  initialData?: Product
  categories?: ProductCategory[]
  submitButtonText?: string
}) {
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>(
    () => (initialData?.categories || []).map(c => String(c.id)),
  )

  const toggleCategory = (catId: string) => {
    setSelectedCategoryIds(prev =>
      prev.includes(catId) ? prev.filter(id => id !== catId) : [...prev, catId],
    )
  }
  const form = useAppForm({
    validators: { onSubmit: ProductFormSchema as any },
    defaultValues: getInitialData(initialData),
    onSubmit: ({ value }) => {
      const variants = value.variants.map((v: any) => {
        const duration = convertTimeUnit(
          Number.parseInt(v.duration),
          v.duration_unit as TimeUnit,
          'millisecond',
        )
        const interval = convertTimeUnit(
          Number.parseInt(v.interval),
          v.interval_unit as TimeUnit,
          'millisecond',
        )
        const cooldown = convertTimeUnit(
          Number.parseInt(v.cooldown),
          v.cooldown_unit as TimeUnit,
          'millisecond',
        )
        return {
          name: v.name,
          duration,
          interval,
          cooldown,
          price: Number.parseInt(v.price),
          copy_template: v.copy_template || undefined,
          description: v.description || undefined,
          tutorial_id: (v.tutorial_id && v.tutorial_id !== '__none__') ? v.tutorial_id : undefined,
          show_email: v.show_email,
          show_password: v.show_password,
          show_profile_name: v.show_profile_name,
          show_expired_at: v.show_expired_at,
          show_copy_template: v.show_copy_template,
          show_buyer_portal: v.show_buyer_portal,
          low_stock_threshold: v.low_stock_threshold ? Number.parseInt(v.low_stock_threshold) : 5,
          strike_price: v.strike_price ? Number.parseInt(v.strike_price) : undefined,
          reminder_before_hours: v.reminder_before_hours ? Number.parseInt(v.reminder_before_hours) : undefined,
          custom_fields: v.custom_fields,
        }
      })
      onSubmit({ name: value.name, category_ids: selectedCategoryIds, variants } as any)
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
          <form.AppField name="variants" mode="array">
            {field => (
              <div className="flex flex-col gap-4">
                {field.state.value.map((_: any, i: number) => (
                  <div
                    key={`variant-${i}`}
                    className="relative border border-neutral-800 space-y-6 p-4 rounded-md"
                  >
                    <p className="text-center font-medium">
                      Varian
                      {i + 1}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        field.removeValue(i)
                      }}
                      className="text-red-500 hover:text-red-700 absolute top-2 right-2"
                    >
                      <span>
                        <Trash2 />
                      </span>
                    </Button>
                    <form.AppField
                      name={`variants[${i}].name`}
                      children={subfield => (
                        <subfield.TextField
                          label="Nama"
                          placeholder="masukkan nama varian produk..."
                        />
                      )}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <form.AppField
                        name={`variants[${i}].price`}
                        children={subfield => (
                          <subfield.TextField
                            label="Harga Jual (Rp)"
                            type="number"
                            placeholder="contoh: 50000"
                          />
                        )}
                      />
                      <form.AppField
                        name={`variants[${i}].strike_price`}
                        children={subfield => (
                          <subfield.TextField
                            label="Harga Coret (Rp)"
                            type="number"
                            placeholder="contoh: 100000"
                          />
                        )}
                      />
                    </div>
                    <form.AppField
                      name={`variants[${i}].voucher_expiry_hours`}
                      children={subfield => (
                        <subfield.TextField
                          label="Masa Berlaku Voucher (Jam)"
                          type="number"
                          placeholder="contoh: 24"
                        />
                      )}
                    />
                    <DurationFieldGroup
                      form={form}
                      fields={{
                        duration: `variants[${i}].duration`,
                        unit: `variants[${i}].duration_unit`,
                      }}
                      label="Durasi"
                      name={`duration-${i}`}
                      placeholder="masukkan durasi..."
                    />
                    <DurationFieldGroup
                      form={form}
                      fields={{
                        duration: `variants[${i}].interval`,
                        unit: `variants[${i}].interval_unit`,
                      }}
                      label="Interval"
                      name={`interval-${i}`}
                      placeholder="masukkan interval..."
                    />
                    <DurationFieldGroup
                      form={form}
                      fields={{
                        duration: `variants[${i}].cooldown`,
                        unit: `variants[${i}].cooldown_unit`,
                      }}
                      label="Cooldown"
                      name={`cooldown-${i}`}
                      placeholder="masukkan cooldown..."
                    />
                    <form.AppField
                      name={`variants[${i}].copy_template`}
                      children={subfield => (
                        <subfield.TextareaField
                          label="Template Salin"
                          placeholder="masukkan template salin..."
                        />
                      )}
                    />
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    field.pushValue({
                      name: '',
                      duration: '',
                      duration_unit: 'millisecond',
                      interval: '',
                      interval_unit: 'millisecond',
                      cooldown: '',
                      cooldown_unit: 'millisecond',
                      copy_template: '',
                      price: '0',
                      voucher_expiry_hours: '',
                      show_email: true,
                      show_password: true,
                      show_profile_name: true,
                      show_expired_at: true,
                      show_copy_template: true,
                      show_buyer_portal: true,
                      description: '',
          income_coa_id: '',
          expense_coa_id: '',
          inventory_coa_id: '',
          deferred_revenue_coa_id: '',
          revenue_coa_id: '',
                      tutorial_id: '__none__',
                      low_stock_threshold: '5',
                      strike_price: '',
                      reminder_before_hours: '',
                      custom_fields: [],
                    })}
                  className="w-full cursor-pointer"
                >
                  <span>
                    <Plus />
                  </span>
                  {' '}
                  Tambah Varian
                </Button>
              </div>
            )}
          </form.AppField>
          <form.SubscribeButton
            isPending={isPending}
            label={submitButtonText}
          />
        </div>
      </form>
    </form.AppForm>
  )
}
