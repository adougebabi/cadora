import { useEffect, useRef, useSyncExternalStore } from 'react'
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

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, replay: number) {
  const root = useRef<SVGSVGElement>(null)
  const focus = mood === 'working' || mood === 'thinking'
  useEffect(() => {
    const svg = root.current
    if (!svg || !active || !(focus || mood === 'idle' || mood === 'waiting')) return
    const eyes = svg.querySelectorAll<SVGGElement>('.portrait-blink')
    let animations: Animation[] = []
    let timer: number
    function blink() {
      animations = Array.from(eyes, eye => eye.animate([
        { transform: 'scale(1)' },
        { transform: 'scale(1.5, .13)', offset: .4 },
        { transform: 'scale(1.5, .13)', offset: .55 },
        { transform: 'scale(1)' },
      ], { duration: 210, easing: 'ease-in-out' }))
      timer = window.setTimeout(blink, 3000 + Math.random() * 2000)
    }
    timer = window.setTimeout(blink, 500 + Math.random() * 4200)
    return () => {
      window.clearTimeout(timer)
      animations.forEach(animation => animation.cancel())
    }
  }, [active, focus, mood])

  useEffect(() => {
    const svg = root.current
    if (!svg || !active || mini) return
    const head = svg.querySelector<SVGGElement>('.portrait-head')
    if (!head) return
    if (focus) {
      let direction = Math.random() < .5 ? -1 : 1
      let timer: number
      const glance = () => {
        svg.style.setProperty('--tilt', direction * (5 + Math.random() * 3) + 'deg')
        svg.style.setProperty('--gaze', direction * 3.5 + '%')
        direction *= -1
        timer = window.setTimeout(glance, 1650 + Math.random() * 900)
      }
      timer = window.setTimeout(glance, Math.random() * 750)
      return () => {
        window.clearTimeout(timer)
        svg.style.removeProperty('--tilt')
        svg.style.removeProperty('--gaze')
      }
    }
    if (mood === 'idle') {
      const duration = 3700 + Math.random() * 1300
      const breath = head.animate([{ scale: '1' }, { scale: '1.012 1.024' }, { scale: '1' }],
        { duration, iterations: Infinity, delay: -Math.random() * duration, easing: 'ease-in-out' })
      return () => breath.cancel()
    }
    if (mood !== 'done' && mood !== 'stuck') return
    const jump = mood === 'done'
    const frames = jump ? ['0 0', '0 1%', '0 -5%', '0 0', '0 -0.7%', '0 0']
      : ['0', '-1.6%', '1.5%', '-.8%', '.5%', '0']
    const delay = Math.random() * 190
    const animations = [head, ...svg.querySelectorAll<SVGGElement>('.portrait-hair')].map(node =>
      node.animate(frames.map(translate => ({ translate, easing: 'ease-in-out' })),
        { duration: jump ? 680 : 360, delay: delay + (node === head ? 0 : 85) }))
    return () => animations.forEach(animation => animation.cancel())
  }, [active, mini, mood, focus, replay])
  return root
}
