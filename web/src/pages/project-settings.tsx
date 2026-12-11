import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, ClipboardCheck, Minus, Plus, Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, PageHeader, Pill, QueryView, Section, Segmented } from '@/components/common'
import { BotAvatar } from '@/components/bot/avatar'
import { AddBotSheet } from '@/components/bot/add-bot'
import { moodOf } from '@/components/chat'
import { useUi } from '@/store/ui'
import { useBots, useProject, useSaveSettings, useSpaces, useSpend } from '@/lib/queries'
import type { Project, ProjectSettings } from '@/lib/types'

export default function ProjectSettingsPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/settings' })
  const project = useProject(pid)
  return (
    <div className="min-h-svh pb-10">
      <PageHeader back title={t('settings.project')} subtitle={project.data?.name} />
      <QueryView
        query={project}
        loading={<div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}</div>}
        empty={<EmptyState title="—" />}
      >
        {(p) => <SettingsBody project={p!} />}
      </QueryView>
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[15px]">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function Stepper({ value, onChange, min = 1, max = 10, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <Button variant="outline" size="icon-touch" aria-label="减少" disabled={value <= min} onClick={() => onChange(value - 1)}><Minus /></Button>
      <span className="w-8 text-center text-[15px] tabular-nums">{value}</span>
      <Button variant="outline" size="icon-touch" aria-label="增加" disabled={value >= max} onClick={() => onChange(value + 1)}><Plus /></Button>
    </div>
  )
}

function SettingsBody({ project }: { project: Project }) {
  const { t } = useTranslation()
  const bots = useBots(project.id)
  const spaces = useSpaces()
  const save = useSaveSettings(project.id)
  const openBot = useUi((s) => s.openBot)
  const [adding, setAdding] = useState(false)
  const s = project.settings
  const set = (patch: Partial<ProjectSettings>) => save.mutate(patch, { onSuccess: () => toast(t('settings.saved')) })
  const spaceName = (id: string) => spaces.data?.find((x) => x.id === id)?.name ?? id
  const toggleSpace = (key: 'devSpaces' | 'verifySpaces', id: string) =>
    set({ [key]: s[key].includes(id) ? s[key].filter((x) => x !== id) : [...s[key], id] })

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
      <Link to="/p/$pid/setup" params={{ pid: project.id }} className="flex min-h-14 items-center gap-3 rounded-xl border bg-card px-3 hover:bg-accent">
        <ClipboardCheck className="size-5 text-muted-foreground" />
        <span className="flex-1 text-[15px]">{t('onboard.openSetup')}</span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </Link>
      <AddBotSheet projectId={project.id} open={adding} onOpenChange={setAdding} />
      <Section title={t('settings.bots')} action={<Button variant="ghost" size="touch" onClick={() => setAdding(true)}><Plus />{t('settings.addBot')}</Button>}>
        <QueryView query={bots} empty={<EmptyState title="—" />}>
          {(list) => (
            <ul className="rounded-xl border bg-card p-1">
              {list.map((b) => (
                <li key={b.id} className="flex min-h-14 items-center gap-3 px-3 py-2.5">
                  <button onClick={() => openBot(b.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <BotAvatar role={b.role} seed={b.avatar.seed} shape={b.avatar.shape} mood={moodOf(b)} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px]">{b.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {b.engine}{b.model ? ` · ${b.model}` : ''}{b.spaceId ? ` · ${spaceName(b.spaceId)}` : ''}
                    </p>
                  </div>
                  </button>
                  <Switch checked={b.enabled} aria-label={`${b.name} 启用`} onCheckedChange={() => openBot(b.id)} />
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </Section>

      <Section title={t('settings.spaceAssign')}>
        <div className="rounded-xl border bg-card p-1">
          {(['devSpaces', 'verifySpaces'] as const).map((key) => (
            <div key={key} className="space-y-2 p-3">
              <p className="text-[15px]">{key === 'devSpaces' ? t('settings.devSpaces') : t('settings.verifySpaces')}</p>
              <div className="flex flex-wrap gap-2">
                {spaces.data?.map((sp) => {
                  const on = s[key].includes(sp.id)
                  return (
                    <button
                      key={sp.id}
                      aria-pressed={on}
                      onClick={() => toggleSpace(key, sp.id)}
                      className={on ? 'inline-flex h-11 items-center gap-1.5 rounded-lg border border-primary bg-primary/10 px-3 text-[13px] font-medium text-primary' : 'inline-flex h-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] text-muted-foreground hover:bg-accent'}
                    >
                      <Server className="size-4" />
                      {sp.name}
                      {sp.state !== 'online' && <span className="text-xs">（{t(`spaceState.${sp.state}`)}）</span>}
                    </button>
                  )
                })}
              </div>
              {key === 'verifySpaces' && s.verifySpaces.length === 0 && <Pill tone="neutral">{t('settings.sameAsDev')}</Pill>}
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('settings.flow')}>
        <div className="rounded-xl border bg-card p-1">
          <Row label={t('settings.designStage')} hint={t('settings.designStageHint')}>
            <Switch checked={s.designStage} aria-label={t('settings.designStage')} onCheckedChange={(v) => set({ designStage: v })} />
          </Row>
          <Row label={t('settings.mergeMode')}>
            <Segmented label={t('settings.mergeMode')} value={s.mergeMode} onChange={(v) => set({ mergeMode: v })} options={[{ value: 'pr', label: t('settings.mergePr') }, { value: 'direct', label: t('settings.mergeDirect') }]} />
          </Row>
          <Row label={t('settings.autoMerge')} hint={t('settings.autoMergeHint')}>
            <Switch checked={s.autoMerge} aria-label={t('settings.autoMerge')} onCheckedChange={(v) => set({ autoMerge: v })} />
          </Row>
          <Row label={t('settings.reworkCap')} hint={t('settings.reworkCapHint')}>
            <Stepper label={t('settings.reworkCap')} value={s.reworkCap} onChange={(v) => set({ reworkCap: v })} />
          </Row>
          <Row label={t('settings.humanWip')} hint={t('settings.humanWipHint')}>
            <Stepper label={t('settings.humanWip')} value={s.humanWipCap} onChange={(v) => set({ humanWipCap: v })} />
          </Row>
          <div className="space-y-2 p-3">
            <p className="text-[15px]">{t('settings.approvalTimeout')}</p>
            <Segmented
              label={t('settings.approvalTimeout')}
              value={s.approvalTimeout}
              onChange={(v) => set({ approvalTimeout: v })}
              options={[
                { value: 'wait', label: t('settings.timeoutWait') },
                { value: 'recommended', label: t('settings.timeoutRecommended') },
                { value: 'cancel', label: t('settings.timeoutCancel') },
              ]}
            />
          </div>
        </div>
      </Section>

      <BudgetSection project={project} onSave={set} />
    </div>
  )
}

function BudgetSection({ project, onSave }: { project: Project; onSave: (patch: Partial<ProjectSettings>) => void }) {
  const { t } = useTranslation()
  const spend = useSpend(project.id)
  const s = project.settings
  const [draft, setDraft] = useState(String(s.dailyBudget))
  useEffect(() => setDraft(String(s.dailyBudget)), [s.dailyBudget])
  const commit = () => {
    const v = Math.max(0, Math.round(Number(draft) * 100) / 100)
    if (Number.isFinite(v) && v !== s.dailyBudget) onSave({ dailyBudget: v })
    else setDraft(String(s.dailyBudget))
  }
  const over = spend.data && s.dailyBudget > 0 && spend.data.cost >= s.dailyBudget
  return (
    <Section title={t('settings.budgetSection')}>
      <div className="rounded-xl border bg-card p-1">
        <div className="space-y-2 rounded-lg px-3 py-2.5">
          <div className="flex items-center gap-3">
            <label htmlFor="daily-budget" className="min-w-0 flex-1 text-[15px]">{t('settings.budget')}</label>
            <div className="flex items-center gap-2">
              <span className="text-[15px] text-muted-foreground">$</span>
              <input id="daily-budget" type="text" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} aria-describedby="daily-budget-hint" className="h-11 w-24 rounded-lg border bg-background px-3 text-right tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </div>
          </div>
          <p id="daily-budget-hint" className="text-xs text-muted-foreground">{t('settings.budgetHint')}{s.dailyBudget === 0 ? ` · ${t('settings.noLimit')}` : ''}</p>
          {spend.data && (
            <p className={over ? 'text-[13px] text-warning' : 'text-[13px] text-muted-foreground'}>
              {t('settings.spentToday', { cost: spend.data.cost.toFixed(2), runs: spend.data.runs, minutes: spend.data.minutes })}
            </p>
          )}
        </div>
        <Row label={t('settings.taskMaxRuns')} hint={t('settings.taskMaxRunsHint')}>
          <Stepper label={t('settings.taskMaxRuns')} value={s.taskMaxRuns || 8} max={20} onChange={(v) => onSave({ taskMaxRuns: v })} />
        </Row>
      </div>
    </Section>
  )
}
