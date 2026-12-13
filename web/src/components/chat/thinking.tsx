import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Check, ChevronRight, Loader2 } from 'lucide-react'
import { taskStateMeta, toneDot } from '@/lib/status'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Bot, ProgressMessage, Task } from '@/lib/types'

/**
 * A bot's processing steps as one borderless live line under the newest message (ui-design-language 一.4):
 * pulsing avatar · "<name> 正在思考 · <current step> (第 n/total 步) ▸". Folded by default, also while the bot works;
 * tapping the line opens the steps in place, lightly, without a card.
 */
export function ThinkingSteps({ m, name, avatar }: { m: ProgressMessage; name?: string; avatar?: ReactNode }) {
  const { t } = useTranslation()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const total = m.steps.length
  const activeIndex = m.steps.findIndex((s) => s.state === 'active')
  const active = m.steps[activeIndex]
  const doneCount = m.steps.filter((s) => s.state === 'done').length
  const executing = !m.done && m.conversationId.startsWith('pm:')
  const who = name ?? 'PM Bot'
  return (
    <div data-testid="thinking-line" aria-busy={!m.done || undefined} className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        data-testid="thinking-toggle"
        className="group flex min-h-11 max-w-full items-center gap-2 rounded-full pe-2 text-start text-[13px] text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="relative flex size-6 shrink-0 items-center justify-center" aria-hidden>
          <span className={cn('relative flex rounded-full', !m.done && 'animate-pulse ring-2 ring-primary/25 motion-reduce:animate-none')}>
            {executing ? <span className="size-2 rounded-full bg-primary" /> : avatar ?? <span className="size-6 rounded-full bg-muted" />}
          </span>
        </span>
        <span className={cn('min-w-0', !m.replyNotice && 'truncate')}>
          <span className="font-medium text-foreground">{who}</span>
          {m.replyNotice ? ` · ${m.replyNotice}` : m.done ? (
            <>
              {' '}{t('chat.stepsDone', { total })}
              {m.summary && <> · {m.summary}</>}
            </>
          ) : (
            <>
              {' '}{executing ? '正在执行' : t('chat.thinkingNow')}
              {active?.label && <> · {active.label}</>}
              {total > 0 && <span className="tabular-nums"> {t('chat.stepOf', { n: Math.max(activeIndex, doneCount) + 1, total })}</span>}
            </>
          )}
        </span>
        <ChevronRight className={cn('size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
      </button>
      {/* Opens in one step, not animated: a growing list would outrun the chat's keep-at-bottom check. */}
      <ol id={panelId} hidden={!open} aria-label={t('chat.steps')} data-testid="thinking-steps" className="flex flex-col gap-0.5 ps-8 pb-1">
        {m.steps.map((s, i) => (
          <li key={`${i}:${s.label}`} data-state={s.state} className="flex min-h-7 items-center gap-2.5 text-[13px]">
            <StepIcon state={s.state} />
            <span
              className={cn(
                'min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]',
                s.state === 'active' && 'font-medium text-foreground',
                s.state === 'done' && 'text-foreground/80',
                s.state === 'todo' && 'text-muted-foreground/70',
              )}
            >
              {s.label}
            </span>
            <span className="sr-only">{s.state === 'interrupted' ? m.replyNotice : t(s.state === 'done' ? 'chat.stepDone' : s.state === 'active' ? 'chat.stepActive' : 'chat.stepTodo')}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function StepIcon({ state }: { state: ProgressMessage['steps'][number]['state'] }) {
  if (state === 'interrupted') return <CircleAlert className="size-5 shrink-0 text-warning" aria-hidden />
  if (state === 'done')
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground" aria-hidden>
        <Check className="size-3" strokeWidth={3} />
      </span>
    )
  if (state === 'active')
    return (
      <span className="flex size-5 shrink-0 items-center justify-center text-foreground" aria-hidden>
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
      </span>
    )
  return (
    <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden>
      <span className="size-3.5 rounded-full border-[1.5px] border-muted-foreground/45" />
    </span>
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
export function TaskChip({ id, task, bot, onClick, onOpenChange }: { id: string; task?: Task; bot?: Bot; onClick?: (id: string) => void; onOpenChange?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const tone = task ? taskStateMeta[task.state]?.tone ?? 'neutral' : 'neutral'
  const state = task ? t(`taskState.${task.state}`) : t('chat.taskChipUnknown')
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
            className="relative mx-0.5 inline-flex h-[1.4em] translate-y-[-1px] items-center gap-1 rounded-md bg-muted px-1.5 align-middle font-mono text-[0.8125em] leading-none whitespace-nowrap text-foreground outline-none transition-colors after:absolute after:top-1/2 after:left-1/2 after:h-11 after:min-w-11 after:w-full after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
          />
        }
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', task ? toneDot[tone] : 'border border-muted-foreground bg-transparent')} aria-hidden />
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
