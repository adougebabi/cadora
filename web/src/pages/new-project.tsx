import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageHeader, Section, Segmented } from '@/components/common'
import { useCreateProject, useSpaces } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '@/lib/use-desktop'
import { MobilePageHeader } from '@/components/layout/mobile-page-header'

const field = 'h-11 w-full rounded-lg border bg-card px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50'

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

  return (
    <div className="min-h-svh pb-10">
      {desktop ? <PageHeader back title={t('onboard.newTitle')} /> : <MobilePageHeader testId="new-project-bar" title={`cadora · ${t('onboard.newTitle')}`} subtitle="仓库、目标分支与空间" />}
      <form
        className="mx-auto max-w-2xl space-y-6 px-3 py-4 lg:px-6"
        onSubmit={(e) => {
          e.preventDefault()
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
        }}
      >
        <p className="px-1 text-[13px] text-muted-foreground">{t('onboard.newHint')}</p>
        <div className="space-y-4 rounded-xl border bg-card p-3">
          <div className="space-y-1">
            <label htmlFor="np-repo" className="text-[13px] text-muted-foreground">{t('onboard.repo')}</label>
            <input id="np-repo" required autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="git@github.com:you/app.git" value={repo} onChange={(e) => setRepo(e.target.value)} aria-describedby="np-repo-hint" className={field} />
            <p id="np-repo-hint" className="text-xs text-muted-foreground">{t('onboard.repoHint')}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="np-name" className="text-[13px] text-muted-foreground">{t('onboard.name')}</label>
              <input id="np-name" maxLength={40} placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </div>
            <div className="space-y-1">
              <label htmlFor="np-target" className="text-[13px] text-muted-foreground">{t('onboard.target')}</label>
              <input id="np-target" required autoCapitalize="off" spellCheck={false} value={target} onChange={(e) => setTarget(e.target.value)} className={field} />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="np-id" className="text-[13px] text-muted-foreground">{t('onboard.id')}</label>
            <input id="np-id" pattern="[a-z0-9][a-z0-9\-]{0,39}" autoCapitalize="off" spellCheck={false} placeholder={projectId} value={id} onChange={(e) => setId(e.target.value)} aria-describedby="np-id-hint" className={field} />
            <p id="np-id-hint" className="text-xs text-muted-foreground">{t('onboard.idHint')}</p>
          </div>
        </div>

        <Section title={t('onboard.spaces')}>
          {list.length === 0 ? (
            <div className="space-y-3 rounded-xl border border-dashed bg-card p-3 text-[13px] text-muted-foreground">
              <p>{t('onboard.spacesNone')}</p>
              <Link to="/spaces" className="inline-flex h-11 items-center rounded-lg border px-4 text-[15px] text-foreground hover:bg-accent">{t('onboard.goSpaces')}</Link>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {list.map((sp) => {
                const on = chosen.includes(sp.id)
                return (
                  <button
                    type="button"
                    key={sp.id}
                    aria-pressed={on}
                    onClick={() => setPicked(on ? chosen.filter((x) => x !== sp.id) : [...chosen, sp.id])}
                    className={cn('inline-flex h-11 items-center gap-1.5 rounded-lg border px-3 text-[13px]', on ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-accent')}
                  >
                    <Server className="size-4" />
                    {sp.name}
                    {sp.state !== 'online' && <span className="text-xs">（{t(`spaceState.${sp.state}`)}）</span>}
                  </button>
                )
              })}
            </div>
          )}
        </Section>

        <Section title={t('onboard.merge')}>
          <div className="space-y-2 rounded-xl border bg-card p-3">
            <Segmented<'pr' | 'direct'>
              label={t('onboard.merge')}
              value={mergeMode}
              onChange={setMergeMode}
              options={[
                { value: 'pr', label: t('onboard.mergePr') },
                { value: 'direct', label: t('onboard.mergeDirect') },
              ]}
            />
            <p className="text-xs text-muted-foreground">{mergeMode === 'pr' ? t('onboard.mergePrHint') : t('onboard.mergeDirectHint')}</p>
          </div>
        </Section>

        <Button type="submit" size="touch" className="w-full" disabled={!repo.trim() || !projectId || chosen.length === 0 || create.isPending}>
          {t('onboard.create')}
        </Button>
      </form>
    </div>
  )
}
