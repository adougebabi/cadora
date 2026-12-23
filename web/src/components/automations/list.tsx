import { useState, type ReactNode } from 'react'
import { Check, CircleAlert, CircleHelp, Pause } from 'lucide-react'
import { toast } from 'sonner'
import { AutomationForm } from '@/components/automation/automation-form'
import { ErrorState, ListSkeleton, QueryView } from '@/components/common'
import { Action, ConfirmDialog, EmptyState } from '@/components/patterns'
import { Switch } from '@/components/ui/switch'
import { ApiError } from '@/lib/http'
import { useAutomations, useDeleteAutomation, useUpdateAutomation } from '@/lib/queries'
import type { AutomationItem } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingFullDateTime } from '@/lib/wait-reason'

const labels = ['触发周期', '上次运行时间', '下次运行时间'] as const
const unknown = '未知'
const cell = 'min-w-0 break-words'
const tableCell = 'px-(--ui-space-16) py-(--ui-space-12)'
const rowAction = 'shrink-0 whitespace-nowrap leading-(--ui-control-h-compact)'

function canEdit(item: AutomationItem) {
  return item.editable === true && item.kind !== 'retro_weekly' && item.kind !== 'system' && !item.id.startsWith('sys:')
}

function canDelete(item: AutomationItem) {
  return item.deletable === true && item.source !== 'builtin' && item.kind !== 'retro_weekly' &&
    item.kind !== 'system' && !item.id.startsWith('sys:')
}

function RunTime({ at }: { at?: number | null }) {
  if (at == null || !Number.isFinite(at)) return unknown
  const date = new Date(at)
  if (Number.isNaN(date.valueOf())) return unknown
  return <time dateTime={date.toISOString()} title={`${formatBeijingFullDateTime(at)}（北京时间）`} className="tabular-nums">
    {formatBeijingDateTime(at)}
  </time>
}

function DeleteAutomation({ item, projectId, disabled }: { item: AutomationItem; projectId: string; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const remove = useDeleteAutomation(projectId, item.id)
  return <ConfirmDialog
    open={open}
    onOpenChange={next => {
      if (next) remove.reset()
      setOpen(next)
    }}
    trigger={<Action variant="destructive" size="compact" disabled={disabled} className={rowAction}>删除</Action>}
    title="删除自动化"
    description={`删除「${item.name?.trim() || unknown}」后，它将停止运行，运行记录也会删除。`}
    error={remove.isError ? remove.error instanceof ApiError && remove.error.status === 400
      ? remove.error.message : '删除自动化时出错了，请重试' : undefined}
    confirmLabel="删除自动化"
    busy={remove.isPending}
    onConfirm={() => remove.mutate(undefined, { onSuccess: () => setOpen(false) })}
  />
}

function AutomationRow({ item, projectId, desktop, showActions }: {
  item: AutomationItem; projectId: string; desktop: boolean; showActions?: boolean
}) {
  const name = item.name?.trim() || unknown
  const update = useUpdateAutomation(projectId, item.id)
  const enabled = item.enabled
  const status = enabled === true ? '启用' : enabled === false ? '停用' : unknown
  const Icon = enabled === true ? Check : enabled === false ? Pause : CircleHelp
  const nextRunText = item.nextRunText?.trim()
  const fields: ReactNode[] = [
    item.scheduleText?.trim() || unknown,
    <div key="last">
      <RunTime at={item.lastRunAt} />
      {item.lastStatus === 'failed' && <div className="flex items-start gap-(--ui-space-4) text-(--ui-danger-ink)">
        <CircleAlert aria-hidden className="size-(--ui-space-16) shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">上次失败：{item.lastError?.trim() ? item.lastError : unknown}</span>
      </div>}
    </div>,
    enabled === false ? '停用' : item.nextRunAt == null && nextRunText ? nextRunText : <RunTime key="next" at={item.nextRunAt} />,
  ]
  const state = <div className="flex min-h-(--ui-control-h-touch) flex-wrap items-center gap-x-(--ui-space-16) gap-y-(--ui-space-4)">
    <span className="inline-flex items-center gap-(--ui-space-4) whitespace-nowrap text-(--ui-ink-2)">
      <Icon aria-hidden className="size-(--ui-space-16) shrink-0" />{status}
    </span>
    {item.toggleable === true && enabled != null && <Switch aria-label={`${name}启停`} checked={enabled}
      disabled={update.isPending} onCheckedChange={value => update.mutate({ enabled: value }, {
        onError: () => toast.error(`启停设置保存失败，请重试（${name}）`),
      })}
      className="after:top-1/2 after:bottom-auto after:h-(--ui-control-h-touch) after:-translate-y-1/2 data-[slot=switch]:border-(--ui-border-control) data-[checked]:border-(--ui-border-primary)" />}
    {item.toggleable === false && <span className="text-(length:--ui-text-3) text-(--ui-ink-2)">不可停用</span>}
  </div>
  const nameText = <>
    {name}
    {item.source === 'pm' && <span className="block text-(length:--ui-text-3) text-(--ui-ink-2)">PM 创建</span>}
  </>
  const actions = (canEdit(item) || canDelete(item)) && <div className="flex min-w-max flex-nowrap items-center gap-(--ui-space-4)">
    {canDelete(item) && <DeleteAutomation item={item} projectId={projectId} disabled={update.isPending} />}
    {canEdit(item) && <AutomationForm item={item} projectId={projectId}
      trigger={<Action size="compact" variant="secondary" disabled={update.isPending} className={`ms-auto ${rowAction}`}>编辑</Action>} />}
  </div>

  if (desktop) return <tr className="bg-card">
    <th scope="row" className={`${tableCell} ${cell} rounded-s-(--ui-radius-card) text-start font-medium`}>{nameText}</th>
    {fields.map((field, i) => <td key={labels[i]} className={`${tableCell} ${cell} text-(--ui-ink-2)`}>{field}</td>)}
    <td className={`${tableCell} ${showActions ? '' : 'rounded-e-(--ui-radius-card)'}`}>{state}</td>
    {showActions && <td className={`${tableCell} rounded-e-(--ui-radius-card)`}>{actions}</td>}
  </tr>

  return <li className="rounded-(--ui-radius-card) border border-(--ui-border-card) bg-card p-(--ui-space-card)">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-(--ui-space-16)">
      <h2 className={`${cell} text-(length:--ui-text-2) font-medium`}>{nameText}</h2>
      {state}
    </div>
    <dl className="mt-(--ui-space-12) grid grid-cols-[auto_minmax(0,1fr)] gap-x-(--ui-space-16) gap-y-(--ui-space-8)">
      {fields.map((field, i) => <div key={labels[i]} className="contents">
        <dt className="text-(--ui-ink-2)">{labels[i]}</dt>
        <dd className={cell}>{field}</dd>
      </div>)}
    </dl>
    {actions && <div className="mt-(--ui-space-12)">{actions}</div>}
  </li>
}

export function AutomationList({ projectId, desktop }: { projectId: string; desktop: boolean }) {
  const query = useAutomations(projectId)
  const showActions = query.data?.some(item => canEdit(item) || canDelete(item))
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
              {showActions && <th scope="col" className={`${tableCell} w-[calc(var(--ui-control-h-compact)*4+var(--ui-space-16))] text-end font-medium`}>操作</th>}
            </tr>
          </thead>
          <tbody>{items.map(item => <AutomationRow key={item.id} item={item} projectId={projectId} desktop showActions={showActions} />)}</tbody>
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
