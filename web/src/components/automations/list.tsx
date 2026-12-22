import type { ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CircleHelp, Pause } from 'lucide-react'
import { toast } from 'sonner'
import { ErrorState, ListSkeleton, QueryView } from '@/components/common'
import { EmptyState } from '@/components/patterns'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/backend'
import type { AutomationItem, AutomationListResponse } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingFullDateTime } from '@/lib/wait-reason'

const labels = ['触发周期', '上次运行时间', '下次运行时间'] as const
const unknown = '未知'
const cell = 'min-w-0 break-words'
const tableCell = 'px-(--ui-space-16) py-(--ui-space-12)'
const automationsKey = (projectId: string) => ['automations', projectId]

function RunTime({ at }: { at?: number | null }) {
  if (at == null || !Number.isFinite(at)) return unknown
  const date = new Date(at)
  if (Number.isNaN(date.valueOf())) return unknown
  return <time dateTime={date.toISOString()} title={`${formatBeijingFullDateTime(at)}（北京时间）`} className="tabular-nums">
    {formatBeijingDateTime(at)}
  </time>
}

function AutomationRow({ item, projectId, desktop }: { item: AutomationItem; projectId: string; desktop: boolean }) {
  const queryClient = useQueryClient()
  const name = item.name?.trim() || unknown
  const update = useMutation({
    mutationFn: (enabled: boolean) => api.setAutomationEnabled(projectId, item.id, enabled),
    onSuccess: async saved => {
      const queryKey = automationsKey(projectId)
      // A list request started before the PATCH may still contain the old row.
      await queryClient.cancelQueries({ queryKey, exact: true })
      queryClient.setQueryData<AutomationListResponse>(queryKey, previous =>
        previous && { items: previous.items.map(row => row.id === saved.id ? saved : row) })
    },
    onError: () => toast.error(`启停设置保存失败，请重试（${name}）`),
  })
  const enabled = update.isPending ? update.variables : item.enabled
  const status = enabled === true ? '启用' : enabled === false ? '停用' : unknown
  const Icon = enabled === true ? Check : enabled === false ? Pause : CircleHelp
  const nextRunText = item.enabled !== false ? item.nextRunText?.trim() : undefined
  const fields: ReactNode[] = [
    item.scheduleText?.trim() || unknown,
    <RunTime key="last" at={item.lastRunAt} />,
    enabled === false ? '停用' : item.nextRunAt == null && nextRunText ? nextRunText : <RunTime key="next" at={item.nextRunAt} />,
  ]
  const state = <div className="flex min-h-(--ui-control-h-touch) flex-wrap items-center gap-x-(--ui-space-16) gap-y-(--ui-space-4)">
    <span className="inline-flex items-center gap-(--ui-space-4) whitespace-nowrap text-(--ui-ink-2)">
      <Icon aria-hidden className="size-(--ui-space-16) shrink-0" />{status}
    </span>
    {item.toggleable === true && enabled != null && <Switch aria-label={`${name}启停`} checked={enabled}
      disabled={update.isPending} onCheckedChange={value => update.mutate(value)}
      className="after:top-1/2 after:bottom-auto after:h-(--ui-control-h-touch) after:-translate-y-1/2 data-[slot=switch]:border-(--ui-border-control) data-[checked]:border-(--ui-border-primary)" />}
    {item.toggleable === false && <span className="text-(length:--ui-text-3) text-(--ui-ink-2)">不可停用</span>}
  </div>

  if (desktop) return <tr className="bg-card">
    <th scope="row" className={`${tableCell} ${cell} rounded-s-(--ui-radius-card) text-start font-medium`}>{name}</th>
    {fields.map((field, i) => <td key={labels[i]} className={`${tableCell} ${cell} text-(--ui-ink-2)`}>{field}</td>)}
    <td className={`${tableCell} rounded-e-(--ui-radius-card)`}>{state}</td>
  </tr>

  return <li className="rounded-(--ui-radius-card) border border-(--ui-border-card) bg-card p-(--ui-space-card)">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-(--ui-space-16)">
      <h2 className={`${cell} text-(length:--ui-text-2) font-medium`}>{name}</h2>
      {state}
    </div>
    <dl className="mt-(--ui-space-12) grid grid-cols-[auto_minmax(0,1fr)] gap-x-(--ui-space-16) gap-y-(--ui-space-8)">
      {fields.map((field, i) => <div key={labels[i]} className="contents">
        <dt className="text-(--ui-ink-2)">{labels[i]}</dt>
        <dd className={cell}>{field}</dd>
      </div>)}
    </dl>
  </li>
}

export function AutomationList({ projectId, desktop }: { projectId: string; desktop: boolean }) {
  const query = useQuery({
    queryKey: automationsKey(projectId),
    queryFn: ({ signal }) => api.automations(projectId, signal),
    select: data => data.items,
  })
  return <div data-scroll-header-content className="relative mx-auto min-w-0 max-w-(--ui-card-w-wide) px-(--ui-space-16) py-(--ui-space-20) lg:px-(--ui-space-24)">
    <QueryView query={query}
      loading={<ListSkeleton rows={3} avatar={false} />}
      empty={<EmptyState scope="section" reason="new" title="项目还没有登记自动化" />}
      error={retry => <ErrorState title="无法读取自动化" detail="请检查网络连接后重试" onRetry={retry} />}
    >
      {items => <>
        {desktop ? <table aria-label="项目自动化" className="w-full table-fixed border-separate border-spacing-y-(--ui-space-8) text-start">
          <thead className="text-(--ui-ink-2)">
            <tr>
              {['名称', ...labels, '启用状态'].map(label => <th key={label} scope="col" className={`${tableCell} text-start font-medium`}>{label}</th>)}
            </tr>
          </thead>
          <tbody>{items.map(item => <AutomationRow key={item.id} item={item} projectId={projectId} desktop />)}</tbody>
        </table> : <ul aria-label="项目自动化" className="flex flex-col gap-(--ui-space-12)">
          {items.map(item => <AutomationRow key={item.id} item={item} projectId={projectId} desktop={false} />)}
        </ul>}
        {items.some(item => !item.name?.trim() || !item.scheduleText?.trim() || item.enabled == null ||
          item.lastRunAt == null || (item.enabled !== false && item.nextRunAt == null && !item.nextRunText?.trim())) &&
          <p className="mt-(--ui-space-12) text-(length:--ui-text-3) text-(--ui-ink-2)">「未知」表示数据源未返回该信息</p>}
      </>}
    </QueryView>
  </div>
}
