import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { eyeShape, type AvatarMood } from './avatar-presets'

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
const ease = 'ease-in-out'
const bounce = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
// Eye shapes swap while the eyes are squashed shut, like a quick blink (index.css delays the swap by the same 80ms).
const eyeSwap = { duration: 230, easing: ease }
const eyeSwapFrames: Keyframe[] = [{ scale: '1 1' }, { scale: '1 .1', offset: 80 / 230 }, { scale: '1 .1', offset: 110 / 230 }, { scale: '1 1' }]

// All lengths are in the portrait's 100-unit grid; the layers rotate around (50, 56) by default (index.css).
const pivotDefault = 56
/** Rotation about a point lower on the head, expressed around the default origin so moods can blend into each other. */
function turnAt(angle: number, pivot = pivotDefault, lift = 0) {
  const d = pivot - pivotDefault, r = angle * Math.PI / 180
  return `translate(${(d * Math.sin(r)).toFixed(2)}px, ${(d * (1 - Math.cos(r)) + lift).toFixed(2)}px) rotate(${angle}deg)`
}
type Timed = [offset: number, value: number]
type Gaze = [offset: number, x: number, y: number]
type Track = { selector: string; frames: Keyframe[]; duration?: number; stagger?: number }
type Pose = { duration: number; tracks: Track[] }

const frames = <T extends unknown[]>(points: T[], make: (...point: T) => Keyframe): Keyframe[] =>
  points.map(point => ({ easing: ease, ...make(...point) }))
const turn = (points: Timed[], pivot?: number, lift?: number): Track => ({
  selector: '.portrait-layer', frames: frames(points, (offset, angle) => ({ offset, transform: turnAt(angle, pivot, lift) })),
})
const gaze = (points: Gaze[]): Track => ({
  selector: '.eyes', frames: frames(points, (offset, x, y) => ({ offset, transform: `translate(${x}px, ${y}px)` })),
})
const head = (points: Timed[]): Track => ({
  selector: '.portrait-head', frames: frames(points, (offset, y) => ({ offset, transform: `translateY(${y}px)` })),
})
const lids = (selector: string, points: Timed[]): Track => ({
  selector, frames: frames(points, (offset, y) => ({ offset, scale: `1 ${y}` })),
})
const twinkle: Keyframe[] = [
  { opacity: 0, scale: .3, rotate: '0deg', easing: 'ease-out' },
  { opacity: 1, scale: 1, rotate: '20deg', offset: .22, easing: ease },
  { opacity: 0, scale: .4, rotate: '45deg', offset: .5 },
  { opacity: 0, scale: .3, rotate: '45deg' },
]
// Swirls circle an ellipse over the head: bigger and stronger in front, faint behind.
const orbit: Keyframe[] = Array.from({ length: 13 }, (_, i) => {
  const a = i / 12 * Math.PI * 2, front = Math.sin(a)
  return { offset: i / 12, transform: `translate(${(50 + Math.cos(a) * 27).toFixed(2)}px, ${(16 + front * 6).toFixed(2)}px) scale(${(.85 + front * .2).toFixed(2)})`, opacity: .55 + front * .4 }
})

const poses: Record<AvatarMood, Pose> = {
  // Idle and offline stay still to avoid running dozens of background infinite animations.
  idle: { duration: 4800, tracks: [] },
  // Swaying with the beat, eyes leading towards each side and narrowing for a moment at the left end.
  working: { duration: 3000, tracks: [
    turn([[0, -6], [.12, -6], [.5, 6], [.62, 6], [1, -6]], 80, 1),
    gaze([[0, -2.5, 0], [.12, -2.5, 0], [.46, 2.5, 0], [.62, 2.5, 0], [.96, -2.5, 0], [1, -2.5, 0]]),
    lids('.portrait-open-eyes', [[0, .3], [.1, .85], [.86, .85], [1, .3]]),
  ] },
  // Looking up while the head swings slowly from its chin, pausing at each side.
  thinking: { duration: 3600, tracks: [
    turn([[0, -6], [.14, -6], [.5, 6], [.64, 6], [1, -6]], 92, -.6),
    gaze([[0, -2.2, -4.2], [.2, -2.2, -4.2], [.5, 2.2, -4.2], [.7, 2.2, -4.2], [1, -2.2, -4.2]]),
  ] },
  // Curious tilt to the right that keeps springing gently between 6° and 9°.
  waiting: { duration: 3200, tracks: [
    turn([[0, 6], [.3, 9], [.5, 7.5], [.72, 9], [1, 6]], 80),
    gaze([[0, .8, -.8], [1, .8, -.8]]),
  ] },
  // Dizzy: slow side-to-side wobble with swirls circling the head.
  stuck: { duration: 3000, tracks: [
    turn([[0, -2.5], [.5, 2.5], [1, -2.5]], 88),
    { selector: '.portrait-dizzy > *', frames: orbit, duration: 2400, stagger: 1 / 3 },
  ] },
  // Sunk a little, drooping slowly and nodding off once per loop.
  quota: { duration: 4500, tracks: [
    head([[0, 1.5], [.5, 2.5], [1, 1.5]]),
    turn([[0, 5], [.45, 8], [.7, 7], [1, 5]], 88),
    lids('[data-eye="tired"]', [[0, 1], [.5, 1], [.6, .15], [.68, .15], [.8, 1], [1, 1]]),
  ] },
  // Happy hop every 2.6s, then a quiet smiling rock until the next one; stars keep twinkling.
  done: { duration: 2600, tracks: [
    { selector: '.portrait-head', frames: [
      { transform: 'translateY(0px)', easing: 'ease-out' },
      { transform: 'translateY(-3.5px)', offset: 220 / 2600, easing: bounce },
      { transform: 'translateY(0px)', offset: 600 / 2600 },
      { transform: 'translateY(0px)' },
    ] },
    turn([[0, 0], [.25, 0], [.55, -2], [.85, 2], [1, 0]], 88),
    { selector: '.portrait-done-sparkles > *', frames: twinkle, duration: 1800, stagger: 1 / 4 },
  ] },
  offline: { duration: 6200, tracks: [] },
}

const visibilityCallbacks = new WeakMap<Element, (visible: boolean) => void>()
let sharedVisibilityObserver: IntersectionObserver | null = null

function observePortraitVisibility(el: Element, cb: (visible: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') {
    cb(true)
    return () => {}
  }
  sharedVisibilityObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      visibilityCallbacks.get(entry.target)?.(entry.isIntersecting)
    }
  })
  visibilityCallbacks.set(el, cb)
  sharedVisibilityObserver.observe(el)
  return () => {
    visibilityCallbacks.delete(el)
    sharedVisibilityObserver?.unobserve(el)
  }
}

const keysOf = (list: Keyframe[]) => list.flatMap(frame => Object.keys(frame)).filter(key => !['offset', 'easing', 'composite'].includes(key))
// Every element any mood moves, with the properties it moves: a mood that leaves one alone still eases it back to rest.
const animated = new Map<string, string[]>()
for (const pose of Object.values(poses)) for (const track of pose.tracks) {
  animated.set(track.selector, [...new Set([...animated.get(track.selector) ?? [], ...keysOf(track.frames)])])
}

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, hasExpression: boolean, size: number) {
  const root = useRef<SVGSVGElement>(null)
  const phase = useRef<number | null>(null)
  const previous = useRef<{ svg: SVGSVGElement; shape: string } | null>(null)
  const poseAnimations = useRef<Animation[]>([])
  const visibleRef = useRef(true)

  useLayoutEffect(() => () => {
    poseAnimations.current.forEach(animation => animation.cancel())
    previous.current = null
  }, [])

  useLayoutEffect(() => {
    const svg = root.current
    const shape = eyeShape[mood] ?? 'open'
    const before = previous.current
    const animatedMood = active && !mini && mood !== 'idle' && mood !== 'offline'
    const blend = !!svg && before?.svg === svg
    previous.current = svg && animatedMood ? { svg, shape } : null
    const oldAnimations = poseAnimations.current
    const animations: Animation[] = []
    poseAnimations.current = animations
    if (!svg || !animatedMood) {
      oldAnimations.forEach(animation => animation.cancel())
      return
    }

    phase.current ??= Math.random()
    const { duration, tracks } = poses[mood]
    const targets = [...animated].flatMap(([selector, properties]) => {
      const track = tracks.find(track => track.selector === selector)
      return Array.from(svg.querySelectorAll<SVGElement>(selector), (element, index) => {
        // Hair and accessories trail the face a little, so the head reads as soft rather than one rigid sticker.
        const follow = element.classList.contains('portrait-accessory') ? 160
          : element.classList.contains('portrait-hair') ? 110 : 0
        const read = () => Object.fromEntries(properties.map(property => [property, getComputedStyle(element).getPropertyValue(property)]))
        return { track, element, follow, index, read, from: blend ? read() : undefined }
      })
    })
    oldAnimations.forEach(animation => animation.cancel())

    for (const { track, element, follow, index, read, from } of targets) {
      const loop = track?.duration ?? duration
      const start = phase.current * loop + index * (track?.stagger ?? 0) * loop - follow
      const motion = track && element.animate(track.frames, { duration: loop, iterations: Infinity, delay: -(((start % loop) + loop) % loop) })
      if (motion) {
        if (!visibleRef.current) motion.pause()
        animations.push(motion)
      }
      if (!from) continue
      // Ease from wherever the previous mood left this element into the new loop (or back to rest).
      const now = Number(motion?.currentTime ?? 0)
      if (motion) motion.currentTime = now + transition.duration
      const to = read()
      if (motion) motion.currentTime = now
      if (Object.keys(from).some(property => from[property] !== to[property])) animations.push(element.animate([from, to], transition))
    }

    if (blend && before && before.shape !== shape && hasExpression) {
      svg.querySelectorAll('.eyes').forEach(eyes => animations.push(eyes.animate(eyeSwapFrames, eyeSwap)))
    }
  }, [mood, mini, active, hasExpression, size])

  const blinks = ['working', 'thinking', 'waiting'].includes(mood)
  useLayoutEffect(() => {
    const svg = root.current
    if (!svg || !active || mini || !hasExpression) return
    let openTimer: number
    let nextBlink: number
    const interval = () => 3800 + Math.random() * 1800
    const blink = () => {
      if (!visibleRef.current || !blinks) return
      svg.setAttribute('data-blinking', '')
      openTimer = window.setTimeout(() => svg.removeAttribute('data-blinking'), 100)
      nextBlink = window.setTimeout(blink, interval())
    }
    if (blinks && visibleRef.current) {
      nextBlink = window.setTimeout(blink, interval())
    }
    const unobserve = observePortraitVisibility(svg, (visible) => {
      visibleRef.current = visible
      if (visible) {
        poseAnimations.current.forEach(a => a.play())
        if (blinks) {
          window.clearTimeout(nextBlink)
          nextBlink = window.setTimeout(blink, interval())
        }
      } else {
        poseAnimations.current.forEach(a => a.pause())
        window.clearTimeout(nextBlink)
        window.clearTimeout(openTimer)
        svg.removeAttribute('data-blinking')
      }
    })
    return () => {
      unobserve()
      window.clearTimeout(nextBlink)
      window.clearTimeout(openTimer)
      svg.removeAttribute('data-blinking')
    }
  }, [blinks, mini, active, hasExpression])

  return root
}
