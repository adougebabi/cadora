import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { Space } from '@/lib/types'

export function EngineLimit({ engine }: { engine: Space['engines'][number] }) {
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
  return (
    <div role="status" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5">
      <dt className="shrink-0">
        <TriangleAlert className="size-4 text-warning" aria-hidden />
        <span className="sr-only">引擎暂停</span>
      </dt>
      <dd className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
        {name} · {limitReason || '暂停原因未记录'}，
        {!time ? '等待重新检测' : limitReset ? `预计 ${time} 重置后重试` : `${time} 后重试`}
      </dd>
    </div>
  )
}
