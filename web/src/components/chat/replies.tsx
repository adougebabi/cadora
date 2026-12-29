import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Action } from '@/components/patterns'
import { useId, useState } from 'react'
import { FileText, GitBranch, ChevronRight, TriangleAlert } from 'lucide-react'
import { ModalDialog } from '@/components/patterns'
import { DialogTrigger } from '@/components/ui/dialog'
import { useUi } from '@/store/ui'
import { useBots, useTaskAction, useRunLog } from '@/lib/queries'
import { SteerDialog } from '@/components/task/decision'
import { RunningCard, RunTimer } from './running-card'
import type { Bot, CommitSummary, ResultCardMessage } from '@/lib/types'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardEyebrow, ChatCardInset, ChatCardTitle, TaskRef, useGroupChatLayout } from './card'

type ReplyProps = { m: ResultCardMessage; onTaskClick?: (id: string) => void }

/** 开发中 (16 对话卡片 · 运行中): what the bot is on, and 插话 to add something to this run. */
function DevelopmentRunning({ m, data, onTaskClick }: ReplyProps & { data: Extract<NonNullable<ResultCardMessage['development']>, { state: 'running' }> }) {
  const projectId = m.conversationId.replace(/^group:/, '')
  const botId = m.author.startsWith('bot:') ? m.author.slice(4) : undefined
  const bot = useBots(projectId).data?.find(b => b.id === botId)
  const [steer, setSteer] = useState(false)
  return (
    <>
      <RunningCard icon={GitBranch} startedAt={data.startedAt}
        eyebrow={<><TaskRef id={m.taskId} title={m.headline} onClick={onTaskClick} /> · 第 {data.attempt} 次运行</>}
        title={m.headline || '正在开发'}
        description={`正在开发，运行在 ${data.runtime}`}
        action={botId && <Action variant="secondary" size="compact" className="iris-running-action" onClick={() => setSteer(true)}>插话</Action>} />
      {botId && <SteerDialog task={{ id: m.taskId, projectId }} botId={botId} botName={bot?.name ?? '成员'} open={steer} onOpenChange={setSteer} />}
    </>
  )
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
      <RunTimer start={data.startedAt} className="ms-auto" />
    </div>
  )
  if (data.state === 'running') return <DevelopmentRunning m={m} data={data} onTaskClick={onTaskClick} />
  // Cadora Iris 中止 · 错误展开 (02): the first error lines in the inset, then 看日志 / 重试.
  const lines = (m.detail ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  const settled = data.resolved || act.isSuccess
  return (
    <ChatCard busy={act.isPending} data-development="stopped">
      <ChatCardEyebrow icon={TriangleAlert} tone="danger"><TaskRef id={m.taskId} title={data.reason} onClick={onTaskClick} /> · 未完成</ChatCardEyebrow>
      <ChatCardTitle>{data.reason}</ChatCardTitle>
      <ChatCardBody>{settled ? act.isSuccess ? act.variables.action === 'retry' ? '已重新排队。' : '已交验。' : '任务状态已更新。' : m.headline}</ChatCardBody>
      {lines.length > 0 && (
        <ChatCardInset>
          <pre className="text-(length:--ui-text-3) whitespace-pre-wrap text-(--ui-ink-2) [overflow-wrap:anywhere]">{(logs ? lines : lines.slice(0, 2)).join('\n')}</pre>
        </ChatCardInset>
      )}
      {/* The way to hand it over stays even when the run left no log lines. */}
      {!settled && (confirm || data.canSubmit) && (
        <p className="text-(length:--ui-text-3) text-(--iris-muted)">
          {confirm ? '检查未通过，仍要交验吗？' : '确定只是检查误报？'}{' '}
          <button type="button" className="iris-answer-link text-(--ui-primary-ink) hover:underline" disabled={act.isPending} onClick={() => setConfirm(!confirm)}>{confirm ? '取消' : '跳过检查强制交验'}</button>
        </p>
      )}
      {act.isError && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{act.error.message}</p>}
      <ChatCardActions
        others={lines.length > 2 ? [{ variant: 'ghost' as const, 'aria-expanded': logs, onClick: () => setLogs(!logs), children: logs ? '收起日志' : '看日志' }] : []}
        primary={!settled && !confirm ? { busy: act.isPending, onClick: () => act.mutate({ taskId: m.taskId, action: 'retry' }), children: '重试' } : undefined}
        danger={!settled && confirm ? { busy: act.isPending, onClick: () => act.mutate({ taskId: m.taskId, action: 'skip' }), children: '确认交验' } : undefined}
      />
    </ChatCard>
  )
}

function Changes({ added, deleted, grouped }: { added: number; deleted: number; grouped?: boolean }) {
  return <span className="shrink-0 font-medium tabular-nums"><span className="text-success-ink">+{grouped ? added.toLocaleString('en-US') : added}</span> <span className="text-destructive">-{grouped ? deleted.toLocaleString('en-US') : deleted}</span></span>
}

export function commitCardTitle(count: number) {
  return `代码已提交（${count} 个文件已变更）`
}

/** Cadora Iris 提交交付 (02 开发与交付): done, how much changed, who verifies next; files and Diff one tap away. */
export function CommitCard({ m, commit, verifier, onTaskClick }: ReplyProps & { verifier?: Bot; commit: CommitSummary }) {
  const [expanded, setExpanded] = useState(false)
  const openBot = useUi(s => s.openBot)
  const listId = useId()
  const [diffDialog] = useState(() => BaseDialog.createHandle())
  const { sha, base, count, url, cleanup, files = [] } = commit
  const verifierId = verifier?.id ?? commit.verifierId
  const verifierName = commit.verifierLabel || verifier?.name || '未知'
  const totals = files.reduce((sum, f) => ({ added: sum.added + f.added, deleted: sum.deleted + f.deleted }), { added: 0, deleted: 0 })
  const complete = files.length > 0 && files.length === count
  const binary = files.filter(f => f.binary).length
  const title = m.taskTitle ? `${m.taskTitle}已提交` : commitCardTitle(count)
  const cleaned = cleanup && cleanup.directories > 0
  return (
    // Cadora Mobile M05 / G01: a work report reads in the flow of the chat, not as a framed card.
    <ChatCard data-commit-card="" surface="open">
      <ChatCardEyebrow icon={GitBranch} tone="neutral">
        <TaskRef id={m.taskId} title={title} onClick={onTaskClick} /> · 开发完成 · {count} 个文件
      </ChatCardEyebrow>
      <ChatCardTitle>{title}</ChatCardTitle>
      <ChatCardBody>
        {verifierId ? <>已交给 <button type="button" className="font-medium text-foreground hover:underline" onClick={() => openBot(verifierId)}>@{verifierName}</button> 验收</> : '代码已提交'}
        {cleaned ? '，工作目录清理完成。' : '。'}
      </ChatCardBody>
      <div className="iris-commit-stat">
        {complete ? <Changes {...totals} grouped /> : <span className="text-(--ui-ink-2)">{count} 个文件变更</span>}
        {binary > 0 && <span className="text-(--iris-muted)">含 {binary} 个二进制文件</span>}
        <span className="ms-auto flex items-center gap-(--ui-space-12)">
          {(files.length > 0 || !!m.detail) && (
            <button type="button" aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="text-(--iris-muted) hover:text-(--ui-ink-1)">
              {/* Without a file list the note is still one tap away. */}
              {expanded ? files.length ? '收起文件' : '收起说明' : files.length ? `${files.length} 个文件` : '提交说明'}
            </button>
          )}
          {url
            ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-(--ui-primary-ink) hover:underline">查看 Diff<ChevronRight className="size-(--ui-icon-sm)" aria-hidden /></a>
            : <DialogTrigger handle={diffDialog} className="inline-flex items-center text-(--ui-primary-ink) hover:underline">查看 Diff<ChevronRight className="size-(--ui-icon-sm)" aria-hidden /></DialogTrigger>}
        </span>
      </div>
      {expanded && files.length > 0 && (
        <ul id={listId} className="grid gap-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground tabular-nums">
          {files.map(f => (
            <li key={f.path} className="flex min-w-0 items-baseline gap-(--ui-space-8)">
              <FileText className="size-3.5 shrink-0 self-center" aria-hidden />
              <span title={f.path} className="min-w-0 flex-1 select-text [overflow-wrap:anywhere]">{f.path}</span>
              {f.binary ? <span>二进制</span> : <><span className="text-success-ink">+{f.added}</span><span className="text-destructive">-{f.deleted}</span></>}
            </li>
          ))}
        </ul>
      )}
      {m.detail && expanded && <div id={files.length ? undefined : listId}><ChatCardBody detail={m.detail} /></div>}
      {!url && (
        <ModalDialog handle={diffDialog} title={`${m.taskId} · Diff 差异`}>
          {sha ? <><p>在本地仓库运行以下命令查看差异</p><code className="select-all [overflow-wrap:anywhere]">{base ? `git diff ${base} ${sha}` : `git show ${sha}`}</code></> : <p>这条历史消息没有记录提交信息。</p>}
        </ModalDialog>
      )}
    </ChatCard>
  )
}

export function RunLog({ id }: { id: string }) {
  const log = useRunLog(id)
  if (log.isPending) return <p role="status">正在加载日志…</p>
  if (log.isError) return <Action onClick={() => log.refetch()}>重试加载日志</Action>
  return <pre className="text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{log.data.lines.join('\n') || '暂无运行日志'}</pre>
}
