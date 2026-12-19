import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Action, Text } from '@/components/patterns'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { FileText, GitBranch, GitCommitHorizontal, ChevronRight, ShieldCheck, CornerDownRight, Hourglass, TriangleAlert, CircleCheck } from 'lucide-react'
import { Pill } from '@/components/common'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useUi } from '@/store/ui'
import { useTaskAction, useRunLog } from '@/lib/queries'
import type { Bot, CommitSummary, ResultCardMessage } from '@/lib/types'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, TaskCardHead, TaskRef, useGroupChatLayout } from './card'

type ReplyProps = { m: ResultCardMessage; onTaskClick?: (id: string) => void }
const footer = 'flex flex-wrap items-center justify-between gap-2'

function ReplyHeader({ m, onTaskClick, title, children }: ReplyProps & { title: string; children?: ReactNode }) {
  const stopped = m.development?.state === 'stopped'
  return (
    <ChatCardMeta className={useGroupChatLayout() ? 'gap-x-(--ui-space-8)' : undefined}>
      <TaskCardHead chip={
        <Pill tone={stopped ? 'destructive' : 'success'} dot className="rounded-full [&_button]:text-inherit">
          <TaskRef id={m.taskId} title={title} onClick={onTaskClick} />
        </Pill>
      }>{title}</TaskCardHead>
      <Pill tone={stopped ? 'destructive' : 'success'} icon={stopped ? TriangleAlert : CircleCheck} className="rounded-full">
        {stopped ? '需处理' : '成功提交'}
      </Pill>
      {children}
    </ChatCardMeta>
  )
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.floor(Math.max(0, now - start) / 1000)
  return <span className={(useGroupChatLayout() ? 'chat-card-summary-meta' : 'ms-auto') + ' inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums'}>
    <Hourglass className="size-3.5" aria-hidden />已运行 {Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s
  </span>
}

export function DevelopmentCard({ m, data, onTaskClick }: ReplyProps & { data: NonNullable<ResultCardMessage['development']> }) {
  const act = useTaskAction(m.conversationId.replace(/^group:/, ''))
  const [logs, setLogs] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const group = useGroupChatLayout()
  if (data.state === 'running' && !group) return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-2.5 text-sm">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <span className="me-2 inline-block size-2 rounded-full bg-running-ink ring-4 ring-running-ink/15" />
        正在开发 <TaskRef id={m.taskId} title={m.headline} onClick={onTaskClick} />
        （{data.runtime} · 第 {data.attempt} 次运行） · {m.headline}
      </div>
      <Elapsed start={data.startedAt} />
    </div>
  )
  if (data.state === 'running') return (
    <ChatCard>
      <div className="chat-card-summary">
        <div className="chat-card-summary-main">
          <span className="me-2 inline-block size-2 rounded-full bg-running-ink ring-4 ring-running-ink/15" />
          正在开发 <TaskRef id={m.taskId} title={m.headline} onClick={onTaskClick} />
          （{data.runtime} · 第 {data.attempt} 次运行） · {m.headline}
        </div>
        <Elapsed start={data.startedAt} />
      </div>
    </ChatCard>
  )
  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText>
        <ReplyHeader m={m} title={`开发停住 · ${data.reason}`} onTaskClick={onTaskClick} />
        <p className="text-sm [overflow-wrap:anywhere]">{m.headline}</p>
        {act.isError && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{act.error.message}</p>}
        {logs && <pre className="text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{m.detail}</pre>}
      </ChatCardText>
      <ChatCardInset>
        <Text kind="meta" className="inline-flex items-center gap-2"><CornerDownRight className="size-4 shrink-0" aria-hidden />
          {act.isSuccess ? act.variables.action === 'retry' ? '已重新排队' : '已交验' : data.resolved ? '任务状态已更新' : confirm ? '检查未通过，仍要交验吗？' : '等待人工确认或重新排期'}
        </Text>
        <ChatCardActions
          others={[
            ...(m.detail ? [{
              variant: 'ghost' as const,
              'aria-expanded': logs,
              onClick: () => setLogs(!logs),
              children: logs ? '收起报错日志' : '查看报错日志',
            }] : []),
            ...(!data.resolved && !act.isSuccess && (confirm || data.canSubmit) ? [{
              disabled: act.isPending,
              onClick: () => setConfirm(!confirm),
              children: confirm ? '取消交验' : '跳过检查强制交验',
            }] : []),
          ]}
          primary={!data.resolved && !act.isSuccess && !confirm ? {
            busy: act.isPending,
            onClick: () => act.mutate({ taskId: m.taskId, action: 'retry' }),
            children: '重试这一步',
          } : undefined}
          danger={!data.resolved && !act.isSuccess && confirm ? {
            busy: act.isPending,
            onClick: () => act.mutate({ taskId: m.taskId, action: 'skip' }),
            children: '确认交验',
          } : undefined}
        />
      </ChatCardInset>
    </ChatCard>
  )
}

function Changes({ added, deleted, grouped }: { added: number; deleted: number; grouped?: boolean }) {
  return <span className="shrink-0 font-medium tabular-nums"><span className="text-success-ink">+{grouped ? added.toLocaleString('en-US') : added}</span> <span className="text-destructive">-{grouped ? deleted.toLocaleString('en-US') : deleted}</span></span>
}

export function commitCardTitle(count: number) {
  return `代码已提交（${count} 个文件已变更）`
}

export function CommitCard({ m, commit, verifier, onTaskClick }: ReplyProps & { verifier?: Bot; commit: CommitSummary }) {
  const [expanded, setExpanded] = useState(false)
  const openBot = useUi(s => s.openBot)
  const listId = useId()
  const [diffDialog] = useState(() => BaseDialog.createHandle())
  const { branch, sha, base, count, url, cleanup, files = [] } = commit
  const verifierId = verifier?.id ?? commit.verifierId
  const verifierName = commit.verifierLabel || verifier?.name || '未知'
  const totals = files.reduce((sum, f) => ({ added: sum.added + f.added, deleted: sum.deleted + f.deleted }), { added: 0, deleted: 0 })
  const complete = files.length === count
  const visibleFiles = expanded ? files : files.slice(0, 2)
  const diff = <>查看 Diff 差异<ChevronRight aria-hidden /></>
  return (
    <ChatCard>
      <ChatCardText>
        <ReplyHeader m={m} onTaskClick={onTaskClick} title={commitCardTitle(count)}>
          <span className="ms-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono select-text">
            {branch && <span title={branch} className="flex min-w-0 items-center gap-1"><GitBranch className="size-3.5 shrink-0" aria-hidden /><span className="truncate">git: {branch}</span></span>}
            {sha && <button onClick={() => onTaskClick?.(m.taskId)} title={sha} className="flex items-center gap-1"><GitCommitHorizontal className="size-3.5" aria-hidden />{sha.slice(0, 7)}</button>}
          </span>
        </ReplyHeader>
        {files.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[13px] font-medium">
            <p>已提交 {count} 个文件变更{complete && <>（<Changes {...totals} /> 行）</>}</p>
            {complete && <span className="ms-auto" aria-hidden><Changes {...totals} grouped /></span>}
          </div>
        )}
        {m.detail && <ChatCardBody detail={m.detail} />}
      </ChatCardText>
      <ChatCardInset>
        <ul id={listId} className="grid w-fit max-w-full grid-cols-[minmax(0,max-content)_max-content_max-content] gap-x-2 py-1 text-muted-foreground">
          {visibleFiles.map(f => (
            <li key={f.path} className="col-span-3 grid grid-cols-subgrid items-baseline py-1 tabular-nums">
              <span className="flex min-w-0 items-start gap-1.5 select-text [overflow-wrap:anywhere]">
                <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span title={f.path} className={files.length <= 2 && !expanded ? 'truncate' : 'min-w-0'}>{f.path}</span>
              </span>
              {f.binary ? <span className="col-span-2">二进制</span> : <>
                <span className="text-success-ink">+{f.added}</span>
                <span className="text-destructive">-{f.deleted}</span>
              </>}
            </li>
          ))}
        </ul>
        {expanded && files.length <= 2 && <p className="text-muted-foreground">共 {files.length} 个文件，已显示完整路径</p>}
        <ChatCardActions others={[
          ...(files.length > 0 ? [{
            variant: 'ghost' as const,
            'aria-controls': listId,
            'aria-expanded': expanded,
            onClick: () => setExpanded(!expanded),
            children: <>{expanded ? '收起文件列表' : `展开全部 ${files.length} 个文件`}<span aria-hidden>{expanded ? '▴' : '▾'}</span></>,
          }] : []),
          {
            variant: 'ghost',
            render: url ? <a href={url} target="_blank" rel="noopener noreferrer" /> : <DialogTrigger handle={diffDialog} />,
            nativeButton: !url,
            role: url ? 'link' : undefined,
            children: diff,
          },
        ]} />
        {!url && (
          <Dialog handle={diffDialog}>
            <DialogContent>
              <DialogTitle>{m.taskId} · Diff 差异</DialogTitle>
              {sha ? <><p>在本地仓库运行以下命令查看差异</p><code className="select-all [overflow-wrap:anywhere]">{base ? `git diff ${base} ${sha}` : `git show ${sha}`}</code></> : <p>这条历史消息没有记录提交信息。</p>}
            </DialogContent>
          </Dialog>
        )}
      </ChatCardInset>
      {(verifierId || (cleanup && cleanup.directories > 0)) && <div className={footer}>
        {verifierId && <div className="flex flex-wrap items-center gap-1 py-1">
          <CornerDownRight className="size-4" />已交给
          <button type="button" title={verifier?.status} className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground hover:underline" onClick={() => openBot(verifierId)}>
            <ShieldCheck className="size-3.5" aria-hidden />@{verifierName}
          </button>
          自动验收
        </div>}
        {cleanup && cleanup.directories > 0 && <span>已清理 {cleanup.directories} 个工作目录 · 释放 {cleanup.releasedMB == null ? '未知' : cleanup.releasedMB.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' MB'}</span>}
      </div>}
    </ChatCard>
  )
}

export function RunLog({ id }: { id: string }) {
  const log = useRunLog(id)
  if (log.isPending) return <p role="status">正在加载日志…</p>
  if (log.isError) return <Action onClick={() => log.refetch()}>重试加载日志</Action>
  return <pre className="text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{log.data.lines.join('\n') || '暂无运行日志'}</pre>
}
