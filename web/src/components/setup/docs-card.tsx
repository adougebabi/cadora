import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { CircleDashed, Inbox, Loader2, Package, PenLine, RotateCw } from 'lucide-react'
import { Action, Badge, Card, EmptyState, Inset, ListRow } from '@/components/patterns'
import { useDocsCheck, useDraftDoc, useRecheck } from '@/lib/queries'
import type { DocsCheck } from '@/lib/types'
import { cn } from '@/lib/utils'

/** A file name or path inside running text. */
const Code = ({ children }: { children?: ReactNode }) => (
  <code className="rounded-sm bg-muted px-1 py-px font-mono text-xs select-text">{children}</code>
)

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
          <Failed detail={t('onboard.docs.loadError', { message: docs.error.message })} pending={docs.isFetching} onRetry={() => docs.refetch()} />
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
    <Card as="div" width="wide" aria-busy="true">
      <ListRow
        label={t('onboard.docs.checking')}
        actions={<Badge tone="running" icon={<Loader2 className="animate-spin" />}>{t('onboard.docs.checkingPill')}</Badge>}
      />
      <div className="h-3 w-[92%] animate-pulse rounded-md bg-muted" />
      <div className="h-3 w-[68%] animate-pulse rounded-md bg-muted" />
    </Card>
  )
}

function Failed({ detail, onRetry, pending }: { detail: string; onRetry: () => void; pending?: boolean }) {
  const { t } = useTranslation()
  return (
    <Card as="div" width="wide">
      <ListRow leading={<Badge tone="danger">{t('onboard.docs.errorTitle')}</Badge>} />
      <pre className="overflow-x-auto rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-destructive select-text">{detail}</pre>
      <p className="max-w-[62ch] text-xs text-muted-foreground">{t('onboard.docs.errorHint')}</p>
      <div>
        <Action variant="secondary" busy={pending} onClick={onRetry}>
          <RotateCw />
          {t('onboard.recheck')}
        </Action>
      </div>
    </Card>
  )
}

function DocsBody({ projectId, docs }: { projectId: string; docs: DocsCheck }) {
  const { t } = useTranslation()
  const recheck = useRecheck(projectId)
  switch (docs.state) {
    case 'ok':
      return (
        <Card as="div" width="wide">
          <ListRow meta={<Badge tone="success">
            <span>
              {docs.claudeMd && docs.direction ? (
                <Trans i18nKey="onboard.docs.foundBoth" components={{ c: <Code /> }} />
              ) : (
                <Trans i18nKey="onboard.docs.foundOne" values={{ file: docs.claudeMd ? 'CLAUDE.md' : '.cadora/direction.md' }} components={{ c: <Code /> }} />
              )}
            </span>
          </Badge>} />
        </Card>
      )
    case 'empty':
      return (
        <EmptyState scope="section" reason="new" title={t('onboard.docs.empty')} icon={<CircleDashed />} />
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
      <Card as="div" width="wide">
        <ListRow label={t('onboard.docs.pendingTitle')} actions={<Badge tone="info" icon={<CircleDashed />}>{t('onboard.docs.pendingPill')}</Badge>} />
        <p className="max-w-[62ch] text-[13px] text-pretty">
          <Trans i18nKey="onboard.docs.pendingText" components={{ c: <Code /> }} />
        </p>
        <div>
          <Action render={<Link to="/inbox" />} nativeButton={false} role="link" variant="secondary">
            <Inbox />
            {t('onboard.docs.goInbox')}
          </Action>
        </div>
      </Card>
    )
  }
  if (proposal?.state === 'approved' || proposal?.state === 'applied') {
    return (
      <Card as="div" width="wide">
        <ListRow label={t('onboard.docs.approvedTitle')} actions={<Badge tone="neutral" icon={<CircleDashed />}>{t('onboard.docs.approvedPill')}</Badge>} />
        <p className="max-w-[62ch] text-[13px] text-pretty text-muted-foreground">
          <Trans i18nKey="onboard.docs.approvedText" values={{ branch: docs.target }} components={{ c: <Code /> }} />
        </p>
      </Card>
    )
  }

  const drafting = draft.isPending
  const failed = draft.isError
  const label = failed ? t('onboard.docs.retry') : proposal?.state === 'rejected' ? t('onboard.docs.draftAgain') : t('onboard.docs.draft')
  const npm = docs.node && docs.packageManager === 'npm'
  return (
    <Card as="div" width="wide">
      <ListRow label={t('onboard.docs.missingTitle')} actions={<Badge tone="warning">{t('onboard.docs.missingPill')}</Badge>} />
      <p className="max-w-[62ch] text-[13px] text-pretty">
        <Trans i18nKey="onboard.docs.missingText" components={{ c: <Code /> }} />
      </p>
      {npm && (
        <Inset className="flex items-start gap-2">
          <Package className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="text-pretty">
            {docs.lockfile ? <Trans i18nKey="onboard.docs.npmTip" values={{ lockfile: docs.lockfile }} components={{ c: <Code /> }} /> : t('onboard.docs.npmTipNoLock')}
          </span>
        </Inset>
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
      <div>
        <Action
          variant={failed ? 'primary' : 'secondary'}
          busy={drafting}
          onClick={() => draft.mutate(undefined, { onSuccess: () => toast.success(t('onboard.docs.drafted')) })}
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
        </Action>
      </div>
      <p className="max-w-[62ch] text-xs text-pretty text-muted-foreground">{t('onboard.docs.footnote')}</p>
    </Card>
  )
}
