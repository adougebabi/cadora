import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, Plus, RotateCw, Server, XCircle } from 'lucide-react'
import { PageContainer } from '@/components/layout/page-container'
import { CopyCommand, EmptyState, Pill, QueryView, Section, StatusDot, useTimeAgo } from '@/components/common'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { useIsFrameDesktop } from '@/lib/use-desktop'
import { Action, Card, EmptyState as PatternEmptyState } from '@/components/patterns'
import { AddBotSheet, engineSpaces } from '@/components/bot/add-bot'
import { DocsSection } from '@/components/setup/docs-card'
import { fixCommands } from '@/components/setup/check-repair'
import { RecheckSpace, useSettledCheck } from '@/components/setup/space-check'
import { useTeam, useEngines, useProject, useProjectChecks, useRecheck, useSpaces, useToggleSpace } from '@/lib/queries'
import { spaceStateTone } from '@/lib/status'
import { cn } from '@/lib/utils'
import { useUi } from '@/store/ui'
import type { CheckKey, Project, ProjectCheck } from '@/lib/types'

export default function SetupPage() {
  const { t } = useTranslation()
  const desktop = useIsFrameDesktop()
  const { pid } = useParams({ from: '/p/$pid/setup' })
  const project = useProject(pid)
  const recheck = useRecheck(pid)
  const recheckButton = (
    <Action variant="secondary" size="compact" disabled={recheck.isPending} onClick={() => recheck.mutate(undefined)}>
      <RotateCw />
      {t('onboard.recheck')}
    </Action>
  )
  return (
    <div className="min-h-svh pb-10">
      <PageTopBar
        desktop={desktop}
        testId="setup-bar"
        project={project.data?.name}
        title={t('onboard.setupTitle')}
        mobileSubtitle={project.data?.name}
        back="previous"
        action={recheckButton}
      />
      <QueryView query={project} empty={<EmptyState title="—" />}>
        {(p) => <SetupBody project={p!} />}
      </QueryView>
    </div>
  )
}

function SetupBody({ project }: { project: Project }) {
  const { t } = useTranslation()
  const checks = useProjectChecks(project.id)
  const bots = useTeam(project.id)
  const engines = useEngines()
  const [adding, setAdding] = useState(false)
  const list = checks.data ?? []
  const spaceIds = list.map((c) => c.spaceId)
  const checksOk = list.length > 0 && list.every((c) => !c.pending && c.items.length > 0 && c.items.every((i) => i.ok || i.advisory))
  const workers = (bots.data ?? []).filter((b) => b.role !== 'pm' && b.enabled)
  const engineOk = (key?: string) => engineSpaces(engines.data?.find((e) => e.key === key), spaceIds).length > 0
  const botsOk = workers.some((b) => b.role === 'dev') && workers.every((b) => engineOk(b.engineKey))
  // PM talks through the API engine instance on its bot card; it is set when that instance is on and filled in.
  const pm = (bots.data ?? []).find((b) => b.role === 'pm' && !b.deleted)
  const pmModel = pm?.engineKey ? engines.data?.find((e) => e.key === pm.engineKey)?.instance : undefined
  const modelOk = !!(pmModel?.enabled && pmModel.ready)
  const openBot = useUi((s) => s.openBot)
  const ready = checksOk && botsOk && modelOk

  return (
    <PageContainer variant="form">
      <p className="px-1 text-(length:--ui-text-detail) text-muted-foreground">{t('onboard.setupHint')}</p>

      <Section title={t('nav.spaces')}>
        {checks.isPending ? null : list.length === 0 ? <PickSpaces projectId={project.id} /> : (
          <ul className="min-w-0 space-y-3">
            {list.map((c) => (
              <li key={c.spaceId}>
                <SpaceChecks check={c} receivedAt={checks.dataUpdatedAt} projectId={project.id} repo={project.repo ?? ''} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {list.length > 0 && <DocsSection projectId={project.id} target={project.targetBranch} />}

      <Section
        title={t('onboard.botsTitle')}
        action={<Action variant="primary" onClick={() => setAdding(true)}><Plus />{t('addBot.title')}</Action>}
      >
        <ul className="rounded-xl border bg-card p-1">
          {workers.map((b) => {
            const where = engineSpaces(engines.data?.find((e) => e.key === b.engineKey), spaceIds)
            return (
              <li key={b.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                {where.length ? <CheckCircle2 className="size-5 shrink-0 text-success-ink" /> : <XCircle className="size-5 shrink-0 text-destructive" />}
                <div className="min-w-0 flex-1">
                  <p className="text-(length:--ui-text-chat)">{b.name} <span className="text-xs text-muted-foreground">· {t(`role.${b.role}`)} · {b.engine}</span></p>
                  <p className="truncate text-xs text-muted-foreground">
                    {where.length ? t('onboard.engineOk', { spaces: where.map((s) => s.name).join('、') }) : t('onboard.engineMissing')}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
        <p className="px-1 text-xs text-muted-foreground">{t('onboard.botsHint')} {t('addBot.customHint')}</p>
      </Section>

      <Section title={t('onboard.modelTitle')}>
        <div className="flex min-h-14 items-center gap-3 rounded-xl border bg-card px-3 py-2">
          {modelOk ? <CheckCircle2 className="size-5 shrink-0 text-success-ink" /> : <CircleDashed className="size-5 shrink-0 text-muted-foreground" />}
          <p className="min-w-0 flex-1 text-(length:--ui-text-detail) [overflow-wrap:anywhere]">
            {modelOk ? t('onboard.modelSet', { name: pmModel!.name }) : pmModel ? t('onboard.modelNotReady', { name: pmModel.name }) : t('onboard.modelNone')}
          </p>
          {pm && <Action variant="secondary" size="compact" onClick={() => openBot(pm.id, true)}>{t('onboard.configure')}</Action>}
        </div>
      </Section>

      <div className={cn('space-y-3 rounded-xl border p-4', ready ? 'border-success/40 bg-success/5' : 'border-dashed bg-card')}>
        <p className="text-(length:--ui-text-chat) font-medium">{ready ? t('onboard.ready') : t('onboard.notReady')}</p>
        {ready && <p className="text-(length:--ui-text-detail) text-muted-foreground">{t('onboard.readyHint')}</p>}
        <Link
          to="/p/$pid/pm"
          params={{ pid: project.id }}
          className={cn('inline-flex h-11 w-full items-center justify-center rounded-lg px-4 text-(length:--ui-text-chat) font-medium', ready ? 'bg-primary text-primary-foreground' : 'border text-muted-foreground hover:bg-accent')}
        >
          {t('onboard.goPm')}
        </Link>
      </div>
      <AddBotSheet projectId={project.id} open={adding} onOpenChange={setAdding} />
    </PageContainer>
  )
}

function SpaceChecks({ check: latest, receivedAt, projectId, repo }: { check: ProjectCheck; receivedAt: number; projectId: string; repo: string }) {
  const { t } = useTranslation()
  const { check, waited } = useSettledCheck(latest, receivedAt)
  const ago = useTimeAgo()
  const tone = check.spaceState === 'removed' ? 'neutral' : spaceStateTone[check.spaceState]
  const keys: CheckKey[] = check.items.length ? check.items.map((i) => i.key) : ['read', 'target', 'push']
  return (
    <article className="rounded-xl border bg-card">
      <div className="flex items-center gap-3 p-3">
        <StatusDot tone={tone} />
        <p className="min-w-0 flex-1 text-(length:--ui-text-chat) font-medium">{check.spaceName}</p>
        {check.pending ? (
          <Pill tone="neutral"><Loader2 className="size-3 animate-spin" />{t('onboard.checking')}</Pill>
        ) : check.failure ? (
          <Pill tone="destructive">{t('onboard.checkFailed')}</Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{t('onboard.checkedAt', { time: ago(check.at) })}</span>
        )}
      </div>
      {check.pending && <p className="px-3 pb-2 text-xs text-muted-foreground tabular-nums">{t('onboard.checkWaited', { waited, limit: Math.round(check.timeoutMs / 1000) })}</p>}
      {check.failure && (
        <div className="flex items-center gap-3 px-3 pb-2">
          <p role="status" className="min-w-0 flex-1 text-(length:--ui-text-detail) wrap-anywhere">{check.failure.message}</p>
          <RecheckSpace projectId={projectId} check={check} />
        </div>
      )}
      {check.spaceState !== 'online' && !check.failure && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('onboard.spaceOffline')}</p>}
      <ul className="space-y-1 px-3 pb-3">
        {keys.map((key) => {
          const item = check.items.find((i) => i.key === key)
          const failed = !check.pending && item && !item.ok
          const cmd = failed ? fixCommands(key, repo) : ''
          return (
            <li key={key} className="space-y-2 py-1">
              <div className="flex items-center gap-2 text-(length:--ui-text-detail)">
                {check.pending || !item ? <CircleDashed className="size-4 text-muted-foreground" /> : item.ok ? <CheckCircle2 className="size-4 text-success-ink" /> : item.advisory ? <AlertTriangle className="size-4 text-warning-ink" /> : <XCircle className="size-4 text-destructive" />}
                <span>{t(`onboard.check.${key}`)}</span>
                {!check.pending && item?.ok && item.detail && <span className="text-xs text-muted-foreground">{item.detail}</span>}
              </div>
              {failed && (
                <div className="ml-6 space-y-2">
                  {item.detail && <pre className={cn('rounded-md border px-3 py-2 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]', item.advisory ? 'border-warning/40 bg-warning/5 text-foreground' : 'border-destructive/30 bg-destructive/5 text-destructive')}>{item.detail}</pre>}
                  <p className="text-xs text-muted-foreground">{t(`onboard.fix.${key}`)}</p>
                  {cmd && <CopyCommand command={cmd} label={t('onboard.copy')} />}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </article>
  )
}

function PickSpaces({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const spaces = useSpaces()
  const toggle = useToggleSpace(projectId)
  const list = spaces.data ?? []
  if (!list.length) {
    return <PatternEmptyState scope="section" reason="new" title={t('onboard.spacesNone')}
      action={{ render: <Link to="/spaces" />, nativeButton: false, role: 'link', variant: 'secondary', children: t('onboard.goSpaces') }}
    />
  }
  return (
    <Card as="div" width="wide">
      <p>{t('onboard.noSpaces')}</p>
      <div className="flex flex-wrap gap-2">
        {list.map((sp) => (
          <Action
            key={sp.id}
            variant="secondary"
            busy={toggle.isPending && toggle.variables?.spaceId === sp.id}
            disabled={toggle.isPending && toggle.variables?.spaceId !== sp.id}
            onClick={() => toggle.mutate({ spaceId: sp.id, on: true })}
          >
            <Server />
            {sp.name}
          </Action>
        ))}
      </div>
    </Card>
  )
}
