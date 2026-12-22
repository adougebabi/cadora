import type { CSSProperties } from 'react'

const preference = '(prefers-reduced-motion: reduce)'
const durationTokens = {
  enter: '--ui-motion-enter',
  exit: '--ui-motion-exit',
  press: '--ui-motion-press',
  stagger: '--ui-motion-stagger',
  sweep: '--ui-motion-sweep',
} as const
const easingTokens = {
  standard: '--ui-motion-standard',
  emphasis: '--ui-motion-emphasis',
  exit: '--ui-motion-ease-out',
  sweep: '--ui-motion-sweep-easing',
} as const

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia(preference).matches
}

export function readMotionDuration(tier: keyof typeof durationTokens) {
  if (prefersReducedMotion() || typeof document === 'undefined') return 0
  const value = getComputedStyle(document.documentElement).getPropertyValue(durationTokens[tier]).trim()
  return (parseFloat(value) || 0) * (value.endsWith('ms') ? 1 : 1000)
}

export function readMotionEasing(tier: keyof typeof easingTokens) {
  if (typeof document === 'undefined') return ''
  return getComputedStyle(document.documentElement).getPropertyValue(easingTokens[tier]).trim()
}

// Applies both phases using the Base UI starting/ending attributes.
export function presenceMotion(kind: 'anchor' | 'dialog' | 'sheet' | 'fade') {
  return { 'data-motion-presence': kind } as const
}

export function triggerDirection(trigger?: Element) {
  if (!trigger || prefersReducedMotion()) return undefined
  const { x, y, width, height } = trigger.getBoundingClientRect()
  const dx = x + width / 2 - window.innerWidth / 2
  const dy = y + height / 2 - window.innerHeight / 2
  const distance = Math.hypot(dx, dy) || 1
  return { '--motion-anchor-x': dx / distance, '--motion-anchor-y': dy / distance } as CSSProperties
}

export function readPressScale() {
  if (prefersReducedMotion() || typeof document === 'undefined') return 1
  return Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-motion-press-scale').trim() || 1)
}

const pressable = 'button, a[href], summary, [role=button], [role=tab], [role=switch], [role^=menuitem]'
const disabled = ':disabled, [aria-disabled=true], [data-disabled], [inert]'

// Pointer events distinguish a physical press from keyboard activation or focus.
export function installPressMotion(doc: Document) {
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  let pressed: { node: Element; pointer: number } | undefined
  const clear = () => {
    pressed?.node.removeAttribute('data-motion-pressed')
    pressed = undefined
  }
  doc.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || prefersReducedMotion()) return
    clear()
    const node = event.target instanceof Element ? event.target.closest(pressable) : null
    if (!node || node.closest(disabled)) return
    pressed = { node, pointer: event.pointerId }
    node.setAttribute('data-motion-pressed', '')
  }, options)
  function release(event: PointerEvent) {
    if (pressed?.pointer === event.pointerId) clear()
  }
  doc.addEventListener('pointerup', release, options)
  doc.addEventListener('pointercancel', release, options)
  doc.addEventListener('contextmenu', clear, options)
  doc.defaultView?.addEventListener('blur', clear, options)
  return () => {
    clear()
    listeners.abort()
  }
}

export const motionStaggerLimit = 6

export function staggerItem(index: number) {
  if (index >= motionStaggerLimit || prefersReducedMotion()) return {}
  return {
    'data-motion-stagger': '',
    style: { '--motion-order': index } as CSSProperties,
  }
}
