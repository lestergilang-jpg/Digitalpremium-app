'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect } from 'react'
import { useCustomerAuth } from '@/hooks/use-customer-auth'
import {
  bindStoredReferralIfAuthenticated,
  captureReferralFromUrl,
} from '@/lib/affiliate'
import { sendTrafficHeartbeat, trackPageview } from '@/lib/traffic-tracker'

function TrafficTrackerInner() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams?.toString() || ''
  const { customer, refreshProfile } = useCustomerAuth()

  useEffect(() => {
    captureReferralFromUrl(search)
    trackPageview(pathname || '/', search)
  }, [pathname, search])

  useEffect(() => {
    if (customer?.id) {
      bindStoredReferralIfAuthenticated(customer.id, () => {
        refreshProfile().catch(() => {})
      })
    }
  }, [customer?.id, refreshProfile])

  useEffect(() => {
    const timer = window.setInterval(() => {
      sendTrafficHeartbeat()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return null
}

export function TrafficTracker() {
  return (
    <Suspense fallback={null}>
      <TrafficTrackerInner />
    </Suspense>
  )
}
