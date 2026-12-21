import { useEffect, useRef, useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { Action, Badge, ListRow } from '@/components/patterns'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { StorageParticleBar, type StorageParticleSegment } from '@/components/ui/storage-particle-bar'
import { useCleanupSpace } from '@/lib/queries'
import type { Space } from '@/lib/types'
import { formatBytes, hasByteCount } from '@/lib/utils'

// Same minimum as the space node's environment check.
const minDiskFreeBytes = 5 * 1024 ** 3

export function SpaceResources({ space }: { space: Space }) {
  const [clearingPulse, setClearingPulse] = useState(false)
  const online = space.state === 'online'
  const usage = online ? space.resources : undefined
  const internal = usage?.diskBytes
  const free = online ? space.diskFreeBytes : undefined
  const low = hasByteCount(free) && free < minDiskFreeBytes
  const disk = hasByteCount(internal) && hasByteCount(free) ? { internal, free } : null
  const share = disk && disk.internal + disk.free > 0 ? 100 * disk.internal / (disk.internal + disk.free) : 0
  const workBytes = hasByteCount(internal) ? space.workBytes : undefined
  const repoBytes = hasByteCount(internal) ? space.repoBytes : undefined
  const depBytes = usage?.dependencyBytes
  const categorizedBytes = (workBytes ?? 0) + (repoBytes ?? 0) + (depBytes ?? 0)
  const otherInternal = hasByteCount(internal) ? Math.max(0, internal - categorizedBytes) : 0

  const categories = [
    { name: '工作目录', size: workBytes, colorVar: '--ui-primary', clearable: true },
    { name: 'Git 缓存', size: repoBytes, colorVar: '--ui-running', clearable: true },
    { name: '依赖缓存', size: depBytes, colorVar: '--ui-warning', clearable: true },
  ]

  const segments: StorageParticleSegment[] = disk
    ? [
        { id: 'work', label: '工作目录', bytes: workBytes ?? 0, colorVar: '--ui-primary', clearable: true },
        { id: 'repo', label: 'Git 缓存', bytes: repoBytes ?? 0, colorVar: '--ui-running', clearable: true },
        { id: 'deps', label: '依赖缓存', bytes: depBytes ?? 0, colorVar: '--ui-warning', clearable: true },
        { id: 'other', label: '其他占用', bytes: otherInternal, colorVar: '--ui-text-muted', clearable: false },
        { id: 'free', label: '磁盘剩余', bytes: disk.free, colorVar: '--ui-surface-4', clearable: false },
      ]
    : []

  useEffect(() => {
    if (!clearingPulse) return
    const timer = window.setTimeout(() => setClearingPulse(false), 900)
    return () => window.clearTimeout(timer)
  }, [clearingPulse])
  const largest = usage?.largest?.flatMap(({ path, bytes }) =>
    path && hasByteCount(bytes) ? [{ path, bytes }] : [],
  ).sort((a, b) => b.bytes - a.bytes).slice(0, 3)

  return (
    <section aria-labelledby={`space-disk-${space.id}`} className="min-w-0 space-y-3">
      <h3 id={`space-disk-${space.id}`} className="font-medium text-foreground">磁盘与工作目录用量</h3>
      <dl className="space-y-1 tabular-nums">
        <dt className="text-muted-foreground">内存占用</dt>
        <dd className="text-[15px] font-medium">{hasByteCount(usage?.memoryBytes) ? formatBytes(usage.memoryBytes) : '未知'}</dd>
      </dl>
      {!usage && !hasByteCount(free) ? (
        <p className="text-muted-foreground">
          {space.state === 'online' ? '此节点尚未上报磁盘用量' : '空间离线，恢复连接后可查看磁盘用量'}
        </p>
      ) : (
        <>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
                <div className="flex items-baseline gap-1">
                  <dt>内部占用</dt>
                  <dd className="font-medium text-foreground">{hasByteCount(internal) ? formatBytes(internal) : '尚未上报'}</dd>
                </div>
                <div className="flex items-baseline gap-1">
                  <dt>磁盘剩余</dt>
                  <dd className="font-medium text-foreground">{hasByteCount(free) ? formatBytes(free) : '尚未上报'}</dd>
                </div>
              </dl>
              {hasByteCount(free) && (
                <Badge tone={low ? 'warning' : 'success'} icon={low ? <TriangleAlert /> : <Check />}>
                  {low ? '空间偏低' : '充足'}
                </Badge>
              )}
            </div>
            {disk && (
              <StorageParticleBar
                segments={segments}
                totalBytes={disk.internal + disk.free}
                usedPercent={share}
                clearing={clearingPulse}
                aria-label="内部占用与磁盘剩余"
                aria-valuetext={`内部占用 ${formatBytes(disk.internal)}，磁盘剩余 ${formatBytes(disk.free)}`}
              />
            )}
          </div>
          <div className="space-y-3 rounded-(--ui-radius-control) bg-[var(--ui-surface-3)] p-3">
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
              {categories.map(({ name, size, colorVar }) => (
                <div key={name} className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `var(${colorVar})` }} />
                  <dt>{name}</dt>
                  <dd className="font-medium text-foreground">{hasByteCount(size) ? formatBytes(size) : '尚未上报'}</dd>
                </div>
              ))}
            </dl>
            <div className="space-y-1">
              <h4 className="text-xs font-medium text-foreground">占用最大的 3 个目录</h4>
              {largest?.length ? (
                <ol className="space-y-1 text-xs tabular-nums">
                  {largest.map(({ path, bytes }) => (
                    <li key={path} className="flex items-baseline justify-between gap-2">
                      <code className="min-w-0 select-text [overflow-wrap:anywhere]">{path}</code>
                      <span className="shrink-0 text-foreground">{formatBytes(bytes)}</span>
                    </li>
                  ))}
                </ol>
              ) : <p className="text-xs text-muted-foreground">{largest ? '暂无目录占用' : '此节点尚未上报目录占用'}</p>}
            </div>
          </div>
          {usage && <SpaceCleanup space={space} onCleaned={() => setClearingPulse(true)} />}
        </>
      )}
      {online && !usage && <p className="text-muted-foreground">更新空间节点后可手动清理</p>}
    </section>
  )
}

function SpaceCleanup({ space, onCleaned }: { space: Space; onCleaned?: () => void }) {
  const cleanup = useCleanupSpace()
  const [open, setOpen] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="text-xs text-muted-foreground">工作区清理</span>
      <Dialog open={open} onOpenChange={next => {
        if (cleanup.isPending) return
        if (next) cleanup.reset()
        setOpen(next)
      }}>
        <DialogTrigger render={<Action variant="destructive" size="responsive" />}>立即清理</DialogTrigger>
        <DialogContent showCloseButton={false} initialFocus={cancel}>
          <DialogTitle>清理空间「{space.name}」？</DialogTitle>
          <DialogDescription>
            只清理已结束且符合保留规则的任务资源。运行中和待验收的任务会保留。删除后无法恢复。
          </DialogDescription>
          {cleanup.isError && <p role="alert" className="text-destructive">{cleanup.error.message}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Action ref={cancel} variant="secondary" size="responsive" onClick={() => setOpen(false)} disabled={cleanup.isPending}>保留工作区</Action>
            <Action
              variant="destructive"
              busy={cleanup.isPending}
              onClick={() => cleanup.mutate(space.id, { onSuccess: () => { setOpen(false); onCleaned?.() } })}
              className="ms-auto"
            >
              确认清理
            </Action>
          </div>
        </DialogContent>
      </Dialog>
      {cleanup.isSuccess && (
        <div className="w-full" role="status">
          <ListRow meta={<Badge tone="success">
            {hasByteCount(cleanup.data.freedBytes) ? `清理完成，本次释放 ${formatBytes(cleanup.data.freedBytes)}` : '清理完成，节点未回报释放量'}
          </Badge>} />
        </div>
      )}
    </div>
  )
}
