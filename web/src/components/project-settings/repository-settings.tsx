import { useId, useRef, useState, type ComponentProps, type FormEvent, type RefObject } from 'react'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Box, Check, ChevronDown, GitBranch, Info, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Note } from '@/components/bot/delete-bot'
import { Action, ActionRow, Card, Control, Field } from '@/components/patterns'
import { Button } from '@/components/ui/button'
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
  const [missingBranch, setMissingBranch] = useState(false)
  const [saveError, setSaveError] = useState('')
  const inputId = useId()
  const tasks = useTasks(project.id)
  const branches = useBranches(project.id, true)
  const recheck = useRecheck(project.id)
  const branch = value.trim()
  const names = branches.data?.branches?.filter(Boolean) ?? []
  const query = keyword.trim().toLowerCase()
  const matches = query ? names.filter(name => name.toLowerCase().includes(query)) : names
  let status = ''
  if (branches.isPending) status = t('repo.branchesLoading')
  else if (branches.isError) status = t('repo.branchesFailed')
  else if (!branches.data?.known || !branches.data.branches) status = t('repo.branchesUnknown')
  else if (!names.length) status = t('repo.branchesEmpty')
  else if (!matches.length) status = t('repo.noMatches')
  const listOpen = showResults && !status

  const running = tasks.data?.filter(task =>
    task.state !== 'done' && task.state !== 'canceled' && (task.targetBranch || savedBranch) === savedBranch,
  ) ?? []

  function change(next: string) {
    setValue(next)
    setError('')
    setMissingBranch(false)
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
    setMissingBranch(false)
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
          setMissingBranch(code === 'BRANCH_NOT_FOUND')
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
      <Autocomplete.Root
        inline={listOpen}
        open={listOpen}
        onOpenChange={(next, details) => {
          if (details.reason !== 'input-clear') setShowResults(next)
        }}
        items={names}
        filteredItems={matches}
        value={value}
        readOnly={save.isPending}
        onValueChange={(next, details) => {
          if (details.reason === 'item-press') return
          change(next)
          setKeyword(next)
          setShowResults(true)
        }}
      >
        <div className="grid min-w-0 gap-(--ui-space-8)">
          <Field
            id={inputId}
            label={t('repo.target')}
            className="[&_[data-pattern-field-hint]]:text-muted-foreground"
            hint={t('repo.inputHint')}
            error={error ? (
              <span className="flex items-start gap-(--ui-space-4)">
                <AlertCircle className={iconClass} aria-hidden />
                <span className="min-w-0">{error}</span>
              </span>
            ) : undefined}
          >
            <BranchInput input={input} placeholder={t('repo.placeholder')} />
          </Field>

          {showResults && status && (
            <p role="status" className="text-(length:--ui-text-3) text-muted-foreground">{status}</p>
          )}
          {showResults && branches.isError && (
            <Action variant="ghost" className="justify-self-start" onClick={() => void branches.refetch()}>
              {t('state.retry')}
            </Action>
          )}
          {listOpen && (
            <Autocomplete.List
              aria-label={t('repo.repoBranches')}
              className="min-w-0 rounded-(--ui-radius-control) border bg-muted p-(--ui-space-4)"
            >
              {name => (
                <Autocomplete.Item
                  key={name}
                  value={name}
                  disabled={save.isPending}
                  onClick={() => {
                    if (save.isPending) return
                    change(name)
                    setKeyword('')
                    setShowResults(false)
                  }}
                  className="flex min-h-(--ui-control-h-touch) min-w-0 cursor-pointer items-center justify-between gap-(--ui-space-8) rounded-(--ui-radius-control) px-(--ui-space-8) text-(length:--ui-text-2) data-highlighted:bg-(--ui-surface-4)"
                >
                  <span className="min-w-0 truncate font-mono" title={name}>{name}</span>
                  {name === savedBranch && (
                    <span className="flex shrink-0 items-center gap-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground">
                      <Check className={iconClass} aria-hidden />{t('repo.current')}
                    </span>
                  )}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          )}
        </div>
      </Autocomplete.Root>

      {(missingBranch || (showResults && !branches.isPending && !branches.isError && !names.length)) && (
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

function BranchInput({ input, ...props }: Pick<ComponentProps<'input'>, 'id' | 'aria-invalid' | 'aria-describedby' | 'placeholder'> & {
  input: RefObject<HTMLInputElement | null>
}) {
  return (
    <div className="relative min-w-0">
      <Search className={iconClass + ' pointer-events-none absolute start-(--ui-space-12) top-1/2 -translate-y-1/2 text-muted-foreground'} aria-hidden />
      <Autocomplete.Input
        {...props}
        ref={input}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="ps-(--ui-control-h-compact)"
        render={<Control kind="input" />}
      />
    </div>
  )
}
