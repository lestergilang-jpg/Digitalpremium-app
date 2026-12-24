'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect } from 'react'
import { sendTrafficHeartbeat, trackPageview } from '@/lib/traffic-tracker'

function TrafficTrackerInner() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams?.toString() || ''

  useEffect(() => {
    trackPageview(pathname || '/', search)
  }, [pathname, search])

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
