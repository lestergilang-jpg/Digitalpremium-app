'use client'

import { AlertCircle } from 'lucide-react'
import { getEmailTypoSuggestion } from '@/lib/email-validation'

interface GuestEmailInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function GuestEmailInput({
  value,
  onChange,
  placeholder = 'email@gmail.com (Untuk kirim kode)',
}: GuestEmailInputProps) {
  const suggestion = getEmailTypoSuggestion(value)

  return (
    <div className="space-y-2">
      <label className="text-sm font-semibold text-slate-700 ml-1">
        Alamat Email
      </label>
      <input
        type="email"
        className={`w-full bg-background border-2 rounded-2xl py-4 px-5 text-foreground focus:outline-none focus:bg-background transition-all font-medium placeholder:text-slate-400 text-base ${
          suggestion ? 'border-amber-500/70 focus:border-amber-500' : 'border-border focus:border-primary'
        }`}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))}
      />
      {suggestion ? (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
          <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-semibold min-w-0 truncate">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="truncate">
              Maksud Anda <strong className="font-black">{suggestion}</strong>?
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChange(suggestion)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500 text-white font-black text-[11px] hover:bg-amber-600 transition-colors cursor-pointer"
          >
            Perbaiki
          </button>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground ml-1">
          Wajib menggunakan email utama (@gmail.com, @icloud.com, @yahoo.com, @outlook.com).
        </p>
      )}
    </div>
  )
}
