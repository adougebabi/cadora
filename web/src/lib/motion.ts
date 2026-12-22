/**
 * Shared motion helpers. Durations and easings come only from the --ui-motion-* tokens in
 * styles/tokens.css; when the user asks for reduced motion every helper returns a static result
 * (zero duration, no offset, scale 1) so content is visible immediately.
 */
import type { CSSProperties } from 'react'

const preference = '(prefers-reduced-motion: reduce)'
export const durationTokens = {
  enter: '--ui-motion-enter',
  exit: '--ui-motion-exit',
  press: '--ui-motion-press',
  stagger: '--ui-motion-stagger',
  sweep: '--ui-motion-sweep',
  spin: '--ui-motion-spin',
} as const
export const easingTokens = {
  standard: '--ui-motion-standard',
  emphasis: '--ui-motion-emphasis',
  exit: '--ui-motion-ease-out',
  sweep: '--ui-motion-sweep-easing',
} as const

export type MotionDuration = keyof typeof durationTokens
export type MotionEasing = keyof typeof easingTokens
export type MotionPhase = 'enter' | 'exit'

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia(preference).matches
}

export function readMotionDuration(tier: MotionDuration) {
  if (prefersReducedMotion() || typeof document === 'undefined') return 0
  const value = getComputedStyle(document.documentElement).getPropertyValue(durationTokens[tier]).trim()
  return (parseFloat(value) || 0) * (value.endsWith('ms') ? 1 : 1000)
}

export function readMotionEasing(tier: MotionEasing) {
  if (typeof document === 'undefined') return ''
  return getComputedStyle(document.documentElement).getPropertyValue(easingTokens[tier]).trim()
}

/** CSS `var()` references for the token tiers, for inline styles and Tailwind arbitrary values. */
export const motionVar = {
  duration: (tier: MotionDuration) => `var(${durationTokens[tier]})`,
  easing: (tier: MotionEasing) => `var(${easingTokens[tier]})`,
} as const

const phaseTiming = {
  enter: { duration: 'enter', easing: 'standard' },
  exit: { duration: 'exit', easing: 'exit' },
} as const satisfies Record<MotionPhase, { duration: MotionDuration; easing: MotionEasing }>

/**
 * CSS `transition` value for the given properties in one phase, built from token references.
 * Returns 'none' under reduced motion.
 */
export function motionTransition(properties: string | readonly string[], phase: MotionPhase = 'enter') {
  if (prefersReducedMotion()) return 'none'
  const { duration, easing } = phaseTiming[phase]
  const list = typeof properties === 'string' ? [properties] : properties
  return list.map(property => `${property} ${motionVar.duration(duration)} ${motionVar.easing(easing)}`).join(', ')
}

export type PresenceKeyframes = {
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
}

/**
 * Web Animations keyframes for an element appearing (`enter`) or leaving (`exit`): fade plus an
 * optional offset given as CSS lengths (use --ui-space-* tokens). Under reduced motion the result
 * is static: one frame at full opacity, no translate, duration 0.
 */
export function presenceKeyframes(phase: MotionPhase, offset: { x?: string; y?: string } = {}): PresenceKeyframes {
  if (prefersReducedMotion()) {
    return { keyframes: [{ opacity: 1, transform: 'none' }], options: { duration: 0, fill: 'none' } }
  }
  const { duration, easing } = phaseTiming[phase]
  const hidden = { opacity: 0, transform: `translate(${offset.x ?? '0'}, ${offset.y ?? '0'})` }
  const shown = { opacity: 1, transform: 'none' }
  return {
    keyframes: phase === 'enter' ? [hidden, shown] : [shown, hidden],
    options: { duration: readMotionDuration(duration), easing: readMotionEasing(easing), fill: 'both' },
  }
}

/** Plays presenceKeyframes on an element; resolves once finished (immediately under reduced motion). */
export async function playPresence(element: Element, phase: MotionPhase, offset?: { x?: string; y?: string }) {
  const { keyframes, options } = presenceKeyframes(phase, offset)
  if (!options.duration || typeof element.animate !== 'function') return
  await element.animate(keyframes, options).finished.catch(() => undefined)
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

/**
 * Inline style for a pressed state driven by React state instead of installPressMotion.
 * Scale is the --ui-motion-press-scale token (0.97); reduced motion or not pressed gives no scale.
 */
export function pressStyle(pressed: boolean): CSSProperties {
  if (prefersReducedMotion()) return {}
  return {
    scale: pressed ? 'var(--ui-motion-press-scale)' : undefined,
    transition: `scale ${motionVar.duration('press')} ${motionVar.easing('standard')}`,
  }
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
