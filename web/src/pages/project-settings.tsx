import { useIsDesktop } from '@/lib/use-desktop'
import { SettingsTabs } from '@/components/ui/settings-tabs'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import type { ProjectSettingsTab } from '@/router'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { AvatarDialog } from '@/components/bot/avatar-builder'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { MessageSquare, Bot as BotIcon, ChevronRight, ClipboardCheck, GitBranch, Info, Minus, MoreHorizontal, Plus, RotateCw, Server, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Action, ActionRow, Card, Chip, Control, Field, ListRow, Segmented, SwitchField } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, Pill, QueryView, Section, StatusDot } from '@/components/common'
import { MemberAvatar } from '@/components/bot/avatar'
import { ProjectQuotaSection } from '@/components/quota'
import { AddBotSheet } from '@/components/bot/add-bot'
import { DeleteBotDialog, Note, useBotWork, useDeleteFlow } from '@/components/bot/delete-bot'
import { useBotBinding } from '@/store/ui'
import { useBranches, useDocsCheck, useProject, useRecheck, useSaveSettings, useSetTargetBranch, useSpaces, useSpend, useTasks, useTeam, useUpdateBot } from '@/lib/queries'
import { isRunningTask } from '@/lib/queue'
import type { Bot, DesignMode, Project, ProjectSettings } from '@/lib/types'

const settingsTabs = [
  { value: 'members', label: '成员与 Bot' },
  { value: 'workflow', label: '流程与策略' },
  { value: 'repository', label: '仓库与接入检查' },
  { value: 'quota', label: '额度与用量' },
] as const

export default function ProjectSettingsPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/settings' })
  const desktop = useIsDesktop('(min-width: 769px)')
  const project = useProject(pid)
  const { tab } = useSearch({ from: '/p/$pid/settings' })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const recheck = useRecheck(pid)
  const selectTab = (next: ProjectSettingsTab) =>
    void navigate({ search: { tab: next === 'members' ? undefined : next }, replace: true })
  const recheckButton = (
    <Action variant="ghost" busy={recheck.isPending} disabled={!project.data} onClick={() => recheck.mutate(undefined, {
      onSuccess: () => toast.success('已发起接入检查'),
      onError: error => toast.error(error.message),
    })}>
      <RotateCw />重新检查
    </Action>
  )
  return (
    <Tabs value={tab ?? 'members'} onValueChange={selectTab} className="min-h-svh min-w-0 gap-0 pb-10">
      <div className="sticky top-0 z-20 min-w-0 bg-background">
        {desktop ? (
          <header className="mx-auto flex max-w-[76rem] min-w-0 flex-wrap items-center justify-between gap-x-4 px-6 pt-4 pb-2">
            <h1 className="min-w-0 text-(length:--ui-text-1) font-semibold">
              {t('settings.project')}
              <span className="ml-3 text-sm font-normal text-muted-foreground">{project.data?.name ?? pid}</span>
            </h1>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-touch" aria-label="项目组" render={<Link to="/p/$pid/group" params={{ pid }} search={{}} />}>
                <MessageSquare />
              </Button>
              {recheckButton}
            </div>
          </header>
        ) : <MobilePageHeader testId="project-settings-bar" title={t('settings.project')} actions={recheckButton} />}
        <div className="mx-auto min-w-0 max-w-[76rem] px-3 sm:px-6">
          <SettingsTabs label={t('settings.project')} items={settingsTabs} value={tab ?? 'members'} />
        </div>
      </div>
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
        {(p) => <SettingsBody project={p!} key={p!.id} />}
      </QueryView>
    </Tabs>
  )
}

function Stepper({ value, onChange, min = 1, max = 10, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <Action iconOnly aria-label="减少" disabled={value <= min} onClick={() => onChange(value - 1)}><Minus /></Action>
      <span className="w-8 text-center text-[15px] tabular-nums">{value}</span>
      <Action iconOnly aria-label="增加" disabled={value >= max} onClick={() => onChange(value + 1)}><Plus /></Action>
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
    <div className="mx-auto w-full min-w-0 max-w-[76rem] px-3 py-4 sm:px-6">
      {selected && <AvatarDialog key={selected.id} bot={selected} close={() => navigate({ search: ({ tab, bot, botTab }) => ({ tab, bot, botTab }), replace: true })} />}
      <TabsContent value="members" className="max-w-2xl space-y-6">
        <AddBotSheet projectId={project.id} open={adding} onOpenChange={setAdding} />
        <Section
          title={bots.data?.length ? <>{t('settings.bots')} · <span className="tabular-nums">{bots.data.length}</span></> : t('settings.bots')}
          action={bots.data?.length ? <Button variant="ghost" size="touch" id="add-bot" onClick={() => setAdding(true)}><Plus />{t('settings.addBot')}</Button> : undefined}
        >
          <Card>
            <QueryView
              query={bots}
              loading={<Skeleton className="h-[300px] w-full rounded-xl" />}
              empty={
                <EmptyState
                  icon={<BotIcon className="size-5" />}
                  title={t('botList.emptyTitle')}
                  detail={t('botList.emptyDetail')}
                  action={<Button size="touch" onClick={() => setAdding(true)}><Plus />{t('settings.addBot')}</Button>}
                />
              }
            >
              {(list) => (
                <ul>
                  {list.map((b) => <BotRow key={b.id} bot={b} spaceName={spaceName} />)}
                </ul>
              )}
            </QueryView>
          </Card>
        </Section>
      </TabsContent>

      <TabsContent value="workflow" className="max-w-2xl space-y-6">
        <Section title={t('settings.spaceAssign')}>
          <Card>
            {(['devSpaces', 'verifySpaces'] as const).map((key) => (
              <div key={key} className="space-y-2">
                <p>{key === 'devSpaces' ? t('settings.devSpaces') : t('settings.verifySpaces')}</p>
                <div className="flex flex-wrap gap-2">
                  {spaces.data?.map((sp) => {
                    const on = s[key].includes(sp.id)
                    return (
                      <Chip key={sp.id} pressed={on} onPressedChange={() => toggleSpace(key, sp.id)}>
                        <Server className="size-4" />
                        {sp.name}
                        {sp.state !== 'online' && <span className="text-xs">（{t(`spaceState.${sp.state}`)}）</span>}
                      </Chip>
                    )
                  })}
                </div>
                {key === 'verifySpaces' && s.verifySpaces.length === 0 && <Pill tone="neutral">{t('settings.sameAsDev')}</Pill>}
              </div>
            ))}
          </Card>
        </Section>

        <Section title={t('settings.flow')}>
          <Card>
            <DesignModeField projectId={project.id} value={s.designMode} onChange={(designMode) => set({ designMode })} />
            <div className="grid justify-items-start gap-2">
              <p>{t('settings.mergeMode')}</p>
              <Segmented label={t('settings.mergeMode')} value={s.mergeMode} onChange={(v) => set({ mergeMode: v })} options={[{ value: 'pr', label: t('settings.mergePr') }, { value: 'direct', label: t('settings.mergeDirect') }]} />
            </div>
            <SwitchField id="auto-merge" label={t('settings.autoMerge')} hint={t('settings.autoMergeHint')}
              checked={s.autoMerge} onCheckedChange={(v) => set({ autoMerge: v })} />
            <ListRow label={t('settings.reworkCap')} meta={t('settings.reworkCapHint')}
              actions={<Stepper label={t('settings.reworkCap')} value={s.reworkCap} onChange={(v) => set({ reworkCap: v })} />} />
            <ListRow label={t('settings.humanWip')} meta={t('settings.humanWipHint')}
              actions={<Stepper label={t('settings.humanWip')} value={s.humanWipCap} onChange={(v) => set({ humanWipCap: v })} />} />
            <ListRow label={t('settings.botWip')} meta={t('settings.botWipHint')}
              actions={<Stepper label={t('settings.botWip')} min={0} value={s.botWipCap ?? 0} onChange={(v) => set({ botWipCap: v })} />} />
            <div className="space-y-2">
              <p>{t('settings.approvalTimeout')}</p>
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
          </Card>
        </Section>

        <BudgetSection project={project} onSave={set} />
      </TabsContent>

      <TabsContent value="repository" className="max-w-2xl space-y-6">
        <Card>
          <ListRow
            interactive
            render={<Link to="/p/$pid/setup" params={{ pid: project.id }} />}
            leading={<ClipboardCheck className="size-5" aria-hidden />}
            label={t('onboard.openSetup')}
            actions={<ChevronRight className="size-4" aria-hidden />}
          />
        </Card>
        <RepoSection project={project} />
      </TabsContent>
      <TabsContent value="quota">
        <ProjectQuotaSection projectId={project.id} />
      </TabsContent>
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
      <Card>
        <div className="space-y-2">
          <Field id="daily-budget" label={<>{t('settings.budget')} ($)</>}
            hint={<>{t('settings.budgetHint')}{s.dailyBudget === 0 ? ` · ${t('settings.noLimit')}` : ''}</>}>
            <Control kind="input" type="text" inputMode="decimal" value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && e.currentTarget.blur()} />
          </Field>
          {spend.data && (
            <p className={over ? 'text-[13px] text-warning-ink' : 'text-[13px] text-muted-foreground'}>
              {t('settings.spentToday', { cost: spend.data.cost.toFixed(2), runs: spend.data.runs, minutes: spend.data.minutes })}
            </p>
          )}
          {spend.data?.pmInput ? (
            <p className="text-[13px] text-muted-foreground">
              {t('settings.pmCacheToday', { input: spend.data.pmInput.toLocaleString(), rate: ((100 * (spend.data.pmCached ?? 0)) / spend.data.pmInput).toFixed(1) })}
            </p>
          ) : null}
        </div>
        <ListRow label={t('settings.taskMaxRuns')} meta={t('settings.taskMaxRunsHint')}
          actions={<Stepper label={t('settings.taskMaxRuns')} value={s.taskMaxRuns || 8} max={20} onChange={(v) => onSave({ taskMaxRuns: v })} />} />
      </Card>
    </Section>
  )
}

/** One team member: tap for details; the switch enables it; the menu deletes it. */
function BotRow({ bot, spaceName }: { bot: Bot; spaceName: (id: string) => string }) {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const configure = () => void navigate({ search: ({ tab }) => ({ tab, bot: bot.id }), replace: true })
  const update = useUpdateBot()
  const binding = useBotBinding(bot)
  const { active } = useBotWork(bot)
  const running = active.filter((task) => isRunningTask(task))
  const flow = useDeleteFlow(bot, () => requestAnimationFrame(() => document.getElementById('add-bot')?.focus()))
  const currentBinding = [
    binding.spaceId ? spaceName(binding.spaceId) : undefined,
    binding.engineLabel,
    binding.engineKey === (bot.engineKey ?? '') ? bot.model : undefined,
  ].filter(Boolean).join(' · ')
  return (
    <ListRow as="li">
      <button type="button" aria-label={`配置 ${bot.name}`} onClick={configure} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:ring-3 focus-visible:ring-ring/50">
        <MemberAvatar bot={bot} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5 text-[15px]">
            {bot.name}
            <span className="text-xs text-muted-foreground">{t(`role.${bot.role}`)}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground" title={currentBinding}>{currentBinding}</span>
          {running.length > 0 ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <StatusDot tone="info" pulse />
              {t('botList.running', { task: running[0].id })}
            </span>
          ) : !bot.enabled && <span className="block text-xs text-muted-foreground">{t('botList.disabled')}</span>}
        </span>
      </button>
      <SwitchField
        id={`project-bot-enabled-${bot.id}`}
        label={<span className="sr-only">{t('botList.enable', { name: bot.name })}</span>}
        checked={bot.enabled}
        disabled={update.isPending}
        onCheckedChange={(enabled) =>
          update.mutate(
            { id: bot.id, patch: { enabled } },
            { onSuccess: () => toast(enabled ? t('botList.enabledToast', { name: bot.name }) : t('botList.disabledToast', { name: bot.name })), onError: (e) => toast.error(e.message) },
          )
        }
      />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-touch" aria-label={t('botList.more', { name: bot.name })} />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          <DropdownMenuItem className="min-h-11 text-[15px]" onClick={configure}>配置 Bot</DropdownMenuItem>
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
    </ListRow>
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
      <Card>
        <ListRow label={t('repo.url')} meta={<span className="font-mono select-text" title={project.repo}>{project.repo || '—'}</span>} />
        {editing ? (
          <BranchForm project={project} onDone={stop} />
        ) : (
          <ListRow
            label={t('repo.target')}
            meta={project.targetChanged && project.targetPrev ? (
              <>{changedLabel(project.targetChanged)}从 <span className="font-mono">{project.targetPrev}</span> 改为当前分支</>
            ) : t('repo.targetHint')}
            actions={
              <>
                <span className="inline-flex min-w-0 items-center gap-1 font-mono select-text">
                  <GitBranch className="size-4 shrink-0" aria-hidden />
                  <span className="wrap-anywhere">{project.targetBranch}</span>
                </span>
                <Action ref={editBtn} variant="ghost" onClick={() => setEditing(true)}>{t('repo.edit')}</Action>
              </>
            }
          />
        )}
      </Card>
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
      <Field id="branch-input" label={t('repo.target')} hint={t('repo.inputHint')} error={error || undefined}>
        <Control kind="input"
          ref={input}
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
        />
      </Field>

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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-2.5 font-mono text-[13px] hover:bg-accent aria-pressed:border-primary-border aria-pressed:font-medium aria-pressed:text-primary-ink"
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

      <ActionRow
        others={[{ variant: 'ghost', children: t('repo.cancel'), disabled: save.isPending, onClick: onDone }]}
        primary={{
          type: 'submit',
          busy: save.isPending,
          children: saveError ? t('repo.retrySave') : t('repo.save'),
        }}
      />
    </form>
  )
}
