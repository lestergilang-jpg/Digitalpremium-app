'use client'

import { useEffect, useRef, useState } from 'react'
import { Star, Users, Sparkles, ShieldCheck, type LucideIcon } from 'lucide-react'
import { useScrollReveal } from '@/hooks/use-scroll-reveal'
import { useCountUp } from '@/hooks/use-count-up'
import { sanitizeSvgMarkup } from '@/lib/sanitize'

interface SocialProofItem {
  id?: string
  number?: string
  value?: string
  label?: string
  iconEmbed?: string
  icon?: LucideIcon
  fill?: boolean
}

interface SocialProofConfig {
  showSocialProof?: boolean
  socialProofItems?: SocialProofItem[]
}

interface SocialProofProps {
  config?: SocialProofConfig | null
}

function StatItemCard({
  item,
  index,
  counterActive,
}: {
  item: SocialProofItem
  index: number
  counterActive: boolean
}) {
  const rawValue = String(item.number || item.value || '')
  const animatedValue = useCountUp(rawValue, counterActive, 2000)
  const Icon = item.icon

  return (
    <div
      data-delay={index * 100}
      className="flex items-center gap-5 group reveal"
    >
      <div className="size-14 md:size-16 rounded-2xl bg-primary/10 flex items-center justify-center transition-colors duration-300 group-hover:bg-primary/20 shadow-sm border border-primary/20/50">
        {item.iconEmbed && sanitizeSvgMarkup(item.iconEmbed) ? (
          <div
            className="size-8 text-primary flex items-center justify-center"
            dangerouslySetInnerHTML={{ __html: sanitizeSvgMarkup(item.iconEmbed) }}
          />
        ) : Icon ? (
          <Icon className={`size-8 text-primary ${item.fill ? 'fill-primary' : ''}`} />
        ) : (
          <ShieldCheck className="size-8 text-primary" />
        )}
      </div>
      <div className="text-left">
        <div className="text-2xl md:text-3xl font-black text-foreground tracking-tighter leading-none tabular-nums">
          {animatedValue}
        </div>
        <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em] leading-none mt-2">
          {item.label}
        </div>
      </div>
    </div>
  )
}

export function SocialProof({ config }: SocialProofProps) {
  const ref = useScrollReveal()
  const sectionRef = useRef<HTMLElement>(null)
  const [counterActive, setCounterActive] = useState(false)

  useEffect(() => {
    const el = sectionRef.current
    if (!el || counterActive) return

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion || typeof IntersectionObserver === 'undefined') {
      const rafId = window.requestAnimationFrame(() => setCounterActive(true))
      return () => window.cancelAnimationFrame(rafId)
    }

    const activateIfVisible = () => {
      const rect = el.getBoundingClientRect()
      const vh = window.innerHeight || document.documentElement.clientHeight || 800
      if (rect.top <= vh - 24 && rect.bottom >= 0) {
        setCounterActive(true)
        return true
      }
      return false
    }

    let observer: IntersectionObserver | null = null
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setCounterActive(true)
            observer?.disconnect()
          }
        },
        { threshold: 0.05, rootMargin: '0px 0px -24px 0px' },
      )
      observer.observe(el)
    }

    const onScroll = () => {
      if (activateIfVisible()) {
        window.removeEventListener('scroll', onScroll)
        observer?.disconnect()
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    const rafCheck = window.requestAnimationFrame(() => {
      activateIfVisible()
    })

    return () => {
      window.cancelAnimationFrame(rafCheck)
      window.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [counterActive])

  if (config?.showSocialProof === false) return null

  const items = config?.socialProofItems || []
  const hasContent =
    items.length > 0 &&
    items.some(
      (item) =>
        (item.number && item.number.trim() !== '') ||
        (item.label && item.label.trim() !== ''),
    )

  const defaultStats: SocialProofItem[] = [
    { id: 'default-1', number: '94.469+', label: 'Transaksi Berhasil', icon: Users },
    { id: 'default-2', number: '4.9/5', label: 'Rating Layanan', icon: Star, fill: true },
    { id: 'default-3', number: '24/7', label: 'Sistem Otomatis', icon: Sparkles },
  ]

  const displayItems = hasContent ? items : defaultStats

  return (
    <section ref={sectionRef} className="py-16 bg-background relative z-10 border-b border-border/50">
      <div className="max-w-7xl mx-auto px-6">
        <div ref={ref} className="flex flex-wrap items-center justify-center gap-10 md:gap-24">
          {displayItems.map((item, i) => (
            <StatItemCard
              key={item.id || i}
              item={item}
              index={i}
              counterActive={counterActive}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
