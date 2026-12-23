import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Box, Check, ChevronDown, GitBranch, Info } from 'lucide-react'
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
  const [editor, setEditor] = useState<'closed' | 'collapsed' | 'search' | 'draft'>('closed')
  const expanded = editor === 'search'
  const trigger = useRef<HTMLButtonElement>(null)
  const pickerId = useId()
  const savedBranch = project.targetBranch ?? ''
  const save = useSetTargetBranch(project.id)

  function closeEditor() {
    setEditor('closed')
    requestAnimationFrame(() => trigger.current?.focus())
  }

  return (
    <Card width="full">
      <div className="flex min-w-0 items-start gap-(--ui-space-8) text-(length:--ui-text-2)">
        <Box className={iconClass + ' text-muted-foreground'} aria-hidden />
        <div className="grid min-w-0 gap-(--ui-space-4)">
          <h2 className="font-medium">{t('repo.title')}</h2>
          <p className="wrap-anywhere text-muted-foreground">{project.repo || '尚未填写'}</p>
        </div>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-(--ui-space-12)">
        <div className="flex min-w-0 items-start gap-(--ui-space-8) text-(length:--ui-text-2)">
          <GitBranch className={iconClass + ' text-muted-foreground'} aria-hidden />
          <div className="grid min-w-0 gap-(--ui-space-4)">
            <h2 className="font-medium">{t('repo.target')}</h2>
            <p className="truncate text-muted-foreground" title={savedBranch || undefined}>
              {savedBranch || t('repo.unset')}
            </p>
          </div>
        </div>
        <Button
          ref={trigger}
          type="button"
          variant="link"
          size="md"
          disabled={save.isPending}
          aria-expanded={expanded}
          aria-controls={editor !== 'closed' ? pickerId : undefined}
          className="min-h-(--ui-control-h-touch) min-w-(--ui-control-h-touch) gap-(--ui-space-4) rounded-(--ui-radius-control) px-(--ui-space-4) text-(length:--ui-text-2) focus-visible:outline-solid focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-ring"
          onClick={() => setEditor(expanded ? 'collapsed' : 'search')}
        >
          {expanded ? t('repo.collapse') : t('repo.choose')}
          <ChevronDown className={iconClass + (expanded ? ' rotate-180' : '')} aria-hidden />
        </Button>
      </div>
      {editor !== 'closed' && (
        <BranchForm
          project={project}
          save={save}
          savedBranch={savedBranch}
          hidden={editor === 'collapsed'}
          expanded={expanded}
          pickerId={pickerId}
          closePicker={() => setEditor('draft')}
          openPicker={() => setEditor('search')}
          closeEditor={closeEditor}
        />
      )}
    </Card>
  )
}

function BranchForm({ project, save, savedBranch, hidden, expanded, pickerId, closePicker, openPicker, closeEditor }: {
  project: Project
  save: ReturnType<typeof useSetTargetBranch>
  savedBranch: string
  hidden: boolean
  expanded: boolean
  pickerId: string
  closePicker: () => void
  openPicker: () => void
  closeEditor: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(savedBranch)
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const tasks = useTasks(project.id)
  const branch = value.trim()
  const running = tasks.data?.filter(task =>
    task.state !== 'done' && task.state !== 'canceled' && (task.targetBranch || savedBranch) === savedBranch,
  ) ?? []

  useEffect(() => {
    if (expanded) input.current?.focus()
  }, [expanded])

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
          openPicker()
          input.current?.focus()
        } else {
          setSaveError(code && code !== 'HTTP' ? failure.message : t('repo.saveFailed'))
        }
      },
    })
  }

  return (
    <form
      className={hidden ? 'hidden' : 'relative grid min-w-0 gap-(--ui-space-12)'}
      noValidate
      onSubmit={submit}
      onKeyDown={event => {
        if (event.key !== 'Escape' || save.isPending) return
        event.stopPropagation()
        closeEditor()
      }}
    >
      <Field
        id={inputId}
        label={t('repo.target')}
        className="[&>[data-slot=label]]:sr-only"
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
          onChange={event => {
            change(event.target.value)
            setKeyword(event.target.value)
            openPicker()
          }}
          onBlur={() => {
            if (invalidBranchName(branch)) setError(t('repo.errChars'))
          }}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t('repo.placeholder')}
        />
      </Field>

      <MotionFold id={pickerId} open={expanded} gap="var(--ui-space-12)">
        <BranchResults
          projectId={project.id}
          enabled={expanded}
          disabled={save.isPending}
          savedBranch={savedBranch}
          keyword={keyword.trim().toLowerCase()}
          onSelect={selected => {
            change(selected)
            setKeyword('')
            closePicker()
            input.current?.focus()
          }}
        />
      </MotionFold>

      <div className="flex min-w-0 items-start gap-(--ui-space-8) rounded-(--ui-radius-control) bg-muted p-(--ui-space-12) text-(length:--ui-text-3)">
        <Info className={iconClass + ' text-muted-foreground'} aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          {branch && branch !== savedBranch && !error && !invalidBranchName(branch) ? (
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

function BranchResults({ projectId, enabled, disabled, savedBranch, keyword, onSelect }: {
  projectId: string
  enabled: boolean
  disabled: boolean
  savedBranch: string
  keyword: string
  onSelect: (branch: string) => void
}) {
  const { t } = useTranslation()
  const branches = useBranches(projectId, enabled)

  const names = branches.data?.branches?.filter(Boolean) ?? []
  const matches = names.filter(branch => branch.toLowerCase().includes(keyword))
  let status = ''
  if (branches.isPending) status = t('repo.branchesLoading')
  else if (branches.isError) status = t('repo.branchesFailed')
  else if (!branches.data?.known || !branches.data.branches) status = t('repo.branchesUnknown')
  else if (!names.length) status = t('repo.branchesEmpty')
  else if (!matches.length) status = t('repo.noMatches')

  return (
    <div className="grid min-w-0 gap-(--ui-space-8)">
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
                disabled={disabled}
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
