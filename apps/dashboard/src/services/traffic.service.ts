import type { AllStatisticFilter } from './statistic.service'
import { generateApiFetch, parseApiResponse } from '@/dashboard/lib/api-fetch.util'

export interface TrafficSummary {
  unique_visitors: number
  visitors_percentage: number
  total_sessions: number
  sessions_percentage: number
  total_pageviews: number
  avg_pages_per_session: number
  online_now: number
  converted_orders: number
  conversion_rate: number
  converted_revenue: number
  revenue_per_visitor: number
}

export interface TrafficTrendPoint {
  bucket: string
  visitors: number
  sessions: number
  pageviews: number
  orders: number
  revenue: number
}

export interface TrafficSourceRow {
  channel: string
  visitors: number
  sessions: number
  product_sessions: number
  checkout_sessions: number
  orders: number
  conversion_rate: number
  revenue: number
}

export interface TrafficTopPageRow {
  path: string
  product_slug: string | null
  views: number
  unique_visitors: number
}

export interface TrafficAnalyticsResponse {
  summary: TrafficSummary
  funnel: {
    visit_sessions: number
    product_sessions: number
    checkout_sessions: number
    paid_orders: number
  }
  charts: {
    traffic: TrafficTrendPoint[]
  }
  sources: TrafficSourceRow[]
  top_pages: TrafficTopPageRow[]
  devices: {
    device_types: Array<{ device_type: string, sessions: number }>
    browsers: Array<{ browser_name: string, is_in_app_browser: boolean, sessions: number }>
    countries: Array<{ country_code: string, sessions: number }>
  }
  meta: {
    filter: string
    granularity: string
    start: string
    end: string
  }
}

export function trafficServiceGenerator(apiUrl: string, accessToken: string, tenantId: string) {
  const getTrafficAnalytics = async (
    filter?: AllStatisticFilter,
    signal?: AbortSignal,
  ): Promise<TrafficAnalyticsResponse> => {
    const response = await generateApiFetch(
      apiUrl,
      accessToken,
      tenantId,
      '/statistic/traffic',
      { ...filter, signal } as any,
    )
    if (!response.ok) {
      const errorData = await parseApiResponse(response)
      const errorMessage = Array.isArray(errorData.message)
        ? errorData.message[0]
        : errorData.message
      throw new Error(errorMessage || 'Failed to fetch traffic analytics')
    }
    return (await response.json()) as TrafficAnalyticsResponse
  }

  return {
    getTrafficAnalytics,
  }
}
