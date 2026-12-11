import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { CheckCircle2, CircleDashed, Inbox, Loader2, Package, PenLine, RotateCw, TriangleAlert, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Pill } from '@/components/common'
import { useDocsCheck, useDraftDoc, useRecheck } from '@/lib/queries'
import type { DocsCheck } from '@/lib/types'
import { cn } from '@/lib/utils'

/** A file name or path inside running text. */
const Code = ({ children }: { children?: ReactNode }) => (
  <code className="rounded-sm bg-muted px-1 py-px font-mono text-xs whitespace-nowrap select-text">{children}</code>
)

const card = 'rounded-xl border bg-card'

/**
 * The access check's item for the project's own description: CLAUDE.md or .cadora/direction.md. When both are
 * missing it offers to have PM draft one, which lands in the inbox and is written only once approved.
 */
export function DocsSection({ projectId, target }: { projectId: string; target: string }) {
  const { t } = useTranslation()
  const docs = useDocsCheck(projectId)
  if (docs.data?.state === 'none') return null
  return (
    <section className="space-y-2" aria-labelledby="docs-title">
      <h2 id="docs-title" className="flex items-center justify-between px-1 text-[13px] font-medium text-muted-foreground">
        <span>{t('onboard.docs.title')}</span>
        <span className="text-xs font-normal">{t('onboard.docs.byBranch', { branch: docs.data?.target ?? target })}</span>
      </h2>
      <div aria-live="polite">
        {docs.isPending || docs.data?.state === 'pending' ? (
          <Checking />
        ) : docs.isError ? (
          <Failed detail={t('onboard.docs.loadError', { message: docs.error.message })} onRetry={() => docs.refetch()} />
        ) : (
          <DocsBody projectId={projectId} docs={docs.data!} />
        )}
      </div>
    </section>
  )
}

function Checking() {
  const { t } = useTranslation()
  return (
    <div className={cn(card, 'space-y-3 p-3')} aria-busy="true">
      <div className="flex items-center gap-2">
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        <span className="min-w-0 flex-1 text-[13px]">{t('onboard.docs.checking')}</span>
        <Pill tone="neutral">{t('onboard.docs.checkingPill')}</Pill>
      </div>
      <div className="h-3 w-[92%] animate-pulse rounded-md bg-muted" />
      <div className="h-3 w-[68%] animate-pulse rounded-md bg-muted" />
    </div>
  )
}

function Failed({ detail, onRetry, pending }: { detail: string; onRetry: () => void; pending?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={cn(card, 'space-y-3 p-3')}>
      <div className="flex items-center gap-2">
        <XCircle className="size-5 shrink-0 text-destructive" />
        <span className="min-w-0 flex-1 text-[15px] font-medium">{t('onboard.docs.errorTitle')}</span>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-destructive select-text">{detail}</pre>
      <p className="max-w-[62ch] text-xs text-muted-foreground">{t('onboard.docs.errorHint')}</p>
      <Button variant="outline" size="touch" disabled={pending} onClick={onRetry}>
        <RotateCw />
        {t('onboard.recheck')}
      </Button>
    </div>
  )
}

function DocsBody({ projectId, docs }: { projectId: string; docs: DocsCheck }) {
  const { t } = useTranslation()
  const recheck = useRecheck(projectId)
  switch (docs.state) {
    case 'ok':
      return (
        <div className={cn(card, 'flex min-h-12 items-center gap-2 px-3 py-2 text-[13px]')}>
          <CheckCircle2 className="size-4 shrink-0 text-success" />
          <span className="min-w-0">
            {docs.claudeMd && docs.direction ? (
              <Trans i18nKey="onboard.docs.foundBoth" components={{ c: <Code /> }} />
            ) : (
              <Trans i18nKey="onboard.docs.foundOne" values={{ file: docs.claudeMd ? 'CLAUDE.md' : '.cadora/direction.md' }} components={{ c: <Code /> }} />
            )}
          </span>
        </div>
      )
    case 'empty':
      return (
        <div className={cn(card, 'flex min-h-12 items-center gap-2 border-dashed px-3 py-2 text-[13px]')}>
          <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 text-muted-foreground">{t('onboard.docs.empty')}</span>
        </div>
      )
    case 'error':
      return <Failed detail={docs.detail ?? ''} pending={recheck.isPending} onRetry={() => recheck.mutate()} />
    case 'missing':
      return <Missing projectId={projectId} docs={docs} />
    default:
      return null
  }
}

function Missing({ projectId, docs }: { projectId: string; docs: DocsCheck }) {
  const { t } = useTranslation()
  const draft = useDraftDoc(projectId)
  const proposal = docs.proposal

  if (proposal?.state === 'open') {
    return (
      <div className={cn(card, 'space-y-3 p-3')}>
        <div className="flex items-center gap-2">
          <CircleDashed className="size-5 shrink-0 text-info" />
          <span className="min-w-0 flex-1 text-[15px] font-medium">{t('onboard.docs.pendingTitle')}</span>
          <Pill tone="info">{t('onboard.docs.pendingPill')}</Pill>
        </div>
        <p className="max-w-[62ch] text-[13px] text-pretty">
          <Trans i18nKey="onboard.docs.pendingText" components={{ c: <Code /> }} />
        </p>
        <Link to="/inbox" className="inline-flex h-11 items-center gap-2 rounded-lg border px-4 text-[15px] hover:bg-accent">
          <Inbox className="size-4" />
          {t('onboard.docs.goInbox')}
        </Link>
      </div>
    )
  }
  if (proposal?.state === 'approved' || proposal?.state === 'applied') {
    return (
      <div className={cn(card, 'space-y-3 p-3')}>
        <div className="flex items-center gap-2">
          <CircleDashed className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-[15px] font-medium">{t('onboard.docs.approvedTitle')}</span>
          <Pill tone="neutral">{t('onboard.docs.approvedPill')}</Pill>
        </div>
        <p className="max-w-[62ch] text-[13px] text-pretty text-muted-foreground">
          <Trans i18nKey="onboard.docs.approvedText" values={{ branch: docs.target }} components={{ c: <Code /> }} />
        </p>
      </div>
    )
  }

  const drafting = draft.isPending
  const failed = draft.isError
  const label = failed ? t('onboard.docs.retry') : proposal?.state === 'rejected' ? t('onboard.docs.draftAgain') : t('onboard.docs.draft')
  const npm = docs.node && docs.packageManager === 'npm'
  return (
    <div className={cn(card, 'space-y-3 p-3')}>
      <div className="flex items-center gap-2">
        <TriangleAlert className="size-5 shrink-0 text-warning" />
        <span className="min-w-0 flex-1 text-[15px] font-medium">{t('onboard.docs.missingTitle')}</span>
        <Pill tone="warning">{t('onboard.docs.missingPill')}</Pill>
      </div>
      <p className="max-w-[62ch] text-[13px] text-pretty">
        <Trans i18nKey="onboard.docs.missingText" components={{ c: <Code /> }} />
      </p>
      {npm && (
        <div className="flex items-start gap-2 rounded-md bg-muted px-3 py-2.5 text-[13px]">
          <Package className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="text-pretty">
            {docs.lockfile ? <Trans i18nKey="onboard.docs.npmTip" values={{ lockfile: docs.lockfile }} components={{ c: <Code /> }} /> : t('onboard.docs.npmTipNoLock')}
          </span>
        </div>
      )}
      {proposal?.state === 'rejected' && !drafting && !failed && <p className="max-w-[62ch] text-xs text-muted-foreground">{t('onboard.docs.rejected')}</p>}
      {failed && !drafting && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs whitespace-pre-wrap text-destructive select-text">
          {draft.error.message}
        </p>
      )}
      {drafting && (
        <p className="max-w-[62ch] text-xs text-muted-foreground" aria-live="polite">
          {docs.reads.length ? t('onboard.docs.reading', { files: docs.reads.join('、') }) : t('onboard.docs.readingRepo')}
        </p>
      )}
      <Button
        variant={failed ? 'default' : 'outline'}
        size="touch"
        aria-disabled={drafting || undefined}
        aria-busy={drafting || undefined}
        className={cn(drafting && 'pointer-events-none opacity-55')}
        onClick={() => !drafting && draft.mutate(undefined, { onSuccess: () => toast.success(t('onboard.docs.drafted')) })}
      >
        {/* Both labels share one cell so the button keeps its width while drafting. */}
        <span className="inline-grid">
          <span className={cn('col-start-1 row-start-1 inline-flex items-center justify-center gap-2', drafting && 'invisible')} aria-hidden={drafting || undefined}>
            <PenLine className="size-4" />
            {label}
          </span>
          <span className={cn('col-start-1 row-start-1 inline-flex items-center justify-center gap-2', !drafting && 'invisible')} aria-hidden={!drafting || undefined}>
            <Loader2 className="size-4 animate-spin" />
            {t('onboard.docs.drafting')}
          </span>
        </span>
      </Button>
      <p className="max-w-[62ch] text-xs text-pretty text-muted-foreground">{t('onboard.docs.footnote')}</p>
    </div>
  )
}
