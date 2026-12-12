import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useResetQuota } from '@/lib/queries'
import { History, TriangleAlert } from 'lucide-react'
import type { Space } from '@/lib/types'

const restored = '已使用重置卡，额度恢复，可用到下次用完'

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
        <span className="sr-only">{limited ? '引擎暂停' : '重置记录'}</span>
      </dt>
      <dd className="min-w-0 flex-1 space-y-2 tabular-nums [overflow-wrap:anywhere]">
        <p>{spaceName && spaceName + ' · '}{name} · {limited
          ? <>{limitReason || '暂停原因未记录'}，{!time ? '等待重新检测' : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`}</>
          : engine.resetActive && engine.state === 'ok' ? restored : '重置记录'}</p>
        {!!recent && <div className="max-h-32 space-y-1 overflow-y-auto">
          {engine.resets?.map(r => (
            <p key={r.id} className="text-xs text-muted-foreground">
              {r.user} 于 {new Date(r.at).toLocaleString('zh-CN')} 使用重置卡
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
