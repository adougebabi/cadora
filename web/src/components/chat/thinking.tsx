import { ChatCard } from './card'
import { useTranslation } from 'react-i18next'
import { taskStateMeta, toneDot } from '@/lib/status'
import { cn } from '@/lib/utils'
import { BotAvatar } from '@/components/bot/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Bot, Task } from '@/lib/types'
import { displayState } from '@/lib/queue'
import { stageBotId, stageLabel } from '@/lib/stage-bot'

/** The current step on the chat background, shared by PM and project chats (design T-365). */
export function ThinkingLine({ step, bot, name, group }: { step?: string; bot?: Bot; name: string; group?: boolean }) {
  const { t } = useTranslation()
  const label = step ?? t('chat.thinkingNow')
  const avatar = <BotAvatar bot={bot} role={bot?.role ?? 'pm'} mood="thinking" size={28} />
  const content = <span data-testid="thinking-label" title={label} className="shimmer-text min-w-0 truncate font-medium">{label}</span>
  if (group) return (
    <div role="status" data-testid="thinking-line" data-state="running" className="chat-bot-row flex items-center">
      <span data-slot="thinking-avatar" aria-hidden className="chat-bot-avatar w-8 shrink-0">{avatar}</span>
      <div className="chat-bot-content flex-1 min-w-0">
        <ChatCard>
          <span className="sr-only">{name}：</span>
          {content}
        </ChatCard>
      </div>
    </div>
  )
  return (
    <div role="status" data-testid="thinking-line" data-state="running" className="flex h-11 min-w-0 items-center gap-2 text-base leading-6">
      <span className="sr-only">{name}：</span>
      <span data-slot="thinking-avatar" aria-hidden className="inline-flex size-7 shrink-0">
        {avatar}
      </span>
      {content}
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
  const stageBot = task && stageBotId(task)
  const stage = task && stageLabel(task)
  const who = task ? (stageBot ? (stage ? `${stage} · ${bot?.name ?? stageBot}` : t('chat.taskChipBot', { bot: bot?.name ?? stageBot })) : t('chat.taskChipNoBot')) : ''
  const label = [id, state, who].filter(Boolean).join(' · ')
  return (
    <Tooltip onOpenChange={onOpenChange}>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-task-chip={id}
            data-task-link={onClick ? '' : undefined}
            data-chip={plain ? undefined : ''}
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
