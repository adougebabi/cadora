import { useEffect, useId, useState, type ReactNode } from 'react'
import { FileText, GitBranch, GitCommitHorizontal, ChevronRight, ShieldCheck, CornerDownRight, Hourglass, TriangleAlert, CircleCheck } from 'lucide-react'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useUi } from '@/store/ui'
import { useTaskAction, useRunLog } from '@/lib/queries'
import type { Bot, CommitSummary, ResultCardMessage } from '@/lib/types'
import { ChatCard, ChatCardBody, ChatCardMeta, ChatCardText, TaskCardHead, TaskRef } from './card'

type ReplyProps = { m: ResultCardMessage; onTaskClick?: (id: string) => void }
const action = 'gap-1 px-1 text-[13px] lg:h-9'
const footer = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t bg-muted/50 px-4 py-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]'

function ReplyHeader({ m, onTaskClick, title, children }: ReplyProps & { title: string; children?: ReactNode }) {
  const stopped = m.development?.state === 'stopped'
  return (
    <ChatCardMeta>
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
  return <span className="ms-auto inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
    <Hourglass className="size-3.5" aria-hidden />已运行 {Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s
  </span>
}

export function DevelopmentCard({ m, data, onTaskClick }: ReplyProps & { data: NonNullable<ResultCardMessage['development']> }) {
  const act = useTaskAction(m.conversationId.replace(/^group:/, ''))
  const [logs, setLogs] = useState(false)
  const [confirm, setConfirm] = useState(false)
  if (data.state === 'running') return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted px-4 py-2.5 text-sm">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <span className="me-2 inline-block size-2 rounded-full bg-info ring-4 ring-info/15" />
        我正在开发 <TaskRef id={m.taskId} title={m.headline} onClick={onTaskClick} />
        （{data.runtime} · 第 {data.attempt} 次运行） · {m.headline}
      </div>
      <Elapsed start={data.startedAt} />
    </div>
  )
  return (
    <ChatCard className="border-destructive/30" busy={act.isPending}>
      <ChatCardText>
        <ReplyHeader m={m} title={`开发停住 · ${data.reason}`} onTaskClick={onTaskClick} />
        <p className="text-sm [overflow-wrap:anywhere]">{m.headline}</p>
        {act.isError && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{act.error.message}</p>}
        {logs && <pre className="text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{m.detail}</pre>}
      </ChatCardText>
      <div className={footer}>
        <span className="inline-flex items-center gap-2"><CornerDownRight className="size-4" />
          {act.isSuccess ? act.variables.action === 'retry' ? '已重新排队' : '已交验' : data.resolved ? '任务状态已更新' : confirm ? '检查未通过，仍要交验吗？' : '等待人工确认或重新排期'}
        </span>
        <div className="flex flex-wrap items-center gap-x-2 text-foreground">
          {m.detail && <Button variant="ghost" className={action} size="touch" aria-expanded={logs} onClick={() => setLogs(!logs)}>
            {logs ? '收起报错日志' : '查看报错日志'}<ChevronRight /></Button>}
          {!data.resolved && !act.isSuccess && (confirm ? <>
            <Button variant="ghost" size="touch" className={action} disabled={act.isPending} onClick={() => setConfirm(false)}>取消</Button>
            <Button variant="destructive" size="touch" className={action} disabled={act.isPending} onClick={() => act.mutate({ taskId: m.taskId, action: 'skip' })}>确认交验</Button>
          </> : <>
            {data.canSubmit && <Button variant="ghost" size="touch" className={action} disabled={act.isPending} onClick={() => setConfirm(true)}>跳过检查强制交验<ChevronRight /></Button>}
            <Button variant="ghost" size="touch" className={action} disabled={act.isPending} onClick={() => act.mutate({ taskId: m.taskId, action: 'retry' })}>重试这一步<ChevronRight /></Button>
          </>)}
        </div>
      </div>
    </ChatCard>
  )
}

function Changes({ added, deleted, grouped }: { added: number; deleted: number; grouped?: boolean }) {
  return <span className="shrink-0 font-medium tabular-nums"><span className="text-success">+{grouped ? added.toLocaleString('en-US') : added}</span> <span className="text-destructive">-{grouped ? deleted.toLocaleString('en-US') : deleted}</span></span>
}

export function commitCardTitle(count: number) {
  return `代码已提交（${count} 个文件已变更）`
}

export function CommitCard({ m, commit, verifier, onTaskClick }: ReplyProps & { verifier?: Bot; commit: CommitSummary }) {
  const [expanded, setExpanded] = useState(false)
  const openBot = useUi(s => s.openBot)
  const listId = useId()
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
        {m.detail && <ChatCardBody className="text-foreground" detail={m.detail} />}
      </ChatCardText>
      <div className="mx-4 border-t py-1.5 text-[13px]">
        <ul id={listId} className="grid w-fit max-w-full grid-cols-[minmax(0,max-content)_max-content_max-content] gap-x-2 py-1 text-muted-foreground">
          {visibleFiles.map(f => (
            <li key={f.path} className="col-span-3 grid grid-cols-subgrid items-baseline py-1 tabular-nums">
              <span className="flex min-w-0 items-start gap-1.5 select-text [overflow-wrap:anywhere]">
                <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span title={f.path} className={files.length <= 2 && !expanded ? 'truncate' : 'min-w-0'}>{f.path}</span>
              </span>
              {f.binary ? <span className="col-span-2">二进制</span> : <>
                <span className="text-success">+{f.added}</span>
                <span className="text-destructive">-{f.deleted}</span>
              </>}
            </li>
          ))}
        </ul>
        {expanded && files.length <= 2 && <p className="text-muted-foreground">共 {files.length} 个文件，已显示完整路径</p>}
        <div className="flex flex-wrap items-center justify-end gap-x-2">
          {files.length > 0 && (
            <Button variant="ghost" size="touch" className={action + ' me-auto'} aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起文件列表' : `展开全部 ${files.length} 个文件`}<span aria-hidden>{expanded ? '▴' : '▾'}</span>
            </Button>
          )}
          {url ? (
            <Button variant="ghost" size="touch" className={action} render={<a href={url} target="_blank" rel="noopener noreferrer" />}>{diff}</Button>
          ) : (
            <Dialog>
              <DialogTrigger render={<Button variant="ghost" size="touch" className={action} />}>{diff}</DialogTrigger>
              <DialogContent>
                <DialogTitle>{m.taskId} · Diff 差异</DialogTitle>
                {sha ? <><p>在本地仓库运行以下命令查看差异</p><code className="select-all [overflow-wrap:anywhere]">{base ? `git diff ${base} ${sha}` : `git show ${sha}`}</code></> : <p>这条历史消息没有记录提交信息。</p>}
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>
      {(verifierId || (cleanup && cleanup.directories > 0)) && <div className={footer}>
        {verifierId && <div className="flex flex-wrap items-center gap-1 py-1">
          <CornerDownRight className="size-4" />我已交给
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
  if (log.isError) return <Button variant="outline" size="touch" onClick={() => log.refetch()}>日志加载失败，重试</Button>
  return <pre className="text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{log.data.lines.join('\n') || '暂无运行日志'}</pre>
}
