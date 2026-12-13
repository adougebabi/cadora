import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useResetQuota, useSetTaskEngineMode } from '@/lib/queries'
import { ApiError } from '@/lib/http'
import { History, Settings, TriangleAlert, Zap } from 'lucide-react'
import type { Space, Task } from '@/lib/types'

const restored = '已取消额度限制'

export function ResetButton({ spaceId, name, cancelId }: { spaceId: string; name: string; cancelId?: number }) {
  const action = useResetQuota()
  const submit = async () => {
    try {
      await action.mutateAsync({ id: spaceId, engine: name, cancelId })
      toast.success(cancelId ? '已记录取消，额度状态不变' : restored)
    } catch (err) {
      toast.error((err instanceof Error ? err.message : '未能提交记录') + '，请刷新后重试')
    }
  }
  return (
    <Button type="button" variant={cancelId ? 'outline' : 'default'} size="touch" disabled={action.isPending} onClick={submit}>
      {action.isPending ? '提交中…' : cancelId ? '取消这次解除' : '解除额度限制'}
    </Button>
  )
}

export function EngineLimit({ engine, spaceId, spaceName }: { spaceId: string; spaceName?: string; engine: Space['engines'][number] }) {
  const { name, limitReason, limitReset, until = 0 } = engine
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (until <= now) return
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, until - Date.now())))
    return () => window.clearTimeout(timeout)
  }, [until, now])

  const time = until > now
    ? new Date(until).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : ''
  const limited = engine.state === 'limited'
  const recent = engine.resets?.[0]
  return (
    <div role="status" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5">
      <dt className="shrink-0">
        {limited ? <TriangleAlert className="size-4 text-warning" aria-hidden /> : <History className="size-4" aria-hidden />}
        <span className="sr-only">{limited ? '引擎暂停' : '额度限制解除记录'}</span>
      </dt>
      <dd className="min-w-0 flex-1 space-y-2 tabular-nums [overflow-wrap:anywhere]">
        <p>{spaceName && spaceName + ' · '}{name} · {limited
          ? <>{limitReason || '暂停原因未记录'}，{!time ? '等待重新检测' : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`}</>
          : engine.resetActive && engine.state === 'ok' ? restored : '额度限制解除记录'}</p>
        {!!recent && <div className="max-h-32 space-y-1 overflow-y-auto">
          {engine.resets?.map(r => (
            <p key={r.id} className="text-xs text-muted-foreground">
              {r.user} 于 {new Date(r.at).toLocaleString('zh-CN')} 已手动取消额度限制
              {r.canceledBy && <>，{r.canceledBy} 于 {new Date(r.canceledAt!).toLocaleString('zh-CN')} 取消这次解除</>}
            </p>
          ))}
        </div>}
        {limited && !engine.localPause && <div className="flex justify-end"><ResetButton spaceId={spaceId} name={name} /></div>}
        {engine.resetActive && recent && !recent.canceledBy && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="text-xs text-muted-foreground">仅记录取消操作，额度状态不变</span>
            <ResetButton spaceId={spaceId} name={name} cancelId={recent.id} />
          </div>
        )}
      </dd>
    </div>
  )
}

/**
 * What the person can do where a task waits on an engine limit (rule limit-explain-and-override): lift the
 * limit, switch this task to the engine's model API (subscription CLI out of quota), or — when the API itself
 * refused (invalid key, no balance) — go back to the CLI or fix the key in Settings.
 */
export function QuotaActions({ task }: { task: Pick<Task, 'id' | 'quotaTarget' | 'engineMode'> }) {
  const target = task.quotaTarget
  const mode = useSetTaskEngineMode()
  const navigate = useNavigate()
  if (!target) return null
  const apiLimited = target.name.endsWith(' API')
  const switchTo = async (to: 'api' | 'cli') => {
    try {
      await mode.mutateAsync({ taskId: task.id, mode: to })
      toast.success(to === 'api' ? `${task.id} 改用 API 继续，已重新排队` : `${task.id} 已改回订阅 CLI`)
    } catch (err) {
      const missing = err instanceof ApiError && err.code === 'API_KEY_MISSING'
      toast.error(err instanceof Error ? err.message : '没能切换', missing ? { action: { label: '去设置', onClick: () => { void navigate({ to: '/settings' }) } } } : undefined)
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <ResetButton {...target} />
      {!apiLimited && task.engineMode !== 'api' && (
        <Button type="button" variant="outline" size="touch" disabled={mode.isPending} aria-busy={mode.isPending} onClick={() => switchTo('api')}>
          <Zap aria-hidden />{mode.isPending ? '切换中…' : '改用 API 继续'}
        </Button>
      )}
      {apiLimited && task.engineMode === 'api' && (
        <Button type="button" variant="outline" size="touch" disabled={mode.isPending} onClick={() => switchTo('cli')}>
          {mode.isPending ? '切换中…' : '改回订阅 CLI'}
        </Button>
      )}
      {apiLimited && (
        <Button type="button" variant="ghost" size="touch" render={<Link to="/settings" />}>
          <Settings aria-hidden />去设置 API key
        </Button>
      )}
    </div>
  )
}
