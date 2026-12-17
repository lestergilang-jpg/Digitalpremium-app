import { headers } from 'next/headers'
import { HomeContent } from '@/components/home-content'
import { Product } from '@/hooks/use-products'
import { extractTenantFromHost, fetchServerProducts, fetchServerSettings } from '@/lib/server-api'

export default async function Home() {
  const headersList = await headers()
  const host = headersList.get('x-forwarded-host') || headersList.get('host') || ''
  const tenantId = extractTenantFromHost(host) || ''

  // If no tenantId, the component will handle the empty state
  const [products, settings] = tenantId
    ? await Promise.all([
        fetchServerProducts<Product>(tenantId, host),
        fetchServerSettings(tenantId, host)
      ])
    : [[], {}]

  return <HomeContent initialProducts={products} tenantId={tenantId} settings={settings} />
}
