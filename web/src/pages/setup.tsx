import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { CheckCircle2, CircleDashed, Loader2, Plus, RotateCw, Server, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyCommand, EmptyState, PageHeader, Pill, QueryView, Section, StatusDot, useTimeAgo } from '@/components/common'
import { Action, Card, EmptyState as PatternEmptyState } from '@/components/patterns'
import { AddBotSheet, engineSpaces } from '@/components/bot/add-bot'
import { DocsSection } from '@/components/setup/docs-card'
import { useTeam, useEngines, useProject, useProjectChecks, useRecheck, useSpaces, useToggleSpace } from '@/lib/queries'
import { spaceStateTone } from '@/lib/status'
import { cn } from '@/lib/utils'
import { useUi } from '@/store/ui'
import type { CheckKey, Project, ProjectCheck } from '@/lib/types'

/** The host of a git URL (github.com when it cannot tell). */
function repoHost(repo: string) {
  const m = repo.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i) ?? repo.match(/^[^@\s]+@([^:]+):/)
  return m?.[1] ?? 'github.com'
}

const isSsh = (repo: string) => !/^https?:\/\//i.test(repo)

/** Commands that fix a failed check, run on the space's machine. */
function fixCommands(key: CheckKey, repo: string) {
  const host = repoHost(repo)
  switch (key) {
    case 'read':
    case 'push':
      return isSsh(repo) ? `cat ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519\nssh -T git@${host}` : `gh auth login --hostname ${host}\ngh auth setup-git`
    case 'gh':
      return `gh auth login --hostname ${host}`
    case 'pm':
      return 'mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm yarn'
    case 'browser':
      return 'sudo npx -y playwright@1.58.0 install-deps chromium\nnpx -y playwright@1.58.0 install chromium'
    default:
      return ''
  }
}

export default function SetupPage() {
  const { t } = useTranslation()
  const { pid } = useParams({ from: '/p/$pid/setup' })
  const project = useProject(pid)
  const recheck = useRecheck(pid)
  return (
    <div className="min-h-svh pb-10">
      <PageHeader
        back
        title={t('onboard.setupTitle')}
        subtitle={project.data?.name}
        actions={
          <Button variant="ghost" size="touch" disabled={recheck.isPending} onClick={() => recheck.mutate()}>
            <RotateCw />
            {t('onboard.recheck')}
          </Button>
        }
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
  const checksOk = list.length > 0 && list.every((c) => !c.pending && c.items.length > 0 && c.items.every((i) => i.ok))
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
    <div className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6">
      <p className="px-1 text-[13px] text-muted-foreground">{t('onboard.setupHint')}</p>

      <Section title={t('nav.spaces')}>
        {checks.isPending ? null : list.length === 0 ? <PickSpaces projectId={project.id} /> : (
          <ul className="space-y-3">
            {list.map((c) => (
              <li key={c.spaceId}>
                <SpaceChecks check={c} repo={project.repo ?? ''} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {list.length > 0 && <DocsSection projectId={project.id} target={project.targetBranch} />}

      <Section
        title={t('onboard.botsTitle')}
        action={<Button variant="ghost" size="touch" onClick={() => setAdding(true)}><Plus />{t('addBot.title')}</Button>}
      >
        <ul className="rounded-xl border bg-card p-1">
          {workers.map((b) => {
            const where = engineSpaces(engines.data?.find((e) => e.key === b.engineKey), spaceIds)
            return (
              <li key={b.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                {where.length ? <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <XCircle className="size-5 shrink-0 text-destructive" />}
                <div className="min-w-0 flex-1">
                  <p className="text-[15px]">{b.name} <span className="text-xs text-muted-foreground">· {t(`role.${b.role}`)} · {b.engine}</span></p>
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
          {modelOk ? <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <CircleDashed className="size-5 shrink-0 text-muted-foreground" />}
          <p className="min-w-0 flex-1 text-[13px] [overflow-wrap:anywhere]">
            {modelOk ? t('onboard.modelSet', { name: pmModel!.name }) : pmModel ? t('onboard.modelNotReady', { name: pmModel.name }) : t('onboard.modelNone')}
          </p>
          {pm && <Button variant="outline" size="touch" className="shrink-0 text-[13px]" onClick={() => openBot(pm.id)}>{t('onboard.configure')}</Button>}
        </div>
      </Section>

      <div className={cn('space-y-3 rounded-xl border p-4', ready ? 'border-emerald-600/40 bg-emerald-600/5' : 'border-dashed bg-card')}>
        <p className="text-[15px] font-medium">{ready ? t('onboard.ready') : t('onboard.notReady')}</p>
        {ready && <p className="text-[13px] text-muted-foreground">{t('onboard.readyHint')}</p>}
        <Link
          to="/p/$pid/pm"
          params={{ pid: project.id }}
          className={cn('inline-flex h-11 w-full items-center justify-center rounded-lg px-4 text-[15px] font-medium', ready ? 'bg-primary text-primary-foreground' : 'border text-muted-foreground hover:bg-accent')}
        >
          {t('onboard.goPm')}
        </Link>
      </div>
      <AddBotSheet projectId={project.id} open={adding} onOpenChange={setAdding} />
    </div>
  )
}

function SpaceChecks({ check, repo }: { check: ProjectCheck; repo: string }) {
  const { t } = useTranslation()
  const ago = useTimeAgo()
  const tone = check.spaceState === 'removed' ? 'neutral' : spaceStateTone[check.spaceState]
  const keys: CheckKey[] = check.items.length ? check.items.map((i) => i.key) : ['read', 'target', 'push']
  return (
    <article className="rounded-xl border bg-card">
      <div className="flex items-center gap-3 p-3">
        <StatusDot tone={tone} />
        <p className="min-w-0 flex-1 text-[15px] font-medium">{check.spaceName}</p>
        {check.pending ? (
          <Pill tone="neutral"><Loader2 className="size-3 animate-spin" />{t('onboard.checking')}</Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{t('onboard.checkedAt', { time: ago(check.at) })}</span>
        )}
      </div>
      {check.spaceState !== 'online' && <p className="px-3 pb-2 text-xs text-muted-foreground">{t('onboard.spaceOffline')}</p>}
      <ul className="space-y-1 px-3 pb-3">
        {keys.map((key) => {
          const item = check.items.find((i) => i.key === key)
          const failed = !check.pending && item && !item.ok
          const cmd = failed ? fixCommands(key, repo) : ''
          return (
            <li key={key} className="space-y-2 py-1">
              <div className="flex items-center gap-2 text-[13px]">
                {check.pending || !item ? <CircleDashed className="size-4 text-muted-foreground" /> : item.ok ? <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" /> : <XCircle className="size-4 text-destructive" />}
                <span>{t(`onboard.check.${key}`)}</span>
                {!check.pending && item?.ok && item.detail && <span className="text-xs text-muted-foreground">{item.detail}</span>}
              </div>
              {failed && (
                <div className="ml-6 space-y-2">
                  {item.detail && <pre className="overflow-x-auto rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-destructive">{item.detail}</pre>}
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
