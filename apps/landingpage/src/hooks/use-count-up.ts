'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

interface ParsedStat {
  countable: boolean
  target: number
  decimals: number
  suffix: string
  useGrouping: boolean
}

function parseStatValue(raw: string): ParsedStat {
  const trimmed = String(raw || '').trim()

  // Rating ratio e.g. "4.9/5"
  const ratingMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(\/5)$/)
  if (ratingMatch) {
    const num = Number(ratingMatch[1])
    const dec = (ratingMatch[1].split('.')[1] || '').length
    return { countable: true, target: num, decimals: dec, suffix: ratingMatch[2], useGrouping: false }
  }

  // Standard thousands/integer KPI e.g. "94.469+", "100.000+", "99%"
  const numMatch = trimmed.match(/^([\d.,]+)(\+|%)?$/)
  if (numMatch) {
    const cleaned = numMatch[1].replace(/\./g, '').replace(/,/g, '.')
    const num = Number(cleaned)
    if (Number.isFinite(num) && num > 0) {
      return {
        countable: true,
        target: num,
        decimals: 0,
        suffix: numMatch[2] || '',
        useGrouping: true,
      }
    }
  }

  return { countable: false, target: 0, decimals: 0, suffix: '', useGrouping: false }
}

function formatCounterValue(val: number, parsed: ParsedStat): string {
  if (parsed.decimals > 0) {
    return `${val.toFixed(parsed.decimals)}${parsed.suffix}`
  }
  const rounded = Math.round(val)
  const formatted = parsed.useGrouping ? rounded.toLocaleString('id-ID') : String(rounded)
  return `${formatted}${parsed.suffix}`
}

export function useCountUp(rawValue: string, active: boolean, durationMs = 2000): string {
  const parsed = useMemo(() => parseStatValue(rawValue), [rawValue])
  const hasRunRef = useRef(false)
  const [animated, setAnimated] = useState<string | null>(null)

  useEffect(() => {
    if (!parsed.countable || !active || hasRunRef.current) return
    hasRunRef.current = true

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) return

    let frameId = 0
    const start = performance.now()

    const tick = (now: number) => {
      const elapsed = now - start
      const progress = Math.min(1, elapsed / durationMs)
      // easeOutExpo: rapid launch, ultra-gentle landing over ~2s
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress)
      const current = parsed.target * eased
      setAnimated(progress < 1 ? formatCounterValue(current, parsed) : rawValue)

      if (progress < 1) {
        frameId = window.requestAnimationFrame(tick)
      }
    }

    frameId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frameId)
  }, [active, durationMs, parsed, rawValue])

  return parsed.countable && animated !== null ? animated : rawValue
}
