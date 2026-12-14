import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Check, ChevronRight, Loader2 } from 'lucide-react'
import { taskStateMeta, toneDot } from '@/lib/status'
import { cn } from '@/lib/utils'
import { BotAvatar } from '@/components/bot/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Bot, ProgressMessage, Task } from '@/lib/types'

/**
 * A bot's thinking process as a single-line pill (T-365):
 * - Running: left bot small avatar (subtle 2s working motion, <= 2px) + current active step text with 1.8s left-to-right text shimmer.
 * - Done: collapsed to a single line "已完成 N 步" with avatar; clicking expands the full step list, clicking again collapses it.
 */
export function ThinkingSteps({ m, bot, name }: { m: ProgressMessage; bot?: Bot; name?: string }) {
  const { t } = useTranslation()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const total = m.steps.length
  const activeIndex = m.steps.findIndex((s) => s.state === 'active')
  const active = m.steps[activeIndex]
  const running = !m.done && !m.replyNotice
  const who = bot?.name ?? name ?? 'PM Bot'
  const currentLabel = active?.label || m.steps.find((s) => s.state === 'todo')?.label || t('chat.thinkingNow')
  const doneLabel = t('chat.stepsDone', { total })
  const canExpand = total > 0
  const showChevron = canExpand && (!running || open)
  const ariaLabel = m.replyNotice ? `${who}：${m.replyNotice}` : m.done ? `${who}：${doneLabel}` : `${who}：${currentLabel}`

  return (
    <div data-testid="thinking-line" data-state={running ? 'running' : m.replyNotice ? 'interrupted' : 'done'} aria-busy={running || undefined} className="min-w-0 max-w-full">
      <button
        type="button"
        aria-expanded={canExpand ? open : undefined}
        aria-controls={canExpand ? panelId : undefined}
        aria-label={ariaLabel}
        onClick={() => canExpand && setOpen((v) => !v)}
        data-testid="thinking-toggle"
        className={cn(
          'group relative inline-flex min-h-10 max-w-full items-center gap-2 rounded-full border border-border/55 bg-card ps-2.5 text-start text-sm leading-5 outline-none select-none',
          'shadow-[0_1px_2px_rgb(0_0_0/0.04),0_2px_8px_-2px_rgb(0_0_0/0.06)]',
          'dark:border-white/10 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_2px_8px_-2px_rgb(0_0_0/0.3)]',
          'transition-colors duration-150 hover:border-border/90 focus-visible:ring-3 focus-visible:ring-ring/50',
          'active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-none',
          'after:absolute after:-inset-y-[2px] after:inset-x-0',
          showChevron ? 'pe-3' : 'pe-4',
          m.done && !m.replyNotice ? 'text-muted-foreground hover:text-foreground' : 'text-foreground',
        )}
      >
        <span
          data-slot="thinking-avatar"
          data-working={running ? 'true' : undefined}
          className="inline-flex size-6 shrink-0 items-center justify-center"
        >
          <span className={cn('inline-flex', running && 'thinking-avatar-working')}>
            <BotAvatar bot={bot} role={bot?.role ?? 'pm'} mood={running ? 'thinking' : 'idle'} size={24} />
          </span>
        </span>
        {m.replyNotice ? (
          <span data-testid="thinking-label" className="inline-flex min-w-0 items-center gap-1.5 text-warning">
            <CircleAlert className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{m.replyNotice}</span>
          </span>
        ) : m.done ? (
          <span data-testid="thinking-label" className="min-w-0 truncate tabular-nums">
            {doneLabel}
          </span>
        ) : (
          <span data-testid="thinking-label" title={currentLabel} className="shimmer-text min-w-0 truncate font-medium">
            {currentLabel}
          </span>
        )}
        {showChevron && (
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground/75 transition-transform duration-200 motion-reduce:transition-none',
              open && 'rotate-90',
            )}
            aria-hidden
          />
        )}
      </button>
      {/* Opens in one step, not animated: a growing list would outrun the chat's keep-at-bottom check. */}
      {canExpand && (
        <div
          id={panelId}
          hidden={!open}
          className="mt-2 w-fit max-w-full rounded-2xl border border-border/55 bg-card px-3.5 py-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:border-white/10"
        >
          <ol aria-label={t('chat.steps')} data-testid="thinking-steps" className="flex flex-col gap-1">
            {m.steps.map((s, i) => (
              <li key={`${i}:${s.label}`} data-state={s.state} className="flex min-h-7 items-center gap-2.5 text-[13px]">
                <StepIcon state={s.state} />
                <span
                  className={cn(
                    'min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]',
                    s.state === 'active' && 'font-medium text-foreground',
                    s.state === 'done' && 'text-foreground/85',
                    s.state === 'todo' && 'text-muted-foreground/75',
                  )}
                >
                  {s.label}
                </span>
                <span className="sr-only">
                  {s.state === 'interrupted' ? m.replyNotice : t(s.state === 'done' ? 'chat.stepDone' : s.state === 'active' ? 'chat.stepActive' : 'chat.stepTodo')}
                </span>
              </li>
            ))}
          </ol>
          {m.done && m.summary && (
            <p className="mt-2 border-t border-border/50 pt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {m.summary}
            </p>
          )}
        </div>
      )}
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
export function TaskChip({ id, task, bot, onClick, onOpenChange, plain }: { plain?: boolean; id: string; task?: Task; bot?: Bot; onClick?: (id: string) => void; onOpenChange?: (open: boolean) => void }) {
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
