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
      el.classList.add('reveal-settled')
    }
  }

  const onEnd = (e: TransitionEvent) => {
    if (e.target === el && (e.propertyName === 'transform' || e.propertyName === 'opacity')) {
      settle()
    }
  }

  el.addEventListener('transitionend', onEnd)
  const timerId = window.setTimeout(settle, 950 + delayMs)

  settleCleanups.set(el, () => {
    done = true
    cleanup()
  })
}

function revealElement(el: HTMLElement) {
  if (el.classList.contains('in-view')) return
  const rawDelay = Number(el.getAttribute('data-delay') || '0')
  const delayMs = Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0
  el.style.setProperty('--reveal-delay', `${delayMs}ms`)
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
  el.style.setProperty('--reveal-delay', '0ms')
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
          const target = entry.target as HTMLElement
          if (entry.isIntersecting) {
            revealElement(target)
          } else {
            hideElement(target)
          }
        })
      },
      {
        threshold: 0.05,
        rootMargin: '0px 0px -6% 0px',
      },
    )

    const viewportTriggerY = window.innerHeight * 0.94
    const immediateVisible: HTMLElement[] = []

    targets.forEach((el) => {
      const rect = el.getBoundingClientRect()
      if (!el.classList.contains('in-view') && rect.top <= viewportTriggerY && rect.bottom >= 0) {
        immediateVisible.push(el)
      }
      observer.observe(el)
    })

    let rafId = 0
    if (immediateVisible.length > 0) {
      rafId = window.requestAnimationFrame(() => {
        immediateVisible.forEach((el) => revealElement(el))
      })
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      targets.forEach((el) => cancelSettle(el))
      observer.disconnect()
    }
  }, [depsKey])

  return ref
}
