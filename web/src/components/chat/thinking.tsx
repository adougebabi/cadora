import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronRight, Loader2 } from 'lucide-react'
import { taskStateMeta, toneDot } from '@/lib/status'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Bot, ProgressMessage, Task } from '@/lib/types'
import { ChatCard, ChatCardInset, cardRowClass } from './card'

/**
 * PM's processing steps as a live list in a C-20 card (ui-spec C-22): open while PM works, each step ticked as it
 * finishes, folded to a one-line summary when done. Once the reader opens or closes it, their choice wins.
 */
export function ThinkingSteps({ m }: { m: ProgressMessage }) {
  const { t } = useTranslation()
  const panelId = useId()
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? !m.done
  const total = m.steps.length
  const activeIndex = m.steps.findIndex((s) => s.state === 'active')
  const active = m.steps[activeIndex]
  const doneCount = m.steps.filter((s) => s.state === 'done').length
  return (
    <ChatCard busy={!m.done} className="max-w-[30rem]">
      <ChatCardInset className="gap-0 pt-1.5 lg:gap-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setChoice(!open)}
          data-testid="thinking-toggle"
          className={cn(cardRowClass, 'items-start bg-transparent py-2.5 select-none')}
        >
          <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden>
            {m.done ? <Check className="size-4 text-success" /> : <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug">
            {m.done ? (
              <>
                <span className="text-xs">{t('chat.stepsDone', { total })}</span>
                {m.summary && <span className="font-medium text-foreground [overflow-wrap:anywhere]">{m.summary}</span>}
              </>
            ) : (
              <>
                <span className="text-xs tabular-nums">{t('chat.stepsLive', { n: Math.max(activeIndex, doneCount) + 1, total })}</span>
                <span className="font-medium text-foreground [overflow-wrap:anywhere]">{active?.label ?? t('chat.thinking')}</span>
              </>
            )}
          </span>
          <ChevronRight className={cn('mt-0.5 size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
        </button>
        <div
          id={panelId}
          aria-hidden={!open}
          inert={!open}
          className={cn('grid transition-[grid-template-rows] duration-240 motion-reduce:transition-none', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}
        >
          <div className="min-h-0 overflow-hidden">
            <ol aria-label={t('chat.steps')} data-testid="thinking-steps" className="flex flex-col gap-0.5 px-3 pt-0.5 pb-2">
              {m.steps.map((s, i) => (
                <li key={`${i}:${s.label}`} data-state={s.state} className="flex min-h-8 items-center gap-2.5 text-[13px]">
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
                  <span className="sr-only">{t(s.state === 'done' ? 'chat.stepDone' : s.state === 'active' ? 'chat.stepActive' : 'chat.stepTodo')}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </ChatCardInset>
    </ChatCard>
  )
}

function StepIcon({ state }: { state: ProgressMessage['steps'][number]['state'] }) {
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
export function TaskChip({ id, task, bot, onClick }: { id: string; task?: Task; bot?: Bot; onClick?: (id: string) => void }) {
  const { t } = useTranslation()
  const tone = task ? taskStateMeta[task.state]?.tone ?? 'neutral' : 'neutral'
  const state = task ? t(`taskState.${task.state}`) : t('chat.taskChipUnknown')
  const who = task ? (task.botId ? t('chat.taskChipBot', { bot: bot?.name ?? task.botId }) : t('chat.taskChipNoBot')) : ''
  const label = [id, state, who].filter(Boolean).join(' · ')
  return (
    <Tooltip>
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

const TASK_ID = /\b(T-\d+)\b/

/** Splits plain text into strings and task chips; used through MarkdownReferences so code and links stay as-is. */
export function taskReferences(
  taskById: Map<string, Task>,
  lookup: (id: string) => Bot | undefined,
  onTaskClick?: (id: string) => void,
): (text: string) => ReactNode {
  return (text) => {
    const parts = text.split(new RegExp(TASK_ID.source, 'g'))
    if (parts.length === 1) return text
    return parts.map((part, i) => {
      if (i % 2 === 0) return part
      const task = taskById.get(part)
      return <TaskChip key={i} id={part} task={task} bot={task?.botId ? lookup(task.botId) : undefined} onClick={onTaskClick} />
    })
  }
}
