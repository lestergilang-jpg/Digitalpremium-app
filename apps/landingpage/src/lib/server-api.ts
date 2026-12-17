import { cache } from 'react'

export function getServerApiUrl(): string {
  if (process.env.INTERNAL_API_URL) {
    return process.env.INTERNAL_API_URL.replace(/\/+$/, '')
  }
  if (process.env.NODE_ENV === 'production') {
    return 'http://127.0.0.1:4000'
  }
  return (process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '')
}

export function extractTenantFromHost(host: string): string | null {
  const parts = host.split('.')
  if (parts.length >= 2) {
    const subdomain = parts[0]
    if (
      subdomain &&
      subdomain !== 'www' &&
      subdomain !== 'localhost' &&
      !subdomain.startsWith('127') &&
      !subdomain.includes(':')
    ) {
      return subdomain
    }
  }
  return null
}

function buildServerHeaders(tenantId: string | null, host: string): HeadersInit {
  const headers: Record<string, string> = {}
  if (tenantId) headers['x-tenant-id'] = tenantId
  if (host) headers['x-forwarded-host'] = host
  return headers
}

/**
 * Deduplicated SSR settings fetch per request using React cache().
 */
export const fetchServerSettings = cache(
  async (tenantId: string | null, host: string): Promise<Record<string, string>> => {
    try {
      const apiUrl = getServerApiUrl()
      const res = await fetch(`${apiUrl}/public/settings`, {
        headers: buildServerHeaders(tenantId, host),
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) return {}
      return (await res.json()) as Record<string, string>
    }
    catch {
      return {}
    }
  },
)

export async function fetchServerProducts<T = unknown>(
  tenantId: string | null,
  host: string,
): Promise<T[]> {
  try {
    const apiUrl = getServerApiUrl()
    const res = await fetch(`${apiUrl}/public/product`, {
      headers: buildServerHeaders(tenantId, host),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return []
    return (await res.json()) as T[]
  }
  catch (error) {
    console.error('Failed to fetch products:', error)
    return []
  }
}
