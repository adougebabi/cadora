import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Ban, Bug, CheckCircle2, ChevronDown, CircleDot, CircleHelp, Copy, ExternalLink, KeyRound, LoaderCircle, MessageSquareWarning, RotateCw, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react'
import { Action, ConfirmDialog, EmptyState, PanelSection } from '@/components/patterns'
import { ErrorState, ListSkeleton, Pill, QueryView, TimeAgo } from '@/components/common'
import { MotionFold } from '@/components/common/motion-fold'
import { useCadoraIssues, useDeleteCadoraIssue, useRetryCadoraIssue, useSyncCadoraIssues } from '@/lib/queries'
import type { Tone } from '@/lib/status'
import type { CadoraIssue } from '@/lib/types'
import { cn } from '@/lib/utils'

const kindLabels: Partial<Record<string, string>> = { bug: '缺陷', improvement: '优化' }

interface IssueStatus { label: string; tone: Tone; icon: LucideIcon; note?: string }

function issueStatus(issue: CadoraIssue): IssueStatus {
  if (issue.state === 'failed') return { label: '提交失败', tone: 'destructive', icon: XCircle }
  if (issue.state === 'submitting') return { label: '提交中', tone: 'neutral', icon: LoaderCircle }
  if (issue.issueState === 'open') return { label: '处理中', tone: 'neutral', icon: CircleDot }
  const unknown = { label: '未知', tone: 'neutral', icon: CircleHelp } as const
  if (issue.issueState === 'closed') {
    if (issue.stateReason === 'completed') return { label: '已完成', tone: 'success', icon: CheckCircle2 }
    if (issue.stateReason === 'not_planned') return { label: '不计划处理', tone: 'neutral', icon: Ban }
    if (issue.stateReason === 'duplicate') return { label: '重复', tone: 'neutral', icon: Copy }
    return { ...unknown, note: 'issue 已关闭，但没有取到关闭原因' }
  }
  return { ...unknown, note: issue.syncError ? undefined : '还没有从 GitHub 取到状态' }
}

/** 问题反馈：本项目由 PM bot 提给 Cadora 的 issue，只读。 */
export function CadoraIssues({ projectId }: { projectId: string }) {
  const issues = useCadoraIssues(projectId)
  const sync = useSyncCadoraIssues(projectId)
  const { mutate: syncNow } = sync
  const data = issues.data
  const canSync = !!data && data.configured && !data.isCadora && data.items.length > 0

  const synced = useRef(false)
  useEffect(() => {
    if (!canSync || synced.current) return
    synced.current = true
    syncNow()
  }, [canSync, syncNow])

  const refresh = () => syncNow(undefined, {
    onSuccess: next => { if (!next.items.some(issue => issue.syncError)) toast.success('状态已刷新') },
  })

  return (
    <PanelSection title="问题反馈" aria-busy={sync.isPending || undefined}
      end={canSync && (
        <Action variant="secondary" size="compact" busy={sync.isPending} onClick={refresh}>
          <RotateCw aria-hidden />刷新状态
        </Action>
      )}>
      <QueryView
        query={issues}
        loading={<ListSkeleton rows={3} avatar={false} />}
        error={retry => <ErrorState onRetry={retry} title="暂时读不到问题反馈" detail={issues.error?.message} />}
        empty={null}
      >
        {({ items, configured, isCadora }) => (
          <div className="grid min-w-0 gap-(--ui-space-16)">
            {!isCadora && (
              <p className="text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">PM bot 提给 Cadora 的缺陷和优化。目标仓库是公开的，展开可以看到公开的全文。</p>
            )}
            {!isCadora && !configured && (
              <Notice icon={KeyRound} title="还没有配置 GitHub 令牌"
                action={<Action variant="secondary" size="compact" nativeButton={false} render={<Link to="/settings" search={{}} />}>去设置令牌</Action>}>
                新的反馈会先存成失败记录，填好令牌后重试即可。
              </Notice>
            )}
            {sync.isError && (
              <Notice icon={TriangleAlert} title="状态没有刷新成功" role="status">
                下面是上次的状态。原因：{sync.error.message || '未知'}
              </Notice>
            )}
            {items.length > 0
              ? <ul aria-label="已提交的问题反馈">{items.map(issue => <IssueRow key={issue.id} projectId={projectId} issue={issue} />)}</ul>
              : <Empty projectId={projectId} isCadora={isCadora} />}
          </div>
        )}
      </QueryView>
    </PanelSection>
  )
}

function Empty({ projectId, isCadora }: { projectId: string; isCadora: boolean }) {
  return (
    <EmptyState scope="section" reason="new" icon={isCadora ? <Bug /> : <MessageSquareWarning />}
      title={isCadora ? '这里就是 Cadora 项目' : '还没有提交过问题反馈'}
      detail={isCadora
        ? '发现缺陷或想要优化，直接让 PM 建任务，不需要提 issue。'
        : '反馈由 PM bot 提交，不用填表。在 PM 私聊里描述遇到的问题，再说「这个提给 cadora」，它会整理好并提交。'}
      actionContent={<Action variant="secondary" nativeButton={false} render={<Link to="/p/$pid/pm" params={{ pid: projectId }} />}>打开 PM 私聊</Action>}
    />
  )
}

function Notice({ icon: Icon, title, children, action, role }: {
  icon: LucideIcon
  title: string
  children: ReactNode
  action?: ReactNode
  role?: 'status'
}) {
  return (
    <div role={role} className="flex min-w-0 flex-wrap items-center gap-(--ui-space-12) rounded-(--ui-radius-bubble) bg-(--ui-pill-warning-bg) px-(--ui-space-16) py-(--ui-space-14)">
      <div className="grid min-w-0 flex-1 basis-(--ui-card-w-compact) gap-(--ui-space-4)">
        <p className="flex items-center gap-(--ui-space-8) text-(length:--ui-text-2) leading-6 font-bold text-(--ui-warning-ink)"><Icon aria-hidden className="size-(--ui-icon-md) shrink-0" />{title}</p>
        <p className="text-(length:--ui-text-detail) leading-5 wrap-anywhere text-(--ui-ink-2)">{children}</p>
      </div>
      {action}
    </div>
  )
}

function IssueRow({ projectId, issue }: { projectId: string; issue: CadoraIssue }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const titleId = useId()
  const retry = useRetryCadoraIssue(projectId)
  // A refetch during the retry reads the record as submitting; keep the reason and the buttons in place.
  const failed = issue.state === 'failed' || retry.isPending
  const status = issueStatus(issue)
  const submitted = issue.state === 'submitted'
  return (
    <li aria-labelledby={titleId} data-issue-id={issue.id} className="grid min-w-0 gap-(--ui-space-8) border-b border-(--iris-row-seam) py-(--ui-space-16) first:pt-0">
      <div className="flex min-w-0 items-start justify-between gap-(--ui-space-12)">
        <h3 id={titleId} className="min-w-0 text-(length:--ui-text-chat) leading-6 font-medium wrap-anywhere text-(--ui-ink-1)">{issue.title}</h3>
        <span data-issue-status className="shrink-0"><Pill tone={status.tone} icon={status.icon}>{status.label}</Pill></span>
      </div>
      <p className="flex min-w-0 flex-wrap gap-x-(--ui-space-12) gap-y-(--ui-space-4) text-(length:--ui-text-detail) leading-5 text-(--iris-muted) tabular-nums">
        <span>{kindLabels[issue.kind] ?? '类型未知'}</span>
        <span>出现 {issue.reportCount ?? '未知'} 次</span>
        {submitted
          ? <span data-issue-synced>最后同步：{issue.syncedAt ? <TimeAgo at={issue.syncedAt} className="text-(length:--ui-text-detail) text-(--iris-muted)" /> : '未知'}</span>
          : <span>尚未提交到 GitHub</span>}
      </p>
      {submitted && status.note && <p className="text-(length:--ui-text-detail) leading-5 text-(--ui-ink-2)">{status.note}</p>}
      {submitted && issue.syncError && (
        <p data-issue-sync-error className="flex min-w-0 items-start gap-(--ui-space-6) text-(length:--ui-text-detail) leading-5 text-(--ui-warning-ink)">
          <TriangleAlert aria-hidden className="mt-0.5 size-(--ui-icon-sm) shrink-0" />
          <span className="min-w-0 wrap-anywhere">最近一次同步失败，显示的是上次的状态。原因：{issue.syncError}</span>
        </p>
      )}
      {failed && <Failure projectId={projectId} issue={issue} retry={retry} />}
      <div className="flex min-w-0 items-center justify-between gap-(--ui-space-12)">
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}
          className="-my-(--ui-space-4) inline-flex min-h-(--ui-control-h-touch) items-center gap-(--ui-space-4) rounded-(--ui-radius-control) text-(length:--ui-text-detail) font-medium text-(--ui-ink-2) hover:text-(--ui-ink-1) focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
          {submitted ? '公开的全文' : '待提交的全文'}
          <ChevronDown aria-hidden className={cn('size-(--ui-icon-sm) transition-transform duration-(--ui-motion-enter)', open && 'rotate-180')} />
        </button>
        {submitted && (issue.issueUrl
          ? <a href={issue.issueUrl} target="_blank" rel="noreferrer" aria-label={`在 GitHub 打开 ${issue.issueNumber ? `#${issue.issueNumber}` : 'issue'}（新窗口）`}
              className="-my-(--ui-space-4) inline-flex min-h-(--ui-control-h-touch) min-w-(--ui-control-h-touch) items-center justify-end gap-(--ui-space-4) rounded-(--ui-radius-control) text-(length:--ui-text-detail) font-medium text-(--ui-primary-ink) tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
              {issue.issueNumber ? `#${issue.issueNumber}` : '编号未知'}<ExternalLink aria-hidden className="size-(--ui-icon-sm)" />
            </a>
          : <span className="text-(length:--ui-text-detail) text-(--iris-muted)">链接未知</span>)}
      </div>
      <MotionFold open={open} id={bodyId} gap="var(--ui-space-8)">
        <div className="grid min-w-0 gap-(--ui-space-12) rounded-(--ui-radius-inset) bg-(--ui-surface-3) p-(--ui-space-16) text-(length:--ui-text-detail) leading-5 text-(--ui-ink-1)">
          <p data-issue-body className="whitespace-pre-wrap wrap-anywhere">{issue.body || '全文未知'}</p>
          <p className="wrap-anywhere text-(--ui-ink-2)">反馈编号：{issue.id}</p>
        </div>
      </MotionFold>
    </li>
  )
}

function Failure({ projectId, issue, retry }: { projectId: string; issue: CadoraIssue; retry: ReturnType<typeof useRetryCadoraIssue> }) {
  const [confirming, setConfirming] = useState(false)
  const remove = useDeleteCadoraIssue(projectId)
  const submit = () => retry.mutate(issue.id, {
    onSuccess: ({ result }) => {
      if (result === 'failed') toast.error('重试没有成功，内容已保留')
      else if (result === 'pending') toast('正在提交，稍后刷新查看')
      else toast.success('已提交到 GitHub')
    },
  })
  return (
    <div className="grid min-w-0 gap-(--ui-space-12)">
      <div role="status" className="grid min-w-0 gap-(--ui-space-4) rounded-(--ui-radius-inset) bg-(--ui-danger-soft) px-(--ui-space-12) py-(--ui-space-10) text-(length:--ui-text-detail) leading-5 wrap-anywhere text-(--ui-danger-ink)">
        <p data-issue-error>原因：{issue.error || (issue.errorCode ? `未知（${issue.errorCode}）` : '未知')}</p>
        {retry.isError && <p>重试请求没有成功：{retry.error.message || '原因未知'}</p>}
      </div>
      <div role="group" aria-label="失败记录操作" className="flex min-w-0 items-center gap-(--ui-space-8)">
        <Action variant="secondary" size="compact" busy={retry.isPending} disabled={retry.isPending || remove.isPending} onClick={submit}>重试提交</Action>
        {issue.manualUrl && (
          <Action variant="ghost" size="compact" nativeButton={false} disabled={retry.isPending} render={<a href={issue.manualUrl} target="_blank" rel="noreferrer" />}>去 GitHub 手动提交</Action>
        )}
        <Action variant="destructive" size="compact" className="ms-auto" disabled={retry.isPending || remove.isPending} onClick={() => { remove.reset(); setConfirming(true) }}>删除</Action>
      </div>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="删除这条失败记录" confirmLabel="删除记录"
        description="只删除这里保存的内容，不会改动 GitHub。删除后不能恢复。"
        error={remove.isError ? remove.error.message || '删除失败' : null} busy={remove.isPending}
        onConfirm={() => remove.mutate(issue.id, { onSuccess: () => { setConfirming(false); toast.success('记录已删除') } })} />
    </div>
  )
}
