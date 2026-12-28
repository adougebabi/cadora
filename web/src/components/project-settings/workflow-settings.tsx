import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Minus, Plus, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Action, Chip, Control, Field, ModalDialog, SelectionCardGroup, SideSheet, SwitchField } from '@/components/patterns'
import { RecipeSetupLink, verificationRecipePath } from '@/components/task/recipe-setup'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { useDocsCheck, useSaveSettings, useSpaces, useSpend } from '@/lib/queries'
import type { DesignMode, Project, ProjectSettings, Space } from '@/lib/types'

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

  const spaceNames = (ids: string[]) => {
    const names = ids.map(id => spaces.data?.find(space => space.id === id)?.name?.replace(/演示节点$/, '') ?? id)
    return names.length ? names.join('、') : '未选择'
  }
  return (
    <div className="grid gap-(--ui-space-56) max-md:gap-11">
      <section className="grid">
        <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">推进方式</h2>
        <div role="radiogroup" aria-label="推进方式" className="mt-(--ui-space-24) grid h-11 grid-cols-2 gap-1 rounded-xl bg-(--ui-surface-3) p-1">
          {([['approval', '确认后合并'], ['auto', '自动合并']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={(s.autoMerge ? 'auto' : 'approval') === value} onClick={() => set({ autoMerge: value === 'auto' })}
              className="rounded-(--ui-radius-control) text-(length:--ui-text-2) text-(--ui-ink-2) aria-checked:bg-(--ui-surface-2) aria-checked:font-bold aria-checked:text-(--ui-primary-ink) aria-checked:shadow-[0_0_0_1px_var(--ui-border-card)]">{label}</button>
          ))}
        </div>
        <p className="mt-4 text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">{s.autoMerge ? '验收通过后自动合并。' : '验收后由你决定是否合并。'}</p>
        <RecipeNotice projectId={project.id} />
        <ul className="mt-(--ui-space-20)">
          <SettingRow label={t('settings.mergeMode')} value={s.mergeMode === 'pr' ? '开 PR' : t('settings.mergeDirect')}>
            <ChipGroup label={t('settings.mergeMode')} value={s.mergeMode}
              onChange={value => set({ mergeMode: value })}
              items={[{ value: 'pr', label: t('settings.mergePr') }, { value: 'direct', label: t('settings.mergeDirect') }]} />
          </SettingRow>
          <SettingRow label="允许的空间" value={spaceNames(s.devSpaces)}>{spacePicker('devSpaces')}</SettingRow>
        </ul>
      </section>

      <section className="grid">
        <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">限额与阈值</h2>
        <ul className="mt-(--ui-space-20)">
          <SettingRow label={t('settings.reworkCap')} value={`${s.reworkCap} 次`}>
            <Stepper label={t('settings.reworkCap')} value={s.reworkCap} onChange={v => set({ reworkCap: v })} />
          </SettingRow>
          <SettingRow label="每个 Bot 并行数" value={`${s.botWipCap ?? 0} 项`}>
            <Stepper label={t('settings.botWip')} min={0} value={s.botWipCap ?? 0} onChange={v => set({ botWipCap: v })} />
          </SettingRow>
          <SettingRow label={t('settings.budget')} value={s.dailyBudget > 0 ? `$${s.dailyBudget.toFixed(2)}` : t('settings.noLimit')}>
            <BudgetField project={project} onSave={set} />
          </SettingRow>
          <OtherPolicies project={project} spaces={spaces.data ?? []} spacesState={spaces.isPending ? '正在加载空间' : spaces.isError ? '暂时无法读取空间' : '暂无接入空间'} />
        </ul>
      </section>
    </div>
  )
}

/** Cadora Iris setting row: label, current value and a chevron; the control opens in a dialog. Saves as before. */
export function SettingRow({ label, value, children }: { label: string; value?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="flex min-h-(--ui-row-h) w-full items-center gap-3 border-b border-(--iris-row-seam) text-start outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
        <span className="min-w-0 flex-1 truncate text-(length:--ui-text-chat) leading-[23px] text-(--ui-ink-1)">{label}</span>
        {value != null && <span className="shrink-0 text-(length:--ui-text-detail) text-(--ui-ink-2) tabular-nums">{value}</span>}
        <ChevronRight aria-hidden className="size-(--ui-icon-md) shrink-0 text-(--ui-ink-2)" />
      </button>
      <ModalDialog open={open} onOpenChange={setOpen} title={label}>{children}</ModalDialog>
    </li>
  )
}

type PolicyDraft = Pick<ProjectSettings, 'humanWipCap' | 'verifySpaces' | 'designMode' | 'approvalTimeout' | 'taskMaxRuns'>

/** Cadora Iris 其他策略 (G 20): the less-used policies are staged in a sheet and saved together with 保存策略. */
function OtherPolicies({ project, spaces, spacesState }: { project: Project; spaces: Space[]; spacesState: string }) {
  const { t } = useTranslation()
  const save = useSaveSettings(project.id)
  const s = project.settings
  const initial = (): PolicyDraft => ({ humanWipCap: s.humanWipCap, verifySpaces: s.verifySpaces, designMode: s.designMode, approvalTimeout: s.approvalTimeout, taskMaxRuns: s.taskMaxRuns || 8 })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<PolicyDraft>(initial)
  const set = (patch: Partial<PolicyDraft>) => setDraft(current => ({ ...current, ...patch }))
  const changed = (Object.keys(draft) as (keyof PolicyDraft)[]).filter(key => JSON.stringify(draft[key]) !== JSON.stringify(initial()[key]))
  function openSheet() { setDraft(initial()); setOpen(true) }
  function commit() {
    if (!changed.length) { setOpen(false); return }
    const patch = Object.fromEntries(changed.map(key => [key, draft[key]])) as Partial<ProjectSettings>
    save.mutate(patch, {
      onSuccess: () => { toast(t('settings.saved')); setOpen(false) },
      onError: () => toast.error(t('settings.saveFailed')),
    })
  }
  return (
    <li>
      <button type="button" aria-haspopup="dialog" onClick={openSheet}
        className="flex min-h-(--ui-row-h) w-full items-center gap-3 border-b border-(--iris-row-seam) text-start outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-(--ui-focus)">
        <span className="min-w-0 flex-1 truncate text-(length:--ui-text-chat) leading-[23px] text-(--ui-ink-1)">其他策略</span>
        <ChevronRight aria-hidden className="size-(--ui-icon-md) shrink-0 text-(--ui-ink-2)" />
      </button>
      <SideSheet open={open} onOpenChange={setOpen} title="其他策略"
        footer={<>
          <Action variant="secondary" disabled={save.isPending} onClick={() => setOpen(false)}>取消</Action>
          <Action variant="primary" busy={save.isPending} onClick={commit}>保存策略</Action>
        </>}>
        <div className="grid gap-(--ui-space-20)" data-testid="other-policies">
          <PolicyRow label={t('settings.humanWip')}>
            <Stepper label={t('settings.humanWip')} value={draft.humanWipCap} onChange={v => set({ humanWipCap: v })} />
          </PolicyRow>
          <SwitchField id="auto-dispatch" label="自动派工" hint="暂不可单独设置" checked={false} disabled onCheckedChange={() => {}} />
          <PolicyRow label={t('settings.verifySpaces')} hint={!draft.verifySpaces.length ? t('settings.sameAsDev') : undefined}>
            <SpacePicker spaces={spaces} selected={draft.verifySpaces} label={t('settings.verifySpaces')} empty={spacesState} onChange={ids => set({ verifySpaces: ids })} />
          </PolicyRow>
          <DesignModeField projectId={project.id} value={draft.designMode} onChange={designMode => set({ designMode })} />
          <PolicyRow label={t('settings.approvalTimeout')}>
            <ChipGroup label={t('settings.approvalTimeout')} value={draft.approvalTimeout}
              onChange={value => set({ approvalTimeout: value })}
              items={[
                { value: 'wait', label: t('settings.timeoutWait') },
                { value: 'recommended', label: t('settings.timeoutRecommended') },
                { value: 'cancel', label: t('settings.timeoutCancel') },
              ]}
            />
          </PolicyRow>
          <PolicyRow label={t('settings.taskMaxRuns')} hint={t('settings.taskMaxRunsHint')}>
            <Stepper label={t('settings.taskMaxRuns')} value={draft.taskMaxRuns ?? 8} max={20} onChange={v => set({ taskMaxRuns: v })} />
          </PolicyRow>
          {changed.length > 0 && <p className="text-(length:--ui-text-3) text-(--iris-muted)" role="status">{changed.length} 项修改，保存后生效</p>}
        </div>
      </SideSheet>
    </li>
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

  return (
    <div className="space-y-2">
      <p>{t('settings.designMode')}</p>
      <SelectionCardGroup<DesignMode>
        label={t('settings.designMode')}
        value={value}
        onChange={onChange}
        options={DESIGN_MODES.map(({ value, labelKey, hintKey }) => ({
          value,
          title: t(labelKey),
          description: t(hintKey),
        }))}
      />
      {value === 'code' && <RecipeNotice projectId={projectId} />}
    </div>
  )
}

function RecipeNotice({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const { data } = useDocsCheck(projectId)
  if (!data || (data.state !== 'ok' && data.state !== 'missing') || data.previewService) return null

  const recipePath = data.recipePath || verificationRecipePath
  return (
    <div className="flex flex-wrap items-center gap-(--ui-space-8) rounded-md bg-muted p-(--ui-space-12) text-(length:--ui-text-detail)">
      <div role="status" className="flex min-w-0 flex-1 items-start gap-(--ui-space-8) [overflow-wrap:anywhere]">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-ink" aria-hidden />
        <span>
          {t(data.verifyRecipe ? 'settings.designModeNeedPreview' : 'settings.recipeMissing', { branch: data.target })}
          {' '}
          <code className="rounded-sm bg-background px-1.5 py-px font-mono text-xs select-text">{recipePath}</code>
        </span>
      </div>
      <RecipeSetupLink projectId={projectId} path={recipePath} />
    </div>
  )
}
