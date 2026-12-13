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

// Capsule length, lid bend, vertical offset, slant and cross opening.
const idle = [8.6, 0, -.65, 1.8, 0]
const focus = [5.6, 0, 0, .4, 0]
const puzzled = [6, 0, -2.6, 1, 0]
const rest = [0, 4, 0, 0, 0]
const faces: Record<AvatarMood, number[]> = {
  idle, working: focus, thinking: focus, waiting: puzzled, confused: puzzled,
  stuck: [0, 0, 0, 0, 1], happy: [0, -7, 0, 0, 0],
  offline: rest, sleeping: rest,
}

export function animateFace(root: SVGGElement, pose: { current: Pose }) {
  const [left, right] = root.querySelectorAll('path')
  const values = initialValues(pose.current.mood)
  let glance = 1.2 + Math.random() * 2
  let glanceEnd = 0
  let glanceY = 0
  const phase = Math.random() * Math.PI * 2
  const velocity = values.map(() => 0)
  let drawn: ReturnType<typeof geometry> | undefined
  let age = 0
  let blink = 1 + Math.random() * 3
  let point: Point | undefined
  let x = 0, y = 0, until = 0
  function tick(dt: number, still: boolean) {
    const { mood, target, quiet } = pose.current
    const face = still ? idle : faces[mood]
    age += dt
    if (age > blink + .15) blink = age + (quiet ? 9 : 2.4) + Math.random() * 2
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
    const looking = !still && face[0] > 0 && !!point && age < until
    if (!quiet && age >= glance) {
      glanceEnd = age + .85 + Math.random() * .8
      glance = glanceEnd + 1.8 + Math.random() * 2
      glanceY = Math.random() * 1.2 - .5
    }
    const away = !still && !quiet && face === idle && age < glanceEnd
    const scan = !quiet && face === focus
    const goals = [...face,
      looking ? x : scan ? .94 * Math.sin(age * 2.8 + phase) : away ? -.8 : face[0] ? .65 : 0,
      looking ? y : away ? glanceY : face === focus ? .08 : face[0] ? -.52 : 0,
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
    drawn = next
  }
  const player = { visible: false, tick }
  const svg = root.ownerSVGElement!
  players.set(svg, player)
  observer?.observe(svg)
  tick(0, reduced.matches)
  return () => {
    observer?.unobserve(svg)
    players.delete(svg)
    sync()
  }
}

export function updateFace(root: SVGGElement) {
  if (reduced.matches) players.get(root.ownerSVGElement!)?.tick(0, true)
}

function initialValues(mood: AvatarMood) {
  const face = faces[mood]
  return [...face, face[0] ? .65 : 0, face === focus ? .08 : face[0] ? -.52 : 0, 0]
}

export function staticFace(mood: AvatarMood) {
  return geometry(initialValues(mood))
}

function geometry([height, curve, tilt, lean, cross, u, v, closed]: number[]) {
  const length = Math.max(1, Math.hypot(u, v))
  u /= length
  v /= length
  const scale = Math.sqrt(1 - .14 * (u*u + v*v))
  const open = 1 - closed
  const eye = (side: number) => {
    const x = side * 6.15, y = side * tilt
    const h = (height - side * tilt) * (1 - side * u * .15) * open / 2
    const w = 3 * (1 - Math.min(1, height / 5) * open)
    const dx = w - (lean + side * tilt * .35) * open / 2
    const dy = h + 3.1 * cross
    // Both strokes coincide until the failure expression opens into a cross.
    const line = (d: number) => `M${x-dx} ${y-d} Q${x} ${y+curve} ${x+dx} ${y+d}`
    return line(dy) + line(dy - 6.2 * cross)
  }
  return {
    transform: `translate(${20 + u*6.8} ${20 + v*6}) scale(${scale})`,
    left: eye(-1), right: eye(1), stroke: String(3.25 + 4 * Math.min(1, height / 8) * open),
  }
}
