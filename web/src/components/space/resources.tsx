import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Action, ActionRow, Badge, EmptyState, Inset, ListRow, Text } from '@/components/patterns'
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
    <section aria-label="资源占用" className="space-y-2">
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
      {items == null ? <ListRow meta={<Badge tone="neutral">未知</Badge>} /> : items.length === 0 ? (
        <EmptyState scope="rail" reason="new" title="暂无目录" />
      ) : (
        <ol className="space-y-1 tabular-nums">
          {items.slice(0, 5).map(({ path, bytes: size }) => (
            <ListRow
              as="li"
              key={path}
              label={<span title={path} className="flex min-w-0 select-text font-mono">
                <span className="truncate">{path.slice(0, -10)}</span>
                <span className="shrink-0">{path.slice(-10) || '未知'}</span>
              </span>}
              actions={<Text kind="meta" numeric>{bytes(size)}</Text>}
            />
          ))}
        </ol>
      )}
      {cleanup.isSuccess && <ListRow role="status" meta={<Badge tone="success">清理完成，本次释放 {bytes(cleanup.data.freedBytes)}</Badge>} />}
      {online && !usage && <p className="text-muted-foreground">更新空间节点后可手动清理</p>}
      {online && usage && (step !== 'confirm' ? (
        <Action autoFocus={step === 'done'} variant="destructive" onClick={() => { cleanup.reset(); setStep('confirm') }}>立即清理</Action>
      ) : (
        <Inset role="group" aria-labelledby={`cleanup-${space.id}`} aria-describedby={`cleanup-info-${space.id}`}
          className="space-y-2"
          onKeyDown={e => { if (e.key === 'Escape' && !cleanup.isPending) close() }}>
          <Text kind="body" render={<p />} id={`cleanup-${space.id}`}>清理空间「{space.name}」？</Text>
          <Text kind="meta" render={<p />} id={`cleanup-info-${space.id}`}>
            只清理已结束且符合保留规则的任务资源。运行中和待验收的任务会保留。删除后无法恢复。
          </Text>
          {cleanup.isError && <p role="alert" className="text-destructive">{cleanup.error.message}，请检查空间连接后重试</p>}
          <ActionRow
            align="start"
            others={[{ autoFocus: true, variant: 'ghost', disabled: cleanup.isPending, onClick: close, children: '取消' }]}
            danger={{
              busy: cleanup.isPending,
              onClick: () => cleanup.mutate(space.id, { onSuccess: close }),
              children: '确认清理',
            }}
          />
        </Inset>
      ))}
    </section>
  )
}
