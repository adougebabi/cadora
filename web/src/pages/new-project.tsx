import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { CircleAlert, Info, Server } from 'lucide-react'
import { Action, Card, Chip, Control, EmptyState, Field, Text } from '@/components/patterns'
import { Chip as ChipGroup } from '@/components/ui/chip'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { useCreateProject, useSpaces } from '@/lib/queries'
import { useIsDesktop } from '@/lib/use-desktop'
import { PageContainer } from '@/components/layout/page-container'
import { ScrollHeader } from '@/components/layout/scroll-header'
import './new-project.css'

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

function validRepositoryAddress(address: string) {
  if (/[\s\\]/.test(address)) return false
  if (address.includes('://')) {
    if (!/^(?:https?|ssh|git):\/\/[^/]/i.test(address) || !URL.canParse(address)) return false
    const url = new URL(address)
    return !!url.hostname && /[^/]/.test(url.pathname)
  }
  // Git accepts [user@]host:path in addition to URL syntax.
  const path = address.match(/^(?:[^@/:]+@)?(?:\[[\da-f:]+\]|[\w.-]+):(.+)$/i)?.[1]
  return !!path && /[^/]/.test(path)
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
  const [touched, setTouched] = useState({ repo: false, id: false, target: false })
  const [mergeMode, setMergeMode] = useState<'pr' | 'direct'>('pr')
  const [picked, setPicked] = useState<string[] | null>(null)
  const list = spaces.data ?? []
  // All online spaces are picked until the person changes it.
  const chosen = picked ?? list.filter((s) => s.state === 'online').map((s) => s.id)
  const repoAddress = repo.trim()
  const repoError = !repoAddress ? t('onboard.repoRequired')
    : !validRepositoryAddress(repoAddress) ? t('onboard.repoInvalid') : undefined
  const idError = id && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) ? t('onboard.idInvalid') : undefined
  const targetError = !target.trim() ? t('onboard.targetRequired') : undefined
  const autoName = repoError ? '' : repoName(repoAddress)
  // A name in Chinese has no letters to make an ID from: fall back to the repository's name.
  const projectId = id || slug(name) || slug(autoName) || 'project'
  const disabledReason = [
    !repoAddress && t('onboard.repoRequired'),
    targetError,
    chosen.length === 0 && t('onboard.spaceRequired'),
  ].filter(Boolean).join('。')
  const touch = (field: keyof typeof touched) => setTouched(prev => ({ ...prev, [field]: true }))
  const fieldError = (field: keyof typeof touched, error?: string) => touched[field] && error
    ? <><CircleAlert aria-hidden="true" className="me-(--ui-space-4) inline size-(--ui-text-2)" />{error}</>
    : undefined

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
        data-scroll-header-content=""
        render={<form noValidate onSubmit={(e) => {
          e.preventDefault()
          setTouched({ repo: true, id: true, target: true })
          if (disabledReason || repoError || idError || create.isPending) return
          create.mutate(
            { id: projectId, name: name.trim() || autoName, repo: repoAddress, targetBranch: target.trim(), mergeMode, spaces: chosen },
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
            <Field id="np-repo" label={t('onboard.repo')} hint={touched.repo && repoError ? undefined : t('onboard.repoHint')}
              error={fieldError('repo', repoError)}>
              <Control kind="input" required autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="git@github.com:you/app.git" value={repo} onChange={(e) => setRepo(e.target.value)} onBlur={() => touch('repo')} />
            </Field>
            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <Field id="np-name" label={t('onboard.name')}>
                  <Control kind="input" maxLength={40} placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
              </div>
              <div>
                <Field id="np-target" label={t('onboard.target')} error={fieldError('target', targetError)}>
                  <Control kind="input" required autoCapitalize="off" spellCheck={false} value={target} onChange={(e) => setTarget(e.target.value)} onBlur={() => touch('target')} />
                </Field>
              </div>
            </div>
            <Field id="np-id" label={t('onboard.id')} hint={touched.id && idError ? undefined : t('onboard.idHint')}
              error={fieldError('id', idError)}>
              <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder={projectId} value={id} onChange={(e) => setId(e.target.value)} onBlur={() => touch('id')} />
            </Field>
          </div>
        </Card>

        <Card as="section" width="wide" aria-labelledby="np-spaces" className="new-project-options">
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

        <Card as="section" width="wide" aria-labelledby="np-merge" className="new-project-options">
          <Text kind="title" render={<h2 />} id="np-merge">{t('onboard.merge')}</Text>
          <div className="space-y-2">
            <ChipGroup<'pr' | 'direct'>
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

        <div className="space-y-(--ui-space-8)">
          {disabledReason && (
            <p id="np-submit-hint" className="flex items-start gap-(--ui-space-4) text-(length:--ui-text-3) font-medium text-(--ui-primary-ink)">
              <Info aria-hidden="true" className="size-(--ui-text-2) shrink-0" />
              <span>{disabledReason}。</span>
            </p>
          )}
          <Action type="submit" variant="primary" disabled={!!disabledReason} busy={create.isPending}
            aria-describedby={disabledReason ? 'np-submit-hint' : undefined}>
            {t('onboard.create')}
          </Action>
        </div>
      </PageContainer>
    </div>
  )
}
