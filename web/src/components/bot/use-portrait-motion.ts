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

// Match ref7's poses and holds. Offsets are fractions of each state's loop.
const poses: Record<AvatarMood, Pose> = {
  idle: { duration: 4650, breathe: .013 },
  working: {
    duration: 3000,
    turn: [[0, 7], [.13, 6], [.33, -9], [.47, 1], [.6, 9], [.69, 7], [.77, -5], [.9, 6], [1, 7]],
    gaze: [[0, 0], [.18, 0], [.33, -2.5], [.47, 0], [.6, 3.6], [.73, 3.6], [.85, 0], [1, 0]],
    squint: [[0, 1], [.56, 1], [.61, .54], [.66, .22], [.73, .58], [.8, 1], [1, 1]],
  },
  thinking: {
    duration: 3000,
    turn: [[0, 8], [.29, 9], [.46, 8], [.57, -5], [.66, -8], [.87, -7], [1, 8]],
    gaze: [[0, 1], [.18, 2.8], [.48, 2.8], [.63, -2.4], [.88, -2.4], [1, 1]],
  },
  waiting: {
    duration: 3100,
    turn: [[0, 7], [.28, 9], [.55, 8], [.76, 10], [1, 7]],
  },
  stuck: {
    duration: 3000,
    turn: [[0, 0], [.1, 0], [.24, -9], [.33, -6], [.43, 0], [.48, 0], [.6, 8], [.68, 6], [.81, -8], [.94, 1], [1, 0]],
    accent: [sparkle(0, 0, .75), sparkle(.1, 0, .75), sparkle(.22, 1, 1), sparkle(.42, .52, .86),
      sparkle(.58, .97, 1.06), sparkle(.72, .55, .9), sparkle(.86, .94, 1), sparkle(1, 0, .75)],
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

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, hasExpression: boolean, size: number) {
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
    const jump = Math.min(3, size * .03) * 100 / size
    const head = mood === 'done'
      ? [
          { transform: 'translateY(0px)', easing: bounce },
          { transform: `translateY(-${jump}px)`, offset: 220 / duration, easing: bounce },
          { transform: 'translateY(0px)', offset: 600 / duration },
          { transform: 'translateY(0px)' },
        ]
      : breathe ? [{ transform: 'scale(1)' }, { transform: `scale(${1 + breathe})` }, { transform: 'scale(1)' }] : undefined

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
      const follow = element.classList.contains('portrait-accessory') ? 115
        : element.classList.contains('portrait-hair') ? 80 : 0
      const properties = track.property === 'opacity' ? ['opacity', 'scale'] : [track.property]
      const read = () => Object.fromEntries(properties.map(property => [property, getComputedStyle(element).getPropertyValue(property)]))
      return { ...track, element, follow, read, from: blend ? read() : undefined }
    }))
    oldAnimations.forEach(animation => animation.cancel())

    for (const { element, frames, follow, read, from, timing } of targets) {
      const loopDuration = timing?.duration ?? duration
      const loop = frames && element.animate(frames, {
        duration: loopDuration,
        easing: timing?.easing ?? (breathe ? ease : 'linear'),
        iterations: Infinity,
        delay: -((phase.current * loopDuration - follow + loopDuration) % loopDuration),
      })
      if (loop) animations.push(loop)
      if (!from) continue

      // Sample where the running loop will be when the transition finishes.
      if (loop) loop.currentTime = transition.duration
      const to = read()
      if (loop) loop.currentTime = 0
      if (Object.keys(from).some(property => from[property] !== to[property])) {
        animations.push(element.animate([from, to], transition))
      }
    }
  }, [mood, mini, active, hasExpression, size])

  useLayoutEffect(() => {
    if (!active || !hasExpression || !['idle', 'working', 'thinking', 'waiting'].includes(mood)) return
    const eye = root.current?.querySelector('.portrait-blink')
    if (!eye) return
    let animation: Animation | undefined
    let timer: number
    const blink = () => {
      animation?.cancel()
      animation = eye.animate([
        { scale: '1', easing: 'ease-in' },
        { scale: '1 .11', offset: .4 },
        { scale: '1 .11', offset: .56, easing: 'ease-out' },
        { scale: '1' },
      ], 175)
      timer = window.setTimeout(blink, 3000 + Math.random() * 2000)
    }
    timer = window.setTimeout(blink, 500 + Math.random() * 4500)
    return () => {
      window.clearTimeout(timer)
      animation?.cancel()
    }
  }, [mood, mini, active, hasExpression])

  return root
}
