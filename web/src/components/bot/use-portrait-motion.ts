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


const transition = { duration: 260, easing: 'ease-in-out' }
const ease = 'ease-in-out'
const bounce = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
type TimedValue = [offset: number, value: number]
type Pose = {
  duration: number
  turn?: TimedValue[]
  gaze?: TimedValue[]
  squint?: TimedValue[]
  breathe?: number
  accent?: Keyframe[]
}

type Track = {
  selector: string
  frames?: Keyframe[]
  property: string
  timing?: { duration: number; easing: string }
}

const sparkle = (offset: number, opacity: number, scale: number): Keyframe => ({ offset, opacity, scale })

// Offsets are fractions of each state's loop.
const poses: Record<AvatarMood, Pose> = {
  idle: { duration: 4650, breathe: .013 },
  working: {
    duration: 4200,
    turn: [[0, 0], [.24, -6], [.38, -6], [.69, 6], [.82, 6], [1, 0]],
    gaze: [[0, 0], [.16, -3.2], [.32, -3.2], [.6, 3.4], [.76, 3.4], [.93, 0], [1, 0]],
    squint: [[0, 1], [.55, 1], [.66, .72], [.77, 1], [1, 1]],
  },
  thinking: {
    duration: 5000,
    turn: [[0, 0], [.25, 7], [.42, 7], [.72, -6], [.86, -6], [1, 0]],
    gaze: [[0, 0], [.16, 3], [.4, 3], [.63, -2.8], [.84, -2.8], [1, 0]],
  },
  waiting: {
    duration: 3100,
    turn: [[0, 7], [.28, 9], [.55, 8], [.76, 10], [1, 7]],
  },
  stuck: {
    duration: 3000,
    turn: [[0, 0], [.12, -3], [.21, 2.5], [.32, 0], [1, 0]],
    accent: [sparkle(0, 0, .75), sparkle(.14, .75, 1), sparkle(.24, .5, .86), sparkle(.36, 0, .75), sparkle(1, 0, .75)],
  },
  quota: {
    duration: 4200,
    turn: [[0, 5], [.2, 5], [.42, 9], [.66, 8], [.85, 6], [1, 5]],
  },
  done: {
    duration: 2600,
    accent: [sparkle(0, 0, .78), sparkle(220 / 2600, 1, 1),
      sparkle(380 / 2600, .9, 1.05), sparkle(600 / 2600, 0, .94), sparkle(1, 0, .78)],
  },
  offline: {
    duration: 6200,
    breathe: .018,
    accent: [sparkle(0, 0, .8), sparkle(.06, 1, 1), sparkle(.13, .9, 1),
      sparkle(.2, 0, .9), sparkle(1, 0, .8)],
  },
}

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, hasExpression: boolean, size: number, loopCelebration: boolean) {
  const root = useRef<SVGSVGElement>(null)
  const phase = useRef<number | null>(null)
  const previous = useRef<SVGSVGElement | null>(null)
  const poseAnimations = useRef<Animation[]>([])

  useLayoutEffect(() => () => {
    poseAnimations.current.forEach(animation => animation.cancel())
    previous.current = null
  }, [])

  useLayoutEffect(() => {
    const svg = root.current
    const blend = svg === previous.current
    previous.current = active && !mini ? svg : null
    const oldAnimations = poseAnimations.current
    const animations: Animation[] = []
    poseAnimations.current = animations
    if (!svg || !active || mini) {
      oldAnimations.forEach(animation => animation.cancel())
      return
    }

    phase.current ??= Math.random()
    const { duration, turn, gaze, squint, breathe, accent } = poses[mood]
    const once = mood === 'done' && !loopCelebration
    const jump = Math.min(3, size * .03) * 100 / size
    const head = mood === 'done'
      ? [
          { transform: 'translateY(0px)', easing: bounce },
          { transform: `translateY(-${jump}px)`, offset: 220 / duration, easing: bounce },
          { transform: 'translateY(0px)', offset: 600 / duration },
          { transform: 'translateY(0px)' },
        ]
      : breathe ? [{ transform: 'scaleY(1)' }, { transform: `scaleY(${1 + breathe})` }, { transform: 'scaleY(1)' }] : undefined

    const tracks: Track[] = [
      { selector: '.portrait-head', frames: head, property: 'transform' },
      { selector: '.portrait-layer', frames: turn?.map(([offset, angle]) => ({ offset, transform: `rotate(${angle}deg)`, easing: ease })), property: 'transform' },
      { selector: '.eyes', frames: gaze?.map(([offset, x]) => ({ offset, transform: `translate(${x}px, ${mood === 'thinking' ? -1.6 : 0}px)`, easing: ease })), property: 'transform' },
      { selector: '.portrait-open-eyes', frames: squint?.map(([offset, scale]) => ({ offset, scale: `1 ${scale}`, easing: ease })), property: 'scale' },
      { selector: '.portrait-dizzy', frames: mood === 'stuck' ? accent : undefined, property: 'opacity' },
      { selector: '.portrait-done-sparkles', frames: mood === 'done' ? accent : undefined, property: 'opacity' },
      { selector: '.portrait-sleep-sparkles', frames: mood === 'offline' ? accent : undefined, property: 'opacity', timing: { duration: 5000, easing: 'linear' } },
    ]
    const targets = tracks.flatMap(track => Array.from(svg.querySelectorAll(track.selector), element => {
      const follow = element.classList.contains('portrait-accessory') ? 160
        : element.classList.contains('portrait-hair') ? 110 : 0
      const properties = track.property === 'opacity' ? ['opacity', 'scale'] : [track.property]
      const read = () => Object.fromEntries(properties.map(property => [property, getComputedStyle(element).getPropertyValue(property)]))
      return { ...track, element, follow, read, from: blend ? read() : undefined }
    }))
    oldAnimations.forEach(animation => animation.cancel())

    for (const { element, frames, follow, read, from, timing } of targets) {
      const loopDuration = timing?.duration ?? duration
      const motion = frames && element.animate(frames, {
        duration: loopDuration,
        easing: timing?.easing ?? (breathe ? ease : 'linear'),
        iterations: once ? 1 : Infinity,
        delay: once ? (blend ? transition.duration : 0) + phase.current * 160
          : -((phase.current * loopDuration - follow + loopDuration) % loopDuration),
      })
      if (motion) animations.push(motion)
      if (!from) continue

      // Sample the new motion at the end of the transition.
      if (motion) motion.currentTime = transition.duration
      const to = read()
      if (motion) motion.currentTime = 0
      if (Object.keys(from).some(property => from[property] !== to[property])) {
        animations.push(element.animate([from, to], transition))
      }
    }
  }, [mood, mini, active, hasExpression, size, loopCelebration])

  const blinks = ['idle', 'working', 'thinking', 'waiting'].includes(mood)
  useLayoutEffect(() => {
    const svg = root.current
    if (!svg || !active || !hasExpression || !blinks) return
    const interval = () => 3000 + Math.random() * 2000
    let openTimer: number
    const blink = () => {
      svg.setAttribute('data-blinking', '')
      openTimer = window.setTimeout(() => svg.removeAttribute('data-blinking'), 120)
      nextBlink = window.setTimeout(blink, interval())
    }
    let nextBlink = window.setTimeout(blink, interval())
    return () => {
      window.clearTimeout(nextBlink)
      window.clearTimeout(openTimer)
      svg.removeAttribute('data-blinking')
    }
  }, [blinks, mini, active, hasExpression])

  return root
}
