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

const blinkFrames: Keyframe[] = [
  { scale: '1', opacity: 1 },
  { scale: '1.05 .58', opacity: 1, offset: .24 },
  { scale: '1.15 .24', opacity: .55, offset: .44 },
  { scale: '1.15 .14', opacity: 0, offset: .54 },
  { scale: '1.15 .14', opacity: 0, offset: .65 },
  { scale: '1.05 .61', opacity: 1, offset: .83 },
  { scale: '1', opacity: 1 },
]
const lidFrames: Keyframe[] = [
  { opacity: 0 },
  { opacity: 0, offset: .32 },
  { opacity: 1, offset: .52 },
  { opacity: 1, offset: .65 },
  { opacity: 0, offset: .82 },
  { opacity: 0 },
]

const jumpFrames: Keyframe[] = [
  { translate: '0 0', scale: '1', easing: 'ease-out' },
  { translate: '0 1px', scale: '1.045 .91', offset: .18, easing: 'cubic-bezier(.16,.72,.36,1)' },
  { translate: '0 -9px', scale: '.96 1.045', offset: .45, easing: 'ease-in' },
  { translate: '0 0', scale: '1.045 .92', offset: .68, easing: 'ease-out' },
  { translate: '0 -2px', scale: '.99 1.02', offset: .83, easing: 'ease-in-out' },
  { translate: '0 0', scale: '1' },
]
const recoilFrames: Keyframe[] = [
  { translate: '0', rotate: '0deg', easing: 'ease-out' },
  { translate: '-5px', rotate: '-10deg', offset: .21 },
  { translate: '-5px', rotate: '-10deg', offset: .45, easing: 'ease-in-out' },
  { translate: '3px', rotate: '5deg', offset: .66, easing: 'ease-in-out' },
  { translate: '-1px', rotate: '-2deg', offset: .84, easing: 'ease-out' },
  { translate: '0', rotate: '0deg' },
]

export function usePortraitMotion(mood: AvatarMood, mini: boolean, active: boolean, replay: number) {
  const root = useRef<SVGSVGElement>(null)
  const focus = mood === 'working' || mood === 'thinking'
  const blinks = focus || mood === 'idle' || mood === 'waiting' || mood === 'quota'

  useEffect(() => {
    const svg = root.current
    if (!svg || !active || !blinks) return
    const { style } = svg
    const pupils = Array.from(svg.querySelectorAll<SVGGElement>('.portrait-pupil'))
    const lids = Array.from(svg.querySelectorAll<SVGPathElement>('.portrait-blink-lid'))
    if (!pupils.length) return

    const idleTilt = mood === 'idle' && !mini
    let blinksUntilTilt = Math.random() < .5 ? 1 : 2
    let direction = Math.random() < .5 ? -1 : 1
    let animations: Animation[] = []
    let settle: number | undefined
    let timer: number

    function blink() {
      animations = [
        ...pupils.map(pupil => pupil.animate(blinkFrames, 255)),
        ...lids.map(lid => lid.animate(lidFrames, 255)),
      ]
      if (idleTilt && --blinksUntilTilt === 0) {
        style.setProperty('--portrait-tilt', direction * (7 + Math.random() * 3) + 'deg')
        settle = window.setTimeout(() => style.removeProperty('--portrait-tilt'), 690)
        direction *= -1
        blinksUntilTilt = Math.random() < .5 ? 2 : 3
      }
      timer = window.setTimeout(blink, 3000 + Math.random() * 1400)
    }

    timer = window.setTimeout(blink, 500 + Math.random() * 2500)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(settle)
      if (idleTilt) svg.style.removeProperty('--portrait-tilt')
      animations.forEach(animation => animation.cancel())
    }
  }, [active, blinks, mini, mood])

  useEffect(() => {
    const svg = root.current
    if (!svg || !active || mini) return
    if (focus) {
      let direction = Math.random() < .5 ? -1 : 1
      let timer: number
      const thinking = mood === 'thinking'
      const glance = () => {
        const angle = (thinking ? 10 : 14) + Math.random() * 4
        svg.style.setProperty('--portrait-tilt', direction * angle + 'deg')
        svg.style.setProperty('--portrait-gaze', direction * (thinking ? 5.5 : 4.5) + 'px')
        direction *= -1
        timer = window.setTimeout(glance, (thinking ? 1500 : 950) + Math.random() * 640)
      }
      timer = window.setTimeout(glance, 80 + Math.random() * 700)
      return () => {
        window.clearTimeout(timer)
        svg.style.removeProperty('--portrait-tilt')
        svg.style.removeProperty('--portrait-gaze')
      }
    }

    const animations: Animation[] = []
    if (mood === 'idle' || mood === 'offline') {
      const sleeping = mood === 'offline'
      const duration = (sleeping ? 5400 : 3700) + Math.random() * 1300
      const silhouette = svg.querySelector('.portrait-silhouette')
      if (silhouette) {
        animations.push(silhouette.animate([
          { scale: '1' },
          { scale: sleeping ? '1.012 1.042' : '1.008 1.021' },
          { scale: '1' },
        ], { duration, iterations: Infinity, delay: -Math.random() * duration, easing: 'ease-in-out' }))
      }
      svg.querySelectorAll('.portrait-sparkle').forEach((star, index) => {
        animations.push(star.animate([
          { opacity: .12 }, { opacity: .88, offset: .45 }, { opacity: .12 },
        ], { duration: 4500 + index * 850, iterations: Infinity, delay: -Math.random() * 5000, easing: 'ease-in-out' }))
      })
    }

    if (mood === 'done' || mood === 'stuck') {
      const jump = mood === 'done'
      const delay = Math.random() * 125
      svg.querySelectorAll('.portrait-head, .portrait-hair').forEach(layer => {
        const follow = layer.classList.contains('portrait-accessory') ? 105
          : layer.classList.contains('portrait-hair') ? 62 : 0
        animations.push(layer.animate(jump ? jumpFrames : recoilFrames, {
          duration: jump ? 680 : 490,
          delay: delay + follow,
        }))
      })
    }
    return () => animations.forEach(animation => animation.cancel())
  }, [active, mini, mood, focus, replay])

  return root
}
