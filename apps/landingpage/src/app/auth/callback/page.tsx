'use client'

import { Loader2 } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useCustomerAuth } from '@/hooks/use-customer-auth'

function AuthCallbackContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { exchangeOAuthCode } = useCustomerAuth()
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const handledCodeRef = useRef<string | null>(null)

  useEffect(() => {
    const code = searchParams.get('code')
    if (!code) {
      setErrorMsg('Kode otorisasi Google tidak ditemukan')
      return
    }
    if (handledCodeRef.current === code) {
      return
    }
    handledCodeRef.current = code

    ;(async () => {
      try {
        const user = await exchangeOAuthCode(code)
        toast.success(`Selamat datang, ${user.full_name}!`)
        const returnTo = sessionStorage.getItem('customer_auth_return_to') || '/account'
        sessionStorage.removeItem('customer_auth_return_to')
        router.replace(returnTo)
      } catch (err: any) {
        setErrorMsg(err.response?.data?.message || err.message || 'Gagal menyelesaikan login Google')
      }
    })()
  }, [searchParams, exchangeOAuthCode, router])

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-6 bg-background text-center">
      {errorMsg ? (
        <div className="max-w-md space-y-4">
          <h1 className="text-2xl font-black text-foreground">Login Google Gagal</h1>
          <p className="text-sm text-muted-foreground">{errorMsg}</p>
          <button
            type="button"
            onClick={() => router.replace('/')}
            className="px-6 py-3 rounded-2xl bg-primary text-primary-foreground text-xs font-black uppercase tracking-widest cursor-pointer"
          >
            Kembali ke Beranda
          </button>
        </div>
      ) : (
        <>
          <Loader2 className="size-10 animate-spin text-primary" />
          <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">
            Menyelesaikan Login Google...
          </p>
        </>
      )}
    </div>
  )
}

export default function GoogleAuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loader2 className="size-10 animate-spin text-primary" />
        </div>
      }
    >
      <AuthCallbackContent />
    </Suspense>
  )
}
