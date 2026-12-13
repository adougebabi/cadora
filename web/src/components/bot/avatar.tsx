import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { Bot, Role, Task } from '@/lib/types'
import { animateFace, staticFace, updateFace, type AvatarMood, type Pose } from './motion'

export type { AvatarMood }
export type AvatarShape = 'round' | 'squircle' | 'blob'
const profiles = {
  pm: { hue: 293, lobes: 2, depth: .04, aspect: 1 },
  dev: { hue: 238, lobes: 4, depth: -.085, aspect: .91 },
  verify: { hue: 162, lobes: 3, depth: .106, aspect: .98 },
  design: { hue: 355, lobes: 5, depth: .095, aspect: .98 },
  inbox: { hue: 66, lobes: 2, depth: .08, aspect: 1 },
}
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) % 10_000) / 10_000
  }
}

function blobPath(role: keyof typeof profiles, shape: AvatarShape, r: () => number) {
  const n = 24
  const { lobes, depth, aspect } = profiles[role]
  const phase = r() * .55
  const ripple = shape === 'blob' ? .065 : .018
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const rad = 17 * (1 + depth * Math.cos(lobes*a + (lobes === 3 ? Math.PI/2 : 0))
      + ripple * Math.sin((lobes === 3 ? 2 : 3)*a + phase) - (shape === 'squircle' ? .045 : 0) * Math.cos(4*a))
    return [20 + Math.cos(a) * rad, 20 + Math.sin(a) * rad * aspect]
  })
  // closed Catmull-Rom through the points, converted to cubic Béziers
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(2)},${c1[1].toFixed(2)} ${c2[0].toFixed(2)},${c2[1].toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
  }
  return d + 'Z'
}

type Props = Partial<Pose> & { size?: number; label?: string; className?: string }
export function BotAvatar({ role, seed, shape = 'round', mood = 'idle', target, quiet, size = 40, label, className }:
  Props & { role: Role | 'inbox'; seed: number; shape?: AvatarShape }) {
  const id = useId()
  const { hue, body } = useMemo(() => {
    const r = rng(seed * 9973 + 17)
    return { hue: profiles[role].hue + (r() - .5)*42, body: blobPath(role, shape, r) }
  }, [role, seed, shape])
  const [initial] = useState(() => staticFace(mood))
  const face = useRef<SVGGElement>(null)
  const pose = useRef<Pose>({ mood, target, quiet })
  useLayoutEffect(() => {
    pose.current = { mood, target, quiet }
    updateFace(face.current!)
  }, [mood, target, quiet])
  useLayoutEffect(() => animateFace(face.current!, pose), [])
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label}
      className={cn('bot-avatar inline-block shrink-0 align-middle', className)}
      data-mood={mood} style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" width={size} height={size} className="block size-full">
        <defs>
          <radialGradient id={id} cx="35%" cy="23%" r="80%">
            <stop stopColor={`oklch(92% .065 ${hue - 12})`} />
            <stop offset=".66" stopColor={`oklch(79% .131 ${hue})`} />
            <stop offset="1" stopColor={`oklch(65% .16 ${hue + 13})`} />
          </radialGradient>
        </defs>
        <g transform={role === 'pm' ? 'translate(0 6) scale(1 .86)' : undefined}>
          <path d={body} fill={`url(#${id})`} />
          <g className="avatar-face" ref={face} transform={initial.transform} fill="none" stroke="oklch(23% .045 266)" strokeLinecap="round" strokeWidth="2.1">
            <path d={initial.left} strokeWidth={initial.stroke} />
            <path d={initial.right} strokeWidth={initial.stroke} />
            <path d={initial.mouth} />
            {size >= 24 && <g stroke="white" opacity=".44"><path d="M-10 4h2M8 4h2" /></g>}
          </g>
        </g>
        {role === 'pm' && <path className="avatar-crown" d="M12 3L17 6L20 1L23 6L28 3L26 10H14Z" fill="#ffcf49" stroke="#bd790c" strokeWidth="1.3" strokeLinejoin="round" />}
      </svg>
    </span>
  )
}

export function MemberAvatar({ bot, ...props }: Props & { bot: Bot }) {
  return <BotAvatar role={bot.role} {...bot.avatar} mood={bot.status} {...props} />
}

function taskMood(task: Task): AvatarMood {
  if (task.state === 'done') return 'happy'
  if (task.state === 'parked' && /决定|决策|批准|增加运行次数/.test(task.parkedReason ?? '')) return 'waiting'
  if (task.queueWait === 'quota' || task.quotaTarget || task.state === 'parked') return 'stuck'
  if (task.state === 'awaiting_approval' || task.state === 'awaiting_merge') return 'waiting'
  if (task.waiting || task.state === 'paused' || task.state === 'canceled') return 'sleeping'
  return ['designing', 'contracting', 'developing', 'verifying', 'integrating', 'investigating'].includes(task.state) ? 'working' : 'idle'
}

export function TaskAvatar({ bot, task }: { bot?: Bot; task: Task }) {
  return bot ? <MemberAvatar bot={bot} mood={taskMood(task)} size={16} quiet label={bot.name} /> : null
}

export function InboxAvatar({ size }: { size: number }) {
  return <BotAvatar role="inbox" seed={9} shape="squircle" size={size} />
}

export function TeamAvatar({ team, size = 30 }: { team: Bot[]; size?: number }) {
  const cell = team.length === 1 ? size : (size - 2) / 2
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center justify-center gap-[2px]" style={{ width: size, height: size }}>
      {team.slice(0, 4).map(bot => <MemberAvatar key={bot.id} bot={bot} size={cell} />)}
    </span>
  )
}
