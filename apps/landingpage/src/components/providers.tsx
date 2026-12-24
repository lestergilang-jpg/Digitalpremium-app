'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { persistQueryClient } from '@tanstack/react-query-persist-client'
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister'
import { useEffect, useState } from 'react'
import { Toaster } from 'sonner'
import { TenantProvider } from '@/hooks/use-tenant'
import { CustomerAuthProvider } from '@/hooks/use-customer-auth'
import { CartProvider } from '@/hooks/use-cart'
import { ThemeProvider } from 'next-themes'
import { ThemeInjector } from './theme-injector'
import { CartDrawer } from './cart-drawer'
import { TrafficTracker } from './traffic-tracker'

export function Providers({ 
  children,
  tenantId,
  hostname
}: { 
  children: React.ReactNode,
  tenantId: string | null,
  hostname: string | null
}) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 1000 * 60 * 60 * 24, // 24 hours
        staleTime: 1000 * 60 * 5, // 5 minutes
      },
    },
  }))

  useEffect(() => {
    if (typeof window === 'undefined') return
    const persister = createSyncStoragePersister({
      storage: window.localStorage,
    })
    const [unsubscribe] = persistQueryClient({
      queryClient: queryClient as any,
      persister,
      maxAge: 1000 * 60 * 60 * 24,
    })
    return () => {
      unsubscribe()
    }
  }, [queryClient])

  const AnyThemeProvider = ThemeProvider as any;

  return (
    <TenantProvider tenantId={tenantId} hostname={hostname}>
      <AnyThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <QueryClientProvider client={queryClient}>
          <CustomerAuthProvider>
            <CartProvider>
              <ThemeInjector />
              <TrafficTracker />
              {children}
              <CartDrawer />
              <Toaster position="top-center" richColors />
            </CartProvider>
          </CustomerAuthProvider>
        </QueryClientProvider>
      </AnyThemeProvider>
    </TenantProvider>
  )
}
