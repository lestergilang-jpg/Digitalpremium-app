'use client'

import { useEffect, useRef } from 'react'

const settleCleanups = new WeakMap<HTMLElement, () => void>()

function cancelSettle(el: HTMLElement) {
  const cleanup = settleCleanups.get(el)
  if (cleanup) {
    cleanup()
    settleCleanups.delete(el)
  }
}

function markSettled(el: HTMLElement, delayMs: number) {
  cancelSettle(el)
  let done = false

  const cleanup = () => {
    el.removeEventListener('transitionend', onEnd)
    window.clearTimeout(timerId)
  }

  const settle = () => {
    if (done) return
    done = true
    cleanup()
    settleCleanups.delete(el)
    if (el.classList.contains('in-view')) {
      el.style.removeProperty('transition-delay')
      el.classList.add('reveal-settled')
    }
  }

  const onEnd = (e: TransitionEvent) => {
    if (e.target === el && (e.propertyName === 'transform' || e.propertyName === 'opacity')) {
      settle()
    }
  }

  el.addEventListener('transitionend', onEnd)
  const timerId = window.setTimeout(settle, 980 + delayMs)

  settleCleanups.set(el, () => {
    done = true
    cleanup()
  })
}

function revealElement(el: HTMLElement) {
  if (el.classList.contains('in-view')) return
  const rawDelay = Number(el.getAttribute('data-delay') || '0')
  const delayMs = Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0
  el.style.transitionDelay = `${delayMs}ms`
  el.classList.remove('reveal-settled')
  el.classList.add('in-view')
  if (el.classList.contains('reveal-hidden')) {
    el.classList.add('reveal-visible')
  }
  markSettled(el, delayMs)
}

function hideElement(el: HTMLElement) {
  if (!el.classList.contains('in-view') && !el.classList.contains('reveal-settled')) return
  cancelSettle(el)
  el.style.transitionDelay = '0ms'
  el.classList.remove('in-view', 'reveal-visible', 'reveal-settled')
}

export function useScrollReveal(depsKey: number | string = 0) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = ref.current
    if (!root) return

    const collected = Array.from(root.querySelectorAll<HTMLElement>('.reveal, .reveal-hidden'))
    const targets = collected.length > 0 ? collected : [root]

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) {
      targets.forEach((el) => {
        el.style.transitionDelay = '0ms'
        el.classList.add('in-view', 'reveal-settled')
        if (el.classList.contains('reveal-hidden')) el.classList.add('reveal-visible')
      })
      return
    }

    const syncVisibility = () => {
      const vh = window.innerHeight || document.documentElement.clientHeight || 800
      targets.forEach((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.top <= vh - 24 && rect.bottom >= 24) {
          revealElement(el)
        } else if (rect.bottom < -16 || rect.top > vh + 16) {
          hideElement(el)
        }
      })
    }

    let scrollRafId = 0
    const onScrollOrResize = () => {
      if (scrollRafId) return
      scrollRafId = window.requestAnimationFrame(() => {
        scrollRafId = 0
        syncVisibility()
      })
    }

    let observer: IntersectionObserver | null = null
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const target = entry.target as HTMLElement
            if (entry.isIntersecting) {
              revealElement(target)
            } else {
              const vh = window.innerHeight || document.documentElement.clientHeight || 800
              const rect = target.getBoundingClientRect()
              if (rect.bottom < -16 || rect.top > vh + 16) {
                hideElement(target)
              }
            }
          })
        },
        {
          threshold: 0.01,
          rootMargin: '0px 0px -24px 0px',
        },
      )
      targets.forEach((el) => observer!.observe(el))
    }

    window.addEventListener('scroll', onScrollOrResize, { passive: true })
    window.addEventListener('resize', onScrollOrResize, { passive: true })

    // Double-rAF ensures WebKit/iOS Safari commits the initial opacity:0/translate3d(0,32px,0)
    // frame before transitioning to .in-view on page load / reload.
    let rafOuter = 0
    let rafInner = 0
    rafOuter = window.requestAnimationFrame(() => {
      rafInner = window.requestAnimationFrame(() => {
        syncVisibility()
      })
    })

    return () => {
      if (rafOuter) window.cancelAnimationFrame(rafOuter)
      if (rafInner) window.cancelAnimationFrame(rafInner)
      if (scrollRafId) window.cancelAnimationFrame(scrollRafId)
      window.removeEventListener('scroll', onScrollOrResize)
      window.removeEventListener('resize', onScrollOrResize)
      targets.forEach((el) => cancelSettle(el))
      observer?.disconnect()
    }
  }, [depsKey])

  return ref
}
