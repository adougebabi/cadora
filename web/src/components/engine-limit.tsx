import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useResetQuota, useSpaces } from '@/lib/queries'
import { ChevronDown, History, Settings, TriangleAlert } from 'lucide-react'
import { isApiEngineName, type Space, type Task } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingFullDateTime, formatBeijingTime, replaceUtcWithBeijing } from '@/lib/wait-reason'

type Engine = Space['engines'][number]

export function ResetButton({ spaceId, name, localPause, instanceId }: { instanceId?: string; spaceId: string; name: string; localPause?: boolean }) {
  const action = useResetQuota()
  const submit = async () => {
    try {
      await action.mutateAsync({ id: spaceId, engine: instanceId ?? name })
      toast.success(localPause ? '已解除本地暂停，任务会重新排队' : '已取消额度限制')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '未能解除限制')
    }
  }
  return (
    <Button type="button" size="touch" disabled={action.isPending} onClick={submit}>
      {action.isPending ? '提交中…' : localPause ? '解除本地暂停' : '解除额度限制'}
    </Button>
  )
}

export function EngineLimit({ engine, spaceId, spaceName, instanceName, compact }: { compact?: boolean; instanceName?: string; spaceId: string; spaceName?: string; engine: Engine }) {
  const { name, limitReason, limitReset, until = 0 } = engine
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (until <= now) return
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, until - Date.now())))
    return () => window.clearTimeout(timeout)
  }, [until, now])

  const time = until > now ? formatBeijingDateTime(until) : ''
  const limited = engine.state === 'limited'
  const label = engine.localPause ? '本地暂停'
    : engine.limitSource === 'auth' || engine.limitSource === 'api_auth' ? '鉴权失败'
    : '额度受限'
  if (!limited) return null
  return (
    <div role="status" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5">
      <dt className="shrink-0"><TriangleAlert className="mt-0.5 size-4 text-warning" aria-hidden /><span className="sr-only">引擎状态</span></dt>
      <dd className="min-w-0 flex-1 space-y-2 tabular-nums [overflow-wrap:anywhere]">
        {!compact && <p className="font-medium">{spaceName && spaceName + ' · '}{instanceName ?? name} · {label}</p>}
        <p>{replaceUtcWithBeijing(limitReason || '暂停原因未记录')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{time ? isApiEngineName(name) ? `可在 ${time} 后手动重试` : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`
            : '下次重试时间未知，等待重新检测'}</p>
          <div className="ml-auto"><ResetButton spaceId={spaceId} name={name} instanceId={engine.instanceId} localPause={engine.localPause} /></div>
        </div>
        {!!engine.probeAt && (
          <p className="text-xs text-muted-foreground">
            每分钟自动探测，可用后自动解除{engine.probeAt > now && `，下次 ${formatBeijingTime(engine.probeAt)}`}
            {engine.probeNote && `；上次：${replaceUtcWithBeijing(engine.probeNote)}`}
          </p>
        )}
      </dd>
    </div>
  )
}

export function EngineLog({ space }: { space: Space }) {
  const entries = space.engines.flatMap(engine =>
    (engine.resets ?? []).map(record => ({ engine, record }))
  ).sort((a, b) => b.record.at - a.record.at)
  if (!entries.length) return null
  return (
    <div>
      <dt className="sr-only">历史记录</dt>
      <dd>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted-foreground hover:text-foreground">
            <History className="size-4" aria-hidden />引擎日志（{entries.length}）
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="divide-y text-xs tabular-nums [overflow-wrap:anywhere]">
            {entries.map(({ engine, record: r }) => (
              <li key={engine.name + r.id} className="space-y-1 py-2">
                <p>{engine.name} · {r.user} 于 {formatBeijingFullDateTime(r.at)} 解除{r.localPause ? '本地暂停' : '额度限制'}</p>
                {r.canceledBy && <p>{r.canceledBy} 于 {formatBeijingFullDateTime(r.canceledAt!)} 撤销了该记录</p>}
              </li>
            ))}
          </ul>
        </details>
      </dd>
    </div>
  )
}

export function EngineImpact({ engine, count, spaceName }: { engine: Engine; count?: number; spaceName?: string }) {
  if (engine.state !== 'limited' || !count) return null
  return <p className="text-[13px] text-warning [overflow-wrap:anywhere]">{spaceName && spaceName + ' · '}{engine.name} {engine.localPause ? '本地暂停' : '受限'}，{count} 个任务无法派工</p>
}

export function TaskResetButton({ target }: { target: NonNullable<Task['quotaTarget']> }) {
  const spaces = useSpaces()
  const engine = spaces.data?.find(space => space.id === target.spaceId)?.engines.find(e => e.name === target.name)
  if (engine && engine.state !== 'limited') return null
  return <ResetButton {...target} localPause={engine?.localPause ?? target.localPause} />
}

export function QuotaActions({ task }: { task: Pick<Task, 'quotaTarget'> }) {
  const target = task.quotaTarget
  if (!target) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <TaskResetButton target={target} />
      {isApiEngineName(target.name) && <Button variant="ghost" size="touch" render={<Link to="/settings" search={{ section: 'engines' }} />}>
        <Settings aria-hidden />去设置
      </Button>}
    </div>
  )
}
