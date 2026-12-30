import { compactCards } from '@/components/chat/presentation'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Action } from '@/components/patterns'
import { useId, useState } from 'react'
import { FileText, GitBranch, ChevronRight, TriangleAlert } from 'lucide-react'
import { ModalDialog } from '@/components/patterns'
import { DialogTrigger } from '@/components/ui/dialog'
import { useBots, useTaskAction, useRunLog } from '@/lib/queries'
import { SteerDialog } from '@/components/task/decision'
import { RunningCard, RunTimer } from './running-card'
import type { Bot, CommitSummary, ResultCardMessage, Task } from '@/lib/types'
import { useTranslation } from 'react-i18next'
import { displayState } from '@/lib/queue'
import { MentionChip } from './references'
import { TaskChip } from './thinking'
import { CommitStats, HandoffBar, WorkText, shortBotName } from './work-line'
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
  const foldDiagnostic = compactCards && lines.length > 0 && /(?:TS[0-9]{3,}|报错[：:]|error:|failed:|exit code)/i.test(m.headline)
  if (foldDiagnostic && !lines.includes(m.headline)) lines.unshift(m.headline)
  return (
    <ChatCard busy={act.isPending} data-development="stopped" data-chat-pending={!settled || undefined}>
      <ChatCardEyebrow icon={TriangleAlert} tone="danger"><TaskRef id={m.taskId} title={data.reason} onClick={onTaskClick} /> · 未完成</ChatCardEyebrow>
      <ChatCardTitle>{data.reason}</ChatCardTitle>
      <ChatCardBody>{settled ? act.isSuccess ? act.variables.action === 'retry' ? '已重新排队。' : '已交验。' : '任务状态已更新。' : foldDiagnostic ? '可查看日志排查原因，或重试本次检查。' : m.headline}</ChatCardBody>
      {lines.length > 0 && (!compactCards || logs) && (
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
        others={lines.length > (compactCards ? 0 : 2) ? [{ variant: 'ghost' as const, 'aria-expanded': logs, onClick: () => setLogs(!logs), children: logs ? '收起日志' : '看日志' }] : []}
        primary={!settled && !confirm ? { busy: act.isPending, onClick: () => act.mutate({ taskId: m.taskId, action: 'retry' }), children: '重试' } : undefined}
        danger={!settled && confirm ? { busy: act.isPending, onClick: () => act.mutate({ taskId: m.taskId, action: 'skip' }), children: '确认交验' } : undefined}
      />
    </ChatCard>
  )
}

export function commitCardTitle(count: number) {
  return `代码已提交（${count} 个文件已变更）`
}

/**
 * Cadora Channels G01 提交记录: the member says it is done in one line (task, who verifies next), the stats row
 * (files, +/−, file list, Diff), and the handoff row to the verifier with how far verification got.
 */
export function CommitCard({ m, commit, verifier, author, task, onTaskClick }: ReplyProps & { verifier?: Bot; author?: Bot; task?: Task; commit: CommitSummary }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const [diffDialog] = useState(() => BaseDialog.createHandle())
  const { sha, base, count, url, cleanup, files = [] } = commit
  const verifierName = shortBotName(commit.verifierLabel || verifier?.name || '')
  const totals = files.reduce((sum, f) => ({ added: sum.added + f.added, deleted: sum.deleted + f.deleted }), { added: 0, deleted: 0 })
  const complete = files.length > 0 && files.length === count
  const binary = files.filter(f => f.binary).length
  const title = m.taskTitle ? `${m.taskTitle}已提交` : '代码已提交'
  const cleaned = cleanup && cleanup.directories > 0
  const acceptance = task?.acceptanceResult
  const progress = acceptance?.state === 'running' && acceptance.total ? { done: acceptance.current ?? 0, total: acceptance.total } : undefined
  const state = task && displayState(task)
  return (
    <div data-commit-card="" className="grid min-w-0 justify-items-start gap-(--ui-space-8)">
      <WorkText>
        <TaskChip id={m.taskId} task={task} onClick={onTaskClick} />{' '}
        {title}
        {verifier ? <>，请 <MentionChip bot={verifier} bubble /> 验收{cleaned ? '，工作目录已清理' : ''}。</>
          : verifierName ? `，请 ${verifierName} 验收${cleaned ? '，工作目录已清理' : ''}。` : cleaned ? '，工作目录已清理。' : '。'}
      </WorkText>
      <CommitStats files={count} added={complete ? totals.added : undefined} deleted={complete ? totals.deleted : undefined}>
        {binary > 0 && <span>含 {binary} 个二进制文件</span>}
        {(files.length > 0 || !!m.detail) && (
          <button type="button" aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} >
            {/* Without a file list the note is still one tap away. */}
            {expanded ? files.length ? '收起文件' : '收起说明' : files.length ? '文件列表' : '提交说明'}
          </button>
        )}
        {url
          ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center">查看 Diff<ChevronRight className="size-(--ui-icon-sm)" aria-hidden /></a>
          : <DialogTrigger handle={diffDialog} className="inline-flex items-center">查看 Diff<ChevronRight className="size-(--ui-icon-sm)" aria-hidden /></DialogTrigger>}
      </CommitStats>
      {expanded && files.length > 0 && (
        <ul id={listId} className="grid w-full gap-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground tabular-nums">
          {files.map(f => (
            <li key={f.path} className="flex min-w-0 items-baseline gap-(--ui-space-8)">
              <FileText className="size-3.5 shrink-0 self-center" aria-hidden />
              <span title={f.path} className="min-w-0 flex-1 select-text [overflow-wrap:anywhere]">{f.path}</span>
              {f.binary ? <span>二进制</span> : <><span className="text-success-ink">+{f.added}</span><span className="text-destructive">-{f.deleted}</span></>}
            </li>
          ))}
        </ul>
      )}
      {m.detail && expanded && <div id={files.length ? undefined : listId} className="w-full"><ChatCardBody detail={m.detail} /></div>}
      {(verifier || verifierName) && (
        <HandoffBar to={verifier} toLabel={verifier ? undefined : verifierName} progress={progress}
          status={state ? (state === 'verifying' ? '正在验收' : t(`taskState.${state}`)) : undefined}>
          {author && <span className="truncate">{shortBotName(author.name)}</span>}
        </HandoffBar>
      )}
      {!url && (
        <ModalDialog handle={diffDialog} title={`${m.taskId} · Diff 差异`}>
          {sha ? <><p>在本地仓库运行以下命令查看差异</p><code className="select-all [overflow-wrap:anywhere]">{base ? `git diff ${base} ${sha}` : `git show ${sha}`}</code></> : <p>这条历史消息没有记录提交信息。</p>}
        </ModalDialog>
      )}
    </div>
  )
}

export function RunLog({ id }: { id: string }) {
  const log = useRunLog(id)
  if (log.isPending) return <p role="status">正在加载日志…</p>
  if (log.isError) return <Action onClick={() => log.refetch()}>重试加载日志</Action>
  return <pre className="text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{log.data.lines.join('\n') || '暂无运行日志'}</pre>
}
