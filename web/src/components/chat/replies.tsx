import { useId, useState, type ReactNode } from 'react'
import { FileText, GitBranch, GitCommitHorizontal, Search } from 'lucide-react'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useRunLog } from '@/lib/queries'
import type { CommitSummary, ResultCardMessage } from '@/lib/types'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, TaskRef } from './card'

type ReplyProps = { m: ResultCardMessage; onTaskClick?: (id: string) => void }
const action = 'gap-1.5 px-2.5 text-[13px]'

function ReplyHeader({ m, onTaskClick, title, status, children }: ReplyProps & { title: string; status: string; children?: ReactNode }) {
  return (
    <ChatCardMeta>
      <ChatCardTitle className="font-semibold text-foreground">
        <TaskRef id={m.taskId} onClick={onTaskClick} /> · {title}
      </ChatCardTitle>
      <Pill tone="success" className="rounded-full tabular-nums">{status}</Pill>
      {children}
    </ChatCardMeta>
  )
}

function Changes({ added, deleted }: { added: number; deleted: number }) {
  return <span className="shrink-0 font-medium tabular-nums"><span className="text-success">+{added}</span> <span className="text-destructive">-{deleted}</span></span>
}

export function CommitCard({ m, commit, onTaskClick }: ReplyProps & { commit: CommitSummary }) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const { branch, sha, base, count, url, files = [] } = commit
  const totals = files.reduce((sum, f) => ({ added: sum.added + f.added, deleted: sum.deleted + f.deleted }), { added: 0, deleted: 0 })
  const visibleFiles = expanded ? files : files.slice(0, 2)
  const diff = <><Search aria-hidden />查看 Diff 差异</>
  return (
    <ChatCard>
      <ChatCardText>
        <ReplyHeader m={m} onTaskClick={onTaskClick} title={`代码已提交（${count} 个文件已变更）`} status="成功提交">
          <span className="ms-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono select-text">
            {branch && <span title={branch} className="flex min-w-0 items-center gap-1"><GitBranch className="size-3.5 shrink-0" aria-hidden /><span className="truncate">git: {branch}</span></span>}
            {sha && <span title={sha} className="flex items-center gap-1"><GitCommitHorizontal className="size-3.5" aria-hidden />{sha.slice(0, 7)}</span>}
          </span>
        </ReplyHeader>
        {files.length > 0 && <p className="text-[13px] font-medium">已提交 {count} 个文件变更（<Changes {...totals} /> 行）</p>}
        {m.detail && <ChatCardBody className="text-foreground" detail={m.detail} />}
      </ChatCardText>
      <ChatCardInset>
        {files.length > 0 && (
          <div className="rounded-lg bg-muted px-3 py-2 text-[13px] leading-6 text-muted-foreground">
            <ul id={listId}>
              {visibleFiles.map(f => (
                <li key={f.path} className="flex items-start gap-1.5">
                  <FileText className="mt-1 size-3.5 shrink-0" aria-hidden />
                  <span className={expanded ? "min-w-0 select-text [overflow-wrap:anywhere]" : "min-w-0 truncate select-text"} title={f.path}>{f.path}</span>
                  {f.binary ? <span className="shrink-0">二进制</span> : <Changes {...f} />}
                </li>
              ))}
            </ul>
            {expanded && files.length <= 2 && <p>共 {files.length} 个文件，已显示完整路径</p>}
            {!expanded && files.length > 2 && <p>… 还有 {files.length - 2} 个文件已修改</p>}
          </div>
        )}
        <ChatCardActions>
          {url ? (
            <Button variant="outline" size="touch" className={action} render={<a href={url} target="_blank" rel="noopener noreferrer" />}>{diff}</Button>
          ) : (
            <Dialog>
              <DialogTrigger render={<Button variant="outline" size="touch" className={action} />}>{diff}</DialogTrigger>
              <DialogContent>
                <DialogTitle>{m.taskId} · Diff 差异</DialogTitle>
                {sha ? <><p>在本地仓库运行以下命令查看差异</p><code className="select-all [overflow-wrap:anywhere]">{base ? `git diff ${base} ${sha}` : `git show ${sha}`}</code></> : <p>这条历史消息没有记录提交信息。</p>}
              </DialogContent>
            </Dialog>
          )}
          {files.length > 0 && (
            <Button variant="outline" size="touch" className={action} aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起' : '展开'}文件列表 ({files.length})
            </Button>
          )}
        </ChatCardActions>
      </ChatCardInset>
    </ChatCard>
  )
}

export function RunLog({ id }: { id: string }) {
  const log = useRunLog(id)
  if (log.isPending) return <p role="status">正在加载日志…</p>
  if (log.isError) return <Button variant="outline" size="touch" onClick={() => log.refetch()}>日志加载失败，重试</Button>
  return <pre className="text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{log.data.lines.join('\n') || '暂无运行日志'}</pre>
}
