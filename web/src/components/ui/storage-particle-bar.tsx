import { cn } from '@/lib/utils'

export interface StorageParticleSegment {
  id: string
  label: string
  bytes: number
  colorVar: string
  clearable?: boolean
}

const PARTICLE_COUNT = 48

function allocateParticles(segments: readonly StorageParticleSegment[], totalBytes: number): Array<StorageParticleSegment | null> {
  if (totalBytes <= 0 || segments.length === 0) {
    return Array.from({ length: PARTICLE_COUNT }, () => null)
  }

  const counts = segments.map((seg) => {
    if (seg.bytes <= 0) return 0
    return Math.max(1, Math.round((seg.bytes / totalBytes) * PARTICLE_COUNT))
  })

  let sum = counts.reduce((acc, n) => acc + n, 0)
  // Trim or pad from the largest segment so the total always equals PARTICLE_COUNT.
  while (sum !== PARTICLE_COUNT) {
    let targetIndex = 0
    for (let i = 1; i < counts.length; i++) {
      if (sum > PARTICLE_COUNT ? counts[i] > counts[targetIndex] : segments[i].bytes > segments[targetIndex].bytes) {
        targetIndex = i
      }
    }
    if (sum > PARTICLE_COUNT && counts[targetIndex] > 0) {
      counts[targetIndex] -= 1
      sum -= 1
    } else if (sum < PARTICLE_COUNT) {
      counts[targetIndex] += 1
      sum += 1
    } else {
      break
    }
  }

  const cells: Array<StorageParticleSegment | null> = []
  segments.forEach((seg, idx) => {
    for (let i = 0; i < counts[idx]; i++) {
      cells.push(seg)
    }
  })
  while (cells.length < PARTICLE_COUNT) cells.push(null)
  return cells.slice(0, PARTICLE_COUNT)
}

export function StorageParticleBar({
  segments,
  totalBytes,
  usedPercent,
  clearing = false,
  className,
  'aria-label': ariaLabel,
  'aria-valuetext': ariaValueText,
}: {
  segments: readonly StorageParticleSegment[]
  totalBytes: number
  usedPercent: number
  clearing?: boolean
  className?: string
  'aria-label': string
  'aria-valuetext': string
}) {
  const particles = allocateParticles(segments, totalBytes)

  return (
    <div
      role="meter"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(usedPercent)}
      aria-valuetext={ariaValueText}
      className={cn(
        'rounded-(--ui-radius-control) border border-[var(--ui-border-soft)] bg-[var(--ui-surface-2)] p-2',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="grid gap-1"
        style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}
      >
        {particles.map((seg, index) => {
          const fading = clearing && Boolean(seg?.clearable)
          return (
            <span
              key={index}
              className={cn(
                'block aspect-square w-full rounded-full transition-opacity duration-300 motion-reduce:transition-none',
                fading ? 'opacity-25' : 'opacity-100',
              )}
              style={{
                backgroundColor: seg ? `var(${seg.colorVar})` : 'var(--ui-surface-4)',
                transitionDelay: fading ? `${(index % 12) * 18}ms` : '0ms',
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
