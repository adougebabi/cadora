import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Check, CircleAlert, Info, Server } from 'lucide-react'
import { Action, Control, EmptyState, Field } from '@/components/patterns'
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
          title="接入新项目"
          subtitle="项目接入"
          mobileTitle="接入新项目"
          mobileSubtitle="项目接入"
          back="previous"
        />
      </ScrollHeader>
      <PageContainer
        variant="form"
        className="isolate mx-auto! w-full max-w-(--ui-layout-form)! pt-(--ui-space-48)! [&>*]:max-w-none!"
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
        <p className="sr-only">{t('onboard.newHint')}</p>
        <div className="grid gap-(--ui-space-28)">
          <Field id="np-repo" label="仓库地址" error={fieldError('repo', repoError)}>
            <Control kind="input" required autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="git@github.com:you/app.git" value={repo} onChange={(e) => setRepo(e.target.value)} onBlur={() => touch('repo')} />
          </Field>
          <div className="grid gap-(--ui-space-14) sm:grid-cols-2">
            <Field id="np-name" label="项目名称">
              <Control kind="input" maxLength={40} placeholder={autoName} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field id="np-target" label={t('onboard.target')} error={fieldError('target', targetError)}>
              <Control kind="input" required autoCapitalize="off" spellCheck={false} value={target} onChange={(e) => setTarget(e.target.value)} onBlur={() => touch('target')} />
            </Field>
          </div>
          <Field id="np-id" label={t('onboard.id')} error={fieldError('id', idError)}>
            <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder={projectId} value={id} onChange={(e) => setId(e.target.value)} onBlur={() => touch('id')} />
          </Field>
        </div>

        <section aria-labelledby="np-spaces" className="mt-(--ui-space-40) grid">
          <h2 id="np-spaces" className="text-(length:--ui-text-card) leading-6 font-bold text-(--ui-ink-1)">选择在线空间</h2>
          {list.length === 0 ? (
            <EmptyState scope="section" reason="new" title={t('onboard.spacesNone')}
              action={{ render: <Link to="/spaces" />, nativeButton: false, role: 'link', variant: 'secondary', children: t('onboard.goSpaces') }}
            />
          ) : (
            <ul className="mt-(--ui-space-16)">
              {list.filter(sp => sp.state === 'online').map((sp) => {
                const on = chosen.includes(sp.id)
                return (
                  <li key={sp.id}>
                    <button type="button" role="checkbox" aria-checked={on} onClick={() => setPicked(on ? chosen.filter((x) => x !== sp.id) : [...chosen, sp.id])}
                      className="flex w-full items-center gap-3.5 text-start">
                      <span className="grid size-9 shrink-0 place-items-center rounded-(--ui-radius-control) bg-(--ui-surface-3) text-(--ui-ink-2)">{on ? <Check aria-hidden className="size-(--ui-icon-md) text-(--ui-primary-ink)" /> : <Server aria-hidden className="size-(--ui-icon-md)" />}</span>
                      <span className="flex min-h-(--ui-row-h) min-w-0 flex-1 items-center gap-3 border-b border-(--iris-row-seam)">
                        <span className="min-w-0 flex-1 truncate text-(length:--ui-text-chat) text-(--ui-ink-1)">{sp.name}</span>
                        <span className={on ? 'text-(length:--ui-text-detail) text-(--ui-primary-ink)' : 'text-(length:--ui-text-detail) text-(--ui-ink-2)'}>{on ? '已选' : '可选'}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <div role="radiogroup" aria-label={t('onboard.merge')} aria-describedby="np-merge-hint" className="mt-(--ui-space-32) grid h-11 grid-cols-2 gap-1 rounded-xl bg-(--ui-surface-3) p-1">
          {(['pr', 'direct'] as const).map(value => (
            <button key={value} type="button" role="radio" aria-checked={mergeMode === value} onClick={() => setMergeMode(value)}
              className="rounded-(--ui-radius-control) text-(length:--ui-text-2) text-(--ui-ink-2) aria-checked:bg-(--ui-surface-2) aria-checked:font-bold aria-checked:text-(--ui-primary-ink) aria-checked:shadow-[0_0_0_1px_var(--ui-border-card)]">{value === 'pr' ? t('onboard.mergePr') : t('onboard.mergeDirect')}</button>
          ))}
        </div>
        <p id="np-merge-hint" className="sr-only">{mergeMode === 'pr' ? t('onboard.mergePrHint') : t('onboard.mergeDirectHint')}</p>

        <div className="mt-12 grid justify-items-end gap-(--ui-space-8)">
          {disabledReason && (
            <p id="np-submit-hint" className="flex items-start gap-(--ui-space-4) text-(length:--ui-text-3) font-medium text-(--ui-primary-ink)">
              <Info aria-hidden="true" className="size-(--ui-text-2) shrink-0" />
              <span>{disabledReason}。</span>
            </p>
          )}
          <Action type="submit" variant="primary" className="h-11! w-44 rounded-(--ui-radius-control)! text-(length:--ui-text-2)! [&:not(:disabled)]:bg-(--ui-preview-accent)!" disabled={!!disabledReason} busy={create.isPending}
            aria-describedby={disabledReason ? 'np-submit-hint' : undefined}>
            建好，去检查
          </Action>
        </div>
      </PageContainer>
    </div>
  )
}
