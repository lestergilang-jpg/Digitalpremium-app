'use client'

import { useEffect, useState } from 'react'
import { Star, Quote } from 'lucide-react'
import type { LandingTestimonialItem } from '@volvecapital/shared/types'
import { api } from '@/lib/api'
import { useScrollReveal } from '@/hooks/use-scroll-reveal'

interface TestimonialDisplayItem {
  id?: string
  name: string
  role: string
  content: string
  avatar?: string
  initial?: string
  avatar_url?: string | null
  rating?: number
  stars?: number
}

interface TestimonialsProps {
  items?: LandingTestimonialItem[]
}

export function Testimonials({ items }: TestimonialsProps) {
  const defaultTestimonials: TestimonialDisplayItem[] = [
    { name: "Andi Pratama", role: "Pelanggan Setia", content: "Prosesnya beneran instan! Bayar pakai QRIS, hitungan detik kode voucher langsung masuk WA. Netflix saya aktif lagi tanpa nunggu admin.", avatar: "A" },
    { name: "Siti Aminah", role: "Freelancer", content: "Harga paling murah dibanding toko sebelah, tapi kualitasnya premium banget. Udah langganan 6 bulan di sini gapernah ada masalah.", avatar: "S" },
    { name: "Budi Santoso", role: "Gamer", content: "CS nya ramah banget pas nanya-nanya di WA. Recomended banget buat yang mau cari voucher premium murah dan aman.", avatar: "B" }
  ]

  const [liveReviews, setLiveReviews] = useState<TestimonialDisplayItem[]>([])

  useEffect(() => {
    api
      .get<TestimonialDisplayItem[]>('/public/reviews/testimonials', { params: { limit: 6 } })
      .then((res) => {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setLiveReviews(res.data)
        }
      })
      .catch(() => {})
  }, [])

  const displayItems: TestimonialDisplayItem[] =
    liveReviews.length > 0
      ? liveReviews
      : items && items.length > 0
        ? items
        : defaultTestimonials
  const ref = useScrollReveal(displayItems.length)

  return (
    <section className="py-32 px-6 w-full flex justify-center bg-muted/50">
      <div ref={ref} className="w-full max-w-7xl">
        <div className="text-center mb-24">
          <h2 data-delay="0" className="text-4xl md:text-5xl font-black text-foreground mb-6 reveal">
            Apa Kata <span className="bg-clip-text text-transparent bg-gradient-to-br from-primary to-primary/80">Mereka?</span>
          </h2>
          <p data-delay="100" className="text-muted-foreground text-lg font-medium reveal">Ribuan pelanggan telah mempercayakan hiburan mereka kepada kami.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {displayItems.map((item, index) => (
            <div
              key={item.id || index}
              data-delay={(index % 3) * 100}
              className="reveal motion-card p-10 rounded-[32px] bg-background border border-border shadow-sm relative group"
            >
              <Quote className="absolute top-8 right-8 size-10 text-primary/20 group-hover:text-primary/30 transition-colors" />

              <div className="flex gap-1 mb-6">
                {[1, 2, 3, 4, 5].map((star) => (
                  <Star
                    key={star}
                    className={`size-4 ${
                      star <= (item.rating ?? 5)
                        ? 'text-primary fill-primary'
                        : 'text-muted-foreground/25'
                    }`}
                  />
                ))}
              </div>

              <p className="text-muted-foreground leading-relaxed font-medium mb-8 italic">
                &ldquo;{item.content}&rdquo;
              </p>

              <div className="flex items-center gap-4">
                {item.avatar_url ? (
                  <img
                    src={item.avatar_url}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="size-12 rounded-full object-cover border border-border shadow-md shrink-0"
                  />
                ) : (
                  <div className="size-12 rounded-full bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center text-primary-foreground font-black text-xl shadow-lg shrink-0">
                    {item.avatar || item.name[0]}
                  </div>
                )}
                <div>
                  <h4 className="text-foreground font-black text-lg">{item.name}</h4>
                  <p className="text-muted-foreground text-xs font-bold uppercase tracking-widest">{item.role}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
