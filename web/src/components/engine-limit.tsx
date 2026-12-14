import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useResetQuota } from '@/lib/queries'
import { History, Settings, TriangleAlert } from 'lucide-react'
import type { Space, Task } from '@/lib/types'

const restored = '已取消额度限制'

export function ResetButton({ spaceId, name, cancelId }: { spaceId: string; name: string; cancelId?: number }) {
  const action = useResetQuota()
  const submit = async () => {
    try {
      await action.mutateAsync({ id: spaceId, engine: name, cancelId })
      toast.success(cancelId ? name === 'API 引擎' ? '已撤销解除' : '已记录取消，额度状态不变' : restored)
    } catch (err) {
      toast.error((err instanceof Error ? err.message : '未能提交记录') + '，请刷新后重试')
    }
  }
  return (
    <Button type="button" variant={cancelId ? 'outline' : 'default'} size="touch" disabled={action.isPending} onClick={submit}>
      {action.isPending ? '提交中…' : cancelId ? '取消这次解除' : name === 'API 引擎' ? '临时解除限制' : '解除额度限制'}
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
  const label = engine.localPause ? '本地暂停'
    : engine.limitSource === 'auth' || engine.limitSource === 'api_auth' ? '鉴权失败'
    : '额度受限'
  const recent = engine.resets?.[0]
  return (
    <div role="status" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5">
      <dt className="shrink-0">
        {limited ? <TriangleAlert className="size-4 text-warning" aria-hidden /> : <History className="size-4" aria-hidden />}
        <span className="sr-only">{limited ? '引擎暂停' : '额度限制解除记录'}</span>
      </dt>
      <dd className="min-w-0 flex-1 space-y-2 tabular-nums [overflow-wrap:anywhere]">
        <p className="font-medium">{spaceName && spaceName + ' · '}{name} · {limited ? label : engine.resetActive ? restored : '额度限制记录'}</p>
        {limited && <p>{limitReason || '暂停原因未记录'}</p>}
        {limited && time && <p>{name === 'API 引擎' ? `可在 ${time} 后手动重试` : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`}</p>}
        {limited && !time && name !== 'API 引擎' && <p>等待重新检测</p>}
        {limited && !!engine.probeAt && (
          <p className="text-xs text-muted-foreground">
            每分钟自动探测，可用后自动解除{engine.probeAt > now && `，下次 ${new Date(engine.probeAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`}
            {engine.probeNote && `；上次：${engine.probeNote}`}
          </p>
        )}
        {!!recent && <div className="max-h-32 space-y-1 overflow-y-auto">
          {engine.resets?.map(r => (
            <p key={r.id} className="text-xs text-muted-foreground">
              {r.user} 于 {new Date(r.at).toLocaleString('zh-CN')} 已手动取消额度限制
              {r.expiresAt && <>，有效期至 {new Date(r.expiresAt).toLocaleString('zh-CN')}</>}
              {r.canceledBy && <>，{r.canceledBy} 于 {new Date(r.canceledAt!).toLocaleString('zh-CN')} 取消这次解除</>}
            </p>
          ))}
        </div>}
        {limited && name === 'API 引擎' && <p className="text-xs text-muted-foreground">最多解除 15 分钟，仅跳过本地拦截。服务商仍可能拒绝请求。</p>}
        {limited && !engine.localPause && <div className="flex justify-end"><ResetButton spaceId={spaceId} name={name} /></div>}
        {engine.resetActive && recent && !recent.canceledBy && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="text-xs text-muted-foreground">{recent.expiresAt ? '撤销后立即恢复拦截' : '仅记录取消操作，额度状态不变'}</span>
            <ResetButton spaceId={spaceId} name={name} cancelId={recent.id} />
          </div>
        )}
      </dd>
    </div>
  )
}

export function QuotaActions({ task }: { task: Pick<Task, 'quotaTarget'> }) {
  const target = task.quotaTarget
  if (!target) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <ResetButton {...target} />
      {target.name === 'API 引擎' && <Button variant="ghost" size="touch" render={<Link to="/settings" search={{ section: 'engines' }} />}>
        <Settings aria-hidden />去设置
      </Button>}
    </div>
  )
}
