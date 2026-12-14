import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { AlertTriangle, ChevronRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { StatusDot } from '@/components/common'
import { useDeleteBot, useRestoreBot, useTasks, useTeam, useUpdateBot } from '@/lib/queries'
import type { Bot, Task } from '@/lib/types'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'
import { displayState } from '@/lib/queue'

const finished = (t: Task) => t.state === 'done' || t.state === 'canceled'

/** The unfinished tasks a bot still has (deleting it waits for them), and how many tasks it has on record. */
export function useBotWork(bot: Bot) {
  const tasks = useTasks(bot.projectId)
  const list = tasks.data ?? []
  const active = list.filter((t) => !finished(t) && (t.botId === bot.id || t.id === bot.currentTaskId))
  const done = list.filter((t) => t.botId === bot.id).length
  return { active, done, loading: tasks.isPending }
}

export type DeletePhase = 'confirm' | 'blocked'

/**
 * Delete flow shared by the confirm dialog and the inline block in the bot sheet. The server has the final
 * word: when the bot got a task in the meantime it answers BOT_BUSY and the flow shows the blocked state.
 */
export function useDeleteFlow(bot: Bot, onDeleted: () => void) {
  const { t } = useTranslation()
  const { active } = useBotWork(bot)
  const del = useDeleteBot()
  const restore = useRestoreBot()
  const [phase, setPhase] = useState<DeletePhase | null>(null)
  const [error, setError] = useState('')
  const open = () => {
    setError('')
    setPhase(active.length ? 'blocked' : 'confirm')
  }
  const close = () => {
    if (!del.isPending) setPhase(null)
  }
  // mutateAsync, not mutate: the row unmounts as soon as the list refetches, and mutate's callbacks would be dropped.
  const confirm = async () => {
    setError('')
    try {
      await del.mutateAsync(bot.id)
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'BOT_BUSY') setPhase('blocked')
      else if (code === 'NOT_FOUND') {
        setPhase(null)
        onDeleted()
      } else setError(code && code !== 'HTTP' ? (e as Error).message : t('botDelete.failed'))
      return
    }
    setPhase(null)
    onDeleted()
    toast(t('botDelete.deleted', { name: bot.name }), {
      duration: 5000,
      action: {
        label: t('botDelete.undo'),
        onClick: () =>
          restore.mutateAsync(bot.id).then(
            () => toast(t('botDelete.restored', { name: bot.name })),
            (e: Error) => toast.error(e.message),
          ),
      },
    })
  }
  return { phase, error, pending: del.isPending, open, close, confirm }
}

/** The body of the confirm / blocked step. `inSheet` renders it as a block inside the bot sheet instead of a dialog. */
export function DeleteBotContent({
  bot,
  phase,
  error,
  pending,
  onConfirm,
  onClose,
  inSheet,
}: {
  bot: Bot
  phase: DeletePhase
  error: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
  inSheet?: boolean
}) {
  const { t } = useTranslation()
  const { active, done } = useBotWork(bot)
  const team = useTeam(bot.projectId)
  const update = useUpdateBot()
  const navigate = useNavigate()
  const openBot = useUi((s) => s.openBot)
  const Title = inSheet ? 'p' : DialogTitle
  const Desc = inSheet ? 'p' : DialogDescription
  const lastOfRole = (team.data ?? []).filter((b) => b.role === bot.role).length === 1

  if (phase === 'blocked') {
    return (
      <div className="space-y-3">
        <Title className="text-[17px] leading-snug font-semibold">{t('botDelete.blockedTitle', { name: bot.name })}</Title>
        <Desc className="text-[15px] text-muted-foreground">
          {t('botDelete.blockedDetail')}
          {bot.enabled ? t('botDelete.blockedDisable') : t('botDelete.blockedDisabled')}
        </Desc>
        <div className="flex flex-col gap-1.5">
          {active.map((task) => (
            <button
              key={task.id}
              className="flex min-h-12 w-full items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5 text-left hover:bg-accent"
              onClick={() => {
                onClose()
                openBot(null)
                navigate({ to: '/p/$pid/task/$tid', params: { pid: bot.projectId, tid: task.id } })
              }}
            >
              <span className="font-mono text-xs text-muted-foreground select-text">{task.id}</span>
              <span className="min-w-0 flex-1 truncate text-[15px]">{task.title}</span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <StatusDot tone="info" pulse />
                {t(`taskState.${displayState(task)}`)}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {bot.enabled && (
            <Button
              variant="outline"
              size="touch"
              disabled={update.isPending}
              onClick={() =>
                update.mutate(
                  { id: bot.id, patch: { enabled: false } },
                  {
                    onSuccess: () => {
                      onClose()
                      toast(t('botDelete.disabledAfterWork', { name: bot.name }))
                    },
                    onError: (e) => toast.error(e.message),
                  },
                )
              }
            >
              {t('botDelete.disable')}
            </Button>
          )}
          <Button size="touch" autoFocus onClick={onClose}>{t('botDelete.gotIt')}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <Title className="text-[17px] leading-snug font-semibold">{t('botDelete.confirmTitle', { name: bot.name })}</Title>
      <Desc className="text-[15px] text-muted-foreground">
        {t('botDelete.confirmDetail')}
        {done > 0 && t('botDelete.confirmHistory', { count: done, name: bot.name })}
      </Desc>
      {lastOfRole && (
        <Note tone="warn">{t('botDelete.lastOfRole', { role: t(`role.${bot.role}`), effect: t(`botDelete.effect.${bot.role}`) })}</Note>
      )}
      {error && <Note tone="err">{error}</Note>}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="outline" size="touch" autoFocus disabled={pending} onClick={onClose}>{t('botDelete.keep')}</Button>
        <Button size="touch" className="bg-destructive text-white hover:bg-destructive/90" aria-busy={pending || undefined} disabled={pending} onClick={onConfirm}>
          {pending ? (
            <>
              <Loader2 className="animate-spin" />
              {t('botDelete.deleting')}
            </>
          ) : error ? t('botDelete.retry') : t('botDelete.delete')}
        </Button>
      </div>
    </div>
  )
}

export function Note({ tone, children, className }: { tone?: 'warn' | 'err' | 'info'; children: React.ReactNode; className?: string }) {
  return (
    <div role={tone === 'err' ? 'alert' : undefined} className={cn('flex items-start gap-2 rounded-lg px-3 py-2.5 text-[13px]', tone === 'err' ? 'bg-destructive/10' : 'bg-muted', className)}>
      <AlertTriangle className={cn('mt-0.5 size-4 shrink-0', tone === 'err' ? 'text-destructive' : tone === 'warn' ? 'text-warning' : 'text-muted-foreground')} />
      <span>{children}</span>
    </div>
  )
}

/** Confirm dialog for deleting a bot from the team list. */
export function DeleteBotDialog({ bot, flow }: { bot: Bot; flow: ReturnType<typeof useDeleteFlow> }) {
  return (
    <Dialog open={flow.phase !== null} onOpenChange={(o) => !o && flow.close()}>
      <DialogContent role="alertdialog" showCloseButton={false} className="sm:max-w-md">
        {flow.phase && <DeleteBotContent bot={bot} phase={flow.phase} error={flow.error} pending={flow.pending} onConfirm={flow.confirm} onClose={flow.close} />}
      </DialogContent>
    </Dialog>
  )
}
