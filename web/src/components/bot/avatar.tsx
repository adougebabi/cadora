import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { Bot, Role, Task } from '@/lib/types'
import { animateFace, staticFace, updateFace, type AvatarMood, type Pose } from './motion'

export type { AvatarMood }
const profiles = {
  pm: '#8064B0', dev: '#4679B5', verify: '#378777', design: '#BC627B', inbox: '#687689',
}

function blobPath() {
  const n = 24
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const rad = 19 - .45 * Math.cos(4*a)
    return [20 + Math.cos(a) * rad, 20 + Math.sin(a) * rad]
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

const body = blobPath()
type Props = Partial<Pose> & { still?: boolean; size?: number; label?: string; className?: string }
export function BotAvatar({ role, still, mood = 'idle', target, quiet, size = 40, label, className }:
  Props & { role: Role | 'inbox' }) {
  const [start] = useState(() => staticFace(mood))
  const initial = still ? staticFace(mood) : start
  const face = useRef<SVGGElement>(null)
  const pose = useRef<Pose>({ mood, target, quiet })
  useLayoutEffect(() => {
    pose.current = { mood, target, quiet }
    updateFace(face.current!)
  }, [mood, target, quiet])
  useLayoutEffect(() => still ? undefined : animateFace(face.current!, pose), [still])
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label}
      className={cn('bot-avatar inline-block shrink-0 align-middle', className)}
      data-mood={mood} style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" width={size} height={size} className="block size-full">
        <g transform={role === 'pm' ? 'translate(2.6 5.4) scale(.87)' : undefined}>
          <path d={body} fill={profiles[role]} />
          <g key={still ? mood : "live"} className="avatar-face" ref={face} transform={initial.transform} fill="none" stroke="white" strokeLinecap="round">
            <path d={initial.left} strokeWidth={initial.stroke} />
            <path d={initial.right} strokeWidth={initial.stroke} />
          </g>
        </g>
        {role === 'pm' && <path className="avatar-crown" d="M10 3L16 6L20 1L24 6L30 3L28 11H12Z" fill="#E7A632" stroke="#E7A632" strokeWidth="1.2" strokeLinejoin="round" />}
      </svg>
    </span>
  )
}

export function MemberAvatar({ bot, ...props }: Props & { bot: Bot }) {
  return <BotAvatar role={bot.role} mood={bot.status} {...props} />
}

function taskMood(task: Task): AvatarMood {
  if (task.state === 'done') return 'happy'
  if (task.state === 'parked' && /决定|决策|批准|增加运行次数/.test(task.parkedReason ?? '')) return 'waiting'
  if (task.queueWait === 'quota' || task.quotaTarget || task.state === 'parked') return 'stuck'
  if (task.state === 'awaiting_approval' || task.state === 'awaiting_merge') return 'waiting'
  if (task.waiting || task.state === 'paused' || task.state === 'canceled') return 'sleeping'
  return ['designing', 'contracting', 'developing', 'verifying', 'integrating', 'investigating'].includes(task.state) ? 'working' : 'idle'
}

export function TaskAvatar({ bot, task, size = 16 }: { bot?: Bot; task: Task; size?: number }) {
  return bot ? <MemberAvatar bot={bot} mood={taskMood(task)} size={size} quiet label={bot.name} /> : null
}

export function InboxAvatar({ size }: { size: number }) {
  return <BotAvatar role="inbox" size={size} />
}

export function TeamAvatar({ team, size = 30 }: { team: Bot[]; size?: number }) {
  const cell = team.length === 1 ? size : (size - 2) / 2
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center justify-center gap-[2px]" style={{ width: size, height: size }}>
      {team.slice(0, 4).map(bot => <MemberAvatar key={bot.id} bot={bot} size={cell} />)}
    </span>
  )
}

const roles = [['pm', 'PM'], ['dev', '开发'], ['verify', '验收'], ['design', '设计']] as const
const states = [['idle', '空闲'], ['working', '工作中'], ['waiting', '待决策'], ['stuck', '受限'], ['happy', '完成']] as const

export function AvatarKey() {
  const [target, aim] = useState<Pose['target']>()
  const [still, freeze] = useState(false)
  return (
    <details className="rounded-2xl border bg-card px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">头像与状态</summary>
      <div className="space-y-3 pb-3 text-xs">
        <table className="w-full table-fixed text-center">
          <thead className="text-muted-foreground">
            <tr><th className="font-normal">角色</th>{states.map(([m, text]) => <th key={m} className="font-normal">{text}</th>)}</tr>
          </thead>
          <tbody>{roles.map(([role, name]) => (
            <tr key={role}>
              <th className="font-medium">{name}</th>
              {states.map(([mood]) => <td key={mood} className="py-1.5">
                <BotAvatar role={role} size={32} mood={mood} still={still} target={target} />
              </td>)}
            </tr>
          ))}</tbody>
        </table>
        <div className="flex items-center gap-2 border-t pt-3">
          <span className="mr-auto text-muted-foreground">16 px</span>
          {roles.map(([role, name]) => <BotAvatar key={role} role={role} label={name} size={16} still />)}
          <span className="ml-2 text-muted-foreground">休眠</span>
          <BotAvatar role="dev" mood="sleeping" size={24} still />
        </div>
        <p className="leading-5 text-muted-foreground">眼睛变成 × 表示额度受限或出错。<span className="motion-safe:hidden">系统已开启减少动态效果。</span></p>
        <div className="flex items-center justify-between gap-2 motion-reduce:hidden">
          <button type="button" disabled={still} className="min-h-11 rounded-full bg-muted px-3 disabled:opacity-50"
            onClick={event => {
              const box = event.currentTarget.getBoundingClientRect()
              aim({ x: box.left + box.width / 2, y: box.top, transient: true })
            }}>看这里</button>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={still} onChange={event => { aim(undefined); freeze(event.target.checked) }} />
            减少动态效果
          </label>
        </div>
      </div>
    </details>
  )
}
