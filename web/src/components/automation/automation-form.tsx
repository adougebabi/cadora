import { useId, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { Check, CircleAlert } from 'lucide-react'
import { Action, Control, Field, ModalDialog } from '@/components/patterns'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/lib/http'
import { useCreateAutomation, useUpdateAutomation } from '@/lib/queries'
import type { AutomationInput, AutomationItem, AutomationSchedule } from '@/lib/types'

const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const
const requiredTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const periods: Record<AutomationSchedule['kind'], string> = { daily: '每天', weekly: '每周', interval: '每隔' }
const targets: Record<AutomationInput['target'], string> = { pm: 'PM 私聊', group: '项目群聊' }

function initialDraft(item?: AutomationItem) {
  const schedule = item?.schedule
  return {
    name: item?.name ?? '',
    kind: schedule?.kind ?? 'daily',
    at: schedule && 'at' in schedule ? schedule.at : '09:00',
    weekdays: schedule?.kind === 'weekly' ? schedule.weekdays : [],
    minutes: schedule?.kind === 'interval' ? String(schedule.minutes) : '30',
    prompt: item?.prompt ?? '',
    target: item?.target ?? 'pm',
    enabled: item?.enabled ?? true,
  } satisfies Omit<AutomationInput, 'schedule'> & { kind: AutomationSchedule['kind']; at: string; weekdays: number[]; minutes: string }
}

type Draft = ReturnType<typeof initialDraft>

function validate(draft: Draft) {
  const minutes = Number(draft.minutes)
  return {
    name: !draft.name.trim() ? '请填写名称' : [...draft.name.trim()].length > 20 ? '名称最多 20 个字' : undefined,
    at: draft.kind !== 'interval' && !requiredTime.test(draft.at) ? '请输入 00:00–23:59 的时间（HH:MM）' : undefined,
    weekdays: draft.kind === 'weekly' && !draft.weekdays.length ? '请至少选择一天' : undefined,
    minutes: draft.kind === 'interval' && (!Number.isInteger(minutes) || minutes < 30 || minutes > 10080)
      ? '间隔必须是 30–10080 分钟之间的整数' : undefined,
    prompt: !draft.prompt.trim() ? '请填写要做什么' : [...draft.prompt].length > 2000 ? '要做什么最多 2000 个字' : undefined,
  }
}

function toInput({ name, kind, at, weekdays, minutes, prompt, target, enabled }: Draft): AutomationInput {
  const schedule: AutomationSchedule = kind === 'interval' ? { kind, minutes: Number(minutes) }
    : kind === 'weekly' ? { kind, at, weekdays } : { kind, at }
  return { name: name.trim(), schedule, prompt, target, enabled }
}

function ErrorMessage({ children }: { children: string }) {
  return <span className="flex items-start gap-(--ui-space-4) [overflow-wrap:anywhere]">
    <CircleAlert aria-hidden className="size-(--ui-space-16) shrink-0" />
    {children}
  </span>
}

export function AutomationForm({ projectId, item, trigger }: { projectId: string; item?: AutomationItem; trigger: ReactElement }) {
  const formId = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(() => initialDraft(item))
  const [attempted, setAttempted] = useState(false)
  const create = useCreateAutomation(projectId)
  const update = useUpdateAutomation(projectId, item?.id ?? '')
  const save = item ? update : create
  const errors: Partial<ReturnType<typeof validate>> = attempted ? validate(draft) : {}
  const serverMessage = save.error instanceof ApiError && save.error.status === 400 &&
    /\p{Script=Han}/u.test(save.error.message) ? save.error.message : undefined
  const saveError = save.isError ? serverMessage ?? '保存自动化时出错了，请重试' : undefined

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (save.isError) save.reset()
    setDraft(previous => ({ ...previous, [key]: value }))
  }

  function changeOpen(next: boolean) {
    if (save.isPending) return
    if (next) {
      setDraft(initialDraft(item))
      setAttempted(false)
      save.reset()
    }
    setOpen(next)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (save.isPending) return
    setAttempted(true)
    const firstError = Object.entries(validate(draft)).find(([, message]) => message)?.[0]
    if (firstError) {
      document.getElementById(`${formId}-${firstError}`)?.focus()
      return
    }
    save.mutate(toInput(draft), { onSuccess: () => setOpen(false) })
  }

  return <ModalDialog
    open={open}
    onOpenChange={changeOpen}
    trigger={trigger}
    title={item ? '编辑自动化' : '新建自动化'}
    initialFocus={nameInput}
    showCloseButton={false}
    className="flex flex-col overflow-hidden"
    bodyClassName="min-h-0 overflow-y-auto overscroll-contain p-(--ui-space-4)"
    footer={<div className="flex shrink-0 justify-end gap-(--ui-space-8)">
      <Action size="responsive" disabled={save.isPending} onClick={() => changeOpen(false)}>取消</Action>
      <Action variant="primary" size="responsive" type="submit" form={formId} busy={save.isPending}>保存自动化</Action>
    </div>}
  >
    <form id={formId} noValidate onSubmit={submit} aria-describedby={saveError ? `${formId}-save-error` : undefined}>
      <fieldset disabled={save.isPending} className="grid min-w-0 gap-(--ui-space-12)">
        <Field id={`${formId}-name`} label="名称" hint="最多 20 个字" error={errors.name && <ErrorMessage>{errors.name}</ErrorMessage>}>
          <Control kind="input" ref={nameInput} required value={draft.name} onChange={e => change('name', e.target.value)} />
        </Field>
        <Select<Draft['kind']> value={draft.kind} disabled={save.isPending}
          onValueChange={value => { if (value !== null) change('kind', value) }}>
          <Field id={`${formId}-kind`} label="周期">
            <Control kind="select"><SelectValue>{periods[draft.kind]}</SelectValue></Control>
          </Field>
          <SelectContent alignItemWithTrigger={false}>
            {Object.entries(periods).map(([value, label]) => <SelectItem key={value} value={value}
              className="min-h-(--ui-control-h-touch)">{label}</SelectItem>)}
          </SelectContent>
        </Select>
        {draft.kind === 'weekly' && <fieldset className="min-w-0">
          <legend className="mb-(--ui-space-4) text-(length:--ui-text-2) font-medium">星期</legend>
          <div className="flex flex-wrap gap-(--ui-space-4)">
            {days.map((day, index) => {
              const weekday = index + 1
              const selected = draft.weekdays.includes(weekday)
              return <Action key={day} id={index === 0 ? `${formId}-weekdays` : undefined} size="responsive"
                aria-pressed={selected} aria-invalid={errors.weekdays ? true : undefined}
                aria-describedby={errors.weekdays ? `${formId}-weekdays-error` : undefined}
                className="shrink-0 whitespace-nowrap aria-pressed:border-(--ui-border-primary) aria-pressed:bg-(--ui-surface-3) aria-invalid:border-(--ui-danger-ink)"
                onClick={() => change('weekdays', selected
                  ? draft.weekdays.filter(value => value !== weekday)
                  : [...draft.weekdays, weekday])}
              >{day}</Action>
            })}
          </div>
          {errors.weekdays && <div id={`${formId}-weekdays-error`} role="alert" data-pattern-field-error>
            <ErrorMessage>{errors.weekdays}</ErrorMessage>
          </div>}
        </fieldset>}
        {draft.kind === 'interval' ? <Field id={`${formId}-minutes`} label="间隔分钟数" hint="30–10080 分钟"
          error={errors.minutes && <ErrorMessage>{errors.minutes}</ErrorMessage>}>
          <Control kind="input" type="number" min={30} max={10080} step={1} required value={draft.minutes}
            onChange={e => change('minutes', e.target.value)} />
        </Field> : <Field id={`${formId}-at`} label="时间" hint="HH:MM（北京时间）"
          error={errors.at && <ErrorMessage>{errors.at}</ErrorMessage>}>
          <Control kind="input" required value={draft.at} onChange={e => change('at', e.target.value)} />
        </Field>}
        <Field id={`${formId}-prompt`} label="要做什么" error={errors.prompt && <ErrorMessage>{errors.prompt}</ErrorMessage>}>
          <Control kind="textarea" rows={3} required value={draft.prompt} onChange={e => change('prompt', e.target.value)}
            className="min-h-[calc(var(--ui-control-h)*2)]" />
        </Field>
        <Select<Draft['target']> value={draft.target} disabled={save.isPending}
          onValueChange={value => { if (value !== null) change('target', value) }}>
          <Field id={`${formId}-target`} label="发到">
            <Control kind="select"><SelectValue>{targets[draft.target]}</SelectValue></Control>
          </Field>
          <SelectContent alignItemWithTrigger={false}>
            {Object.entries(targets).map(([value, label]) => <SelectItem key={value} value={value}
              className="min-h-(--ui-control-h-touch)">{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="relative flex w-fit min-h-(--ui-control-h-touch) min-w-(--ui-control-h-touch) cursor-pointer items-center gap-(--ui-space-8) text-(length:--ui-text-2)">
          <input type="checkbox" checked={draft.enabled} onChange={e => change('enabled', e.target.checked)}
            className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
          <span aria-hidden className="flex size-(--ui-space-20) items-center justify-center rounded-(--ui-radius-control) border border-(--ui-border-control) peer-checked:border-(--ui-border-primary) peer-checked:bg-(--ui-primary) peer-checked:text-(--ui-on-primary) peer-focus-visible:outline-solid peer-focus-visible:outline-(length:--ui-focus-width) peer-focus-visible:outline-offset-(--ui-focus-width) peer-focus-visible:outline-ring">
            {draft.enabled && <Check className="size-(--ui-space-16)" />}
          </span>
          启用
        </label>
      </fieldset>
      {saveError && <div id={`${formId}-save-error`} role="alert" data-pattern-field-error className="mt-(--ui-space-8)">
        <ErrorMessage>{saveError}</ErrorMessage>
      </div>}
    </form>
  </ModalDialog>
}
