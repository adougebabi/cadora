import { useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Box, ChevronDown, GitBranch, Info } from 'lucide-react'
import { toast } from 'sonner'
import { Note } from '@/components/bot/delete-bot'
import { Action, ActionRow, Card, Field } from '@/components/patterns'
import { Button } from '@/components/ui/button'
import { ComboboxSearch } from '@/components/ui/combobox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useBranches, useRecheck, useSetTargetBranch, useTasks } from '@/lib/queries'
import type { Project } from '@/lib/types'

function invalidBranchName(branch: string) {
  return /[\s~^:?*[\\]/.test(branch) || branch.includes('..') || branch.includes('@{') ||
    branch.includes('//') || branch.startsWith('/') || branch.endsWith('/') ||
    branch.startsWith('-') || branch.endsWith('.') || branch.endsWith('.lock')
}

const iconClass = 'size-(--ui-space-16) shrink-0'

export function RepositorySettings({ project }: { project: Project }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const savedBranch = project.targetBranch ?? ''
  const save = useSetTargetBranch(project.id)

  return (
    <Card width="full">
      <div className="flex min-w-0 items-start gap-(--ui-space-8) text-(length:--ui-text-2)">
        <Box className={iconClass + ' text-muted-foreground'} aria-hidden />
        <div className="grid min-w-0 gap-(--ui-space-4)">
          <h2 className="font-medium">{t('repo.title')}</h2>
          <p className="wrap-anywhere text-muted-foreground">{project.repo || '尚未填写'}</p>
        </div>
      </div>
      <Popover open={open} onOpenChange={next => { if (!save.isPending) setOpen(next) }}>
        <div ref={anchor} className="flex min-w-0 items-center justify-between gap-(--ui-space-12)">
          <div className="flex min-w-0 items-start gap-(--ui-space-8) text-(length:--ui-text-2)">
            <GitBranch className={iconClass + ' text-muted-foreground'} aria-hidden />
            <div className="grid min-w-0 gap-(--ui-space-4)">
              <h2 className="font-medium">{t('repo.target')}</h2>
              <p className="truncate text-muted-foreground" title={savedBranch || undefined}>
                {savedBranch || t('repo.unset')}
              </p>
            </div>
          </div>
          <PopoverTrigger
            render={<Button variant="link" size="md" />}
            className="min-h-(--ui-control-h-touch) min-w-(--ui-control-h-touch) gap-(--ui-space-4) rounded-(--ui-radius-control) px-(--ui-space-4) text-(length:--ui-text-2) focus-visible:outline-solid focus-visible:outline-(length:--ui-focus-width) focus-visible:outline-ring"
          >
            {open ? t('repo.collapse') : t('repo.choose')}
            <ChevronDown className={iconClass + (open ? ' rotate-180' : '')} aria-hidden />
          </PopoverTrigger>
        </div>
        <PopoverContent
          anchor={anchor}
          align="end"
          aria-label={t('repo.target')}
          initialFocus={openType => openType === 'touch' ? true : input.current}
          className="w-(--anchor-width) max-w-[min(var(--available-width),var(--ui-card-w-standard))] rounded-(--ui-radius-control) border-(--ui-border-control) p-(--ui-space-12)"
        >
          <BranchForm
            project={project}
            save={save}
            savedBranch={savedBranch}
            input={input}
            closeEditor={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>
    </Card>
  )
}

function BranchForm({ project, save, savedBranch, input, closeEditor }: {
  project: Project
  save: ReturnType<typeof useSetTargetBranch>
  savedBranch: string
  input: RefObject<HTMLInputElement | null>
  closeEditor: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(savedBranch)
  const [keyword, setKeyword] = useState('')
  const [showResults, setShowResults] = useState(true)
  const [error, setError] = useState('')
  const [missingBranchAt, setMissingBranchAt] = useState<number | null>(null)
  const [saveError, setSaveError] = useState('')
  const inputId = useId()
  const tasks = useTasks(project.id)
  const branches = useBranches(project.id, true)
  const recheck = useRecheck(project.id)
  const branch = value.trim()
  const names = branches.data?.known ? branches.data.branches?.filter(Boolean) ?? [] : []
  // Only a fresh branch list can supersede a failed save.
  const branchFound = missingBranchAt !== null && branches.dataUpdatedAt > missingBranchAt && names.includes(branch)
  const fieldError = branchFound ? '' : error
  let status = t('repo.noMatches')
  if (branches.isPending) status = t('repo.branchesLoading')
  else if (branches.isError) status = t('repo.branchesFailed')
  else if (!branches.data?.known) status = t('repo.branchesUnknown')
  else if (!names.length) status = t('repo.branchesEmpty')

  const running = tasks.data?.filter(task =>
    task.state !== 'done' && task.state !== 'canceled' && (task.targetBranch || savedBranch) === savedBranch,
  ) ?? []

  function change(next: string) {
    setValue(next)
    setError('')
    setMissingBranchAt(null)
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
    setMissingBranchAt(null)
    setSaveError('')
    save.mutate(branch, {
      onSuccess: saved => complete(saved.targetBranch ?? ''),
      onError: failure => {
        const code = (failure as { code?: string }).code
        if (code === 'UNCHANGED') {
          complete(branch)
        } else if (code === 'BRANCH_NOT_FOUND' || code === 'INVALID') {
          setError(code === 'BRANCH_NOT_FOUND' ? t('repo.errNotFound', { branch }) : failure.message)
          if (code === 'BRANCH_NOT_FOUND') setMissingBranchAt(Date.now())
          setKeyword(branch)
          setShowResults(true)
          input.current?.focus()
        } else {
          setSaveError(code && code !== 'HTTP' ? failure.message : t('repo.saveFailed'))
        }
      },
    })
  }

  return (
    <form className="relative grid min-w-0 gap-(--ui-space-12)" noValidate onSubmit={submit}>
      <ComboboxSearch
        editable
        options={names.map(name => ({ label: name, value: name }))}
        selectedValue={savedBranch}
        selectedText={t('repo.current')}
        query={value}
        filterText={keyword}
        open={showResults}
        readOnly={save.isPending}
        status={status}
        placeholder={t('repo.placeholder')}
        listLabel={t('repo.repoBranches')}
        inputRef={input}
        onQueryChange={next => {
          change(next)
          setKeyword(next)
          setShowResults(true)
        }}
        onSelect={name => {
          change(name)
          setKeyword('')
          setShowResults(false)
        }}
        renderField={control => (
          <Field
            id={inputId}
            label={t('repo.target')}
            className="[&_[data-pattern-field-hint]]:text-muted-foreground"
            hint={t('repo.inputHint')}
            error={fieldError ? (
              <span className="flex items-start gap-(--ui-space-4)">
                <AlertCircle className={iconClass} aria-hidden />
                <span className="min-w-0 wrap-anywhere">{fieldError}</span>
              </span>
            ) : undefined}
          >
            {control}
          </Field>
        )}
      />

      {showResults && branches.isError && (
        <Action variant="ghost" className="justify-self-start" onClick={() => void branches.refetch()}>
          {t('state.retry')}
        </Action>
      )}

      {((missingBranchAt !== null && !branchFound) || (showResults && !branches.isPending && !branches.isError && !names.length)) && (
        <Action
          variant="ghost"
          className="justify-self-start"
          busy={recheck.isPending}
          disabled={save.isPending}
          onClick={() => recheck.mutate(undefined, {
            onSuccess: () => toast(t('repo.recheckStarted')),
            onError: failure => toast.error(failure.message),
          })}
        >
          {t('repo.recheck')}
        </Action>
      )}

      <div className="flex min-w-0 items-start gap-(--ui-space-8) rounded-(--ui-radius-control) bg-muted p-(--ui-space-12) text-(length:--ui-text-3)">
        <Info className={iconClass + ' text-muted-foreground'} aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          {branch && branch !== savedBranch && !fieldError && !invalidBranchName(branch) ? (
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
