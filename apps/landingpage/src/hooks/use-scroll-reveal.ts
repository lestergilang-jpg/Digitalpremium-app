'use client'

import { useEffect, useRef } from 'react'

function markSettled(el: HTMLElement, delayMs: number) {
  let done = false
  const settle = () => {
    if (done) return
    done = true
    el.classList.add('reveal-settled')
  }

  const onEnd = (e: TransitionEvent) => {
    if (e.target === el && (e.propertyName === 'transform' || e.propertyName === 'opacity')) {
      el.removeEventListener('transitionend', onEnd)
      settle()
    }
  }

  el.addEventListener('transitionend', onEnd)
  window.setTimeout(() => {
    el.removeEventListener('transitionend', onEnd)
    settle()
  }, 950 + delayMs)
}

function revealElement(el: HTMLElement) {
  if (el.classList.contains('in-view')) return
  const rawDelay = Number(el.getAttribute('data-delay') || '0')
  const delayMs = Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0
  if (delayMs > 0) {
    el.style.setProperty('--reveal-delay', `${delayMs}ms`)
  }
  el.classList.add('in-view')
  if (el.classList.contains('reveal-hidden')) {
    el.classList.add('reveal-visible')
  }
  markSettled(el, delayMs)
}

export function useScrollReveal(depsKey: number | string = 0) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = ref.current
    if (!root) return

    const collected = Array.from(root.querySelectorAll<HTMLElement>('.reveal, .reveal-hidden'))
    const targets = collected.length > 0 ? collected : [root]

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion || typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => {
        el.classList.add('in-view', 'reveal-settled')
        if (el.classList.contains('reveal-hidden')) el.classList.add('reveal-visible')
      })
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          const target = entry.target as HTMLElement
          revealElement(target)
          observer.unobserve(target)
        })
      },
      {
        threshold: 0.15,
        rootMargin: '0px 0px -12% 0px',
      },
    )

    const viewportTriggerY = window.innerHeight * 0.92
    const immediateVisible: HTMLElement[] = []

    targets.forEach((el) => {
      if (el.classList.contains('in-view')) return
      const rect = el.getBoundingClientRect()
      if (rect.top <= viewportTriggerY && rect.bottom >= 0) {
        immediateVisible.push(el)
      } else if (rect.bottom < 0) {
        // Above current scroll position (e.g., mid-page reload) -> show immediately without popping
        el.classList.add('in-view', 'reveal-settled')
        if (el.classList.contains('reveal-hidden')) el.classList.add('reveal-visible')
      } else {
        observer.observe(el)
      }
    })

    let rafId = 0
    if (immediateVisible.length > 0) {
      rafId = window.requestAnimationFrame(() => {
        immediateVisible.forEach((el) => revealElement(el))
      })
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [depsKey])

  return ref
}
