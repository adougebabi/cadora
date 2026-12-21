import { flushSync } from 'react-dom'
import '@/styles/theme-transition.css'

let active: { vt: ViewTransition } | null = null

export function toggleThemeWithCircle(
  apply: () => void,
  origin?: HTMLElement | null,
  shrink = false,
) {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply()
    return
  }
  const doc = document as Document & { startViewTransition?: (cb: () => void) => ViewTransition }
  if (!doc.startViewTransition) {
    apply()
    return
  }
  if (active) return

  const root = document.documentElement
  const rect = origin?.getBoundingClientRect()
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

  root.classList.add('theme-circle-transition', shrink ? 'theme-circle-shrink' : 'theme-circle-expand')

  let vt: ViewTransition
  try {
    vt = doc.startViewTransition(() => {
      flushSync(() => {
        apply()
      })
    })
  } catch {
    root.classList.remove('theme-circle-transition', 'theme-circle-shrink', 'theme-circle-expand')
    apply()
    return
  }

  active = { vt }
  const pseudo = shrink ? '::view-transition-old(root)' : '::view-transition-new(root)'
  const keyframes = shrink
    ? [`circle(${r}px at ${x}px ${y}px)`, `circle(0px at ${x}px ${y}px)`]
    : [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`]

  vt.ready
    .then(() => {
      const anim = root.animate(
        { clipPath: keyframes },
        {
          duration: 450,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
          pseudoElement: pseudo,
        },
      )
      return anim.finished.then(() => {
        anim.cancel()
        vt.skipTransition()
      })
    })
    .catch(() => {
      /* ignore transition interruptions so theme state always commits */
    })
    .finally(() => {
      active = null
      root.classList.remove('theme-circle-transition', 'theme-circle-shrink', 'theme-circle-expand')
    })
}
