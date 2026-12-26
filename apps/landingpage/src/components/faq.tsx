'use client'

import { Plus, Minus, HelpCircle } from 'lucide-react'
import type { LandingFaqConfig } from '@volvecapital/shared/types'
import { useScrollReveal } from '@/hooks/use-scroll-reveal'

interface FaqProps {
  config?: LandingFaqConfig | null
}

function FaqItem({
  question,
  answer,
  defaultOpen = false,
  delayMs = 0,
}: {
  question: string
  answer: string
  defaultOpen?: boolean
  delayMs?: number
}) {
  return (
    <div data-delay={delayMs} className="reveal">
      <details
        open={defaultOpen || undefined}
        className="faq-details rounded-[32px] border border-border bg-background open:border-primary/30 open:bg-primary/10/30 transition-colors duration-300"
      >
        <summary className="w-full px-8 py-6 flex items-center justify-between text-left cursor-pointer group select-none">
          <span className="text-lg font-black text-foreground group-hover:text-primary transition-colors duration-[250ms] pr-4">
            {question}
          </span>
          <div className="p-2 rounded-xl bg-muted/50 text-foreground flex-shrink-0 transition-colors duration-200">
            <Plus className="size-5 faq-icon-plus" />
            <Minus className="size-5 faq-icon-minus text-primary" />
          </div>
        </summary>

        <div className="px-8 pb-8 text-muted-foreground font-medium leading-relaxed">
          {answer}
        </div>
      </details>
    </div>
  )
}

export function Faq({ config }: FaqProps) {
  const defaultFaqs = [
    {
      question: 'Bagaimana cara membeli voucher?',
      answer:
        'Pilih layanan yang Anda inginkan di halaman Produk, pilih paket, isi data diri (Email/WA), selesaikan pembayaran melalui QRIS atau VA, dan voucher akan otomatis terkirim.',
    },
    {
      question: 'Berapa lama proses pengiriman voucher?',
      answer:
        'Sistem kami bekerja secara 24/7 secara otomatis. Voucher biasanya terkirim dalam hitungan detik setelah pembayaran terkonfirmasi.',
    },
    {
      question: 'Apakah layanan ini legal dan bergaransi?',
      answer:
        'Ya, semua produk yang kami sediakan adalah legal dan kami memberikan garansi penuh sesuai dengan durasi paket yang Anda beli.',
    },
  ]

  const items = config?.items && config.items.length > 0 ? config.items : defaultFaqs
  const sectionTitle = config?.sectionTitle || 'Pertanyaan Umum (FAQ)'

  const ref = useScrollReveal(items.length)

  return (
    <section className="py-32 px-6 w-full flex justify-center bg-background">
      <div ref={ref} className="w-full max-w-4xl">
        <div className="text-center mb-20">
          <div data-delay="0" className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/10 border border-primary/20 mb-6 shadow-sm reveal">
            <HelpCircle className="size-4 text-primary" />
            <span className="text-[10px] font-black tracking-widest uppercase text-primary">Pusat Bantuan</span>
          </div>
          <h2 data-delay="100" className="text-4xl md:text-5xl font-black text-foreground mb-6 reveal">
            {sectionTitle}
          </h2>
          <p data-delay="200" className="text-muted-foreground text-lg font-medium reveal">
            Temukan jawaban untuk pertanyaan yang paling sering diajukan pelanggan kami.
          </p>
        </div>

        <div className="space-y-4">
          {items.map((faq, index) => (
            <FaqItem
              key={index}
              question={faq.question}
              answer={faq.answer}
              defaultOpen={index === 0}
              delayMs={index * 100}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
