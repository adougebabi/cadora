import { useIsDesktop } from '@/lib/use-desktop'
import { DesktopPageHeader } from '@/components/layout/desktop-page-header'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { AvatarDialog } from '@/components/bot/avatar-builder'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { MessageSquare, Bot as BotIcon, ChevronRight, CircleX, ClipboardCheck, GitBranch, Info, Loader2, Minus, MoreHorizontal, Plus, Server, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, Pill, QueryView, Section, Segmented, StatusDot } from '@/components/common'
import { MemberAvatar } from '@/components/bot/avatar'
import { ProjectQuotaSection } from '@/components/quota'
import { AddBotSheet } from '@/components/bot/add-bot'
import { DeleteBotDialog, Note, useBotWork, useDeleteFlow } from '@/components/bot/delete-bot'
import { useUi } from '@/store/ui'
import { useBranches, useDocsCheck, useProject, useSaveSettings, useSetTargetBranch, useSpaces, useSpend, useTasks, useTeam, useUpdateBot } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { isRunningTask } from '@/lib/queue'
import type { Bot, DesignMode, Project, ProjectSettings } from '@/lib/types'

export default function ProjectSettingsPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/settings' })
  const desktop = useIsDesktop('(min-width: 769px)')
  const project = useProject(pid)
  return (
    // Phones: keep hidden form inputs inside the one scroll area so the page itself does not scroll too.
    <div className="min-h-svh pb-10 max-[769px]:relative">
      {desktop ? (
        <DesktopPageHeader project={project.data?.name ?? pid} title={t('settings.project')}
          subtitle={project.data?.repo || '仓库与智能体配置'}
          actions={
            <Button variant="ghost" size="icon-touch" aria-label="项目组" render={<Link to="/p/$pid/group" params={{ pid }} search={{}} />}>
              <MessageSquare />
            </Button>
          }
        />
      ) : <MobilePageHeader testId="project-settings-bar" title={`${project.data?.name ?? pid} · ${t('settings.project')}`}
        subtitle={project.data ? (project.data.repo || project.data.name) : project.isError ? '读取项目失败' : '正在读取项目…'}
        actions={
          <Button variant="ghost" size="icon-touch" aria-label="项目组" render={<Link to="/p/$pid/group" params={{ pid }} search={{}} />}>
            <MessageSquare />
          </Button>
        }
      />}
      <QueryView
        query={project}
        loading={
          <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6" aria-busy="true" aria-label={t('repo.loading')}>
            {[116, 300, 96].map((h, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="mx-1 h-3.5 w-16" />
                <Skeleton className="w-full rounded-xl" style={{ height: h }} />
              </div>
            ))}
          </div>
        }
        error={(retry) => <ErrorState onRetry={retry} title={t('repo.loadFailed')} detail={t('repo.loadFailedDetail')} retry={t('repo.reload')} />}
        empty={<EmptyState title={t('repo.notFound')} />}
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
  const bots = useTeam(project.id)
  const { avatar } = useSearch({ from: '/p/$pid/settings' })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const selected = bots.data?.find(b => b.id === avatar)
  const spaces = useSpaces()
  const save = useSaveSettings(project.id)
  const [adding, setAdding] = useState(false)
  const s = project.settings
  const set = (patch: Partial<ProjectSettings>) =>
    save.mutate(patch, {
      onSuccess: () => toast(t('settings.saved')),
      onError: () => toast.error(t('settings.saveFailed')),
    })
  const spaceName = (id: string) => spaces.data?.find((x) => x.id === id)?.name ?? id
  const toggleSpace = (key: 'devSpaces' | 'verifySpaces', id: string) =>
    set({ [key]: s[key].includes(id) ? s[key].filter((x) => x !== id) : [...s[key], id] })

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
      {selected && <AvatarDialog key={selected.id} bot={selected} close={() => navigate({ search: {}, replace: true })} />}
      <Link to="/p/$pid/setup" params={{ pid: project.id }} className="flex min-h-14 items-center gap-3 rounded-xl border bg-card px-3 hover:bg-accent">
        <ClipboardCheck className="size-5 text-muted-foreground" />
        <span className="flex-1 text-[15px]">{t('onboard.openSetup')}</span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </Link>
      <RepoSection project={project} />
      <AddBotSheet projectId={project.id} open={adding} onOpenChange={setAdding} />
      <Section
        title={bots.data?.length ? <>{t('settings.bots')} · <span className="tabular-nums">{bots.data.length}</span></> : t('settings.bots')}
        action={bots.data?.length ? <Button variant="ghost" size="touch" id="add-bot" onClick={() => setAdding(true)}><Plus />{t('settings.addBot')}</Button> : undefined}
      >
        <QueryView
          query={bots}
          loading={<Skeleton className="h-[300px] w-full rounded-xl" />}
          empty={
            <div className="rounded-xl border bg-card">
              <EmptyState
                icon={<BotIcon className="size-5" />}
                title={t('botList.emptyTitle')}
                detail={t('botList.emptyDetail')}
                action={<Button size="touch" onClick={() => setAdding(true)}><Plus />{t('settings.addBot')}</Button>}
              />
            </div>
          }
        >
          {(list) => (
            <ul className="rounded-xl border bg-card p-1">
              {list.map((b) => <BotRow key={b.id} bot={b} spaceName={spaceName} />)}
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
          <DesignModeField projectId={project.id} value={s.designMode} onChange={(designMode) => set({ designMode })} />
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
          <Row label={t('settings.botWip')} hint={t('settings.botWipHint')}>
            <Stepper label={t('settings.botWip')} min={0} value={s.botWipCap ?? 0} onChange={(v) => set({ botWipCap: v })} />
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
      <ProjectQuotaSection projectId={project.id} />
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
    <div className="space-y-2 p-3">
      <p id="design-mode-label" className="text-[15px]">{t('settings.designMode')}</p>
      <RadioGroup
        value={value}
        onValueChange={(v) => {
          if (v === 'code' || v === 'prototype' || v === 'off') onChange(v)
        }}
        aria-labelledby="design-mode-label"
        className="gap-1"
      >
        {DESIGN_MODES.map((opt) => {
          const active = value === opt.value
          return (
            <label
              key={opt.value}
              className={cn(
                'flex min-h-11 items-start gap-3 rounded-lg px-3 py-2.5 transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
                active ? 'bg-muted ring-1 ring-primary/40 ring-inset' : 'hover:bg-accent/60',
              )}
            >
              <RadioGroupItem value={opt.value} className="mt-1" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-snug font-medium text-foreground">{t(opt.labelKey)}</span>
                <span className="mt-0.5 block text-xs leading-normal text-muted-foreground">{t(opt.hintKey)}</span>
              </span>
            </label>
          )
        })}
      </RadioGroup>
      {needPreview && (
        <div role="status" aria-live="polite" className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 text-pretty">
            {t('settings.designModeNeedPreview')}
            <code className="ms-1.5 rounded-sm bg-background px-1.5 py-px font-mono text-xs select-text">{recipePath}</code>
          </span>
        </div>
      )}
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
              <input id="daily-budget" type="text" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && (e.currentTarget as HTMLInputElement).blur()} aria-describedby="daily-budget-hint" className="h-11 w-24 rounded-lg border bg-background px-3 text-right tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </div>
          </div>
          <p id="daily-budget-hint" className="text-xs text-muted-foreground">{t('settings.budgetHint')}{s.dailyBudget === 0 ? ` · ${t('settings.noLimit')}` : ''}</p>
          {spend.data && (
            <p className={over ? 'text-[13px] text-warning' : 'text-[13px] text-muted-foreground'}>
              {t('settings.spentToday', { cost: spend.data.cost.toFixed(2), runs: spend.data.runs, minutes: spend.data.minutes })}
            </p>
          )}
          {spend.data?.pmInput ? (
            <p className="text-[13px] text-muted-foreground">
              {t('settings.pmCacheToday', { input: spend.data.pmInput.toLocaleString(), rate: ((100 * (spend.data.pmCached ?? 0)) / spend.data.pmInput).toFixed(1) })}
            </p>
          ) : null}
        </div>
        <Row label={t('settings.taskMaxRuns')} hint={t('settings.taskMaxRunsHint')}>
          <Stepper label={t('settings.taskMaxRuns')} value={s.taskMaxRuns || 8} max={20} onChange={(v) => onSave({ taskMaxRuns: v })} />
        </Row>
      </div>
    </Section>
  )
}

/** One team member: tap for details; the switch enables it; the menu deletes it. */
function BotRow({ bot, spaceName }: { bot: Bot; spaceName: (id: string) => string }) {
  const { t } = useTranslation()
  const openBot = useUi((s) => s.openBot)
  const update = useUpdateBot()
  const { active } = useBotWork(bot)
  const running = active.filter((task) => isRunningTask(task))
  const flow = useDeleteFlow(bot, () => requestAnimationFrame(() => document.getElementById('add-bot')?.focus()))
  const meta = running.length ? (
    <>
      <StatusDot tone="info" pulse />
      {bot.engine} · {t('botList.running', { task: running[0].id })}
    </>
  ) : (
    `${bot.engine}${!bot.enabled ? ` · ${t('botList.disabled')}` : ''}${bot.model ? ` · ${bot.model}` : ''}${bot.spaceId ? ` · ${spaceName(bot.spaceId)}` : ''}`
  )
  return (
    <li className="flex min-h-14 items-center gap-2 py-1.5 pr-1 pl-3">
      <button onClick={() => openBot(bot.id)} className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left">
        <MemberAvatar bot={bot} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5 text-[15px]">
            {bot.name}
            <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
          </span>
          <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">{meta}</span>
        </span>
      </button>
      <span className="flex size-11 items-center justify-center">
        <Switch
          checked={bot.enabled}
          aria-label={t('botList.enable', { name: bot.name })}
          disabled={update.isPending}
          onCheckedChange={(enabled) =>
            update.mutate(
              { id: bot.id, patch: { enabled } },
              { onSuccess: () => toast(enabled ? t('botList.enabledToast', { name: bot.name }) : t('botList.disabledToast', { name: bot.name })), onError: (e) => toast.error(e.message) },
            )
          }
        />
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-touch" aria-label={t('botList.more', { name: bot.name })} />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          <DropdownMenuItem className="min-h-11 text-[15px]" onClick={() => openBot(bot.id)}>{t('botList.details')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          {bot.role === 'pm' ? (
            <DropdownMenuItem className="min-h-11 flex-col items-start justify-center gap-0 text-[15px]" disabled>
              {t('botDelete.delete')}
              <span className="text-xs text-muted-foreground">{t('botDelete.pmKept')}</span>
            </DropdownMenuItem>
          ) : active.length ? (
            <DropdownMenuItem className="min-h-11 flex-col items-start justify-center gap-0 text-[15px] text-muted-foreground" aria-disabled="true" onClick={flow.open}>
              {t('botDelete.delete')}
              <span className="text-xs">{t('botDelete.busyCount', { count: active.length })}</span>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="min-h-11 text-[15px]" variant="destructive" onClick={flow.open}>{t('botDelete.delete')}</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteBotDialog bot={bot} flow={flow} />
    </li>
  )
}

// Git's rules for branch names (git check-ref-format), in the person's words. The server checks again.
function branchError(v: string, t: (k: string) => string) {
  v = v.trim()
  if (!v) return t('repo.errEmpty')
  if (/[\s~^:?*[\\]/.test(v) || v.includes('..') || v.includes('@{') || v.includes('//') || v.startsWith('/') || v.endsWith('/') || v.startsWith('-') || v.endsWith('.') || v.endsWith('.lock'))
    return t('repo.errChars')
  return ''
}

function changedLabel(at: number) {
  const d = new Date(at)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return '今天'
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return '昨天'
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** Repository and target branch. Changing the branch affects new tasks only. */
function RepoSection({ project }: { project: Project }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const editBtn = useRef<HTMLButtonElement>(null)
  const stop = () => {
    setEditing(false)
    requestAnimationFrame(() => editBtn.current?.focus())
  }
  return (
    <Section title={t('repo.title')}>
      <div className="rounded-xl border bg-card p-1">
        <div className="flex min-h-14 items-center gap-3 px-3 py-2.5">
          <p className="flex-1 text-[15px]">{t('repo.url')}</p>
          <span className="max-w-[60%] min-w-0 truncate font-mono text-[13px] text-muted-foreground select-text" title={project.repo}>{project.repo || '—'}</span>
        </div>
        {editing ? (
          <BranchForm project={project} onDone={stop} />
        ) : (
          <div className="flex min-h-14 items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[15px]">{t('repo.target')}</p>
              <p className="text-xs text-muted-foreground">
                {project.targetChanged && project.targetPrev ? (
                  <>
                    {changedLabel(project.targetChanged)}从 <span className="font-mono">{project.targetPrev}</span> 改为当前分支
                  </>
                ) : (
                  t('repo.targetHint')
                )}
              </p>
            </div>
            <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[13px] select-text">
              <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{project.targetBranch}</span>
            </span>
            <Button ref={editBtn} variant="ghost" size="touch" className="px-3" onClick={() => setEditing(true)}>{t('repo.edit')}</Button>
          </div>
        )}
      </div>
    </Section>
  )
}

function BranchForm({ project, onDone }: { project: Project; onDone: () => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(project.targetBranch)
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const branches = useBranches(project.id, true)
  const tasks = useTasks(project.id)
  const save = useSetTargetBranch(project.id)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const v = value.trim()
  const running = (tasks.data ?? []).filter((x) => x.state !== 'done' && x.state !== 'canceled' && (x.targetBranch || project.targetBranch) === project.targetBranch)
  const change = (next: string) => {
    setValue(next)
    setSaveError('')
    if (error) setError(branchError(next, t)) // already showing an error: clear it as soon as it is fixed
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (save.isPending) return
    const err = branchError(v, t) || (v === project.targetBranch ? t('repo.errSame') : '')
    setError(err)
    if (err) {
      input.current?.focus()
      return
    }
    setSaveError('')
    save.mutate(v, {
      onSuccess: () => {
        toast(t('repo.saved', { branch: v }))
        onDone()
      },
      onError: (e) => {
        const code = (e as { code?: string }).code
        if (code === 'BRANCH_NOT_FOUND' || code === 'INVALID' || code === 'UNCHANGED') {
          setError(e.message)
          input.current?.focus()
        } else setSaveError(code && code !== 'HTTP' ? e.message : t('repo.saveFailed'))
      },
    })
  }
  return (
    <form
      noValidate
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !save.isPending) {
          e.stopPropagation()
          onDone()
        }
      }}
      className="space-y-3 p-3"
    >
      <div className="space-y-1.5">
        <label htmlFor="branch-input" className="text-[15px]">{t('repo.target')}</label>
        <input
          ref={input}
          id="branch-input"
          value={value}
          onChange={(e) => change(e.target.value)}
          onBlur={(e) => {
            if (e.relatedTarget && (e.relatedTarget as HTMLElement).closest('form') === e.currentTarget.form) return // moving to a chip or a button
            setError(branchError(value, t))
          }}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t('repo.placeholder')}
          aria-invalid={error ? true : undefined}
          aria-describedby="branch-hint branch-err"
          className="h-11 w-full rounded-lg border bg-background px-3 font-mono text-[15px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20"
        />
        <p id="branch-hint" className="text-xs text-muted-foreground">{t('repo.inputHint')}</p>
        <div id="branch-err" aria-live="polite">
          {error && (
            <p className="flex items-start gap-1.5 text-[13px] text-destructive">
              <CircleX className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </p>
          )}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-[13px] text-muted-foreground">{t('repo.repoBranches')}</p>
        {branches.isPending ? (
          <div className="flex flex-wrap gap-2" aria-busy="true" aria-label={t('repo.branchesLoading')}>
            {[56, 72, 88, 104].map((w) => <Skeleton key={w} className="h-9 rounded-lg" style={{ width: w }} />)}
          </div>
        ) : branches.isError ? (
          <p className="text-[13px] text-muted-foreground">
            {t('repo.branchesFailed')}
            <Button type="button" variant="link" className="h-auto px-1 text-[13px]" onClick={() => branches.refetch()}>{t('state.retry')}</Button>
          </p>
        ) : !branches.data.known || branches.data.branches.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t('repo.branchesUnknown')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {branches.data.branches.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={b === v}
                onClick={() => {
                  change(b)
                  if (error) setError(branchError(b, t))
                  input.current?.focus()
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-2.5 font-mono text-[13px] hover:bg-accent aria-pressed:border-primary aria-pressed:font-medium aria-pressed:text-primary"
              >
                {b}
                {b === project.targetBranch && <span className="font-sans text-muted-foreground">· {t('repo.current')}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2.5 text-[13px]">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span>
          {!v || v === project.targetBranch || branchError(v, t) ? (
            t('repo.impactNone')
          ) : (
            <>
              保存后，新建的任务从 <b className="font-mono font-medium">{v}</b> 开出并合并到 <b className="font-mono font-medium">{v}</b>。
              {running.length > 0 && (
                <>
                  进行中的 {running.length} 个任务（{running.map((x) => x.id).join('、')}）仍按 <span className="font-mono">{project.targetBranch}</span> 完成。
                </>
              )}
              已完成任务的记录保持不变。
            </>
          )}
        </span>
      </div>

      {saveError && <Note tone="err">{saveError}</Note>}

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="touch" disabled={save.isPending} onClick={onDone}>{t('repo.cancel')}</Button>
        <Button type="submit" size="touch" aria-busy={save.isPending || undefined}>
          {save.isPending ? (
            <>
              <Loader2 className="animate-spin" />
              {t('repo.checking')}
            </>
          ) : saveError ? t('repo.retrySave') : t('repo.save')}
        </Button>
      </div>
    </form>
  )
}
