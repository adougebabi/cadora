import { useState } from 'react'
import { Check, ChevronRight, Clock, X } from 'lucide-react'
import { Action, Inset, SideSheet } from '@/components/patterns'
import { useAllBots, useRunLog, useRuns, useVerification } from '@/lib/queries'
import { unproven } from '@/lib/criteria'
import { formatBeijingTime } from '@/lib/wait-reason'
import type { Run, Task } from '@/lib/types'

type Step = { title: string; detail: string; tone: 'done' | 'waiting' | 'next' | 'failed'; logRun?: string }

/**
 * Cadora Iris 任务运行记录 (B 20): the latest run as steps (received, checks, what needs a person, the decision),
 * built from the runs, the verification checks and the criteria; the full Trace sits underneath.
 */
export function RunRecordSheet({ task, open, onOpenChange }: { task: Task; open: boolean; onOpenChange: (open: boolean) => void }) {
  const runs = useRuns(task.id)
  const verification = useVerification(task.id)
  const bots = useAllBots().data
  const [logRun, setLogRun] = useState<string>()
  const [traceOpen, setTraceOpen] = useState(false)
  const list = [...(runs.data ?? [])].sort((a, b) => a.startedAt - b.startedAt)
  const latest = list.at(-1)
  const verifyRun = list.findLast(run => run.kind === 'verify') ?? (verification.data?.runId ? list.find(run => run.id === verification.data?.runId) : undefined)
  const anchor = verifyRun ?? latest
  const traceRun = traceOpen && !task.execution?.trace ? latest?.id ?? null : null
  const trace = useRunLog(traceRun, latest?.state === 'running' || latest?.state === 'queued')
  const shownLog = useRunLog(logRun ?? null)
  const name = (run?: Run) => bots?.find(bot => bot.id === run?.botId)?.name ?? run?.botId ?? ''
  const at = (ms?: number) => (ms ? formatBeijingTime(ms) : '')

  const steps: Step[] = []
  if (anchor) {
    steps.push({ title: anchor.kind === 'verify' ? '收到验收任务' : '开始运行', detail: [at(anchor.startedAt), name(anchor)].filter(Boolean).join(' · '), tone: 'done' })
    const checks = verification.data?.checks ?? []
    if (checks.length) {
      const pass = checks.filter(c => c.status === 'pass').length
      const fail = checks.filter(c => c.status === 'fail' || c.status === 'error').length
      const baseline = checks.filter(c => c.status === 'baseline_fail').length
      steps.push({
        title: '运行自动检查',
        detail: [at(verification.data?.at ?? anchor.endedAt), `${pass} 项通过${fail ? `，${fail} 项未通过` : ''}${baseline ? `，${baseline} 项原有失败` : ''}`].filter(Boolean).join(' · '),
        tone: fail ? 'failed' : 'done',
        logRun: verification.data?.runId ?? anchor.id,
      })
    } else if (anchor.state === 'running' || anchor.state === 'queued') {
      steps.push({ title: anchor.state === 'queued' ? '排队等待空间' : '正在运行', detail: anchor.summary || '', tone: 'waiting', logRun: anchor.id })
    } else {
      steps.push({ title: anchor.state === 'succeeded' ? '运行完成' : '运行结束', detail: [at(anchor.endedAt), anchor.summary].filter(Boolean).join(' · '), tone: anchor.state === 'succeeded' ? 'done' : 'failed', logRun: anchor.id })
    }
    const manual = unproven(task.criteria ?? [])
    if (manual.length) steps.push({ title: `${manual.length} 项需要人工确认`, detail: [at(verification.data?.at), manual.map(c => c.id).join('、')].filter(Boolean).join(' · '), tone: 'waiting' })
    if (task.state === 'awaiting_merge' || task.state === 'awaiting_approval') {
      steps.push({ title: '等待你的决定', detail: [at(verification.data?.at), verification.data?.screenshots.length ? '预览已生成' : ''].filter(Boolean).join(' · '), tone: 'next' })
    }
  }

  const Icon = { done: Check, waiting: Clock, next: Clock, failed: X }
  return (
    <SideSheet open={open} onOpenChange={onOpenChange} title="任务运行记录"
      description={`${task.id}${list.length ? ` · 第 ${list.length} 次运行` : ''}`}
      footer={<Action variant="secondary" className="w-full" onClick={() => setTraceOpen(value => !value)}>{traceOpen ? '收起 Trace 日志' : '查看 Trace 日志'}</Action>}>
      <div className="grid gap-(--ui-space-16)" data-testid="run-record">
        {runs.isPending || verification.isPending ? <p className="text-(length:--ui-text-2) text-(--ui-ink-3)">正在读取运行记录…</p>
          : !steps.length ? <p className="text-(length:--ui-text-2) text-(--ui-ink-3)">还没有运行记录</p>
          : <ol className="grid">
              {steps.map(step => {
                const StepIcon = Icon[step.tone]
                return (
                  <li key={step.title} className="border-b border-(--iris-row-seam) py-(--ui-space-12)">
                    <div className="flex items-center gap-(--ui-space-12)">
                      <span data-tone={step.tone} className="grid size-(--ui-space-32) shrink-0 place-items-center rounded-(--ui-radius-control) bg-(--ui-surface-2) text-(--ui-ink-3) data-[tone=failed]:text-(--ui-danger-ink) data-[tone=waiting]:text-(--ui-warning-ink)">
                        <StepIcon aria-hidden className="size-(--ui-icon-sm)" />
                      </span>
                      <span className="grid min-w-0 flex-1 gap-(--ui-space-4)">
                        <span className="text-(length:--ui-text-2) text-(--ui-ink-1)">{step.title}</span>
                        {step.detail && <span className="truncate text-(length:--ui-text-3) text-(--iris-muted) tabular-nums">{step.detail}</span>}
                      </span>
                      {step.logRun && (
                        <button type="button" aria-expanded={logRun === step.logRun} onClick={() => setLogRun(value => value === step.logRun ? undefined : step.logRun)}
                          className="inline-flex shrink-0 items-center gap-(--ui-space-4) text-(length:--ui-text-3) text-(--ui-ink-2) hover:text-(--ui-ink-1)">
                          {logRun === step.logRun ? '收起' : '看日志'}<ChevronRight aria-hidden className="size-(--ui-icon-sm)" />
                        </button>
                      )}
                    </div>
                    {logRun && logRun === step.logRun && (
                      <Inset className="mt-(--ui-space-12) max-h-[40dvh] overflow-auto" render={<pre className="text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" />}>
                        {shownLog.isPending ? '正在加载日志…' : shownLog.isError ? '日志加载失败' : shownLog.data?.lines?.join('\n') || '这次运行没有日志'}
                      </Inset>
                    )}
                  </li>
                )
              })}
            </ol>}
        {traceOpen && (
          <Inset className="max-h-[50dvh] overflow-auto" render={<pre className="text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" />}>
            {task.execution?.trace || (trace.isPending ? '正在加载日志…' : trace.isError ? '日志加载失败，请重新打开重试' : trace.data?.lines?.join('\n') || '还没有 Trace 日志')}
          </Inset>
        )}
      </div>
    </SideSheet>
  )
}
