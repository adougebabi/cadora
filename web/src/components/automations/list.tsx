import { useState, type ReactNode } from 'react'
import { CalendarClock, CircleAlert, History, Lock, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { AutomationForm } from '@/components/automation/automation-form'
import { ErrorState, ListSkeleton, QueryView } from '@/components/common'
import { Action, ConfirmDialog, ContentPanel, DirectoryRow, EmptyState, PanelSection } from '@/components/patterns'
import { Switch } from '@/components/ui/switch'
import { ApiError } from '@/lib/http'
import { useAutomations, useDeleteAutomation, useUpdateAutomation } from '@/lib/queries'
import type { AutomationItem } from '@/lib/types'
import { formatBeijingDateTime, formatBeijingFullDateTime } from '@/lib/wait-reason'

const unknown = '未知'
const cell = 'min-w-0 break-words'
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
    trigger={<Action variant="ghost" disabled={disabled} className={`${rowAction} min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-2) font-medium text-(--ui-danger-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline`}>删除</Action>}
    title={`删除${item.name?.trim() || unknown}？`}
    description="自动化和相关运行记录都会删除，后续不再按时发送。"
    cancelLabel="保留任务"
    error={remove.isError ? remove.error instanceof ApiError && remove.error.status === 400
      ? remove.error.message : '删除自动化时出错了，请重试' : undefined}
    confirmLabel="删除任务"
    busy={remove.isPending}
    onConfirm={() => remove.mutate(undefined, { onSuccess: () => { setOpen(false); toast.success('自动化和运行记录已删除') } })}
  />
}

function isSystem(item: AutomationItem) {
  return item.kind === 'system' || item.source === 'system' || item.id.startsWith('sys:')
}

const textAction = 'min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-2) font-medium text-(--ui-primary-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline'

/** 定时任务卡：名称 + 开关，周期，说明，下次运行 + 编辑。 */
function ScheduleCard({ item, projectId }: { item: AutomationItem; projectId: string }) {
  const name = item.name?.trim() || unknown
  const update = useUpdateAutomation(projectId, item.id)
  const enabled = item.enabled
  const nextRunText = item.nextRunText?.trim()
  const next = enabled === false ? '已停用' : item.nextRunAt == null && nextRunText ? nextRunText : <RunTime at={item.nextRunAt} />
  return (
    <li data-automation={item.id} data-schedule-row="" className="grid gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-16)">
      <div data-schedule-head="" className="flex min-w-0 items-start justify-between gap-(--ui-space-12)">
        <h3 data-schedule-name="" className={`${cell} text-(length:--ui-text-card) font-bold text-(--ui-ink-1)`}>
          {name}
          {item.source === 'pm' && <span className="ms-(--ui-space-8) text-(length:--ui-text-3) font-normal text-(--ui-ink-3)">PM 创建</span>}
        </h3>
        {item.toggleable === true && enabled != null ? (
          <Switch aria-label={`${name}启停`} checked={enabled}
            disabled={update.isPending} onCheckedChange={value => update.mutate({ enabled: value }, {
              onError: () => toast.error(`启停设置保存失败，请重试（${name}）`),
            })}
            className="shrink-0 after:top-1/2 after:bottom-auto after:h-(--ui-control-h-touch) after:-translate-y-1/2 data-[slot=switch]:border-(--ui-border-control) data-[checked]:border-(--ui-border-primary)" />
        ) : (
          <span className="shrink-0 text-(length:--ui-text-detail) font-medium text-(--ui-ink-2)">{enabled === true ? '启用' : enabled === false ? '停用' : `状态${unknown}`}</span>
        )}
      </div>
      <p data-schedule-when="" className="text-(length:--ui-text-2) text-(--ui-ink-2)"><CalendarClock aria-hidden className="frame-only size-(--ui-space-14)" />{item.scheduleText?.trim() || `周期${unknown}`}</p>
      {item.prompt?.trim() && <p data-schedule-prompt="" className="line-clamp-2 text-(length:--ui-text-detail) text-(--ui-ink-3)">{item.prompt}</p>}
      {item.lastStatus === 'failed' && <p data-schedule-failed="" className="flex items-start gap-(--ui-space-4) text-(length:--ui-text-detail) text-(--ui-danger-ink)">
        <CircleAlert aria-hidden className="size-(--ui-space-16) shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">上次失败：{item.lastError?.trim() ? item.lastError : unknown}</span>
      </p>}
      <div data-schedule-foot="" className="flex flex-wrap items-center justify-between gap-x-(--ui-space-12)">
        <p data-schedule-next="" className="text-(length:--ui-text-detail) text-(--ui-ink-3)">下次运行<span className="ms-(--ui-space-8)">{next}</span></p>
        <div data-schedule-actions="" className="flex items-center gap-(--ui-space-16)">
          {canDelete(item) && <DeleteAutomation item={item} projectId={projectId} disabled={update.isPending} />}
          {canEdit(item) && <AutomationForm item={item} projectId={projectId}
            trigger={<Action variant="ghost" disabled={update.isPending} className={textAction}>编辑</Action>} />}
        </div>
      </div>
    </li>
  )
}

const runStatus = { failed: ['失败', 'text-(--ui-warning-ink)'], done: ['完成', 'text-(--ui-ink-2)'], ok: ['完成', 'text-(--ui-ink-2)'], skipped: ['已跳过', 'text-(--ui-ink-3)'] } as const

export function AutomationList({ projectId, newAutomation }: { projectId: string; newAutomation?: ReactNode }) {
  const query = useAutomations(projectId)
  return <div data-scroll-header-content data-automations="" className="relative min-w-0 px-(--ui-space-16) py-(--ui-space-20) lg:px-(--ui-space-24)">
    <ContentPanel aria-label="项目自动化">
      <QueryView query={query}
        loading={<ListSkeleton rows={3} avatar={false} />}
        empty={<EmptyState scope="section" reason="new" title="项目还没有登记自动化" action={undefined} />}
        error={retry => <ErrorState title="无法读取自动化" detail="请检查网络连接后重试" onRetry={retry} />}
      >
        {items => {
          const scheduled = items.filter(item => !isSystem(item))
          const system = items.filter(isSystem)
          const runs = items.filter(item => item.lastRunAt != null).sort((a, b) => (b.lastRunAt ?? 0) - (a.lastRunAt ?? 0)).slice(0, 5)
          return <>
            <PanelSection title="定时任务" end={newAutomation ?? <span className="text-(length:--ui-text-3) text-(--ui-ink-3)">{scheduled.filter(item => item.enabled).length} 个已启用</span>}>
              {scheduled.length ? <ul data-schedule-list="" className="grid gap-(--ui-space-12)">
                {scheduled.map(item => <ScheduleCard key={item.id} item={item} projectId={projectId} />)}
              </ul> : <p className="text-(length:--ui-text-2) text-(--ui-ink-3)">还没有定时任务，可让 PM 按周期汇报或复盘。</p>}
            </PanelSection>
            {system.length > 0 && <PanelSection title="系统任务">
              <ul data-system-list="">
                {system.map(item => <li key={item.id} data-automation={item.id}>
                  <DirectoryRow static icon={<Lock />} title={item.name?.trim() || unknown} detail={item.scheduleText?.trim() || `周期${unknown}`}
                    end={item.toggleable === false ? '不可停用' : item.enabled === false ? '停用' : '启用'} />
                </li>)}
              </ul>
            </PanelSection>}
            {runs.length > 0 && <PanelSection title="最近运行">
              <ul data-run-list="">
                {runs.map(item => {
                  const [label, tone] = runStatus[item.lastStatus ?? 'done'] ?? runStatus.done
                  const failed = item.lastStatus === 'failed'
                  return <li key={item.id}>
                    <DirectoryRow static icon={failed ? <TriangleAlert /> : <History />} title={item.name?.trim() || unknown}
                      detail={<><RunTime at={item.lastRunAt} />{failed && <> · {item.lastError?.trim() || '原因未返回'}</>}</>}
                      end={<span className={tone}>{label}</span>} />
                  </li>
                })}
              </ul>
            </PanelSection>}
            {items.some(item => !item.name?.trim() || !item.scheduleText?.trim() || item.enabled == null ||
              (item.enabled !== false && item.nextRunAt == null && !item.nextRunText?.trim())) &&
              <p className="text-(length:--ui-text-3) text-(--ui-ink-3)">「未知」表示数据源未返回该信息</p>}
          </>
        }}
      </QueryView>
    </ContentPanel>
  </div>
}
