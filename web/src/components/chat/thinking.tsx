import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { taskStateMeta, toneDot } from '@/lib/status'
import { cn } from '@/lib/utils'
import { BotAvatar } from '@/components/bot/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Bot, ProgressMessage, Task } from '@/lib/types'
import { displayState } from '@/lib/queue'

type Step = ProgressMessage['steps'][number]

/**
 * A bot's thinking as one line on the chat background (design t-365): 28px avatar + the current step.
 * While running the text carries a left-to-right shimmer (1.8s) and the avatar bobs 2px every 2s.
 * Once finished it folds to "已完成 N 步"; tapping toggles the full step list.
 */
export function ThinkingSteps({ m, bot, name }: { m: ProgressMessage; bot?: Bot; name?: string }) {
  const { t } = useTranslation()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const steps: Step[] = Array.isArray(m.steps) ? m.steps.filter(s => s && typeof s.label === 'string') : []
  const who = bot?.name ?? name ?? 'PM Bot'
  const running = !m.done && !m.replyNotice
  const avatar = (
    <span data-slot="thinking-avatar" aria-hidden className={cn('inline-flex size-7 shrink-0', running && 'thinking-avatar-working')}>
      <BotAvatar bot={bot} role={bot?.role ?? 'pm'} mood={running ? 'thinking' : undefined} size={28} />
    </span>
  )

  if (running) {
    const active = steps.find(s => s.state === 'active') ?? [...steps].reverse().find(s => s.state === 'done')
    const label = active?.label || t('chat.thinkingNow')
    return (
      <div role="status" data-testid="thinking-line" data-state="running" aria-busy className="flex h-11 min-w-0 items-center gap-2 text-base leading-6">
        <span className="sr-only">{who}：</span>
        {avatar}
        <span data-testid="thinking-label" title={label} className="shimmer-text min-w-0 truncate font-medium">
          {label}
        </span>
      </div>
    )
  }

  const doneCount = steps.filter(s => s.state === 'done').length
  const label = m.replyNotice ?? t('chat.stepsDone', { total: doneCount })
  return (
    <div data-testid="thinking-line" data-state={m.replyNotice ? 'interrupted' : 'done'} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={steps.length === 0}
        onClick={() => setOpen(!open)}
        data-testid="thinking-toggle"
        className="group flex h-11 max-w-full items-center gap-2 rounded-full pe-2 text-start text-base leading-6 text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none"
      >
        <span className="sr-only">{who}：</span>
        {avatar}
        <span data-testid="thinking-label" title={label} className="min-w-0 truncate">{label}</span>
        {steps.length > 0 && (
          <ChevronRight className={cn('size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
        )}
      </button>
      {/* Opens in one step, not animated: a growing list would outrun the chat's keep-at-bottom check. */}
      <ol id={panelId} hidden={!open} aria-label={t('chat.steps')} data-testid="thinking-steps" className="flex flex-col gap-0.5 ps-9 pb-1">
        {steps.map((s, i) => (
          <li key={`${i}:${s.label}`} data-state={s.state} className="flex min-h-7 items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', s.state === 'done' ? 'bg-success' : s.state === 'interrupted' ? 'bg-warning' : 'border border-muted-foreground/50')} />
            <span className={cn('min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]', s.state === 'done' && 'text-foreground/80')}>{s.label}</span>
            <span className="sr-only">{s.state === 'interrupted' ? m.replyNotice : t(s.state === 'done' ? 'chat.stepDone' : s.state === 'active' ? 'chat.stepActive' : 'chat.stepTodo')}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Blinking caret at the end of a reply that is still being written. */
export function StreamCaret() {
  const { t } = useTranslation()
  return (
    <span role="status" aria-label={t('chat.writing')} className="inline-block h-[1.05em] w-[2px] translate-y-[2px] animate-caret rounded-full bg-foreground/70 motion-reduce:animate-none" />
  )
}

/**
 * A task id inside message text (ui-spec C-22): a small chip with a status dot; tap opens the task, hover or focus
 * shows its state and the bot working on it (C-09 Tooltip, text only).
 */
export function TaskChip({ id, task, bot, onClick, onOpenChange, plain }: { plain?: boolean; id: string; task?: Task; bot?: Bot; onClick?: (id: string) => void; onOpenChange?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const tone = task ? taskStateMeta[displayState(task)]?.tone ?? 'neutral' : 'neutral'
  const state = task ? t(`taskState.${displayState(task)}`) : t('chat.taskChipUnknown')
  const who = task ? (task.botId ? t('chat.taskChipBot', { bot: bot?.name ?? task.botId }) : t('chat.taskChipNoBot')) : ''
  const label = [id, state, who].filter(Boolean).join(' · ')
  return (
    <Tooltip onOpenChange={onOpenChange}>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-task-chip={id}
            aria-label={label}
            onClick={() => onClick?.(id)}
            className={plain ? "relative rounded-sm whitespace-nowrap hover:underline focus-visible:ring-2 focus-visible:ring-ring" : "relative mx-0.5 inline-flex h-[1.4em] translate-y-[-1px] items-center gap-1 rounded-md bg-muted px-1.5 align-middle font-mono text-[0.8125em] leading-none whitespace-nowrap text-foreground outline-none transition-colors after:absolute after:top-1/2 after:left-1/2 after:h-11 after:min-w-11 after:w-full after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"}
          />
        }
      >
        {!plain && <span className={cn('size-1.5 shrink-0 rounded-full', task ? toneDot[tone] : 'border border-muted-foreground bg-transparent')} aria-hidden />}
        {id}
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">{state}</span>
        {who && <> · {who}</>}
        {task?.title && <span className="block text-muted-foreground">{task.title}</span>}
      </TooltipContent>
    </Tooltip>
  )
}
