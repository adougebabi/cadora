import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCleanupSpace } from '@/lib/queries'
import type { Space } from '@/lib/types'
import { formatBytes } from '@/lib/utils'

function bytes(value?: number | null) {
  return value != null && Number.isFinite(value) && value >= 0 ? formatBytes(value) : '未知'
}

export function SpaceResources({ space }: { space: Space }) {
  const { t } = useTranslation()
  const cleanup = useCleanupSpace()
  const [step, setStep] = useState<'idle' | 'confirm' | 'done'>('idle')
  const usage = space.resources
  const online = space.state === 'online'
  const items = online ? usage?.largest : null
  const close = () => setStep('done')
  return (
    <section aria-label="资源占用" className="mx-3 space-y-2 border-t py-3 text-[13px]">
      <dl className="grid grid-cols-2 gap-3 tabular-nums">
        <div>
          <dt className="text-muted-foreground">内存占用</dt>
          <dd className="text-[15px] font-medium">{bytes(online ? usage?.memoryBytes : null)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">磁盘占用</dt>
          <dd className="text-[15px] font-medium">{bytes(online ? usage?.diskBytes : null)}</dd>
        </div>
      </dl>
      {online && usage?.diskBytes != null && (
        <p className="text-muted-foreground tabular-nums">
          {t('spaces.diskUsage', { work: bytes(space.workBytes), repos: bytes(space.repoBytes) })}
          {usage.dependencyBytes != null && <> · 依赖缓存 {bytes(usage.dependencyBytes)}</>}
        </p>
      )}
      <h3 className="font-medium">占用前 5 项</h3>
      {items == null ? <p>未知</p> : items.length === 0 ? <p>暂无目录</p> : (
        <ol className="space-y-1 tabular-nums">
          {items.slice(0, 5).map(({ path, bytes: size }) => (
            <li key={path} className="flex items-center justify-between gap-3">
              <span title={path} className="flex min-w-0 select-text font-mono text-xs">
                <span className="truncate">{path.slice(0, -10)}</span>
                <span className="shrink-0">{path.slice(-10) || '未知'}</span>
              </span>
              <span className="shrink-0">{bytes(size)}</span>
            </li>
          ))}
        </ol>
      )}
      {cleanup.isSuccess && <p role="status" className="tabular-nums">清理完成，本次释放 {bytes(cleanup.data.freedBytes)}</p>}
      {online && !usage && <p className="text-muted-foreground">更新空间节点后可手动清理</p>}
      {online && usage && (step !== 'confirm' ? (
        <Button autoFocus={step === 'done'} size="touch" variant="outline" onClick={() => { cleanup.reset(); setStep('confirm') }}>立即清理</Button>
      ) : (
        <div role="group" aria-labelledby={`cleanup-${space.id}`} aria-describedby={`cleanup-info-${space.id}`}
          className="space-y-2 rounded-xl border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-card p-4"
          onKeyDown={e => { if (e.key === 'Escape' && !cleanup.isPending) close() }}>
          <p id={`cleanup-${space.id}`} className="text-[15px] font-medium [overflow-wrap:anywhere]">清理空间「{space.name}」？</p>
          <p id={`cleanup-info-${space.id}`} className="leading-relaxed text-muted-foreground">
            只清理已结束且符合保留规则的任务资源。运行中和待验收的任务会保留。删除后无法恢复。
          </p>
          {cleanup.isError && <p role="alert" className="text-destructive">{cleanup.error.message}，请检查空间连接后重试</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button autoFocus size="touch" variant="ghost" disabled={cleanup.isPending} onClick={close}>取消</Button>
            <Button size="touch" variant="destructive" className="min-w-28" disabled={cleanup.isPending} aria-busy={cleanup.isPending}
              onClick={() => cleanup.mutate(space.id, { onSuccess: close })}>
              {cleanup.isPending ? <><Loader2 data-icon="inline-start" className="animate-spin" />清理中</> : '确认清理'}
            </Button>
          </div>
        </div>
      ))}
    </section>
  )
}
