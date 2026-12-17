import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { Action, ActionRow, Badge, Control, Tag } from '@/components/patterns'
import { Label } from '@/components/ui/label'
import { cleanLabel, distinctLabels, labelKey, MAX_LABEL_LENGTH, MAX_TASK_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { useSaveTaskLabels, useTaskLabelChoices } from '@/lib/queries'

function isPlatformLabel(label: string) {
  return labelKey(label) === 'pc' || label === '手机'
}

export function CardLabels({ labels, variant = 'board' }: {
  labels?: string[]
  variant?: 'board' | 'detail' | 'chat'
}) {
  const { t } = useTranslation()
  if (!labels?.length) return null
  const ordinary = labels.filter(label => !isPlatformLabel(label)).slice(0, 2)
  const visible = labels.filter(label => variant === 'detail' || isPlatformLabel(label) ||
    (variant === 'board' && ordinary.includes(label)))
  if (!visible.length) return null
  const remaining = variant === 'board' ? labels.length - visible.length : 0
  return (
    <span role="group" aria-label={t('labels.title')} className={cn(
      'flex min-w-0 max-w-full flex-wrap items-center gap-1',
      variant === 'chat' && 'max-sm:basis-full',
    )}>
      {visible.map((label) => (
        <Badge key={label} tone="neutral" className="min-w-0">
          <span className="truncate" title={label}>{label}</span>
        </Badge>
      ))}
      {remaining > 0 && (
        <Badge tone="neutral" className="tabular-nums">
          <span aria-label={t('labels.more', { count: remaining })}>+{remaining}</span>
        </Badge>
      )}
    </span>
  )
}

export function TaskLabels({ taskId, projectId, labels = [] }: { taskId: string; projectId: string; labels?: string[] }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string[] | null>(null)
  const [input, setInput] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [saved, setSaved] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)
  const removeRefs = useRef(new Map<string, HTMLButtonElement>())
  const id = useId()
  const save = useSaveTaskLabels(projectId, taskId)
  const choices = useTaskLabelChoices(projectId, draft !== null)
  const current = draft ?? labels
  const suggestions = choices.data
    ? distinctLabels([...choices.data.presets, ...choices.data.custom]).filter(
        (choice) => !current.some((label) => labelKey(label) === labelKey(choice)),
      )
    : []

  function beginEdit() {
    setSaved(false)
    setDraft(labels)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  function endEdit(wasSaved: boolean) {
    setDraft(null)
    setInput('')
    setFieldError('')
    setSaved(wasSaved)
    save.reset()
    requestAnimationFrame(() => editRef.current?.focus())
  }

  function withNewLabel(requireName: boolean) {
    const label = cleanLabel(input)
    if (!label && !requireName) return current
    let error = ''
    if (!label) error = 'required'
    else if ([...label].length > MAX_LABEL_LENGTH) error = 'tooLong'
    else if (current.some((item) => labelKey(item) === labelKey(label))) error = 'duplicate'
    else if (current.length >= MAX_TASK_LABELS) error = 'tooMany'
    if (error) {
      setFieldError(t(`labels.${error}`))
      inputRef.current?.focus()
      return
    }
    return [...current, label]
  }

  function addLabel() {
    const next = withNewLabel(true)
    if (!next) return
    setDraft(next)
    setInput('')
    setFieldError('')
    inputRef.current?.focus()
  }

  function removeLabel(label: string, index: number) {
    const neighbor = current[index + 1] ?? current[index - 1]
    const nextFocus = removeRefs.current.get(neighbor) ?? inputRef.current
    nextFocus?.focus()
    setDraft(current.filter((item) => item !== label))
    setFieldError('')
  }

  return (
    <section aria-label={t('labels.title')} className="space-y-2">
      {!draft ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1 text-[13px]">
          <span>{t('labels.title')}</span>
          <CardLabels labels={labels} variant="detail" />
          <Action ref={editRef} variant="ghost" size="compact" onClick={beginEdit}>
            {t('labels.edit')}
          </Action>
        </div>
      ) : <div className="flex flex-wrap items-center gap-x-2">
        <h3 className="text-[13px] font-medium">{t('labels.title')}</h3>
        {current.length > 0 && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="list" aria-label={t('labels.title')}>
            {current.map((label, index) => (
              <div key={label} role="listitem" className="min-w-0 max-w-full">
                <Tag
                  label={label}
                  removeLabel={t('labels.remove', { label })}
                  removeDisabled={save.isPending}
                  removeRef={(button) => {
                    if (button) removeRefs.current.set(label, button)
                    else removeRefs.current.delete(label)
                  }}
                  onRemove={() => removeLabel(label, index)}
                />
              </div>
            ))}
          </div>
        )}
      </div>}
      {saved && <p role="status" className="text-[13px] text-muted-foreground">{t('labels.saved')}</p>}
      {draft && (
        <form
          className="grid max-w-md gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (save.isPending) return
            const next = withNewLabel(false)
            if (next) save.mutate(next, { onSuccess: () => endEdit(true) })
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={id}>{t('labels.name')}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Control
                kind="input"
                ref={inputRef}
                id={id}
                list={`${id}-choices`}
                value={input}
                className="flex-[1_1_9rem]"
                aria-invalid={!!fieldError}
                aria-describedby={fieldError ? `${id}-error` : undefined}
                disabled={save.isPending}
                onChange={(event) => {
                  setInput(event.target.value)
                  setFieldError('')
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || save.isPending || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                  event.preventDefault()
                  addLabel()
                }}
              />
              <datalist id={`${id}-choices`}>
                {suggestions.map((label) => <option key={label} value={label} />)}
              </datalist>
              <Action disabled={save.isPending} onClick={addLabel}>
                {t('labels.add')}
              </Action>
            </div>
            {fieldError && <LabelError id={`${id}-error`}>{fieldError}</LabelError>}
          </div>
          {save.isError && <LabelError>{t('labels.saveFailed', { reason: save.error.message })}</LabelError>}
          <ActionRow
            others={[{
              variant: 'ghost',
              disabled: save.isPending,
              onClick: () => endEdit(false),
              children: t('labels.cancel'),
            }]}
            primary={{
              type: 'submit',
              busy: save.isPending,
              children: t(save.isError ? 'labels.retry' : 'labels.save'),
            }}
          />
        </form>
      )}
    </section>
  )
}

function LabelError({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="[overflow-wrap:anywhere]">{children}</span>
    </p>
  )
}
