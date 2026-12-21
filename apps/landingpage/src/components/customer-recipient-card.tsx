'use client'

import { User } from 'lucide-react'
import Link from 'next/link'
import type { CustomerProfile } from '@/hooks/use-customer-auth'

interface CustomerRecipientCardProps {
  customer: CustomerProfile
  whatsappValue: string
  onWhatsappChange: (value: string) => void
  onEditClick?: () => void
  title?: string
  compact?: boolean
}

export function CustomerRecipientCard({
  customer,
  whatsappValue,
  onWhatsappChange,
  onEditClick,
  title = 'Data Penerima (Sesuai Profil)',
  compact = false,
}: CustomerRecipientCardProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          {title}
        </span>
        <Link
          href="/account?tab=profile"
          onClick={onEditClick}
          className="text-xs font-bold text-primary hover:underline"
        >
          Ubah di Profil
        </Link>
      </div>

      <div className={`${compact ? 'p-3.5' : 'p-4 md:p-5'} rounded-2xl border border-border bg-muted/30 flex items-start gap-3.5`}>
        {customer.avatar_url ? (
          <img
            src={customer.avatar_url}
            alt={customer.full_name}
            referrerPolicy="no-referrer"
            className={`${compact ? 'size-9' : 'size-11'} rounded-full object-cover border border-border shrink-0`}
          />
        ) : (
          <div className={`${compact ? 'size-9' : 'size-11'} rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0`}>
            <User className={compact ? 'size-4' : 'size-5'} />
          </div>
        )}
        <div className="min-w-0 space-y-0.5 text-xs">
          <p className="font-black text-foreground truncate text-sm">{customer.full_name}</p>
          <p className="text-muted-foreground truncate">{customer.email}</p>
          {customer.whatsapp && (
            <p className="font-semibold text-foreground">{customer.whatsapp}</p>
          )}
        </div>
      </div>

      {!customer.whatsapp && (
        <div className="space-y-1.5">
          <input
            type="tel"
            value={whatsappValue}
            onChange={(e) => onWhatsappChange(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="No. WhatsApp (0812...) — wajib sekali saja"
            className={`w-full px-4 ${compact ? 'py-2.5 text-sm rounded-xl' : 'py-3.5 text-base rounded-2xl border-2'} border border-amber-500/50 bg-background focus:outline-none focus:border-primary`}
          />
          <p className="text-[11px] text-muted-foreground">
            Otomatis disimpan ke pengaturan profil akun Anda untuk pesanan selanjutnya.
          </p>
        </div>
      )}
    </div>
  )
}
