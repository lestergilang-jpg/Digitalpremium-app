'use client'

import { Star, Users, Sparkles, ShieldCheck } from 'lucide-react'
import { useScrollReveal } from '@/hooks/use-scroll-reveal'
import { sanitizeSvgMarkup } from '@/lib/sanitize'

interface SocialProofProps {
  config?: any | null
}

export function SocialProof({ config }: SocialProofProps) {
  if (config?.showSocialProof === false) return null

  const items = config?.socialProofItems || []
  const hasContent = items.length > 0 && items.some((item: any) =>
    (item.number && item.number.trim() !== '') ||
    (item.label && item.label.trim() !== '')
  )

  const defaultStats = [
    { id: 'default-1', number: '94.469+', label: 'Transaksi Berhasil', icon: Users },
    { id: 'default-2', number: '4.9/5', label: 'Rating Layanan', icon: Star, fill: true },
    { id: 'default-3', number: '24/7', label: 'Sistem Otomatis', icon: Sparkles },
  ]

  const displayItems = hasContent ? items : defaultStats
  const ref = useScrollReveal()

  return (
    <section className="py-16 bg-background relative z-10 border-b border-border/50">
      <div className="max-w-7xl mx-auto px-6">
        <div ref={ref} className="flex flex-wrap items-center justify-center gap-10 md:gap-24">
          {displayItems.map((item: any, i: number) => (
            <div
              key={item.id || i}
              className={`flex items-center gap-5 group reveal-hidden delay-${(i + 1) * 100}`}
            >
              <div className="size-14 md:size-16 rounded-2xl bg-primary/10 flex items-center justify-center group-hover:scale-110 group-hover:bg-primary/20 transition-all duration-300 shadow-sm border border-primary/20/50">
                {item.iconEmbed && sanitizeSvgMarkup(item.iconEmbed) ? (
                  <div
                    className="size-8 text-primary flex items-center justify-center"
                    dangerouslySetInnerHTML={{ __html: sanitizeSvgMarkup(item.iconEmbed) }}
                  />
                ) : (
                  item.icon ? (
                    <item.icon className={`size-8 text-primary ${item.fill ? 'fill-primary' : ''}`} />
                  ) : (
                    <ShieldCheck className="size-8 text-primary" />
                  )
                )}
              </div>
              <div className="text-left">
                <div className="text-2xl md:text-3xl font-black text-foreground tracking-tighter leading-none">
                  {item.number || item.value}
                </div>
                <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em] leading-none mt-2">
                  {item.label}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
