import { useDraft, useUi } from '@/store/ui'
import { InstanceOptions } from '@/components/api-engines'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { MemberAvatar } from '@/components/bot/avatar'
import { useCreateTask } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { Bot } from '@/lib/types'

const NEW_TASK_EVENT = 'cadora:new-task'

/**
 * 转任务 from a chat message: fill the new-task draft and open the sheet when this project's button is mounted.
 * Returns false when no sheet is on screen; the draft is kept for the next time the sheet opens.
 */
export function openNewTask(projectId: string, title: string, brief: string) {
  useUi.getState().setDraft(`new-task:${projectId}:title`, title)
  useUi.getState().setDraft(`new-task:${projectId}:brief`, brief)
  const event = new CustomEvent(NEW_TASK_EVENT, { detail: projectId, cancelable: true })
  return !window.dispatchEvent(event)
}

/** Hand a task to a dev bot directly (M1). Later PM creates tasks from the conversation. */
/** `headless` renders only the sheet; the group page mounts one so 转任务 works from the chat tab too. */
export function NewTaskButton({ projectId, bots, iconOnly = false, headless }: { projectId: string; bots: Bot[]; iconOnly?: boolean; headless?: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const devs = bots.filter((b) => b.role === 'dev' && b.engineKey)
  const [title, setTitle] = useDraft(`new-task:${projectId}:title`)
  const [brief, setBrief] = useDraft(`new-task:${projectId}:brief`)
  const [bot, setBot] = useState<string>('')
  const [instanceId, setInstance] = useState('')
  const create = useCreateTask(projectId)
  // '' (the default) hands the task to the bot pool.
  const chosen = bot
  useEffect(() => {
    if (!headless) return
    const open = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== projectId) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener(NEW_TASK_EVENT, open)
    return () => window.removeEventListener(NEW_TASK_EVENT, open)
  }, [headless, projectId])
  return (
    <>
      {!headless && <Button variant={iconOnly ? 'ghost' : 'outline'} size={iconOnly ? 'icon-touch' : 'touch'} aria-label={t('group.newTask')}
        className={iconOnly ? undefined : 'max-[769px]:p-0 h-8 text-sm font-semibold [@media(pointer:coarse)]:h-11'} onClick={() => setOpen(true)}>
        <Plus />
        {!iconOnly && <span className="max-[769px]:sr-only">{t('group.newTask')}</span>}
      </Button>}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <form
            className="space-y-5 px-4 pt-5"
            onSubmit={(e) => {
              e.preventDefault()
              create.mutate(
                { title, brief, bot: chosen, instanceId },
                {
                  onSuccess: () => {
                    toast.success(t('group.created'))
                    setOpen(false)
                    setTitle('')
                    setBrief('')
                    setInstance('')
                  },
                  onError: (err) => toast.error(err.message),
                },
              )
            }}
          >
            <div>
              <SheetTitle className="text-[17px] font-semibold">{t('group.newTask')}</SheetTitle>
              <SheetDescription className="text-[13px]">{t('group.newTaskHint')}</SheetDescription>
            </div>
            {devs.length === 0 ? (
              <p className="text-[15px] text-muted-foreground">{t('group.noDevBot')}</p>
            ) : (
              <>
                <div className="space-y-1">
                  <label htmlFor="task-title" className="text-[13px] text-muted-foreground">{t('group.taskTitle')}</label>
                  <input id="task-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
                </div>
                <div className="space-y-1">
                  <label htmlFor="task-brief" className="text-[13px] text-muted-foreground">{t('group.taskBrief')}</label>
                  <textarea id="task-brief" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} aria-describedby="task-brief-hint" className="w-full resize-none rounded-lg border bg-card px-3 py-2.5 outline-none [field-sizing:content] focus-visible:ring-3 focus-visible:ring-ring/50" />
                  <p id="task-brief-hint" className="text-xs text-muted-foreground">{t('group.taskBriefHint')}</p>
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-[13px] text-muted-foreground">{t('group.taskBot')}</legend>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={chosen === ''}
                      onClick={() => setBot('')}
                      className={cn('flex h-11 items-center rounded-full border px-3 text-[13px]', chosen === '' ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-accent')}
                    >
                      {t('group.taskBotAuto')}
                    </button>
                    {devs.map((b) => (
                      <button
                        type="button"
                        key={b.id}
                        aria-pressed={chosen === b.id}
                        onClick={() => setBot(b.id)}
                        className={cn('flex h-11 items-center gap-2 rounded-full border pr-3 pl-1.5 text-[13px]', chosen === b.id ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-accent')}
                      >
                        <MemberAvatar bot={b} size={30} />
                        {b.name} · {b.engine}
                      </button>
                    ))}
                  </div>
                  {chosen === '' && <p className="text-xs text-muted-foreground">{t('group.taskBotAuto')}：{t('group.taskBotAutoHint')}</p>}
                </fieldset>
                <InstanceOptions value={instanceId} select={id => setInstance(id === instanceId ? '' : id)} />
                <Button type="submit" size="touch" className="w-full" disabled={!title.trim() || create.isPending}>
                  {t('group.create')}
                </Button>
              </>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
