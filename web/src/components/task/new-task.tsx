import { useDraft, useUi } from '@/store/ui'
import { Combobox } from '@/components/ui/combobox'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'
import { Action, Control, Field, FormOverlay } from '@/components/patterns'
import { useCreateTask, useEngines } from '@/lib/queries'
import { instanceStatus, unavailable, type Bot } from '@/lib/types'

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
  const engines = useEngines()
  const apis = (engines.data ?? []).filter(e => e.instance)
  const formId = `new-task-${projectId}`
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
    <FormOverlay
      open={open}
      onOpenChange={setOpen}
      title={t('group.newTask')}
      footer={devs.length === 0 ? undefined : <>
        <Action variant="secondary" size="responsive" onClick={() => setOpen(false)}>取消</Action>
        <Action type="submit" form={formId} variant="primary" size="responsive" disabled={!title.trim()} busy={create.isPending}>{t('group.create')}</Action>
      </>}
      trigger={headless ? undefined : (
        <Action variant="primary" {...triggerIcon}>
          <Plus />
          {!iconOnly && <span>{t('group.newTask')}</span>}
        </Action>
      )}
    >
      <form
        id={formId}
        className="flex flex-col gap-(--ui-space-16)"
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
        {devs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('group.noDevBot')}</p>
        ) : (
          <>
            <div className="grid gap-(--ui-space-16)">
              <Field id="task-title" label="任务标题">
                <Control kind="input" required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
              </Field>
              <Field id="task-brief" label={t('group.taskBrief')}>
                <Control kind="textarea" rows={3} placeholder={t('group.taskBriefHint')} value={brief} onChange={e => setBrief(e.target.value)} />
              </Field>
            </div>
            <Field id={`task-bot-${projectId}`} label={t('group.taskBot')}>
              <Combobox id={`task-bot-${projectId}`} value={chosen || 'auto'} onChange={v => setBot(v === 'auto' ? '' : v)}
                options={[{ value: 'auto', label: '自动分配 · 开发成员' }, ...devs.map(b => ({ value: b.id, label: `${b.name} · ${b.engine}` }))]} />
            </Field>
            {apis.length > 0 && (
              <Field id={`task-instance-${projectId}`} label="引擎实例">
                <Combobox id={`task-instance-${projectId}`} value={instanceId || 'default'} onChange={v => setInstance(v === 'default' ? '' : v)}
                  options={[{ value: 'default', label: '跟随成员默认值' }, ...apis.map(e => ({ value: e.key, label: unavailable(e) ? `${e.label} · ${instanceStatus(e)}` : e.label }))]} />
              </Field>
            )}
          </>
        )}
      </form>
    </FormOverlay>
  )
}
