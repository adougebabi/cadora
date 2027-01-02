import { useId, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { CircleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Action, Control, Field, SideSheet, SwitchField } from '@/components/patterns'
import { Chip } from '@/components/ui/chip'
import { ApiError } from '@/lib/http'
import { useCreateAutomation, useUpdateAutomation } from '@/lib/queries'
import type { AutomationInput, AutomationItem, AutomationSchedule } from '@/lib/types'
import './automation-form.css'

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

/** Cadora Iris B 26 计划已保存: say when it first runs. */
function savedNotice(draft: Draft, editing: boolean) {
  if (!draft.enabled) return editing ? '配置已更新，自动化已停用' : '已保存，自动化未启用'
  if (draft.kind === 'interval') return `已保存，每隔 ${draft.minutes} 分钟运行`
  if (draft.kind === 'weekly') return `已保存，每周${draft.weekdays.map(d => days[d - 1]?.slice(1)).join('、')} ${draft.at} 运行`
  const [h, m] = draft.at.split(':').map(Number)
  const now = new Date()
  const today = h * 60 + m > now.getHours() * 60 + now.getMinutes()
  return `已保存，${today ? '今天' : '明天'} ${draft.at} 开始运行`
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
    save.mutate(toInput(draft), { onSuccess: () => { setOpen(false); toast.success(savedNotice(draft, !!item)) } })
  }

  const counter = (value: string, max: number) => <span aria-hidden className="pointer-events-none absolute end-0 top-0 text-(length:--ui-text-3) text-(--ui-ink-3) tabular-nums">{[...value].length} / {max}</span>
  return <SideSheet
    open={open}
    onOpenChange={changeOpen}
    trigger={trigger}
    title={item ? '编辑自动化' : '新建自动化'}
    className="data-[side=right]:sm:max-w-(--ui-card-w-compact)"
    footer={<div className="flex justify-end gap-(--ui-space-8)">
      <Action variant="secondary" disabled={save.isPending} onClick={() => changeOpen(false)}>取消</Action>
      <Action variant="primary" type="submit" form={formId} busy={save.isPending}>{item ? '保存修改' : '创建自动化'}</Action>
    </div>}
  >
    <form id={formId} noValidate onSubmit={submit} aria-describedby={saveError ? `${formId}-save-error` : undefined}>
      {item?.lastStatus === 'failed' && <p role="status" className="mb-(--ui-space-16) flex items-start gap-(--ui-space-8) rounded-(--ui-radius-control) bg-(--ui-danger-soft) px-(--ui-space-12) py-(--ui-space-10) text-(length:--ui-text-3) text-(--ui-danger-ink)">
        <CircleAlert aria-hidden className="size-(--ui-space-16) shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">上次失败，{item.lastError?.trim() || '原因未返回'}</span>
      </p>}
      <fieldset disabled={save.isPending} className="grid min-w-0 gap-(--ui-space-20)">
        <div className="relative min-w-0">
          <Field id={`${formId}-name`} label="名称" error={errors.name && <ErrorMessage>{errors.name}</ErrorMessage>}>
            <Control kind="input" ref={nameInput} required value={draft.name} onChange={e => change('name', e.target.value)} />
          </Field>
          {counter(draft.name, 20)}
        </div>
        <div className="relative min-w-0">
          <Field id={`${formId}-prompt`} label="要做什么" error={errors.prompt && <ErrorMessage>{errors.prompt}</ErrorMessage>}>
            <Control kind="textarea" rows={3} required value={draft.prompt} onChange={e => change('prompt', e.target.value)}
              className="min-h-[calc(var(--ui-control-h)*2)]" />
          </Field>
          {counter(draft.prompt, 2000)}
        </div>
        <div className="grid min-w-0 gap-(--ui-space-8)">
        <span aria-hidden className="automation-label">发送到</span>
        <Chip<Draft['target']> label="发送到" appearance="segmented" value={draft.target} onChange={value => change('target', value)}
          items={Object.entries(targets).map(([value, label]) => ({ value: value as Draft['target'], label }))} />
        </div>
        <div className="grid min-w-0 gap-(--ui-space-8)">
          <span aria-hidden className="automation-label flex justify-between">重复周期<span className="text-(length:--ui-text-3) font-normal text-(--ui-ink-3)">北京时间</span></span>
          <Chip<Draft['kind']> label="重复周期" appearance="segmented" value={draft.kind} onChange={value => change('kind', value)}
            items={Object.entries(periods).map(([value, label]) => ({ value: value as Draft['kind'], label }))} />
          {draft.kind === 'weekly' && <fieldset className="min-w-0">
            <legend className="sr-only">星期</legend>
            <div data-weekday-picker className="flex flex-wrap gap-x-(--ui-space-4) gap-y-(--ui-space-12)">
              {days.map((day, index) => {
                const weekday = index + 1
                const selected = draft.weekdays.includes(weekday)
                return <button key={day} type="button" id={index === 0 ? `${formId}-weekdays` : undefined}
                  aria-pressed={selected} aria-invalid={errors.weekdays ? true : undefined}
                  aria-describedby={errors.weekdays ? `${formId}-weekdays-error` : undefined}
                  className="iris-weekday"
                  onClick={() => change('weekdays', selected
                    ? draft.weekdays.filter(value => value !== weekday)
                    : [...draft.weekdays, weekday])}
                >{day}</button>
              })}
            </div>
            {errors.weekdays && <div id={`${formId}-weekdays-error`} role="alert" data-pattern-field-error>
              <ErrorMessage>{errors.weekdays}</ErrorMessage>
            </div>}
          </fieldset>}
          {draft.kind === 'interval' ? <Field id={`${formId}-minutes`} label="间隔分钟数" hint="可设置 30 至 10080 分钟"
            error={errors.minutes && <ErrorMessage>{errors.minutes}</ErrorMessage>}>
            <Control kind="input" type="number" min={30} max={10080} step={1} required value={draft.minutes}
              onChange={e => change('minutes', e.target.value)} />
          </Field> : <Field id={`${formId}-at`} label="运行时间"
            error={errors.at && <ErrorMessage>{errors.at}</ErrorMessage>}>
            <Control kind="input" required value={draft.at} onChange={e => change('at', e.target.value)} />
          </Field>}
        </div>
        <div className="border-t border-(--ui-border-card) pt-(--ui-space-16)">
          <SwitchField id={`${formId}-enabled`} label="启用自动化" checked={draft.enabled} onCheckedChange={enabled => change('enabled', enabled)} />
        </div>
      </fieldset>
      {saveError && <div id={`${formId}-save-error`} role="alert" data-pattern-field-error className="mt-(--ui-space-8)">
        <ErrorMessage>{saveError}</ErrorMessage>
      </div>}
    </form>
  </SideSheet>
}
