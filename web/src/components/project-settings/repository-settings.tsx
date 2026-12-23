import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Box, Check, ChevronDown, ChevronUp, GitBranch, Info } from 'lucide-react'
import { toast } from 'sonner'
import { Note } from '@/components/bot/delete-bot'
import { MotionFold } from '@/components/common/motion-fold'
import { Action, ActionRow, Card, Control, Field } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { useBranches, useSetTargetBranch, useTasks } from '@/lib/queries'
import type { Project } from '@/lib/types'

function invalidBranchName(branch: string) {
  return /[\s~^:?*[\\]/.test(branch) || branch.includes('..') || branch.includes('@{') ||
    branch.includes('//') || branch.startsWith('/') || branch.endsWith('/') ||
    branch.startsWith('-') || branch.endsWith('.') || branch.endsWith('.lock')
}

const iconClass = 'size-(--ui-space-16) shrink-0'

export function RepositorySettings({ project }: { project: Project }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const pickerId = useId()
  const savedBranch = project.targetBranch ?? ''
  const save = useSetTargetBranch(project.id)

  function closeEditor() {
    setExpanded(false)
    setEditing(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  return (
    <Card width="full">
      <p className="flex min-w-0 items-center gap-(--ui-space-8) text-(length:--ui-text-2)">
        <Box className={iconClass + ' text-muted-foreground'} aria-hidden />
        <span className="min-w-0">
          <span className="text-muted-foreground">{t('repo.title')} </span>
          <span className="wrap-anywhere">{project.repo || '尚未填写'}</span>
        </span>
      </p>
      <div className="flex min-w-0 items-center justify-between gap-(--ui-space-12)">
        <div className="flex min-w-0 items-center gap-(--ui-space-8)">
          <GitBranch className={iconClass + ' text-muted-foreground'} aria-hidden />
          <div className="grid min-w-0 gap-(--ui-space-4)">
            <span className="text-(length:--ui-text-2) font-medium">{t('repo.target')}</span>
            <span className="truncate text-(length:--ui-text-2) text-muted-foreground" title={savedBranch || undefined}>
              {savedBranch || t('repo.unset')}
            </span>
          </div>
        </div>
        <Button
          ref={trigger}
          type="button"
          variant="link"
          size="md"
          disabled={save.isPending}
          aria-expanded={expanded}
          aria-controls={editing ? pickerId : undefined}
          className="min-h-(--ui-control-h-touch) min-w-(--ui-control-h-touch) gap-(--ui-space-4) rounded-(--ui-radius-control) text-(length:--ui-text-2) focus-visible:outline-solid focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-ring"
          onClick={() => {
            setEditing(true)
            setExpanded(!expanded)
          }}
        >
          {expanded ? t('repo.collapse') : t('repo.choose')}
          {expanded ? <ChevronUp className={iconClass} aria-hidden /> : <ChevronDown className={iconClass} aria-hidden />}
        </Button>
      </div>
      {editing && (
        <BranchForm
          project={project}
          save={save}
          savedBranch={savedBranch}
          expanded={expanded}
          pickerId={pickerId}
          closePicker={() => setExpanded(false)}
          focusTrigger={() => trigger.current?.focus()}
          closeEditor={closeEditor}
        />
      )}
    </Card>
  )
}

function BranchForm({ project, save, savedBranch, expanded, pickerId, closePicker, focusTrigger, closeEditor }: {
  project: Project
  save: ReturnType<typeof useSetTargetBranch>
  savedBranch: string
  expanded: boolean
  pickerId: string
  closePicker: () => void
  focusTrigger: () => void
  closeEditor: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(savedBranch)
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const tasks = useTasks(project.id)
  const branch = value.trim()
  const running = tasks.data?.filter(task =>
    task.state !== 'done' && task.state !== 'canceled' && (task.targetBranch || savedBranch) === savedBranch,
  ) ?? []

  function change(next: string) {
    setValue(next)
    setError('')
    setSaveError('')
  }

  function complete(saved: string) {
    toast(t(saved ? 'repo.saved' : 'repo.savedEmpty', { branch: saved }))
    closeEditor()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (save.isPending) return
    closePicker()
    if (invalidBranchName(branch)) {
      setError(t('repo.errChars'))
      input.current?.focus()
      return
    }
    setError('')
    setSaveError('')
    if (branch === savedBranch) {
      complete(savedBranch)
      return
    }
    save.mutate(branch, {
      onSuccess: saved => complete(saved.targetBranch ?? ''),
      onError: failure => {
        const code = (failure as { code?: string }).code
        if (code === 'BRANCH_NOT_FOUND' || code === 'INVALID') {
          setError(code === 'BRANCH_NOT_FOUND' ? t('repo.errNotFound', { branch }) : failure.message)
          input.current?.focus()
        } else {
          setSaveError(code && code !== 'HTTP' ? failure.message : t('repo.saveFailed'))
        }
      },
    })
  }

  return (
    <form
      className="relative grid min-w-0 gap-(--ui-space-12)"
      noValidate
      onSubmit={submit}
      onKeyDown={event => {
        if (event.key !== 'Escape' || save.isPending) return
        event.stopPropagation()
        if (expanded) {
          closePicker()
          focusTrigger()
        } else {
          closeEditor()
        }
      }}
    >
      <MotionFold id={pickerId} open={expanded} gap="var(--ui-space-12)">
        <BranchSearch
          projectId={project.id}
          enabled={expanded}
          savedBranch={savedBranch}
          onSelect={selected => {
            change(selected)
            closePicker()
            input.current?.focus()
          }}
        />
      </MotionFold>

      <Field
        id="branch-input"
        label={t('repo.target')}
        hint={t('repo.inputHint')}
        error={error ? (
          <span className="flex items-start gap-(--ui-space-4)">
            <AlertCircle className={iconClass} aria-hidden="true" />
            <span className="min-w-0">{error}</span>
          </span>
        ) : undefined}
      >
        <Control
          kind="input"
          ref={input}
          value={value}
          readOnly={save.isPending}
          onChange={event => change(event.target.value)}
          onBlur={() => {
            if (invalidBranchName(branch)) setError(t('repo.errChars'))
          }}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t('repo.placeholder')}
        />
      </Field>

      <div className="flex min-w-0 items-start gap-(--ui-space-8) rounded-(--ui-radius-control) bg-muted p-(--ui-space-12) text-(length:--ui-text-3)">
        <Info className={iconClass + ' text-muted-foreground'} aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          {branch && branch !== savedBranch && !invalidBranchName(branch) ? (
            <>
              保存后，新建的任务从 <b className="font-mono font-medium">{branch}</b> 开出并合并到 <b className="font-mono font-medium">{branch}</b>。
              {running.length > 0 && savedBranch && (
                <>进行中的 {running.length} 个任务（{running.map(task => task.id).join('、')}）仍按 <span className="font-mono">{savedBranch}</span> 完成。</>
              )}
              已完成任务的记录保持不变。
            </>
          ) : t('repo.impactNone')}
        </span>
      </div>

      {saveError && <Note tone="err">{saveError}</Note>}

      <ActionRow
        others={[{ variant: 'ghost', children: t('repo.cancel'), disabled: save.isPending, onClick: closeEditor }]}
        primary={{
          type: 'submit',
          busy: save.isPending,
          children: saveError ? t('repo.retrySave') : t('repo.save'),
        }}
      />
    </form>
  )
}

function BranchSearch({ projectId, enabled, savedBranch, onSelect }: {
  projectId: string
  enabled: boolean
  savedBranch: string
  onSelect: (branch: string) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const branches = useBranches(projectId, enabled)
  useEffect(() => {
    if (enabled) search.current?.focus()
  }, [enabled])

  const keyword = query.trim().toLowerCase()
  const names = branches.data?.branches?.filter(Boolean) ?? []
  const matches = names.filter(branch => branch.toLowerCase().includes(keyword))
  let status = ''
  if (branches.isPending) status = t('repo.branchesLoading')
  else if (branches.isError) status = t('repo.branchesFailed')
  else if (!branches.data?.known) status = t('repo.branchesUnknown')
  else if (!names.length) status = t('repo.branchesEmpty')
  else if (!matches.length) status = t('repo.noMatches')

  return (
    <div className="grid min-w-0 gap-(--ui-space-8)">
      <Field id="branch-search" label={t('repo.search')}>
        <Control
          ref={search}
          kind="input"
          className="focus-visible:-outline-offset-(--ui-focus-width)"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
          }}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </Field>
      {status && <p role="status" className="text-(length:--ui-text-3) text-muted-foreground">{status}</p>}
      {branches.isError && (
        <Action variant="ghost" className="justify-self-start" onClick={() => void branches.refetch()}>
          {t('state.retry')}
        </Action>
      )}
      {!status && (
        <ul aria-label={t('repo.repoBranches')} className="min-w-0 rounded-(--ui-radius-control) bg-muted p-(--ui-space-4)">
          {matches.map(branch => (
            <li key={branch} className="min-w-0">
              <Action
                variant="ghost"
                className="w-full min-w-0 justify-start gap-(--ui-space-8) px-(--ui-space-8)"
                onClick={() => onSelect(branch)}
              >
                <span className="min-w-0 truncate font-mono" title={branch}>{branch}</span>
                {branch === savedBranch && (
                  <span className="ml-auto flex shrink-0 items-center gap-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground">
                    <Check className={iconClass} aria-hidden />{t('repo.current')}
                  </span>
                )}
              </Action>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
