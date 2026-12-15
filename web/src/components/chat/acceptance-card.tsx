import { useEffect, useState } from 'react'
import { Check, ChevronRight, CircleHelp, CornerDownRight, Hourglass, Minus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useProjects, useTask } from '@/lib/queries'
import { api } from '@/lib/backend'
import { commitHref } from '@/lib/repo-links'
import { failedItems, formatElapsed, progressText, unverifiedItems } from '@/lib/acceptance'
import type { AcceptanceItem, AcceptanceResult, Bot, ResultCardMessage, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardBody, ChatCardText } from './card'
import { MentionChip, RepoLink, useFreshReferences } from './references'
import { RunLog } from './replies'
import { TaskChip } from './thinking'

type Props = {
  m: ResultCardMessage
  result: AcceptanceResult
  task?: Task
  lookup?: (id: string) => Bot | undefined
  onTaskClick?: (id: string) => void
}

function resolveProgressStart(result: AcceptanceResult, fallbackAt: number, refNow: number) {
  if (result.startedAt && result.startedAt > 0) {
    if (result.elapsedSec != null && Math.abs((refNow - result.startedAt) / 1000 - result.elapsedSec) > 5) {
      return refNow - result.elapsedSec * 1000
    }
    return result.startedAt
  }
  return result.elapsedSec != null ? refNow - result.elapsedSec * 1000 : fallbackAt
}

export function AcceptanceProgress({ m, result, task, onTaskClick }: Props) {
  const [start] = useState(() => resolveProgressStart(result, m.at, Date.now()))
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const step = progressText(result)
  const description = result.summary || (m.headline && !m.headline.startsWith('正在验收') ? m.headline : '') || (step ? '运行验收检查' : '准备验收')
  return (
    <div data-slot="acceptance-progress" className="flex flex-col gap-1 rounded-lg sm:flex-row sm:items-start sm:gap-2 bg-muted px-3 py-2 text-sm leading-5">
      <span className="hidden sm:block mt-1.5 size-2 shrink-0 rounded-full bg-info ring-2 ring-info/15" />
      <span className="min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
        正在验收 <TaskChip plain id={m.taskId} task={task} onClick={onTaskClick} />
        {result.spaceName && <>（在 {result.spaceName} 上）</>} · {description}{step && <>（{step}）</>}…
      </span>
      <span className="flex shrink-0 items-center self-end gap-1 sm:self-start text-xs leading-5 text-muted-foreground tabular-nums"><Hourglass className="size-3.5" />已运行 {seconds}s</span>
    </div>
  )
}

function businessText(value = '') {
  const text = value.trim().replace(/^(?:验收 bot 判断\s*)?C\d+\s*[:：]\s*/i, '')
  return /^(?:(?:检查\s*[:：]?\s*)?[\w./:-]+|运行\s+.+|请求\s+https?:\/\/.+|C\d+(?:；C\d+)*)$/i.test(text) ? '' : text
}

function descriptionFor(item: AcceptanceItem, criteria: Task['criteria'], report?: ResultCardMessage['acceptance']) {
  const text = businessText(item.description)
  if (text) return text

  // Older messages only recorded the mapping on the report's checks.
  const linked = item.criteria?.length ? item.criteria : report?.checks.find(c => c.id === item.id)?.criteria
  const ids = linked?.length ? linked : [item.id || 'C' + item.no]
  const descriptions = ids.map(id => criteria
    .filter(c => c.id === id).map(c => businessText(c.text)).find(Boolean))
    .filter(Boolean)
  if (descriptions.length) return descriptions.join('；')

  const name = item.description.match(/^(?:C\d+\s*[:：]\s*)?(?:检查\s*[:：]?\s*)?([\w-]+)$/i)?.[1] || item.id
  switch (name) {
    case 'go-test': return '后端各模块的行为符合测试预期'
    case 'web-lint': return '前端代码符合项目规范'
    case 'go-vet': return 'Go 代码符合静态分析规则'
    case 'web-typecheck': return '前端代码的类型定义与调用方式一致'
    case 'ship-release': return '发布流程能够正常完成'
    case 'preview-loads': return '预览页面能够正常打开'
    default: return '未提供验收标准说明'
  }
}

export function StructuredAcceptanceCard({ m, result, task, lookup, onTaskClick }: Props) {
  const project = m.conversationId.split(':')[1]
  const fresh = useFreshReferences(project)
  const repo = useProjects().data?.find(p => p.id === project)?.repo
  const items = result.items ?? []
  const passed = result.state === 'passed'
  const failures = failedItems(result).length
  const allPassed = items.every(item => item.passed && item.status !== 'skip')
  // Nothing failed but some criteria were never proved: a warning, never "passed".
  const unverified = result.unverified || unverifiedItems(result).length
  const unproved = passed && unverified > 0
  const bot = result.botId ? lookup?.(result.botId) : undefined
  const recipient = bot ? <MentionChip bot={bot} onOpenChange={fresh} /> : result.botName || result.botId
  const returned = !result.escalated && recipient
  const runId = result.runId || m.acceptance?.runId
  const report = m.acceptance?.runId === runId ? m.acceptance : undefined
  const snapshot = task?.acceptanceResult
  const listed = runId && snapshot?.runId === runId ? snapshot : undefined
  const needsMerge = passed && !!runId && (
    !(result.mergeSha || listed?.mergeSha) ||
    !(result.targetBranch || listed?.targetBranch || task?.targetBranch) ||
    (m.acceptanceResult?.autoMerge == null && listed?.autoMerge == null)
  )
  const needsCriteria = !task?.criteria?.length && items.some(item => !businessText(item.description))
  const detail = useTask(m.taskId, needsMerge || needsCriteria).data
  const latest = detail?.acceptanceResult
  const matching = runId && latest?.runId === runId ? latest : undefined
  const sha = result.mergeSha || matching?.mergeSha || listed?.mergeSha
  const automatic = m.acceptanceResult?.autoMerge ?? matching?.autoMerge ?? listed?.autoMerge ?? result.autoMerge
  const branch = result.targetBranch || matching?.targetBranch || listed?.targetBranch || task?.targetBranch || detail?.targetBranch || '目标分支'
  const criteria = [...(report?.criteria ?? []), ...(detail?.criteria ?? []), ...(task?.criteria ?? [])]
  const screenshots = m.evidence?.filter(e => e.kind === 'screenshot' && e.artifactId)
  const checks = (
    <ol aria-label="检查项" className="space-y-1 text-sm leading-5 [overflow-wrap:anywhere]">
      {items.map(item => {
        const skipped = item.status === 'skip'
        const unknown = item.status === 'unverified'
        const Icon = skipped ? Minus : item.passed ? Check : unknown ? CircleHelp : X
        const baseline = item.status === 'baseline_fail'
        return <li key={item.no} className="flex gap-1.5">
          <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', baseline || skipped ? 'text-muted-foreground' : item.passed ? 'text-success' : unknown ? 'text-warning' : 'text-destructive')} />
          <div>C{item.no}：{descriptionFor(item, criteria, report)}
            {skipped ? ' — 已跳过' : item.passed ? ' — 通过' : baseline ? ' — 基线未通过' : unknown ? <> — <span className="text-warning">未验证</span></> : <> — <span className="text-destructive">未通过</span></>}
            {!item.passed && item.reason && (item.reason.length > 60 ? <ChatCardBody detail={item.reason} /> : <span className="text-muted-foreground">（{item.reason}）</span>)}
          </div>
        </li>
      })}
    </ol>
  )
  const action = 'px-1.5 text-xs @sm:px-2.5 lg:h-8'
  return (
    <ChatCard>
      <ChatCardText className="px-3 py-3 sm:px-4">
        <div data-slot="acceptance-card-title" className={cn('text-sm leading-6 font-semibold text-balance [overflow-wrap:anywhere] [&_button[data-task-chip]]:mx-0 [&_button[data-task-chip]]:mr-1 [&_button[data-task-chip]]:h-5 [&_button[data-task-chip]]:rounded-full [&_button[data-task-chip]]:px-2 [&_button[data-task-chip]]:font-sans [&_button[data-task-chip]]:text-xs [&_button[data-task-chip]>span]:border-0 [&_button[data-task-chip]>span]:bg-current', unproved
          ? 'text-warning [&_button[data-task-chip]]:bg-warning/10 [&_button[data-task-chip]]:text-warning'
          : passed
          ? 'text-success [&_button[data-task-chip]]:bg-(--pill-success-bg) [&_button[data-task-chip]]:text-(--pill-success-fg)'
          : 'text-destructive [&_button[data-task-chip]]:bg-destructive/10 [&_button[data-task-chip]]:text-destructive')}>
          <TaskChip id={m.taskId} task={detail ?? task} onClick={onTaskClick} onOpenChange={fresh} />{' '}
          {unproved ? (
            <>
              <span className="inline-block">验收没有发现问题 ·</span>{' '}
              <span className="inline-block">{unverified} 条验收标准未验证，等你确认</span>
            </>
          ) : passed ? (
            <>
              <span className="inline-block">自动验收通过{allPassed && ' ·'}</span>
              {allPassed && <>{' '}<span className="inline-block">{items.length} 项检查全部通过</span></>}
            </>
          ) : (
            <>
              <span className="inline-block">验收未通过{failures > 0 ? ' ·' : returned ? '，' : ''}</span>
              {(failures > 0 || returned) && (
                <>
                  {failures > 0 && ' '}
                  <span className="inline-block">
                    {failures > 0 && <>{failures} 项未通过</>}
                    {returned && <>{failures > 0 && '，'}已退回至 {recipient}</>}
                  </span>
                </>
              )}
            </>
          )}
        </div>
        {checks}
        {m.evidence?.filter(e => e.kind === 'screenshotIssue').map(e => <p key={e.label} className="text-sm text-warning [overflow-wrap:anywhere]">{e.label}</p>)}
        {m.detail && <ChatCardBody detail={m.detail} />}
      </ChatCardText>
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t bg-muted/40 px-3 py-2 text-xs sm:px-4">
        <div className="flex min-w-0 items-start gap-1.5 leading-5 text-muted-foreground">
          <CornerDownRight className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {passed && sha ? <>{automatic ? '已按项目设置自动合并至' : '已合并至'}{' '}{branch}<span className="inline-block">（sha <span title={`已合并至 ${branch} · ${sha}`}><RepoLink href={commitHref(repo, sha)} label={sha}>{sha.slice(0, 7)}</RepoLink></span>）</span></>
              : passed && !unproved && automatic ? '我已按项目设置提交自动合并'
              : !passed && returned ? <>已自动退回至 {recipient} 重新修复{!!result.reworkCount && <>（第 {result.reworkCount} 次打回）</>}</>
              : result.escalated ? '已到打回上限，等你决定' : m.headline}
          </span>
        </div>
        <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-1 sm:gap-2">
          <Dialog>
            <DialogTrigger render={<Button variant="outline" size="touch" className={action} />}>{passed ? '查看完整验收报告' : '查看截图对比'}</DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
              <DialogTitle>{m.taskId} · {passed ? '验收报告' : '截图对比'}</DialogTitle>
              <p>{result.summary} {formatElapsed(result.elapsedSec)}</p>
              {checks}
              {m.acceptance?.checks.map(c => <p key={c.id}>{c.id} · {c.status} {c.summary}</p>)}
              {!passed && !screenshots?.length && <p>本次验收未提供截图</p>}
              {screenshots?.map(e => <figure key={e.artifactId}><figcaption>{e.label}</figcaption><img src={api.artifactUrl(e.artifactId!)} alt={e.label} className="mt-1 w-full rounded-lg border" /></figure>)}
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger render={<Button variant="outline" size="touch" className={action} />}>{passed ? '运行日志 Trace' : '查看运行日志'}</DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
              <DialogTitle>{result.runId} · 运行日志 Trace</DialogTitle>
              {result.runId ? <RunLog id={result.runId} /> : '暂无运行日志'}
            </DialogContent>
          </Dialog>
          {onTaskClick && (
            <Button variant="ghost" size="icon-touch" className="text-muted-foreground lg:size-8"
              aria-label={`查看 ${m.taskId} 任务详情`} onClick={() => onTaskClick(m.taskId)}>
              <ChevronRight className="size-4" />
            </Button>
          )}
        </div>
      </footer>
    </ChatCard>
  )
}
