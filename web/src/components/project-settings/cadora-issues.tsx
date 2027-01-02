import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Ban, Bug, CheckCircle2, ChevronDown, CircleDot, CircleHelp, Copy, ExternalLink, LoaderCircle, MessageSquareWarning, RotateCw, SquarePen, TriangleAlert, Unplug, XCircle, type LucideIcon } from 'lucide-react'
import { Action, Card, ConfirmDialog, EmptyState, PanelSection } from '@/components/patterns'
import { ErrorState, ListSkeleton, Pill, QueryView, TimeAgo } from '@/components/common'
import { MotionFold } from '@/components/common/motion-fold'
import { DevicePollFailure, DevicePrompt, GitHubAppSetupGuide } from '@/components/settings/cadora-issues'
import { writeClipboard } from '@/lib/clipboard'
import { ApiError } from '@/lib/http'
import { useCadoraGitHubAuth, useCadoraIssues, useCadoraIssueSettings, useDeleteCadoraIssue, useRetryCadoraIssue, useSyncCadoraIssues } from '@/lib/queries'
import type { Tone } from '@/lib/status'
import type { CadoraIssue, CadoraIssueAuthState, CadoraIssuesResponse } from '@/lib/types'
import { cn } from '@/lib/utils'

const kindLabels: Partial<Record<string, string>> = { bug: '缺陷', improvement: '优化' }
const cadoraFeedbackRepo = 'adougebabi/cadora'
const cadoraManualIssueUrl = `https://github.com/${cadoraFeedbackRepo}/issues/new`

interface IssueStatus { label: string; tone: Tone; icon: LucideIcon; note?: string }

function issueStatus(issue: CadoraIssue): IssueStatus {
  if (issue.state === 'failed') return { label: '提交失败', tone: 'destructive', icon: XCircle }
  if (issue.state === 'manual') return { label: '待手动提交', tone: 'neutral', icon: SquarePen }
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

/** Whether feedback can be submitted automatically right now. */
function isConnected({ authState, configured }: CadoraIssuesResponse) {
  return authState ? authState === 'connected' : configured
}

/** 问题反馈：本项目由 PM bot 提给 Cadora 的 issue，只读。 */
export function CadoraIssues({ projectId }: { projectId: string }) {
  const issues = useCadoraIssues(projectId)
  const sync = useSyncCadoraIssues(projectId)
  const { mutate: syncNow } = sync
  const data = issues.data
  const connected = !!data && isConnected(data)
  const canSync = connected && !data.isCadora && data.items.length > 0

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
        {({ items, authState, authPollStopped, isCadora }) => (
          <div className="grid min-w-0 gap-(--ui-space-16)">
            {!isCadora && (
              <p className="text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">PM bot 提给 Cadora 的缺陷和优化。目标仓库是公开的，展开可以看到公开的全文。</p>
            )}
            {!isCadora && (!connected || authState === 'connected') && (
              <GitHubConnectNotice projectId={projectId} authState={authState} authPollStopped={authPollStopped} />
            )}
            {sync.isError && (
              <Notice icon={TriangleAlert} title="状态没有刷新成功" role="status">
                下面是上次的状态。原因：{sync.error.message || '未知'}
              </Notice>
            )}
            {items.length > 0
              ? <ul aria-label="已提交的问题反馈" className="grid min-w-0 gap-(--ui-space-32) pt-(--ui-space-8)">{items.map(issue => <IssueRow key={issue.id} projectId={projectId} issue={issue} connected={connected} />)}</ul>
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

function GitHubConnectNotice({ projectId, authState, authPollStopped }: {
  projectId: string
  authState?: CadoraIssueAuthState
  authPollStopped?: boolean
}) {
  const qc = useQueryClient()
  const [initiated, setInitiated] = useState(false)
  const readSettings = initiated || authState === 'pending' || authPollStopped === true
  const settings = useCadoraIssueSettings(readSettings)
  const changeAuth = useCadoraGitHubAuth()
  const auth = settings.data?.auth
  const device = auth?.device

  useEffect(() => {
    if ((auth?.state === 'connected' && readSettings && authState !== 'connected') ||
      (auth?.pollStopped && !authPollStopped)) {
      void qc.invalidateQueries({ queryKey: ['cadoraIssues', projectId] })
    }
  }, [auth?.state, auth?.pollStopped, authState, authPollStopped, projectId, qc, readSettings])

  const connect = () => {
    setInitiated(true)
    changeAuth.reset()
    changeAuth.mutate('connect')
  }

  if (authState === 'connected' || (readSettings && auth?.state === 'connected')) {
    return (
      <p role="status" className="flex min-w-0 items-center gap-(--ui-space-8) font-semibold">
        <CheckCircle2 aria-hidden className="size-(--ui-icon-md) shrink-0" />
        已连接 GitHub
      </p>
    )
  }

  const manualUrl = cadoraManualIssueUrl
  const manualAction = (
    <Action variant="ghost" size="compact" nativeButton={false} render={<a href={manualUrl} target="_blank" rel="noreferrer" />}>
      去 GitHub 手动提交
      <ExternalLink aria-hidden data-icon="inline-end" />
    </Action>
  )
  const connectDeviceAction = (
    <Action variant="secondary" size="compact" nativeButton={false} render={<a href="https://github.com/login/device" target="_blank" rel="noreferrer" />}>
      去连接 GitHub
      <ExternalLink aria-hidden data-icon="inline-end" />
    </Action>
  )

  const unavailable = auth?.available === false
    || (changeAuth.isError && changeAuth.error instanceof ApiError && changeAuth.error.code === 'GITHUB_APP_NOT_CONFIGURED')

  if (unavailable) {
    return (
      <Notice
        icon={CircleHelp}
        title="此版本未配置 GitHub App"
        role="status"
        action={(
          <div role="toolbar" aria-label="GitHub 连接操作" className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
            {connectDeviceAction}
            {manualAction}
          </div>
        )}
      >
        当前部署未配置 GitHub App（缺少 Client ID），无法自动连接，可先手动提交；如需授权，请打开 GitHub 授权页并输入设备码。<GitHubAppSetupGuide />
      </Notice>
    )
  }

  if (auth?.state === 'pending') {
    return (
      <Card width="full" className="gap-(--ui-space-12) p-(--ui-space-16)">
        {device ? (
          <DevicePrompt
            key={device.expiresAt}
            device={device}
            error={auth.error}
            busy={changeAuth.isPending}
            onCancel={() => changeAuth.mutate('cancel')}
          />
        ) : (
          <>
            <p className="flex min-w-0 items-center gap-(--ui-space-8) font-semibold">
              <CircleHelp aria-hidden className="size-(--ui-icon-md) shrink-0" />
              设备码未知
            </p>
            <p className="text-(length:--ui-text-detail) leading-5 text-(--ui-ink-2)">授权服务未返回设备码，请取消后重新连接</p>
            <div className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
              <Action size="responsive" busy={changeAuth.isPending} onClick={() => changeAuth.mutate('cancel')}>取消连接</Action>
              {manualAction}
            </div>
          </>
        )}
        {changeAuth.isError && changeAuth.variables === 'cancel' && (
          <p role="status" className="text-(length:--ui-text-detail) leading-5 text-(--ui-danger-ink)">
            {changeAuth.error instanceof ApiError ? changeAuth.error.message : '取消连接失败，请重试'}
          </p>
        )}
      </Card>
    )
  }

  const connectError = changeAuth.isError && changeAuth.variables === 'connect'
    ? (changeAuth.error instanceof ApiError ? changeAuth.error.message : '发起 GitHub 连接失败，请重试')
    : ''

  if (auth ? auth.pollStopped : authPollStopped) {
    return (
      <Card width="full" className="gap-(--ui-space-12) p-(--ui-space-16)">
        <DevicePollFailure reason={auth?.error} busy={changeAuth.isPending} onRetry={connect} />
        {connectError && <p role="status" className="wrap-anywhere text-(--ui-danger-ink)">{connectError}</p>}
      </Card>
    )
  }

  const failureReason = connectError || (initiated && auth?.error ? auth.error : '')

  if (failureReason) {
    return (
      <Notice
        icon={TriangleAlert}
        title={authState === 'reauth' ? 'GitHub 授权已失效' : 'GitHub 授权未完成'}
        role="status"
        action={(
          <div role="toolbar" aria-label="GitHub 连接操作" className="flex min-w-0 flex-wrap items-center gap-(--ui-space-8)">
            {connectDeviceAction}
            <Action variant="ghost" size="compact" busy={changeAuth.isPending} onClick={connect}>
              {authState === 'reauth' ? '去重新连接' : '重试连接'}
            </Action>
            {manualAction}
          </div>
        )}
      >
        原因：{failureReason}。请在 GitHub 授权页输入设备码完成连接，也可以重试连接或先在 GitHub 上手动提交。<GitHubAppSetupGuide />
      </Notice>
    )
  }

  return (
    <Notice
      icon={Unplug}
      title={authState === 'reauth' ? 'GitHub 授权已失效' : '还没有连接 GitHub'}
      action={(
        <Action variant="secondary" size="compact" busy={changeAuth.isPending} onClick={connect}>
          {authState === 'reauth' ? '去重新连接' : '去连接 GitHub'}
        </Action>
      )}
    >
      {authState === 'reauth' ? '重新连接之前，反馈会先整理好，由你在 GitHub 上手动提交。' : '反馈会先整理好，由你在 GitHub 上手动提交。连接后可以自动提交。'}
    </Notice>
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

function IssueRow({ projectId, issue, connected }: { projectId: string; issue: CadoraIssue; connected: boolean }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const titleId = useId()
  const retry = useRetryCadoraIssue(projectId)
  // A refetch during the retry reads the record as submitting; keep the reason and the buttons in place.
  const [retriedManual, setRetriedManual] = useState(false)
  const manual = issue.state === 'manual' || (retry.isPending && retriedManual)
  const failed = !manual && (issue.state === 'failed' || retry.isPending)
  const submit = () => {
    setRetriedManual(manual)
    retry.mutate(issue.id, {
      onSuccess: ({ result }) => {
        if (result === 'manual') toast('还没有提交：GitHub 没有连接，请手动提交')
        else if (result === 'failed') toast.error(manual ? '自动提交没有成功，内容已保留' : '重试没有成功，内容已保留')
        else if (result === 'pending') toast('正在提交，稍后刷新查看')
        else toast.success('已提交到 GitHub')
      },
    })
  }
  const status = issueStatus(issue)
  const submitted = issue.state === 'submitted'
  return (
    <li aria-labelledby={titleId} data-issue-id={issue.id} className="grid min-w-0 gap-(--ui-space-8)">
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
      {manual && <ManualSubmit projectId={projectId} issue={issue} retry={retry} connected={connected} onSubmit={submit} />}
      {failed && <Failure projectId={projectId} issue={issue} retry={retry} onSubmit={submit} />}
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

interface PendingRecordProps {
  projectId: string
  issue: CadoraIssue
  retry: ReturnType<typeof useRetryCadoraIssue>
  onSubmit: () => void
}

/** A reviewed record nobody has submitted yet. It is a next step for the user, not an error. */
function ManualSubmit({ projectId, issue, retry, connected, onSubmit }: PendingRecordProps & { connected: boolean }) {
  const copyBody = async (text: string) => {
    if (await writeClipboard(text)) toast.success('已复制全文')
    else toast.error('浏览器未允许写入剪贴板，全文没有复制')
  }
  return (
    <div className="grid min-w-0 gap-(--ui-space-12)">
      <div data-issue-manual className="grid min-w-0 gap-(--ui-space-8) rounded-(--ui-radius-inset) bg-(--ui-surface-3) px-(--ui-space-12) py-(--ui-space-10) text-(length:--ui-text-detail) leading-5 wrap-anywhere text-(--ui-ink-2)">
        <p className="text-(--ui-ink-1)">内容已通过检查，还没有提交到 GitHub。打开后确认并提交即可，作者是你自己的 GitHub 账号。</p>
        <p>已经手动提交过的，之后连接 GitHub 再点「自动提交」会先查找，不会重复创建。</p>
        {issue.manualTruncated && (
          <div data-issue-truncated className="flex min-w-0 flex-wrap items-center justify-between gap-(--ui-space-8)">
            <p className="min-w-0 text-(--ui-ink-1)">内容较长，链接里放不下。先复制全文，打开后替换正文再提交。</p>
            {issue.manualBody && <Action variant="secondary" size="compact" onClick={() => void copyBody(issue.manualBody!)}><Copy aria-hidden />复制全文</Action>}
          </div>
        )}
        {retry.isError && <p role="status" className="text-(--ui-danger-ink)">自动提交的请求没有成功：{retry.error.message || '原因未知'}</p>}
      </div>
      <div role="group" aria-label="待手动提交记录操作" className="flex min-w-0 items-center gap-(--ui-space-8)">
        {issue.manualUrl && (
          <Action variant="primary" size="compact" nativeButton={false} disabled={retry.isPending} render={<a href={issue.manualUrl} target="_blank" rel="noreferrer" />}>去 GitHub 手动提交</Action>
        )}
        {connected && <Action variant="secondary" size="compact" busy={retry.isPending} disabled={retry.isPending} onClick={onSubmit}>自动提交</Action>}
        <DeleteRecord projectId={projectId} issue={issue} disabled={retry.isPending} title="删除这条待提交记录" />
      </div>
    </div>
  )
}

function Failure({ projectId, issue, retry, onSubmit }: PendingRecordProps) {
  return (
    <div className="grid min-w-0 gap-(--ui-space-12)">
      <div role="status" className="grid min-w-0 gap-(--ui-space-4) rounded-(--ui-radius-inset) bg-(--ui-danger-soft) px-(--ui-space-12) py-(--ui-space-10) text-(length:--ui-text-detail) leading-5 wrap-anywhere text-(--ui-danger-ink)">
        <p data-issue-error>原因：{issue.error || (issue.errorCode ? `未知（${issue.errorCode}）` : '未知')}</p>
        {retry.isError && <p>重试请求没有成功：{retry.error.message || '原因未知'}</p>}
      </div>
      <div role="group" aria-label="失败记录操作" className="flex min-w-0 items-center gap-(--ui-space-8)">
        <Action variant="secondary" size="compact" busy={retry.isPending} disabled={retry.isPending} onClick={onSubmit}>重试提交</Action>
        {issue.manualUrl && (
          <Action variant="ghost" size="compact" nativeButton={false} disabled={retry.isPending} render={<a href={issue.manualUrl} target="_blank" rel="noreferrer" />}>去 GitHub 手动提交</Action>
        )}
        <DeleteRecord projectId={projectId} issue={issue} disabled={retry.isPending} title="删除这条失败记录" />
      </div>
    </div>
  )
}

function DeleteRecord({ projectId, issue, disabled, title }: { projectId: string; issue: CadoraIssue; disabled: boolean; title: string }) {
  const [confirming, setConfirming] = useState(false)
  const remove = useDeleteCadoraIssue(projectId)
  return (
    <>
      <Action variant="destructive" size="compact" className="ms-auto" disabled={disabled || remove.isPending} onClick={() => { remove.reset(); setConfirming(true) }}>删除</Action>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={title} confirmLabel="删除记录"
        description="只删除这里保存的内容，不会改动 GitHub。删除后不能恢复。"
        error={remove.isError ? remove.error.message || '删除失败' : null} busy={remove.isPending}
        onConfirm={() => remove.mutate(issue.id, { onSuccess: () => { setConfirming(false); toast.success('记录已删除') } })} />
    </>
  )
}
