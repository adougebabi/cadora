import type { BotStatus } from '@/lib/types'

export type AvatarMood = BotStatus | 'thinking' | 'happy' | 'confused' | 'sleeping'
export type Point = { x: number; y: number; transient?: boolean }
export type Pose = { mood: AvatarMood; target?: Point; quiet?: boolean }

type Player = { visible: boolean; tick: (dt: number, still: boolean) => void }
const players = new Map<Element, Player>()
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
let frame = 0
let previous = 0
function advance(now: number) {
  const dt = Math.min((now - previous) / 1000, .04)
  previous = now
  for (const p of players.values()) if (p.visible) p.tick(dt, false)
  frame = requestAnimationFrame(advance)
}
function sync() {
  if (reduced.matches || document.visibilityState !== 'visible' || !Array.from(players.values()).some(p => p.visible)) {
    cancelAnimationFrame(frame)
    frame = 0
    if (reduced.matches) players.forEach(p => p.tick(0, true))
  } else if (!frame) {
    previous = performance.now()
    frame = requestAnimationFrame(advance)
  }
}
const observer = typeof window === 'undefined' ? null : new IntersectionObserver(entries => {
  for (const entry of entries) {
    const player = players.get(entry.target)
    if (player) player.visible = entry.isIntersecting
  }
  sync()
})
globalThis.document?.addEventListener('visibilitychange', sync)
reduced?.addEventListener('change', sync)

// Values are eye height, lid curvature, asymmetry, mouth width and smile depth.
const idle = [4, 0, 0, 2.4, 2]
const focus = [3, 0, 0, 1.6, 0]
const puzzled = [3.4, 0, 1.5, 1.5, -1.4]
const rest = [0, 1.5, 0, 1, 1]
const faces: Record<AvatarMood, number[]> = {
  idle, working: focus, thinking: focus, waiting: puzzled, confused: puzzled,
  stuck: [1, 0, 0, 2.7, -3], happy: [0, -4, 0, 3, 4],
  offline: rest, sleeping: rest,
}

export function animateFace(root: SVGGElement, pose: { current: Pose }) {
  const [left, right, mouth] = root.querySelectorAll('path')
  const values = [...faces[pose.current.mood], 0, 0, 0]
  const velocity = values.map(() => 0)
  let drawn: ReturnType<typeof geometry> | undefined
  let age = 0
  let blink = 2 + Math.random() * 4
  let point: Point | undefined
  let x = 0, y = 0, until = 0
  function tick(dt: number, still: boolean) {
    const { mood, target, quiet } = pose.current
    const face = faces[mood]
    age += dt
    if (age > blink + .11) blink = age + (quiet ? 9 : 3) + Math.random() * 4
    if (target !== point) {
      point = target
      until = target?.transient ? age + 1.4 : Infinity
      if (point) {
        const box = root.ownerSVGElement!.getBoundingClientRect()
        const dx = point.x - box.x - box.width / 2
        const dy = point.y - box.y - box.height / 2
        const distance = Math.max(24, Math.hypot(dx, dy))
        x = dx / distance
        y = dy / distance
      }
    }
    const looking = !still && face !== rest && !!point && age < until
    const scanning = !still && !quiet && face === focus
    const goals = [...face, looking ? x : scanning ? .65 * Math.sin(age * 2) : 0,
      looking ? y : face === focus ? -.52 : face === puzzled ? -.28 : 0,
      !still && age >= blink && face[0] > 1 ? 1 : 0]
    let dirty = false
    // Exact critically damped spring step, independent of the display refresh rate.
    for (let i = 0; i < values.length; i++) {
      const delta = values[i] - goals[i]
      if (!delta && !velocity[i]) continue
      dirty = true
      const speed = i === 7 ? 54 : 16
      const c = velocity[i] + speed * delta
      const decay = Math.exp(-speed * dt)
      const settle = still || (Math.abs(delta) < .001 && Math.abs(velocity[i]) < .01)
      values[i] = goals[i] + (settle ? 0 : (delta + c * dt) * decay)
      velocity[i] = settle ? 0 : (velocity[i] - speed * c * dt) * decay
    }
    if (!dirty && dt) return
    const next = geometry(values)
    if (drawn?.transform !== next.transform) root.setAttribute('transform', next.transform)
    if (drawn?.left !== next.left) left.setAttribute('d', next.left)
    if (drawn?.right !== next.right) right.setAttribute('d', next.right)
    if (drawn?.stroke !== next.stroke) {
      left.setAttribute('stroke-width', next.stroke)
      right.setAttribute('stroke-width', next.stroke)
    }
    if (drawn?.mouth !== next.mouth) mouth.setAttribute('d', next.mouth)
    drawn = next
  }
  const player = { visible: false, tick }
  const svg = root.ownerSVGElement!
  players.set(svg, player)
  observer?.observe(svg)
  tick(0, true)
  return () => {
    observer?.unobserve(svg)
    players.delete(svg)
    sync()
  }
}

export function updateFace(root: SVGGElement) {
  if (reduced.matches) players.get(root.ownerSVGElement!)?.tick(0, true)
}

export function staticFace(mood: AvatarMood) {
  const face = faces[mood]
  return geometry([...face, 0, face === focus ? -.52 : face === puzzled ? -.28 : 0, 0])
}

function geometry([height, curve, tilt, width, smile, u, v, closed]: number[]) {
  // Orthographic projection of a small patch on the front hemisphere.
  const scale = Math.sqrt(1 - .09 * (u*u + v*v))
  const h = height * (1 - closed)
  const w = 2.1 * Math.max(0, 1 - h / 3)
  const eye = (side: number) => `M${side*6-w} ${side*tilt-h/2} q${w} ${curve+h/2} ${2*w} ${h}`
  return {
    transform: `translate(${20 + u*3.7} ${20 + v*3}) scale(${scale})`,
    left: eye(-1), right: eye(1), stroke: String(2 + .48*h),
    mouth: `M${-width} 5 q${width} ${smile} ${width*2} 0`,
  }
}
