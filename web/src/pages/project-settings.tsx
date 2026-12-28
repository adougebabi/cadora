import { useIsDesktop } from '@/lib/use-desktop'
import { TabsRoot, TabsList, TabsContent } from '@/components/ui/tabs'
import type { ProjectSettingsTab } from '@/router'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { SettingsScopeSwitch } from '@/components/layout/settings-scope'
import { PageContainer } from '@/components/layout/page-container'
import { AvatarDialog } from '@/components/bot/avatar-builder'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ChevronRight, Loader2, Bot as BotIcon, MoreHorizontal, RotateCw } from 'lucide-react'
import { Action, SwitchField } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, ListSkeleton, QueryView } from '@/components/common'
import { MemberAvatar } from '@/components/bot/avatar'
import { ProjectQuotaSection } from '@/components/quota'
import { AddBotSheet } from '@/components/bot/add-bot'
import { DeleteBotDialog, useBotWork, useDeleteFlow } from '@/components/bot/delete-bot'
import { useBotBinding } from '@/store/ui'
import { useProject, useProjectChecks, useRecheck, useSpaces, useTasks, useTeam, useUpdateBot } from '@/lib/queries'
import { isRunningTask } from '@/lib/queue'
import type { Bot, Task } from '@/lib/types'
import { WorkflowSettings } from '@/components/project-settings/workflow-settings'
import { RepositorySettings } from '@/components/project-settings/repository-settings'
import { CadoraIssues } from '@/components/project-settings/cadora-issues'
import { AccessChecks } from '@/components/project-settings/access-checks'
import { failedChecks } from '@/components/setup/check-repair'
import { AdminShell } from '@/components/layout/admin-shell'

export default function ProjectSettingsPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/settings' })
  const desktop = useIsDesktop('(min-width: 769px)')
  const wide = useIsDesktop('(min-width: 1280px)')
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
    { value: 'members', label: desktop ? `成员与 Bot${countLabel}` : '成员', accessibleLabel: `成员与 Bot${countLabel}` },
    { value: 'workflow', label: desktop ? '流程与策略' : '流程策略', accessibleLabel: '流程与策略' },
    {
      value: 'repository', label: desktop ? '仓库与接入检查' : '仓库接入',
      accessibleLabel: failures ? `仓库与接入检查 · ${failures} 项异常` : '仓库与接入检查',
      suffix: failures ? <span aria-hidden className="hidden rounded-full bg-(--ui-danger-soft) px-1.5 text-xs text-destructive min-[769px]:inline">{failures}</span> : undefined,
    },
    { value: 'quota', label: desktop ? '额度与用量' : '额度用量', accessibleLabel: '额度与用量' },
    { value: 'feedback', label: desktop ? '问题反馈' : '反馈', accessibleLabel: '问题反馈' },
  ]
  const selectTab = (next: ProjectSettingsTab) =>
    void navigate({ search: { tab: next === 'members' ? undefined : next }, replace: true })
  const recheckButton = (
    <Action variant="secondary" size="compact" aria-busy={recheck.isPending || undefined} disabled={!project.data || recheck.isPending} onClick={() => recheck.mutate(undefined, {
      onSuccess: () => toast.success('已发起接入检查'),
      onError: error => toast.error(error.message),
    })}>
      {recheck.isPending ? <Loader2 className="animate-spin" /> : <RotateCw />}重新检查
    </Action>
  )
  const addButton = (
    <Action id="add-bot" variant="ghost" disabled={!project.data} onClick={() => setAdding(true)}
      className="-my-(--ui-space-12) min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-detail) font-medium text-(--ui-primary-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline">
      添加成员
    </Action>
  )
  return (
    <TabsRoot value={currentTab} onValueChange={selectTab} className="min-h-full md:min-h-0 min-w-0 gap-0 pb-10">
      <div className="sticky top-0 z-20 min-w-0 bg-background">
        <PageTopBar
          desktop={desktop}
          testId="project-settings-bar"
          project={project.data?.name ?? pid}
          title={t('settings.project')}
          subtitle={project.data?.name ?? pid}
          back="previous"
          mobileSubtitle={project.data?.name ?? pid}
          mobileAction={<SettingsScopeSwitch scope="project" projectId={pid} />}
        />
        {!wide && <PageContainer variant="wide" padded={false}>
          <TabsList label={t('settings.project')} items={settingsTabs} value={currentTab} fill={!desktop} className="iris-admin-tabs" />
        </PageContainer>}
      </div>
      <QueryView
        query={project}
        loading={
          <PageContainer variant="form" aria-busy="true" aria-label={t('repo.loading')}>
            {[2, 5, 2].map((rows, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="mx-1 w-16" />
                <ListSkeleton rows={rows} avatar={false} />
              </div>
            ))}
          </PageContainer>
        }
        error={(retry) => <ErrorState onRetry={retry} title={t('repo.loadFailed')} detail={t('repo.loadFailedDetail')} retry={t('repo.reload')} />}
        empty={<EmptyState title={t('repo.notFound')} />}
      >
        {(p) => p && (
          <AdminShell wide={wide} place={{ scope: 'project', item: currentTab, projectId: pid }}>
          <PageContainer variant={wide ? 'fluid' : 'wide'} padded={!wide} className={wide ? 'px-0 @4xl:px-0' : undefined}>
            <AddBotSheet projectId={p.id} open={adding} onOpenChange={setAdding} />
            <TabsContent value="members">
              <Members team={team} tasks={tasks.data ?? []} addButton={addButton} />
            </TabsContent>
            <TabsContent value="workflow">
              <WorkflowSettings project={p} />
            </TabsContent>
            <TabsContent value="repository" className="space-y-4">
              <RepositorySettings key={p.id} project={p} />
              <AccessChecks project={p} checks={checks} recheckButton={recheckButton} />
            </TabsContent>
            <TabsContent value="quota">
              <ProjectQuotaSection projectId={p.id} />
            </TabsContent>
            <TabsContent value="feedback">
              <CadoraIssues key={p.id} projectId={p.id} />
            </TabsContent>
          </PageContainer>
          </AdminShell>
        )}
      </QueryView>
      {team.data && <AvatarEditor team={team.data} />}
    </TabsRoot>
  )
}

function AvatarEditor({ team }: { team: Bot[] }) {
  const { avatar } = useSearch({ from: '/p/$pid/settings' })
  const navigate = useNavigate({ from: '/p/$pid/settings' })
  const selected = team.find(b => b.id === avatar)
  return selected && <AvatarDialog key={selected.id} bot={selected} close={() => navigate({ search: ({ tab, bot, botTab }) => ({ tab, bot, botTab }), replace: true })} />
}

function Members({ team, tasks, addButton }: {
  team: ReturnType<typeof useTeam>
  tasks: Task[]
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
    <BotRow key={bot.id} bot={bot} updating={update.isPending} onEnabledChange={enabled => setEnabled(bot, enabled)}
      spaceName={id => spaces.data?.find(space => space.id === id)?.name ?? id}
      runningTaskId={runningTasks.find(task => task.botId === bot.id || task.id === bot.currentTaskId)?.id}
    />
  )

  return (
    <div className="grid gap-(--ui-space-12)">
      <div className="grid gap-(--ui-space-4)">
        <div className="flex items-center justify-between gap-(--ui-space-12)">
          <h2 className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">成员与 Bot</h2>
          {addButton}
        </div>
        <p className="mt-(--ui-space-10) text-(length:--ui-text-detail) leading-5 text-(--iris-muted) tabular-nums" aria-live="polite">
          {team.data && `${active.length} 个已启用，${running} 个正在运行`}
        </p>
      </div>
      <QueryView
        query={team}
        loading={<ListSkeleton rows={5} avatar={false} />}
        empty={<EmptyState icon={<BotIcon className="size-5" />} title={t('botList.emptyTitle')} detail={t('botList.emptyDetail')} />}
      >
        {() => (
          <>
            {active.length > 0 && <ul aria-label="已启用的 Bot" className="mt-(--ui-space-16)">{active.map(renderRow)}</ul>}
            <details className="group/disabled mt-(--ui-space-32)">
              <summary id="disabled-bots" className="flex min-h-(--ui-row-h) cursor-pointer list-none items-center gap-3 border-b border-(--iris-row-seam) [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1 text-(length:--ui-text-chat) leading-6 text-(--ui-ink-1)">已停用的成员</span>
                <span className="text-(length:--ui-text-detail) text-(--ui-ink-2) tabular-nums">{disabled.length}</span>
                <ChevronRight className="size-(--ui-icon-md) shrink-0 text-(--ui-ink-2) group-open/disabled:rotate-90" aria-hidden />
              </summary>
              {disabled.length > 0 && <ul aria-label="已停用的 Bot">{disabled.map(renderRow)}</ul>}
            </details>
            <p className="mt-4 text-(length:--ui-text-detail) leading-5 text-(--iris-muted)">停用后暂停分配新任务，运行记录保留。</p>
          </>
        )}
      </QueryView>
    </div>
  )
}


/** One team member: tap for details; the switch enables it; the menu deletes it. */
function BotRow({ bot, spaceName, runningTaskId, updating, onEnabledChange }: {
  bot: Bot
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
  const engineBinding = bot.engineBinding
  const spaceId = engineBinding?.spaceId ?? binding.spaceId
  const currentBinding = [
    engineBinding?.spaceName || (spaceId ? spaceName(spaceId) : undefined),
    engineBinding?.engineName ?? binding.engineLabel,
  ].filter(Boolean).join(' · ') || t('botList.unbound')
  const taskId = bot.status === 'working' ? bot.currentTaskId || runningTaskId : undefined
  // A disabled Bot can still be finishing a run.
  const disabled = !bot.enabled && bot.status !== 'working'
  const statusLabel = taskId ? t('botList.running', { task: taskId })
    : disabled ? t('botList.disabled') : t(`botStatus.${bot.status}`)
  const abnormal = bot.status === 'stuck' ? (bot.activity?.includes('暂停') ? '暂停派工' : '卡住') : bot.status === 'offline' && bot.enabled ? '离线' : undefined
  const statusId = `project-bot-status-${bot.id}`
  return (
    <li className="group/bot flex items-center gap-3.5">
      <button type="button" aria-label={`配置 ${bot.name}`} aria-describedby={statusId} onClick={configure} className="shrink-0 rounded-full focus-visible:ring-3 focus-visible:ring-ring/50">
        <MemberAvatar bot={bot} size={36} />
      </button>
      <div className="flex min-h-(--ui-row-h-xl) min-w-0 flex-1 items-center gap-3 border-b border-(--iris-row-seam)">
        <button type="button" tabIndex={-1} aria-hidden onClick={configure} className="grid min-w-0 flex-1 gap-(--ui-space-4) rounded-(--ui-radius-control) py-1 text-start transition-colors hover:bg-(--press-bg-subtle)">
          <span className="flex min-w-0 items-center gap-(--ui-space-20)">
            <span className="truncate text-(length:--ui-text-chat) leading-6 text-(--ui-ink-1)" title={bot.name}>{bot.name}</span>
            {abnormal && <span className="shrink-0 rounded-md bg-(--ui-pill-warning-bg) px-2 text-(length:--ui-text-3) leading-snug text-(--ui-warning-ink)">{abnormal}</span>}
          </span>
          <span className="truncate text-(length:--ui-text-detail) leading-5 text-(--iris-muted)" title={currentBinding}>{bot.role === 'pm' ? '需求统筹' : t(`role.${bot.role}`)}  ·  {engineBinding?.engineName ?? binding.engineLabel ?? currentBinding}</span>
        </button>
        <span id={statusId} className="sr-only">{statusLabel}</span>
        {bot.role === 'pm'
          ? <button type="button" aria-label={`配置 ${bot.name}`} onClick={configure} className="grid size-8 place-items-center rounded-(--ui-radius-control) text-(--ui-ink-2) hover:bg-(--press-bg-subtle) hover:text-(--ui-ink-1) focus-visible:outline-2 focus-visible:outline-(--ui-focus)"><ChevronRight aria-hidden className="size-(--ui-icon-md)" /></button>
          : <SwitchField
              id={`project-bot-enabled-${bot.id}`}
              label={<span className="sr-only">{t('botList.enable', { name: bot.name })}</span>}
              checked={bot.enabled}
              disabled={updating}
              onCheckedChange={onEnabledChange}
            />}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Action variant="ghost" iconOnly className="-me-2 max-md:hidden opacity-0 group-hover/bot:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" aria-label={t('botList.more', { name: bot.name })} />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          <DropdownMenuItem className="min-h-11 text-(length:--ui-text-chat)" onClick={configure}>配置 Bot</DropdownMenuItem>
          <DropdownMenuSeparator />
          {bot.role === 'pm' ? (
            <DropdownMenuItem className="min-h-11 flex-col items-start justify-center gap-0 text-(length:--ui-text-chat)" disabled>
              {t('botDelete.delete')}
              <span className="text-xs text-muted-foreground">{t('botDelete.pmKept')}</span>
            </DropdownMenuItem>
          ) : active.length ? (
            <DropdownMenuItem className="min-h-11 flex-col items-start justify-center gap-0 text-(length:--ui-text-chat) text-muted-foreground" aria-disabled="true" onClick={flow.open}>
              {t('botDelete.delete')}
              <span className="text-xs">{t('botDelete.busyCount', { count: active.length })}</span>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="min-h-11 text-(length:--ui-text-chat)" variant="destructive" onClick={flow.open}>{t('botDelete.delete')}</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      </div>
      <DeleteBotDialog bot={bot} flow={flow} />
    </li>
  )
}
