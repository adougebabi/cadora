import { useDraft, useUi } from '@/store/ui'
import { InstanceOptions } from '@/components/api-engines'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { Action, Chip, Control, Field } from '@/components/patterns'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { MemberAvatar } from '@/components/bot/avatar'
import { useCreateTask } from '@/lib/queries'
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
  const triggerIcon = iconOnly ? { iconOnly: true, 'aria-label': t('group.newTask') } as const : {}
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
      {!headless && <Action variant={iconOnly ? 'ghost' : 'secondary'} {...triggerIcon} onClick={() => setOpen(true)}>
        <Plus />
        {!iconOnly && <span>{t('group.newTask')}</span>}
      </Action>}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <form
            className="grid gap-6 px-4 pt-5"
            onSubmit={(e) => {
              e.preventDefault()
              if (create.isPending || !title.trim()) return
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
                <div>
                  <Field id="task-title" label={t('group.taskTitle')}>
                    <Control kind="input" required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
                  </Field>
                  <Field id="task-brief" label={t('group.taskBrief')} hint={t('group.taskBriefHint')}>
                    <Control kind="textarea" rows={4} value={brief} onChange={e => setBrief(e.target.value)} />
                  </Field>
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-[13px] text-muted-foreground">{t('group.taskBot')}</legend>
                  <div className="flex flex-wrap gap-2">
                    <Chip pressed={chosen === ''} onPressedChange={() => setBot('')}>
                      {t('group.taskBotAuto')}
                    </Chip>
                    {devs.map((b) => (
                      <Chip key={b.id} pressed={chosen === b.id} onPressedChange={() => setBot(b.id)}>
                        <MemberAvatar bot={b} size={30} />
                        {b.name} · {b.engine}
                      </Chip>
                    ))}
                  </div>
                  {chosen === '' && <p className="text-xs text-muted-foreground">{t('group.taskBotAuto')}：{t('group.taskBotAutoHint')}</p>}
                </fieldset>
                <InstanceOptions value={instanceId} select={id => setInstance(id === instanceId ? '' : id)} />
                <Action type="submit" variant="primary" disabled={!title.trim()} busy={create.isPending}>
                  {t('group.create')}
                </Action>
              </>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
