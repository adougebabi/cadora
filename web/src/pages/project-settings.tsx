import { useIsDesktop } from '@/lib/use-desktop'
import { SettingsTabs } from '@/components/ui/settings-tabs'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import type { ProjectSettingsTab } from '@/router'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'
import { AvatarDialog } from '@/components/bot/avatar-builder'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Box, ChevronDown, GitBranch, Info, Loader2, MessageSquare, Bot as BotIcon, MoreHorizontal, Plus, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Action, ActionRow, Card, Control, Field, ListRow, SwitchField } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, QueryView, StatusDot } from '@/components/common'
import { MemberAvatar } from '@/components/bot/avatar'
import { ProjectQuotaSection } from '@/components/quota'
import { AddBotSheet } from '@/components/bot/add-bot'
import { DeleteBotDialog, Note, useBotWork, useDeleteFlow } from '@/components/bot/delete-bot'
import { useBotBinding } from '@/store/ui'
import { useBranches, useProject, useProjectChecks, useRecheck, useSetTargetBranch, useSpaces, useTasks, useTeam, useUpdateBot } from '@/lib/queries'
import { botStatusTone } from '@/lib/status'
import { isRunningTask } from '@/lib/queue'
import type { Bot, Project, Task } from '@/lib/types'
import { cn } from '@/lib/utils'
import { WorkflowSettings } from '@/components/project-settings/workflow-settings'
import { AccessChecks } from '@/components/project-settings/access-checks'
import { failedChecks } from '@/components/setup/check-repair'

const settingsWidth = 'mx-auto w-full min-w-0 max-w-[76rem] px-3 sm:px-6'

export default function ProjectSettingsPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/settings' })
  const desktop = useIsDesktop('(min-width: 769px)')
  const project = useProject(pid)
  const { tab } = useSearch({ from: '/p/$pid/settings' })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const recheck = useRecheck(pid)
  const team = useTeam(pid)
  const tasks = useTasks(pid)
  const checks = useProjectChecks(pid)
  const [adding, setAdding] = useState(false)
  const currentTab = tab ?? 'members'
  const total = team.data?.length
  const failures = checks.data?.reduce((count, check) => count + failedChecks(check).length, 0)
  const countLabel = total === undefined ? '' : ` (${total})`
  const settingsTabs = [
    { value: 'members', label: `成员与 Bot${countLabel}` },
    { value: 'workflow', label: '流程与策略' },
    {
      value: 'repository', label: '仓库与接入检查',
      accessibleLabel: failures ? `仓库与接入检查 · ${failures} 项异常` : '仓库与接入检查',
      suffix: failures ? <span aria-hidden className="hidden rounded-full bg-(--ui-danger-soft) px-1.5 text-xs text-destructive min-[769px]:inline">{failures}</span> : undefined,
    },
    { value: 'quota', label: '额度与用量' },
  ]
  const selectTab = (next: ProjectSettingsTab) =>
    void navigate({ search: { tab: next === 'members' ? undefined : next }, replace: true })
  const recheckButton = (
    <Button variant="outline" size="header" className="min-[769px]:pointer-coarse:h-11" aria-busy={recheck.isPending || undefined} disabled={!project.data || recheck.isPending} onClick={() => recheck.mutate(undefined, {
      onSuccess: () => toast.success('已发起接入检查'),
      onError: error => toast.error(error.message),
    })}>
      {recheck.isPending ? <Loader2 className="animate-spin" /> : <RotateCw />}重新检查
    </Button>
  )
  const addButton = (
    <Button id="add-bot" variant="outline" size="header" className="min-[769px]:pointer-coarse:h-11" disabled={!project.data} onClick={() => setAdding(true)}>
      <Plus />{desktop ? '添加 Bot' : '添加 bot'}
    </Button>
  )
  return (
    <Tabs value={currentTab} onValueChange={selectTab} className="min-h-svh min-w-0 gap-0 pb-10">
      <div className="sticky top-0 z-20 min-w-0 border-b bg-background">
        {desktop ? (
          <div className="border-b">
            <header className={cn(settingsWidth, 'flex items-center justify-between gap-4 py-3')}>
              <div className="min-w-0">
                <h1 className="truncate text-(length:--ui-text-1) font-semibold">{project.data?.name ?? pid} / {t('settings.project')}</h1>
                {project.data?.repo && <p className="mt-1 truncate text-xs text-muted-foreground" title={project.data.repo}>{project.data.repo}</p>}
              </div>
              <Button variant="ghost" size="icon-touch" aria-label="项目组" render={<Link to="/p/$pid/group" params={{ pid }} search={{}} />}>
                <MessageSquare />
              </Button>
            </header>
          </div>
        ) : <MobilePageHeader testId="project-settings-bar" title={t('settings.project')} actions={
          <div className="flex items-center gap-2">
            {currentTab === 'members' && addButton}
            {recheckButton}
          </div>
        } />}
        <div className={settingsWidth}>
          <SettingsTabs label={t('settings.project')} items={settingsTabs} value={currentTab} />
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
        {(p) => p && (
          <div className={cn(settingsWidth, 'py-4')}>
            <AddBotSheet projectId={p.id} open={adding} onOpenChange={setAdding} />
            <TabsContent value="members">
              <Members team={team} tasks={tasks.data ?? []} desktop={desktop} addButton={desktop ? addButton : undefined} />
            </TabsContent>
            <TabsContent value="workflow">
              <WorkflowSettings project={p} />
            </TabsContent>
            <TabsContent value="repository" className="space-y-4">
              <RepoSection project={p} />
              <AccessChecks project={p} checks={checks} recheckButton={desktop ? recheckButton : undefined} />
            </TabsContent>
            <TabsContent value="quota">
              <ProjectQuotaSection projectId={p.id} />
            </TabsContent>
          </div>
        )}
      </QueryView>
      {team.data && <AvatarEditor team={team.data} />}
    </Tabs>
  )
}

function AvatarEditor({ team }: { team: Bot[] }) {
  const { avatar } = useSearch({ from: '/p/$pid/settings' })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const selected = team.find(b => b.id === avatar)
  return selected && <AvatarDialog key={selected.id} bot={selected} close={() => navigate({ search: ({ tab, bot, botTab }) => ({ tab, bot, botTab }), replace: true })} />
}

function Members({ team, tasks, desktop, addButton }: {
  team: ReturnType<typeof useTeam>
  tasks: Task[]
  desktop: boolean
  addButton?: ReactNode
}) {
  const { t } = useTranslation()
  const spaces = useSpaces()
  const update = useUpdateBot()
  const setEnabled = (bot: Bot, enabled: boolean) => {
    const restoreFocus = document.activeElement?.id === `project-bot-enabled-${bot.id}`
    update.mutate({ id: bot.id, patch: { enabled } }, {
      onSuccess: () => {
        toast(t(enabled ? 'botList.enabledToast' : 'botList.disabledToast', { name: bot.name }))
        if (restoreFocus && document.activeElement === document.body) {
          const focusId = enabled ? `project-bot-enabled-${bot.id}` : 'disabled-bots'
          document.getElementById(focusId)?.focus()
        }
      },
      onError: error => toast.error(error.message),
    })
  }
  const active = team.data?.filter(b => b.enabled) ?? []
  const disabled = team.data?.filter(b => !b.enabled) ?? []
  const runningTasks = tasks.filter(isRunningTask)
  const running = team.data?.filter(b => runningTasks.some(task => task.botId === b.id || task.id === b.currentTaskId)).length ?? 0
  const renderRow = (bot: Bot) => (
    <BotRow key={bot.id} bot={bot} desktop={desktop} updating={update.isPending} onEnabledChange={enabled => setEnabled(bot, enabled)}
      spaceName={id => spaces.data?.find(space => space.id === id)?.name ?? id}
      runningTaskId={runningTasks.find(task => task.botId === bot.id || task.id === bot.currentTaskId)?.id}
    />
  )

  return (
    <div className="space-y-4">
      <div className="hidden items-center justify-between gap-4 min-[769px]:flex">
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {team.data && `共 ${team.data.length} 个 Bot · ${active.length} 个已启用 · ${running} 个运行中`}
        </p>
        {addButton}
      </div>
      <QueryView
        query={team}
        loading={<Skeleton className="h-[300px] w-full rounded-xl" />}
        empty={<EmptyState icon={<BotIcon className="size-5" />} title={t('botList.emptyTitle')} detail={t('botList.emptyDetail')} />}
      >
        {() => (
          <>
            {active.length > 0 && <ul aria-label="已启用的 Bot" className="rounded-(--ui-radius-card) border bg-card p-1">{active.map(renderRow)}</ul>}
            {disabled.length > 0 && (
              <details className="group/disabled rounded-(--ui-radius-card) border bg-card p-1">
                <summary id="disabled-bots" className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-(--ui-radius-control) px-3 [&::-webkit-details-marker]:hidden">
                  <span className="shrink-0 font-medium">已停用 {disabled.length} 个 Bot</span>
                  <span className="hidden min-w-0 truncate text-muted-foreground min-[769px]:inline" title={disabled.map(bot => bot.name).join(' · ')}>
                    （{disabled.map(bot => bot.name).join(' · ')}）
                  </span>
                  <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/disabled:rotate-180" aria-hidden />
                </summary>
                <ul aria-label="已停用的 Bot">{disabled.map(renderRow)}</ul>
              </details>
            )}
          </>
        )}
      </QueryView>
    </div>
  )
}

const roleBadge = {
  pm: 'bg-role-pm/12 text-(--ui-role-pm-ink)',
  dev: 'bg-role-dev/12 text-(--ui-role-dev-ink)',
  design: 'bg-role-design/12 text-(--ui-role-design-ink)',
  verify: 'bg-role-verify/12 text-(--ui-role-verify-ink)',
  plan: 'bg-role-pm/12 text-(--ui-role-pm-ink)',
}

/** One team member: tap for details; the switch enables it; the menu deletes it. */
function BotRow({ bot, desktop, spaceName, runningTaskId, updating, onEnabledChange }: {
  bot: Bot
  desktop: boolean
  spaceName: (id: string) => string
  runningTaskId?: string
  updating: boolean
  onEnabledChange: (enabled: boolean) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const configure = () => void navigate({ search: ({ tab }) => ({ tab, bot: bot.id }), replace: true })
  const binding = useBotBinding(bot)
  const { active } = useBotWork(bot)
  const flow = useDeleteFlow(bot, () => requestAnimationFrame(() => document.getElementById('add-bot')?.focus()))
  const engineBinding = desktop ? undefined : bot.engineBinding
  const spaceId = engineBinding?.spaceId ?? binding.spaceId
  const currentBinding = [
    engineBinding?.spaceName || (spaceId ? spaceName(spaceId) : undefined),
    engineBinding?.engineName ?? binding.engineLabel,
  ].filter(Boolean).join(' · ') || (desktop ? '' : t('botList.unbound'))
  const taskId = desktop ? runningTaskId : bot.status === 'working' ? bot.currentTaskId || runningTaskId : undefined
  // A disabled Bot can still be finishing a run.
  const disabled = !bot.enabled && bot.status !== 'working'
  const statusLabel = taskId ? t('botList.running', { task: taskId })
    : disabled ? t('botList.disabled') : t(`botStatus.${bot.status}`)
  const statusTone = desktop ? 'info' : disabled ? 'neutral' : botStatusTone[bot.status]
  const statusId = desktop ? undefined : `project-bot-status-${bot.id}`
  return (
    <ListRow as="li" className="hover:bg-muted/45 focus-within:bg-muted/45">
      <button type="button" aria-label={`配置 ${bot.name}`} aria-describedby={statusId} onClick={configure} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-(--ui-radius-control) text-left focus-visible:ring-3 focus-visible:ring-ring/50">
        <MemberAvatar bot={bot} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium text-foreground">
            <span className="truncate" title={bot.name}>{bot.name}</span>
            <span className={cn('shrink-0 rounded-sm px-1.5 text-xs', roleBadge[bot.role])}>{bot.role === 'pm' ? '需求统筹' : t(`role.${bot.role}`)}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground max-[769px]:text-(length:--ui-text-compact-meta)" title={currentBinding}>{currentBinding}</span>
          {(!desktop || taskId) && (
            <span id={statusId} className="mt-(--ui-space-4) flex min-w-0 items-center gap-(--ui-space-4) whitespace-nowrap text-(length:--ui-text-compact-meta) text-muted-foreground min-[769px]:mt-0 min-[769px]:gap-1.5 min-[769px]:text-(length:--ui-text-3)">
              <span className="shrink-0"><StatusDot tone={statusTone} /></span>
              <span className="truncate" title={desktop ? taskId : statusLabel}>{statusLabel}</span>
            </span>
          )}
        </span>
      </button>
      <SwitchField
        id={`project-bot-enabled-${bot.id}`}
        label={<span className="sr-only">{t('botList.enable', { name: bot.name })}</span>}
        checked={bot.enabled}
        disabled={updating}
        onCheckedChange={onEnabledChange}
      />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-touch" className="max-[768px]:hidden" aria-label={t('botList.more', { name: bot.name })} />}>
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
    <Card width="wide" className="max-w-none!">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="flex min-w-0 flex-1 items-center gap-2">
          <Box className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
          <span><span className="text-muted-foreground">仓库 </span><span className="select-text wrap-anywhere">{project.repo || '尚未填写'}</span></span>
        </p>
        {!editing && (
          <>
            <p className="flex min-w-0 items-center gap-2">
              <GitBranch className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
              <span><span className="text-muted-foreground">分支 </span><span className="select-text wrap-anywhere">{project.targetBranch}</span></span>
            </p>
            <Action ref={editBtn} size="compact" onClick={() => setEditing(true)}>{t('repo.edit')}</Action>
          </>
        )}
      </div>
      {editing ? <BranchForm project={project} onDone={stop} /> : project.targetChanged && project.targetPrev ? (
        <p className="text-xs text-muted-foreground">{changedLabel(project.targetChanged)}从 {project.targetPrev} 改为当前分支</p>
      ) : null}
    </Card>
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
      className="space-y-3"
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
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border bg-card px-2.5 font-mono text-[13px] hover:bg-accent aria-pressed:border-primary-border aria-pressed:font-medium aria-pressed:text-primary-ink"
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
