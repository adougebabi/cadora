import { Crown } from 'lucide-react'
import { useId, useMemo, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import type { Bot, BotStatus, Role } from '@/lib/types'

/**
 * Generated, animated bot avatar. The seed decides shape, hue offset and face; the status decides the motion:
 * online bots breathe, idle blinks, thinking looks around, working spins a ring, offline rests.
 * Avatar colours are generated art, so they are computed here instead of coming from theme tokens
 * (allowed exception in docs/frontend-spec.md).
 */

export type AvatarMood = BotStatus | 'thinking'
export type AvatarShape = 'round' | 'squircle' | 'blob'

const roleHue: Record<Role | 'inbox', number> = { pm: 290, design: 350, dev: 245, verify: 152, inbox: 62 }

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) % 10_000) / 10_000
  }
}

function blobPath(r: () => number) {
  const n = 7
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    const rad = 16 + r() * 3.5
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

export function BotAvatar({
  role,
  seed,
  shape = 'round',
  mood = 'idle',
  size = 40,
  className,
  label,
}: {
  role: Role | 'inbox'
  seed: number
  shape?: AvatarShape
  mood?: AvatarMood
  size?: number
  className?: string
  label?: string
}) {
  const uid = useId().replace(/:/g, '')
  const look = useMemo(() => {
    const r = rng(seed * 9973 + 17)
    const hue = roleHue[role] + (r() - 0.5) * 50
    const hue2 = hue + 25 + r() * 40
    const eyeGap = 5 + r() * 2.5
    const eyeH = 3.6 + r() * 1.6
    const eyeW = 2.6 + r() * 1.2
    const eyeY = 17.5 + r() * 2.5
    const mouth = r() > 0.45
    const cheeks = r() > 0.55
    const body =
      shape === 'blob' ? blobPath(r) : shape === 'squircle' ? 'M20,3 C33,3 37,7 37,20 C37,33 33,37 20,37 C7,37 3,33 3,20 C3,7 7,3 20,3Z' : 'M20,3 a17,17 0 1,0 0.01,0Z'
    return { hue, hue2, eyeGap, eyeH, eyeW, eyeY, mouth, cheeks, body }
  }, [role, seed, shape])

  const offline = mood === 'offline'
  const stuck = mood === 'stuck'
  const c1 = offline ? 'oklch(0.72 0 0)' : `oklch(0.74 0.15 ${look.hue})`
  const c2 = offline ? 'oklch(0.58 0 0)' : `oklch(0.6 0.17 ${look.hue2})`
  const face = 'oklch(0.22 0.03 280)'

  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('bot-avatar relative inline-block shrink-0', `mood-${mood}`, className)}
      style={{ width: size, height: size, '--avatar-delay': `${-(seed % 17) * 0.31}s` } as CSSProperties}
    >
      <svg viewBox="0 0 40 40" width={size} height={size} className="block size-full">
        <defs>
          <radialGradient id={`g${uid}`} cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor={c1} />
            <stop offset="1" stopColor={c2} />
          </radialGradient>
        </defs>
        {(mood === 'working' || stuck) && (
          <circle cx="20" cy="20" r="19.3" fill="none" strokeWidth="1.6" strokeLinecap="round" className={cn('avatar-ring', stuck ? 'stroke-destructive' : 'stroke-info')} strokeDasharray={stuck ? undefined : '18 12'} />
        )}
        <g className="avatar-body">
          <path d={look.body} fill={`url(#g${uid})`} />
          <g className="avatar-face">
            {offline ? (
              <>
                <path d={`M${20 - look.eyeGap - 1.6},${look.eyeY + 1} h3.2 M${20 + look.eyeGap - 1.6},${look.eyeY + 1} h3.2`} stroke={face} strokeWidth="1.4" strokeLinecap="round" />
              </>
            ) : (
              <g className="avatar-eyes">
                <rect x={20 - look.eyeGap - look.eyeW / 2} y={look.eyeY - look.eyeH / 2} width={look.eyeW} height={stuck ? 1.6 : look.eyeH} rx={look.eyeW / 2} fill={face} />
                <rect x={20 + look.eyeGap - look.eyeW / 2} y={look.eyeY - look.eyeH / 2} width={look.eyeW} height={stuck ? 1.6 : look.eyeH} rx={look.eyeW / 2} fill={face} />
              </g>
            )}
            {look.cheeks && !offline && (
              <>
                <circle cx={20 - look.eyeGap - 2.5} cy={look.eyeY + 5} r="1.8" fill="white" opacity="0.28" />
                <circle cx={20 + look.eyeGap + 2.5} cy={look.eyeY + 5} r="1.8" fill="white" opacity="0.28" />
              </>
            )}
            {look.mouth && !offline && (
              <path
                d={stuck ? `M17.5,${look.eyeY + 8} q2.5,-2 5,0` : `M17.5,${look.eyeY + 6.5} q2.5,2.2 5,0`}
                fill="none"
                stroke={face}
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            )}
          </g>
        </g>
      </svg>
      {role === 'pm' && <Crown aria-hidden className="avatar-crown" />}
    </span>
  )
}

export function MemberAvatar({ bot, size, label }: { bot: Bot; size: number; label?: string }) {
  const mood = bot.role === 'pm' && bot.status === 'working' ? 'thinking' : bot.status
  return <BotAvatar role={bot.role} {...bot.avatar} mood={mood} size={size} label={label} />
}

export function PmEntryAvatar({ bot, size, unread }: { bot?: Bot; size: number; unread: boolean }) {
  return (
    <span className="relative inline-flex shrink-0">
      {bot ? <MemberAvatar bot={bot} size={size} /> : <BotAvatar role="pm" seed={7} shape="squircle" size={size} />}
      {unread && (
        <span className="absolute right-0 bottom-0 size-2 rounded-full bg-info ring-2 ring-background">
          <span className="sr-only">有未读消息</span>
        </span>
      )}
    </span>
  )
}

export function InboxAvatar({ size }: { size: number }) {
  return <BotAvatar role="inbox" seed={9} shape="squircle" size={size} />
}

export function TeamAvatar({ team, size = 30 }: { team: Bot[]; size?: number }) {
  const cell = team.length === 1 ? size : (size - 2) / 2
  return (
    <span className="inline-grid shrink-0 grid-cols-2 content-center gap-[2px]" style={{ width: size, height: size }}>
      {team.slice(0, 4).map(bot => <MemberAvatar key={bot.id} bot={bot} size={cell} />)}
    </span>
  )
}
