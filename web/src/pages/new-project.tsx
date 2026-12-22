import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Server } from 'lucide-react'
import { Action, Card, Chip, Control, EmptyState, Field, Text } from '@/components/patterns'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { useCreateProject, useSpaces } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import { PageContainer } from '@/components/layout/page-container'
import { ScrollHeader } from '@/components/layout/scroll-header'

/** The repository's name from its URL: git@host:owner/name.git, https://host/owner/name(.git). */
function repoName(url: string) {
  const last = url.trim().replace(/\/+$/, '').split(/[/:]/).pop() ?? ''
  return last.replace(/\.git$/, '')
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

export default function NewProjectPage() {
  const { t } = useTranslation()
  const desktop = useIsDesktop('(min-width: 769px)')
  const navigate = useNavigate()
  const spaces = useSpaces()
  const create = useCreateProject()
  const [repo, setRepo] = useState('')
  const [name, setName] = useState('')
  const [id, setId] = useState('')
  const [target, setTarget] = useState('main')
  const [mergeMode, setMergeMode] = useState<'pr' | 'direct'>('pr')
  const [picked, setPicked] = useState<string[] | null>(null)
  const list = spaces.data ?? []
  // All online spaces are picked until the person changes it.
  const chosen = picked ?? list.filter((s) => s.state === 'online').map((s) => s.id)
  const autoName = repoName(repo)
  // A name in Chinese has no letters to make an ID from: fall back to the repository's name.
  const projectId = id || slug(name) || slug(autoName) || 'project'
  const canCreate = !!repo.trim() && !!projectId && chosen.length > 0

  return (
    <div className="relative min-h-full pb-(--ui-space-24)">
      <ScrollHeader>
        <PageTopBar
          desktop={desktop}
          testId="new-project-bar"
          title={t('onboard.newTitle')}
          mobileTitle={`cadora · ${t('onboard.newTitle')}`}
          mobileSubtitle="仓库、目标分支与空间"
          back="previous"
        />
      </ScrollHeader>
      <PageContainer
        variant="form"
        className="isolate"
        render={<form onSubmit={(e) => {
          e.preventDefault()
          if (!canCreate || create.isPending) return
          create.mutate(
            { id: projectId, name: name.trim() || autoName, repo: repo.trim(), targetBranch: target.trim() || 'main', mergeMode, spaces: chosen },
            {
              onSuccess: (p) => {
                toast.success(t('onboard.created'))
                navigate({ to: '/p/$pid/setup', params: { pid: p.id } })
              },
              onError: (err) => toast.error(err.message),
            },
          )
        }} />}
      >
        <p className="px-1 text-[13px] text-muted-foreground">{t('onboard.newHint')}</p>
        <Card as="div" width="wide">
          <div className="space-y-6">
            <Field id="np-repo" label={t('onboard.repo')} hint={t('onboard.repoHint')}>
              <Control kind="input" required autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="git@github.com:you/app.git" value={repo} onChange={(e) => setRepo(e.target.value)} />
            </Field>
            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <Field id="np-name" label={t('onboard.name')}>
                  <Control kind="input" maxLength={40} placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
              </div>
              <div>
                <Field id="np-target" label={t('onboard.target')}>
                  <Control kind="input" required autoCapitalize="off" spellCheck={false} value={target} onChange={(e) => setTarget(e.target.value)} />
                </Field>
              </div>
            </div>
            <Field id="np-id" label={t('onboard.id')} hint={t('onboard.idHint')}>
              <Control kind="input" pattern="[a-z0-9][a-z0-9\-]{0,39}" autoCapitalize="off" spellCheck={false} placeholder={projectId} value={id} onChange={(e) => setId(e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card as="section" width="wide" aria-labelledby="np-spaces">
          <Text kind="title" render={<h2 />} id="np-spaces">{t('onboard.spaces')}</Text>
          {list.length === 0 ? (
            <EmptyState scope="section" reason="new" title={t('onboard.spacesNone')}
              action={{ render: <Link to="/spaces" />, nativeButton: false, role: 'link', variant: 'secondary', children: t('onboard.goSpaces') }}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {list.map((sp) => {
                const online = sp.state === 'online'
                const on = online && chosen.includes(sp.id)
                return (
                  <Chip
                    key={sp.id}
                    pressed={on}
                    disabled={!online}
                    onPressedChange={(pressed) => setPicked(pressed ? [...chosen, sp.id] : chosen.filter((x) => x !== sp.id))}
                  >
                    <Server className="size-4" />
                    {sp.name}
                    {!online && <span className="text-xs">（{t(`spaceState.${sp.state}`)}）</span>}
                  </Chip>
                )
              })}
            </div>
          )}
        </Card>

        <Card as="section" width="wide" aria-labelledby="np-merge">
          <Text kind="title" render={<h2 />} id="np-merge">{t('onboard.merge')}</Text>
          <div className="space-y-2">
            <ChipGroup<'pr' | 'direct'>
              fill
              label={t('onboard.merge')}
              value={mergeMode}
              onChange={setMergeMode}
              items={[
                { value: 'pr', label: t('onboard.mergePr') },
                { value: 'direct', label: t('onboard.mergeDirect') },
              ]}
            />
            <Text kind="meta" render={<p />} id="np-merge-hint">{mergeMode === 'pr' ? t('onboard.mergePrHint') : t('onboard.mergeDirectHint')}</Text>
          </div>
        </Card>

        <Action type="submit" variant="primary" disabled={!canCreate} busy={create.isPending}>
          {t('onboard.create')}
        </Action>
      </PageContainer>
    </div>
  )
}
