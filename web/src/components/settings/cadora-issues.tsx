import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, CircleHelp, Clock, ExternalLink, Unplug } from 'lucide-react'
import { TimeAgo } from '@/components/common'
import { Action, Card, ConfirmDialog, PanelSection } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { writeClipboard } from '@/lib/clipboard'
import { ApiError } from '@/lib/http'
import { useCadoraGitHubAuth, useCadoraIssueSettings, useTestCadoraIssueSettings } from '@/lib/queries'
import type { CadoraIssueDevicePrompt } from '@/lib/types'

const manualSubmission = '反馈会先整理好，由你在 GitHub 上手动提交'
const linkClass = 'inline-flex min-h-(--ui-control-h-touch) items-center rounded-(--ui-radius-control) text-(--ui-primary-ink) underline underline-offset-4 focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-(--ui-focus)'
const actionsClass = 'flex min-w-0 flex-wrap items-center gap-(--ui-space-8)'
const stateClass = 'flex min-w-0 items-center gap-(--ui-space-8) font-semibold'
const iconClass = 'size-(--ui-icon-md) shrink-0'

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback
}

function FeedbackMessage({ message, error = false }: { message: string; error?: boolean }) {
  return (
    <p role="status" className="flex items-start gap-(--ui-space-8) whitespace-pre-wrap [overflow-wrap:anywhere]">
      {error && <CircleAlert aria-hidden className={iconClass} />}
      <span className="min-w-0">{message}</span>
    </p>
  )
}

export function GitHubAppSetupGuide() {
  return (
    <span>
      可在{' '}
      <a className={linkClass} href="https://github.com/settings/developers" target="_blank" rel="noreferrer">
        GitHub Developer Settings（GitHub Apps）
      </a>
      {' '}获取公开 Client ID，并在 GitHub App 设置中启用 Device Flow。使用 Docker Compose 部署时，在部署目录的 <code className="font-mono">.env</code> 文件中配置环境变量 <code className="font-mono">CADORA_GITHUB_APP_CLIENT_ID</code>，然后前往{' '}
      <Link className={linkClass} to="/settings">通用设置 → Cadora 问题反馈</Link>
      {' '}完成连接。
    </span>
  )
}

export function DevicePrompt({ device, error, busy, onCancel }: {
  device: CadoraIssueDevicePrompt
  /** Why the latest polls failed; the server keeps retrying. */
  error?: string | null
  busy: boolean
  onCancel: () => void
}) {
  const [now, setNow] = useState(Date.now)
  const [copyMessage, setCopyMessage] = useState('')
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const seconds = Math.max(0, Math.ceil((device.expiresAt - now) / 1000))
  const remaining = device.expiresAt > 0
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    : '未知（GitHub 未返回到期时间）'

  const copy = async () => {
    const copied = await writeClipboard(device.userCode)
    setCopyMessage(copied ? '设备码已复制' : '复制失败，请手动选中并复制设备码')
  }

  return (
    <>
      <p className={stateClass}><Clock aria-hidden className={iconClass} />等待 GitHub 授权</p>
      {error && <FeedbackMessage error message={`连续多次没有查到授权结果：${error}。系统仍在自动重试，无需重新连接`} />}
      <p>在 GitHub 授权页输入下方的设备码</p>
      <div className={actionsClass}>
        <code className="text-(length:--ui-text-display) font-semibold tabular-nums">{device.userCode}</code>
        <Action size="responsive" onClick={copy}>复制设备码</Action>
      </div>
      <p role="timer" className="tabular-nums">剩余时间 {remaining}</p>
      {copyMessage && <FeedbackMessage message={copyMessage} />}
      <div className={actionsClass} role="toolbar" aria-label="GitHub 授权操作">
        <Action
          variant="primary"
          size="responsive"
          nativeButton={false}
          render={<a href={device.verificationUri} target="_blank" rel="noreferrer" />}
        >
          打开 GitHub 授权页
          <ExternalLink aria-hidden data-icon="inline-end" />
        </Action>
        <Action variant="ghost" size="responsive" busy={busy} onClick={onCancel}>取消连接</Action>
      </div>
    </>
  )
}

export function DevicePollFailure({ reason, busy, onRetry }: {
  reason?: string | null
  busy: boolean
  onRetry: () => void
}) {
  return (
    <>
      <p className={stateClass}><CircleAlert aria-hidden className={iconClass} />GitHub 授权未完成，已停止自动重试</p>
      <FeedbackMessage message={reason || '具体原因未知，请重新授权'} />
      <div className={actionsClass}>
        <Action variant="primary" size="responsive" busy={busy} onClick={onRetry}>重新授权</Action>
      </div>
    </>
  )
}

export function CadoraIssuesSettings() {
  const settings = useCadoraIssueSettings()
  const changeAuth = useCadoraGitHubAuth()
  const test = useTestCadoraIssueSettings()
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const auth = settings.data?.auth
  const device = auth?.device

  const connect = () => changeAuth.mutate('connect')
  const disconnect = () => changeAuth.mutate('disconnect', {
    onSuccess: () => {
      test.reset()
      setDisconnectOpen(false)
    },
  })
  const testMessage = test.isError
    ? errorMessage(test.error, '测试连接失败，请重试')
    : test.data?.ok || !test.data?.code ? test.data?.summary : `${test.data.code}：${test.data.summary}`

  return (
    <PanelSection title="Cadora 问题反馈">
      <Card width="full" className="gap-(--ui-space-12) p-(--ui-space-16)">
        <div>
          <h3 className="text-(length:--ui-text-card) font-semibold text-(--ui-ink-1)">提交到 GitHub</h3>
          {settings.data && (
            <a className={linkClass} href={settings.data.repoUrl} target="_blank" rel="noreferrer">{settings.data.repo}</a>
          )}
        </div>
        {settings.isPending ? (
          <Skeleton className="h-(--ui-control-h-touch) w-full" />
        ) : !auth?.state || auth.available == null ? (
          <>
            <p className={stateClass}><CircleHelp aria-hidden className={iconClass} />GitHub 连接状态未知</p>
            <p>{settings.isError ? errorMessage(settings.error, '未能读取反馈设置，请重试') : '设置接口未返回授权状态'}</p>
            {settings.isError && (
              <div className={actionsClass}>
                <Action size="responsive" busy={settings.isFetching} onClick={() => void settings.refetch()}>重试读取设置</Action>
              </div>
            )}
          </>
        ) : auth.available === false ? (
          <>
            <p className={stateClass}><CircleHelp aria-hidden className={iconClass} />此版本未配置 GitHub App</p>
            <p>{manualSubmission}</p>
            <p><GitHubAppSetupGuide /></p>
          </>
        ) : auth.state === 'pending' ? (
          device ? <DevicePrompt key={device.expiresAt} device={device} error={auth.error} busy={changeAuth.isPending} onCancel={() => changeAuth.mutate('cancel')} />
            : (
              <>
                <p className={stateClass}><CircleHelp aria-hidden className={iconClass} />设备码未知</p>
                <p>设置接口未返回设备码，请取消后重新连接</p>
                <div className={actionsClass}>
                  <Action size="responsive" busy={changeAuth.isPending} onClick={() => changeAuth.mutate('cancel')}>取消连接</Action>
                </div>
              </>
            )
        ) : auth.state === 'poll_failed' ? (
          <DevicePollFailure reason={auth.error} busy={changeAuth.isPending} onRetry={connect} />
        ) : auth.state === 'connected' ? (
          <>
            <p className={stateClass}><CircleCheck aria-hidden className={iconClass} />已连接 GitHub</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-(--ui-space-12) gap-y-(--ui-space-4)">
              <dt>连接账号</dt>
              <dd className="[overflow-wrap:anywhere]">{auth.login || '未知（GitHub 未返回账号名称）'}</dd>
              <dt>连接时间</dt>
              <dd>{auth.connectedAt ? <TimeAgo at={auth.connectedAt} /> : '未知（设置接口未返回连接时间）'}</dd>
            </dl>
            <div className={actionsClass} role="toolbar" aria-label="GitHub 连接操作">
              <Action size="responsive" busy={test.isPending} disabled={changeAuth.isPending} onClick={() => test.mutate()}>测试连接</Action>
              <ConfirmDialog
                open={disconnectOpen}
                onOpenChange={open => {
                  changeAuth.reset()
                  setDisconnectOpen(open)
                }}
                trigger={<Action variant="destructive" size="responsive" disabled={test.isPending}>断开连接</Action>}
                title="断开 GitHub 连接"
                description="断开后，反馈立即改为手动提交，本机保存的授权会删除。"
                confirmLabel="断开连接"
                busy={changeAuth.isPending}
                onConfirm={disconnect}
              >
                <a className={linkClass} href="https://github.com/settings/apps/authorizations" target="_blank" rel="noreferrer">在 GitHub 上撤销授权</a>
                {changeAuth.isError && <FeedbackMessage error message={errorMessage(changeAuth.error, '断开连接失败，请重试')} />}
              </ConfirmDialog>
            </div>
            {testMessage && <FeedbackMessage message={testMessage} error={test.isError || !test.data?.ok} />}
          </>
        ) : (
          <>
            {auth.state === 'reauth' ? (
              <>
                <p className={stateClass}><CircleAlert aria-hidden className={iconClass} />授权已失效</p>
                <FeedbackMessage message={auth.error || '具体原因未知，请重新连接 GitHub'} />
                <p>{manualSubmission}</p>
              </>
            ) : (
              <>
                <p className={stateClass}><Unplug aria-hidden className={iconClass} />未连接 GitHub</p>
                {auth.error && <FeedbackMessage error message={auth.error} />}
                <ul className="list-disc space-y-(--ui-space-4) ps-(--ui-space-20)">
                  <li>只申请目标仓库的 Issues 权限</li>
                  <li>Issue 作者是连接的 GitHub 账号</li>
                  <li>本机所有项目共用这一个账号</li>
                </ul>
                <p>无需连接也能使用问题反馈。{manualSubmission}</p>
              </>
            )}
            <div className={actionsClass}>
              <Action variant="primary" size="responsive" busy={changeAuth.isPending} onClick={connect}>
                {auth.state === 'reauth' ? '重新连接 GitHub' : '连接 GitHub 账号'}
              </Action>
            </div>
          </>
        )}
        {settings.isError && auth && <FeedbackMessage error message={errorMessage(settings.error, '未能读取最新的反馈设置')} />}
        {changeAuth.isError && changeAuth.variables !== 'disconnect' && (
          <FeedbackMessage error message={errorMessage(changeAuth.error, changeAuth.variables === 'cancel' ? '取消连接失败，请重试' : '发起 GitHub 连接失败，请重试')} />
        )}
      </Card>
    </PanelSection>
  )
}
