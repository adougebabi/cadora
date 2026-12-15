import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { AvatarMood } from './avatar-presets'

const reducedMotionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null
function subscribeReducedMotion(onChange: () => void) {
  if (!reducedMotionQuery) return () => {}
  reducedMotionQuery.addEventListener('change', onChange)
  return () => reducedMotionQuery.removeEventListener('change', onChange)
}
export function useSystemReducedMotion() {
  return useSyncExternalStore(subscribeReducedMotion, () => reducedMotionQuery?.matches ?? false, () => false)
}


const transition = { duration: 280, easing: 'ease-in-out' }
const eyeShapes = {
  idle: 'open',
  working: 'open',
  thinking: 'open',
  waiting: 'open',
  stuck: 'cross',
  quota: 'tired',
  done: 'smile',
  offline: 'closed',
} as const satisfies Record<AvatarMood, string>

const turn = (angle: number): Keyframe => ({ transform: `rotate(${angle}deg)`, easing: 'ease-in-out' })
const lift = (y: number): Keyframe => ({ transform: `translateY(${y}px)`, easing: 'ease-in-out' })
const sweep = (x: number): Keyframe => ({ transform: `translateX(${x}px)`, easing: 'ease-in-out' })
const bounce = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
const poses: Record<AvatarMood, { duration: number; head: Keyframe[]; eyes?: Keyframe[] }> = {
  idle: { duration: 4750, head: [lift(0), { ...lift(-1), offset: 2000 / 4750 }, { ...lift(0), offset: 4000 / 4750 }, lift(0)] },
  working: { duration: 3000, head: [turn(2), turn(2)], eyes: [sweep(-2.5), sweep(2.5), sweep(-2.5)] },
  thinking: { duration: 3600, head: [turn(-3), turn(3), turn(-3)], eyes: [lift(-1.5), lift(-1.5)] },
  waiting: {
    duration: 3200,
    head: [turn(7.5), { ...turn(6), offset: .23 }, { ...turn(9), offset: .51 }, { ...turn(7.5), offset: .74 }, turn(7.5)],
  },
  stuck: { duration: 3000, head: [turn(-2.5), turn(2.5), turn(-2.5)] },
  quota: { duration: 4500, head: [lift(1.5), lift(2.4), lift(1.5)] },
  done: {
    duration: 2600,
    head: [
      { ...lift(0), easing: bounce },
      { ...lift(-3), offset: 270 / 2600, easing: bounce },
      { ...lift(0), offset: 600 / 2600 },
      lift(0),
    ],
  },
  offline: { duration: 5000, head: [lift(0), lift(-.75), lift(0)] },
}

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, hasExpression: boolean) {
  const root = useRef<SVGSVGElement>(null)
  const phase = useRef<number | null>(null)
  const previous = useRef<SVGSVGElement | null>(null)
  const stopPose = useRef<() => void>(() => {})
  const stopEyes = useRef<() => void>(() => {})

  useLayoutEffect(() => () => {
    stopPose.current()
    stopEyes.current()
    previous.current = null
  }, [])

  useLayoutEffect(() => {
    const svg = root.current
    const blend = svg === previous.current
    previous.current = active ? svg : null
    if (!svg || !active || mini) {
      stopPose.current()
      return
    }

    phase.current ??= Math.random()
    const { duration, head, eyes } = poses[mood]
    const targets = Array.from(svg.querySelectorAll<SVGGElement>('.portrait-layer, .eyes, .portrait-sparkles')).map(element => {
      const sparkle = element.classList.contains('portrait-sparkles')
      const property = sparkle ? 'opacity' : 'transform'
      return { element, property, from: blend ? getComputedStyle(element).getPropertyValue(property) : undefined }
    })
    stopPose.current()

    const animations: Animation[] = []
    // Use the same loop phase for all layers, with a small delay for hair and accessories.
    for (const { element, property, from } of targets) {
      const gaze = element.classList.contains('eyes')
      const follow = element.classList.contains('portrait-accessory') ? 95
        : element.classList.contains('portrait-hair') ? 55 : 0
      const frames = property === 'opacity'
        ? mood === 'offline' ? [{ opacity: 0 }, { opacity: 0, offset: .53 }, { opacity: .85, offset: .68 }, { opacity: 0, offset: .85 }, { opacity: 0 }] : undefined
        : gaze ? eyes : head
      const loop = frames && element.animate(frames, {
        duration,
        iterations: Infinity,
        delay: -((phase.current * duration - follow + duration) % duration),
      })
      if (loop) animations.push(loop)
      if (from === undefined) continue

      // Blend from the exact displayed pose, including when a second switch interrupts the first.
      if (loop) loop.currentTime = transition.duration
      const to = getComputedStyle(element).getPropertyValue(property)
      if (loop) loop.currentTime = 0
      if (from !== to) animations.push(element.animate([{ [property]: from }, { [property]: to }], transition))
    }
    stopPose.current = () => animations.forEach(animation => animation.cancel())
  }, [mood, mini, active, hasExpression])

  useLayoutEffect(() => {
    const svg = root.current
    if (!svg) return
    const eye = hasExpression ? svg.querySelector('.portrait-blink') : null
    const from = eye ? getComputedStyle(eye).scale : 'none'
    stopEyes.current()
    const next = eyeShapes[mood]
    const current = svg.dataset.eyeShape
    let animation: Animation | undefined
    let blinkTimer: number | undefined
    let swapTimer: number | undefined

    if (!active || !eye || !current) {
      svg.dataset.eyeShape = next
    } else if (current !== next) {
      // Swap paths at the bottom of the blink, then open onto the new shape.
      animation = eye.animate([
        { scale: from, easing: transition.easing },
        { scale: '1 .1', offset: 80 / transition.duration, easing: transition.easing },
        { scale: '1' },
      ], transition.duration)
      swapTimer = window.setTimeout(() => { svg.dataset.eyeShape = next }, 80)
    } else if (from !== 'none' && from !== '1') {
      animation = eye.animate([{ scale: from }, { scale: '1' }], transition)
    }

    if (active && eye && next === 'open') {
      const blink = () => {
        animation = eye.animate([
          { scale: '1', easing: 'ease-in-out' },
          { scale: '1 .1', easing: 'ease-in-out' },
          { scale: '1' },
        ], 180)
        blinkTimer = window.setTimeout(blink, 4500 + Math.random() * 500)
      }
      blinkTimer = window.setTimeout(blink, 600 + Math.random() * 4400)
    }
    stopEyes.current = () => {
      window.clearTimeout(swapTimer)
      window.clearTimeout(blinkTimer)
      animation?.cancel()
    }
  }, [mood, mini, active, hasExpression])

  return root
}
