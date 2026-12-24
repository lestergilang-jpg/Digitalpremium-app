'use client'

import { CUSTOMER_TOKEN_STORAGE_KEY } from './api'

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'
const VISITOR_ID_KEY = 'dp_traffic_visitor_id'
const SESSION_STORAGE_KEY = 'dp_traffic_session_v1'
const SESSION_IDLE_MS = 30 * 60 * 1000

export type TrafficEventType = 'PAGEVIEW' | 'VIEW_PRODUCT' | 'BEGIN_CHECKOUT' | 'HEARTBEAT'

interface StoredTrafficSession {
  sessionId: string
  lastActivityAt: number
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  utmContent?: string
  referrer?: string
}

let lastTrackedPageKey = ''
let lastTrackedPageAt = 0

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function resolveTenantHeader(): string | null {
  if (typeof window === 'undefined') return null
  const hostname = window.location.hostname
  const normalizedHost = hostname.startsWith('www.') ? hostname.slice(4) : hostname
  const parts = normalizedHost.split('.')
  const urlParams = new URLSearchParams(window.location.search)
  const queryTenant = urlParams.get('tenant')
  if (queryTenant) return queryTenant
  if (parts.length >= 3 && parts[0] !== 'localhost') return parts[0]
  if (parts.length === 2 && parts[0] !== 'localhost') return parts[0]
  return localStorage.getItem('last_tenant')
}

export function getTrafficVisitorId(): string {
  return getOrCreateVisitorId()
}

function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return ''
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY)
    if (existing && existing.length >= 8) return existing
    const created = generateUuidV4()
    localStorage.setItem(VISITOR_ID_KEY, created)
    return created
  } catch {
    return generateUuidV4()
  }
}

function isExternalReferrer(rawReferrer: string, currentHost: string): boolean {
  if (!rawReferrer) return false
  try {
    const refHost = new URL(rawReferrer).hostname.replace(/^www\./, '').toLowerCase()
    const ownHost = currentHost.replace(/^www\./, '').toLowerCase()
    if (!refHost || !ownHost) return false
    return refHost !== ownHost && !refHost.endsWith(`.${ownHost}`) && !ownHost.endsWith(`.${refHost}`)
  } catch {
    return false
  }
}

function getOrRotateSession(searchString?: string): StoredTrafficSession | null {
  if (typeof window === 'undefined') return null

  const now = Date.now()
  const params = new URLSearchParams(searchString ?? window.location.search)
  const incomingUtmSource = params.get('utm_source')?.trim() || undefined
  const incomingUtmMedium = params.get('utm_medium')?.trim() || undefined
  const incomingUtmCampaign = params.get('utm_campaign')?.trim() || undefined
  const incomingUtmContent = params.get('utm_content')?.trim() || undefined
  const rawReferrer = document.referrer || ''
  const externalRef = isExternalReferrer(rawReferrer, window.location.hostname)
    ? rawReferrer
    : undefined

  let existing: StoredTrafficSession | null = null
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY)
    if (raw) existing = JSON.parse(raw) as StoredTrafficSession
  } catch {
    existing = null
  }

  const isExpired = !existing || now - Number(existing.lastActivityAt || 0) > SESSION_IDLE_MS
  const hasNewCampaign = Boolean(
    incomingUtmSource && existing && incomingUtmSource !== existing.utmSource,
  )

  const session: StoredTrafficSession =
    isExpired || hasNewCampaign
      ? {
          sessionId: generateUuidV4(),
          lastActivityAt: now,
          utmSource: incomingUtmSource,
          utmMedium: incomingUtmMedium,
          utmCampaign: incomingUtmCampaign,
          utmContent: incomingUtmContent,
          referrer: externalRef,
        }
      : {
          ...existing!,
          lastActivityAt: now,
          utmSource: existing!.utmSource || incomingUtmSource,
          utmMedium: existing!.utmMedium || incomingUtmMedium,
          utmCampaign: existing!.utmCampaign || incomingUtmCampaign,
          utmContent: existing!.utmContent || incomingUtmContent,
          referrer: existing!.referrer || externalRef,
        }

  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
  } catch {
    // ignore storage quota errors
  }

  return session
}

export function getActiveTrafficSessionId(): string | null {
  if (typeof window === 'undefined') return null
  const session = getOrRotateSession()
  return session?.sessionId || null
}

function sendTrafficEvent(
  eventType: TrafficEventType,
  options?: {
    path?: string
    productSlug?: string
    search?: string
  },
): void {
  if (typeof window === 'undefined') return

  const visitorId = getOrCreateVisitorId()
  const session = getOrRotateSession(options?.search)
  if (!visitorId || !session) return

  const path = options?.path || window.location.pathname || '/'
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  const tenantHeader = resolveTenantHeader()
  if (tenantHeader) {
    headers['x-tenant-id'] = tenantHeader
  }
  try {
    const token = localStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY)
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }
  } catch {
    // ignore
  }

  const body = {
    visitor_id: visitorId,
    session_id: session.sessionId,
    event_type: eventType,
    path,
    product_slug: options?.productSlug,
    referrer: session.referrer,
    utm_source: session.utmSource,
    utm_medium: session.utmMedium,
    utm_campaign: session.utmCampaign,
    utm_content: session.utmContent,
    current_host: window.location.hostname,
  }

  fetch(`${API_BASE_URL}/public/traffic/collect`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => {
    // silent analytics failure
  })
}

export function trackPageview(pathname: string, search?: string): void {
  const cleanPath = pathname || '/'
  const fullKey = `${cleanPath}?${search || ''}`
  const now = Date.now()
  if (fullKey === lastTrackedPageKey && now - lastTrackedPageAt < 1200) {
    return
  }
  lastTrackedPageKey = fullKey
  lastTrackedPageAt = now

  const match = cleanPath.match(/^\/product\/([^/?#]+)/i)
  const productSlug = match?.[1] ? decodeURIComponent(match[1]) : undefined
  sendTrafficEvent(productSlug ? 'VIEW_PRODUCT' : 'PAGEVIEW', {
    path: cleanPath,
    productSlug,
    search,
  })
}

export function trackBeginCheckout(productSlug?: string): void {
  if (typeof window === 'undefined') return
  sendTrafficEvent('BEGIN_CHECKOUT', {
    path: window.location.pathname || '/',
    productSlug,
  })
}

export function sendTrafficHeartbeat(): void {
  if (typeof window === 'undefined' || document.visibilityState !== 'visible') return
  sendTrafficEvent('HEARTBEAT', {
    path: window.location.pathname || '/',
  })
}
