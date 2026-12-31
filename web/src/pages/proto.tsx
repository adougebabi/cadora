import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useRouter, useSearch } from '@tanstack/react-router'
import { toast } from 'sonner'
import { ExternalLink } from 'lucide-react'
import { Action } from '@/components/patterns'
import { Skeleton } from '@/components/ui/skeleton'
import { BubbleImages } from '@/components/chat/images'
import { Markdown } from '@/components/chat/markdown'
import { Chip } from '@/components/ui/chip'
import { PageContainer } from '@/components/layout/page-container'
import { PageTopBar } from '@/components/layout/page-top-bar'
import { useIsFrameDesktop } from '@/lib/use-desktop'
import { EmptyState, Pill, QueryView } from '@/components/common'
import { CodeDesignCard, FeedbackSheet, isCodeDesign } from '@/components/design/card'
import { PreviewFrames } from '@/components/design/preview-frame'
import { usePrototype, usePrototypeInfo, useTask, useTaskAction } from '@/lib/queries'
import { previewPages, previewSrc } from '@/lib/preview'
import { cn } from '@/lib/utils'

export default function ProtoPage() {
  const { t } = useTranslation()
  const desktop = useIsFrameDesktop()
  const { protoId } = useParams({ from: '/proto/$protoId' })
  const { task: taskId } = useSearch({ from: '/proto/$protoId' })
  const proto = usePrototype(protoId)
  const info = usePrototypeInfo(protoId)
  const task = useTask(taskId ?? info.data?.taskId ?? '')
  const act = useTaskAction()
  const router = useRouter()
  const [width, setWidth] = useState<'375' | 'full' | 'pair'>('375')
  // A code-mode design is the real app: on a wide screen show it full width first (its desktop layout).
  const [codeWidth, setCodeWidth] = useState<'375' | 'full' | 'pair'>('full')
  const [page, setPage] = useState<string>()
  const [open, setOpen] = useState(false)
  const tid = taskId ?? info.data?.taskId
  const waiting = task.data?.state === 'awaiting_approval' && task.data.prototypeId === protoId
  const p = info.data
  const codeMode = isCodeDesign(p)

  if (codeMode && p) {
    // Open the preview on the pages the design was screenshotted on, not the app's home page.
    const pages = previewPages(p.screenshots)
    const current = page ?? pages[0]?.path
    const src = p.siteUrl ? previewSrc(p.siteUrl, current) : undefined
    return (
      <div className="min-h-svh pb-10">
        <PageTopBar
          desktop={desktop}
          testId="proto-bar"
          title={t('design.sectionTitle')}
          subtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
          mobileSubtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
          back="previous"
          action={p.siteUrl ? (
            <Chip label={t('proto.width')} value={codeWidth} onChange={setCodeWidth} items={[{ value: '375', label: '375px' }, { value: 'full', label: t('proto.fullWidth') }, { value: 'pair', label: t('proto.pair') }]} />
          ) : undefined}
          mobileAction={null}
        />
        {src && (
          <>
            <div className="flex items-center gap-2 border-b bg-background px-3 py-2">
              {pages.length > 1 ? (
                <div role="tablist" aria-label={t('design.previewPage')} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
                  {pages.map((pg) => (
                    <button
                      key={pg.path}
                      type="button"
                      role="tab"
                      aria-selected={pg.path === current}
                      onClick={() => setPage(pg.path)}
                      className={cn(
                        'min-h-9 shrink-0 rounded-full border px-3 text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                        pg.path === current ? 'border-primary-border bg-primary text-primary-foreground' : 'bg-card text-foreground hover:bg-accent',
                      )}
                    >
                      {pg.name}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{current ?? '/'}</span>
              )}
              <Action variant="ghost" size="compact" nativeButton={false}
                render={<a href={src} target="_blank" rel="noopener noreferrer" />}>
                {t('design.openInNewWindow')}
                <ExternalLink className="size-3.5" aria-hidden />
              </Action>
            </div>
            <div className={cn(codeWidth === 'pair' ? 'p-3' : 'h-[75dvh]', 'bg-muted/50 lg:p-6')}>
              {/* The design runs on mock data in a sandbox without same-origin: it cannot reach the app's cookies or storage. */}
              {codeWidth === 'pair' ? <PreviewFrames key={src} src={src} widths={[1280, 375]} className="h-[calc(75dvh-3rem)]" /> : (
                <iframe
                  key={src}
                  title={t('design.openPreview')}
                  src={src}
                  sandbox="allow-scripts"
                  className={codeWidth === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
                />
              )}
            </div>
          </>
        )}
        <PageContainer variant="form">
          {p.siteUrl && <p className="pb-3 text-[13px] text-muted-foreground">{t('design.clickHint')}</p>}
          <CodeDesignCard
            taskId={tid ?? p.taskId}
            version={p.version}
            state={p.state}
            note={p.note}
            notes={p.notes}
            feedback={p.feedback} feedbackImages={p.feedbackImages}
            branch={p.branch}
            commitSha={p.commitSha}
            commitUrl={p.commitUrl}
            screenshots={p.screenshots}
            canAct={Boolean(tid && waiting)}
            variant="task"
            onActionDone={() => router.history.back()}
          />
        </PageContainer>
      </div>
    )
  }

  return (
    <div className="flex h-dvh flex-col">
      <PageTopBar
        desktop={desktop}
        testId="proto-bar"
        title={t('proto.title', { id: protoId })}
        subtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
        mobileSubtitle={task.data ? `${task.data.id} · ${task.data.title}` : undefined}
        back="previous"
        action={
          <div className="flex items-center gap-2">
            {p && <Pill tone={p.state === 'approved' ? 'success' : p.state === 'draft' ? 'warning' : 'neutral'}>{p.state === 'approved' ? t('proto.approvedState') : p.state === 'rejected' ? t('proto.rejectedState') : p.state === 'skipped' ? t('task.design.skipped') : t('proto.version', { v: p.version })}</Pill>}
            <Chip label={t('proto.width')} value={width} onChange={setWidth} items={[{ value: '375', label: '375px' }, { value: 'full', label: t('proto.fullWidth') }, { value: 'pair', label: t('proto.pair') }]} />
          </div>
        }
        mobileAction={null}
      />
      {p && (p.notes || p.note || p.feedback) && (
        <details className="border-b bg-background px-4 py-2 text-[13px]">
          <summary className="min-h-9 cursor-pointer py-2 text-muted-foreground">{t('proto.note')}</summary>
          {(p.notes || p.note) && <div className="pb-2"><Markdown text={p.notes || p.note || ''} /></div>}
          {p.feedback && <p className="pb-2 text-muted-foreground">{t('proto.earlier', { text: p.feedback })}</p>}
          {!!p.feedbackImages?.length && <BubbleImages images={p.feedbackImages} tone="card" />}
        </details>
      )}
      <div className={cn('min-h-0 flex-1 bg-muted/50 lg:p-6', width === 'pair' && 'overflow-y-auto')}>
        <QueryView query={proto} isEmpty={(x) => !x.url && !x.html} loading={<Skeleton className="m-auto w-full max-w-(--ui-card-w-compact)" />} empty={<EmptyState title={t('proto.missing')} />}>
          {(x) => (
            // Prototypes are untrusted pages: sandboxed without same-origin, so they cannot reach the app's cookies or storage.
            width === 'pair' ? <PreviewFrames src={x.url} html={x.html} widths={[1280, 375]} className="h-[75dvh]" /> : <iframe
              title={t('proto.title', { id: protoId })}
              src={x.url}
              srcDoc={x.url ? undefined : x.html}
              sandbox="allow-scripts"
              className={width === '375' ? 'mx-auto h-full w-full bg-background lg:w-[375px] lg:rounded-2xl lg:border lg:shadow-lg' : 'h-full w-full bg-background lg:rounded-xl lg:border'}
            />
          )}
        </QueryView>
      </div>
      {tid && waiting && (
        <div className="pb-safe flex flex-wrap gap-2 border-t bg-background p-3">
          <Action variant="secondary" onClick={() => setOpen(true)}>
            {t('proto.changes')}
          </Action>
          <Action
            variant="primary"
            busy={act.isPending}
            onClick={() =>
              act.mutate(
                { taskId: tid, action: 'approve' },
                {
                  onSuccess: () => {
                    toast.success(t('toast.approved', { task: tid }))
                    router.history.back()
                  },
                },
              )
            }
          >
            {t('proto.approve')}
          </Action>
        </div>
      )}
      {tid && <FeedbackSheet version={p?.version ?? 0} open={open} onOpenChange={setOpen} taskId={tid} onSuccess={() => router.history.back()} />}
    </div>
  )
}
