'use client'

import { QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister'
import { useState } from 'react'
import { Toaster } from 'sonner'
import { TenantProvider } from '@/hooks/use-tenant'
import { CustomerAuthProvider } from '@/hooks/use-customer-auth'
import { CartProvider } from '@/hooks/use-cart'
import { ThemeProvider } from 'next-themes'
import { ThemeInjector } from './theme-injector'
import { CartDrawer } from './cart-drawer'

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

  const persister = createSyncStoragePersister({
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
  })

  const AnyThemeProvider = ThemeProvider as any;

  return (
    <TenantProvider tenantId={tenantId} hostname={hostname}>
      <AnyThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <PersistQueryClientProvider 
          client={queryClient}
          persistOptions={{ persister, maxAge: 1000 * 60 * 60 * 24 }}
        >
          <CustomerAuthProvider>
            <CartProvider>
              <ThemeInjector />
              {children}
              <CartDrawer />
              <Toaster position="top-center" richColors />
            </CartProvider>
          </CustomerAuthProvider>
        </PersistQueryClientProvider>
      </AnyThemeProvider>
    </TenantProvider>
  )
}
