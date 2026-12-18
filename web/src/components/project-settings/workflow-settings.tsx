import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Minus, Plus, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Action, Card, Chip, Control, Field, Segmented, SwitchField } from '@/components/patterns'
import { useDocsCheck, useSaveSettings, useSpaces, useSpend } from '@/lib/queries'
import type { DesignMode, Project, ProjectSettings, Space } from '@/lib/types'

const summaryClass = 'flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-(--ui-radius-control) px-3 font-medium [&::-webkit-details-marker]:hidden'

export function WorkflowSettings({ project }: { project: Project }) {
  const { t } = useTranslation()
  const save = useSaveSettings(project.id)
  const spaces = useSpaces()
  const s = project.settings
  const set = (patch: Partial<ProjectSettings>) =>
    save.mutate(patch, {
      onSuccess: () => toast(t('settings.saved')),
      onError: () => toast.error(t('settings.saveFailed')),
    })
  const spacePicker = (key: 'devSpaces' | 'verifySpaces') => (
    <SpacePicker spaces={spaces.data ?? []} selected={s[key]} label={key === 'devSpaces' ? '允许的空间' : t('settings.verifySpaces')}
      empty={spaces.isPending ? '正在加载空间' : spaces.isError ? '暂时无法读取空间' : '暂无接入空间'}
      onChange={ids => set({ [key]: ids })} />
  )

  return (
    <div className="grid gap-4">
      <Card width="wide" className="max-w-none!" heading={<h2>工作流与自动化</h2>}>
        <div className="grid gap-3">
          <PolicyRow label="推进方式">
            <Segmented label="推进方式" value={s.autoMerge ? 'auto' : 'approval'} className="max-[540px]:w-full max-[540px]:[&>button]:flex-1 [&>button[aria-checked=true]]:border-primary-border! [&>button[aria-checked=true]]:bg-primary! [&>button[aria-checked=true]]:text-primary-foreground!"
              onChange={value => set({ autoMerge: value === 'auto' })}
              options={[
                { value: 'approval', label: '确认后合并' },
                { value: 'auto', label: '自动合并' },
                { value: 'manual', label: '仅人工', disabled: true },
              ]}
            />
          </PolicyRow>
          <PolicyRow label={t('settings.mergeMode')}>
            <Segmented label={t('settings.mergeMode')} value={s.mergeMode}
              onChange={value => set({ mergeMode: value })}
              options={[{ value: 'pr', label: t('settings.mergePr') }, { value: 'direct', label: t('settings.mergeDirect') }]} />
          </PolicyRow>
          <SwitchField id="auto-dispatch" label="自动派工" hint="暂不可单独设置"
            checked={false} disabled onCheckedChange={() => {}} />
          <PolicyRow label="允许的空间">{spacePicker('devSpaces')}</PolicyRow>
        </div>
      </Card>

      <Card width="wide" className="max-w-none!" heading={<h2>限额与阈值</h2>}>
        <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
          <PolicyRow label={t('settings.reworkCap')}>
            <Stepper label={t('settings.reworkCap')} value={s.reworkCap} onChange={v => set({ reworkCap: v })} />
          </PolicyRow>
          <PolicyRow label={t('settings.humanWip')} className="lg:row-start-2">
            <Stepper label={t('settings.humanWip')} value={s.humanWipCap} onChange={v => set({ humanWipCap: v })} />
          </PolicyRow>
          <PolicyRow label={t('settings.botWip')}>
            <Stepper label={t('settings.botWip')} min={0} value={s.botWipCap ?? 0} onChange={v => set({ botWipCap: v })} />
          </PolicyRow>
          <BudgetField project={project} onSave={set} />
        </div>
      </Card>

      <details className="group/more rounded-(--ui-radius-card) border bg-card p-1">
        <summary className={summaryClass}>
          其他策略 <ChevronDown className="size-4 text-muted-foreground group-open/more:rotate-180" aria-hidden />
        </summary>
        <div className="grid gap-4 px-3 pb-3 pt-2">
          <PolicyRow label={t('settings.verifySpaces')} hint={!s.verifySpaces.length ? t('settings.sameAsDev') : undefined}>
            {spacePicker('verifySpaces')}
          </PolicyRow>
          <DesignModeField projectId={project.id} value={s.designMode} onChange={designMode => set({ designMode })} />
          <PolicyRow label={t('settings.approvalTimeout')}>
            <Segmented label={t('settings.approvalTimeout')} value={s.approvalTimeout}
              onChange={value => set({ approvalTimeout: value })}
              options={[
                { value: 'wait', label: t('settings.timeoutWait') },
                { value: 'recommended', label: t('settings.timeoutRecommended') },
                { value: 'cancel', label: t('settings.timeoutCancel') },
              ]}
            />
          </PolicyRow>
          <PolicyRow label={t('settings.taskMaxRuns')} hint={t('settings.taskMaxRunsHint')}>
            <Stepper label={t('settings.taskMaxRuns')} value={s.taskMaxRuns || 8} max={20} onChange={v => set({ taskMaxRuns: v })} />
          </PolicyRow>
        </div>
      </details>
    </div>
  )
}

function PolicyRow({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 ${className ?? ''}`}>
      <div className="min-w-0">
        <p className="font-medium text-foreground">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

function SpacePicker({ spaces, selected, label, empty, onChange }: { spaces: Space[]; selected: string[]; label: string; empty: string; onChange: (ids: string[]) => void }) {
  const { t } = useTranslation()
  if (!spaces.length) return <span className="text-xs text-muted-foreground">{empty}</span>
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {spaces.map(space => (
        <Chip key={space.id} pressed={selected.includes(space.id)}
          className="rounded-(--ui-radius-control)! aria-pressed:bg-primary/10! aria-pressed:text-primary-ink!"
          onPressedChange={pressed => onChange(pressed ? [...selected, space.id] : selected.filter(id => id !== space.id))}>
          {space.name}
          {space.state !== 'online' && <span className="text-xs">（{t(`spaceState.${space.state}`)}）</span>}
        </Chip>
      ))}
    </div>
  )
}

function Stepper({ value, onChange, min = 1, max = 10, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="flex items-center rounded-(--ui-radius-control) border" role="group" aria-label={label}>
      <Action size="compact" iconOnly className="rounded-e-none! border-0! border-e!" aria-label={`减少${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus /></Action>
      <span className="min-w-8 text-center tabular-nums" aria-live="polite">{value}</span>
      <Action size="compact" iconOnly className="rounded-s-none! border-0! border-s!" aria-label={`增加${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus /></Action>
    </div>
  )
}

function BudgetField({ project, onSave }: { project: Project; onSave: (patch: Partial<ProjectSettings>) => void }) {
  const { t } = useTranslation()
  const spend = useSpend(project.id)
  const budget = project.settings.dailyBudget
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = Math.max(0, Math.round(Number(draft) * 100) / 100)
    if (draft.trim() && Number.isFinite(v) && v !== budget) onSave({ dailyBudget: v })
    setDraft(null)
  }
  const over = spend.data && budget > 0 && spend.data.cost >= budget
  return (
    <div>
      <Field id="daily-budget" className="grid-cols-[minmax(0,1fr)_minmax(5.5rem,7rem)] items-center"
        label={<>{t('settings.budget')} ($){budget === 0 && <span className="ml-2 text-xs text-muted-foreground">{t('settings.noLimit')}</span>}</>}>
        <Control kind="input" className="text-right tabular-nums" type="text" inputMode="decimal" value={draft ?? budget.toFixed(2)}
          aria-describedby={spend.data ? 'daily-budget-spend' : undefined} onChange={event => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={event => event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && event.currentTarget.blur()} />
      </Field>
      {spend.data && (
        <p id="daily-budget-spend" className={over ? 'text-xs text-warning-ink' : 'text-xs text-muted-foreground'}>
          {t('settings.spentToday', { cost: spend.data.cost.toFixed(2), runs: spend.data.runs, minutes: spend.data.minutes })}
        </p>
      )}
      {!!spend.data?.pmInput && (
        <p className="text-xs text-muted-foreground">
          {t('settings.pmCacheToday', { input: spend.data.pmInput.toLocaleString(), rate: ((100 * (spend.data.pmCached ?? 0)) / spend.data.pmInput).toFixed(1) })}
        </p>
      )}
    </div>
  )
}
const DESIGN_MODES: readonly { value: DesignMode; labelKey: string; hintKey: string }[] = [
  { value: 'code', labelKey: 'settings.designModeCode', hintKey: 'settings.designModeCodeHint' },
  { value: 'prototype', labelKey: 'settings.designModePrototype', hintKey: 'settings.designModePrototypeHint' },
  { value: 'off', labelKey: 'settings.designModeOff', hintKey: 'settings.designModeOffHint' },
]

function DesignModeField({ projectId, value, onChange }: { projectId: string; value: DesignMode; onChange: (v: DesignMode) => void }) {
  const { t } = useTranslation()
  const docs = useDocsCheck(projectId)
  const needPreview = value === 'code' && docs.data !== undefined && !docs.data.previewService
  const recipePath = docs.data?.recipePath || '.cadora/recipes/verify.yaml'

  return (
    <div className="space-y-2">
      <p>{t('settings.designMode')}</p>
      <Segmented<DesignMode>
        label={t('settings.designMode')}
        value={value}
        onChange={onChange}
        className="w-full [&>button]:flex-1 [&>button]:basis-32"
        options={DESIGN_MODES.map(({ value, labelKey, hintKey }) => ({
          value,
          label: (
            <span className="block">
              <span className="block">{t(labelKey)}</span>
              <span className="block font-normal text-xs text-muted-foreground">{t(hintKey)}</span>
            </span>
          ),
        }))}
      />
      {needPreview && (
        <div role="status" aria-live="polite" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
          <span className="min-w-0 text-pretty">
            {t('settings.designModeNeedPreview')}
            <code className="ms-1.5 rounded-sm bg-background px-1.5 py-px font-mono text-xs select-text">{recipePath}</code>
          </span>
        </div>
      )}
    </div>
  )
}

