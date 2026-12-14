import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, ChevronUp, Check, CornerDownRight, GitBranch, Hourglass, Image as ImageIcon, Loader2, MousePointerClick, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CardLabels } from '@/components/task/labels'
import { Pill } from '@/components/common'
import { api } from '@/lib/backend'
import { useTaskAction } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardInset, ChatCardMeta, ChatCardText, cardRowClass } from '@/components/chat/card'
import { FeedbackSheet, MiddleTruncate, ScreenshotLightbox, shortSha } from '@/components/design/card'
import type { PrototypeScreenshot } from '@/lib/types'

export interface DesignChatCardProps {
  labels?: string[]
  taskId: string
  version: number
  state: 'draft' | 'approved' | 'rejected' | 'skipped'
  note: string
  branch?: string
  commitSha?: string
  commitUrl?: string
  screenshots?: PrototypeScreenshot[]
  fallbackScreenshot?: string
  /** Leading task badge. */
  headerStart?: ReactNode
  /** Approved design announced in the project group. */
  delivery?: boolean
  review?: string
  recipient?: ReactNode
  onReview?: () => void
  /** Opens the clickable preview; falls back to the first screenshot. */
  onOpenPreview?: () => void
  /** Set when a newer version of the same design is in the chat: the card folds to one line. */
  supersededBy?: number
}

const tileClass =
  'flex min-w-0 rounded-lg bg-muted p-1.5 text-start outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent'

/** One phone shot and one desktop shot (or the first two when a viewport is missing). */
function pickPreview(shots: PrototypeScreenshot[]): number[] {
  const phone = shots.findIndex((s) => s.viewport <= 600)
  const desk = shots.findIndex((s) => s.viewport > 600)
  const picks = [phone, desk].filter((i) => i >= 0)
  for (let i = 0; picks.length < 2 && i < shots.length; i++) if (!picks.includes(i)) picks.push(i)
  return picks.sort((a, b) => (shots[a].viewport > 600 ? 1 : 0) - (shots[b].viewport > 600 ? 1 : 0))
}

export function DesignProgress({ at, children }: { at: number; children: ReactNode }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted px-4 py-3 text-sm">
      <span className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]">
        <span aria-hidden className="me-2 inline-block size-2 rounded-full bg-primary" />
        正在设计 <span aria-hidden className="mx-1 inline-block size-2 rounded-full bg-primary" /> {children}
      </span>
      <span className="ms-auto inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
        <Hourglass className="size-3.5" aria-hidden />已运行 {seconds >= 60 && Math.floor(seconds / 60) + '分'}{seconds % 60}秒
      </span>
    </div>
  )
}

export function DesignChatCard({
  taskId,
  labels,
  version,
  state,
  note,
  branch,
  commitSha,
  commitUrl,
  screenshots,
  fallbackScreenshot,
  headerStart,
  delivery = false,
  review,
  recipient,
  onReview,
  onOpenPreview,
  supersededBy,
}: DesignChatCardProps) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const allId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [showReview, setShowReview] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [unfolded, setUnfolded] = useState(false)

  const shots: PrototypeScreenshot[] =
    screenshots && screenshots.some((s) => s.artifactId)
      ? screenshots.filter((s) => s.artifactId)
      : fallbackScreenshot
        ? [{ name: '预览', viewport: 375, artifactId: fallbackScreenshot }]
        : []
  const picks = pickPreview(shots)
  const preview = onOpenPreview ?? (shots.length ? () => setPreviewIdx(0) : undefined)
  const commitShort = shortSha(commitSha)
  const showActions = state === 'draft' && !supersededBy
  const pillTone = state === 'approved' ? 'success' : state === 'draft' ? 'warning' : 'neutral'
  const pillLabel =
    state === 'approved'
      ? t('chat.approved')
      : state === 'rejected'
        ? t('chat.rejected')
        : state === 'skipped'
          ? t('task.design.skipped')
          : '待确认'
  const versionLabel = t('chat.version', { v: version })

  const collapseAll = () => {
    setShowAll(false)
    requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }))
  }

  if (supersededBy && !unfolded) {
    return (
      <ChatCard>
        <div className="flex min-h-11 min-w-0 items-center gap-2 ps-4 pe-1.5 text-xs text-muted-foreground">
          {headerStart}
          <span className="shrink-0 tabular-nums">{versionLabel}</span>
          <button
            type="button"
            aria-expanded={false}
            aria-label={`${t('design.expandOld', { v: version })}：${note}`}
            onClick={() => setUnfolded(true)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-start outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted"
          >
            <span className="min-w-0 flex-1 truncate text-[13px]">{note || pillLabel}</span>
            <span className="hidden shrink-0 tabular-nums @sm:inline">{t('design.superseded', { v: supersededBy })}</span>
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          </button>
        </div>
      </ChatCard>
    )
  }

  return (
    <ChatCard busy={act.isPending}>
      <ChatCardText className="gap-1.5 lg:gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-72">
            <ChatCardMeta>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground [&_button]:font-sans [&_button]:text-sm [&_button]:text-foreground">
                <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                {headerStart}
                {(delivery || state === 'draft') && t('design.delivered')}
              </span>
              <Pill tone={pillTone} icon={state === 'approved' ? Check : state === 'rejected' ? XCircle : state === 'skipped' ? ImageIcon : undefined}>
                {pillLabel}
              </Pill>
              <span className="tabular-nums">{versionLabel}</span>
              {supersededBy && <span className="tabular-nums">{t('design.superseded', { v: supersededBy })}</span>}
              <CardLabels labels={labels} variant="chat" />
            </ChatCardMeta>
          </div>
          <div className="ms-auto flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground">
            <GitBranch className="size-3.5 shrink-0" aria-hidden />
            <MiddleTruncate value={branch || '分支未知'} /> ·
            {commitUrl && commitShort ? (
              <a href={commitUrl} target="_blank" rel="noopener noreferrer" title={commitSha} className="shrink-0 hover:text-primary hover:underline">{commitShort}</a>
            ) : (
              <button type="button" className="shrink-0 enabled:hover:underline" title={commitSha} disabled={!onReview} onClick={onReview}>{commitShort || '提交未知'}</button>
            )}
          </div>
          {supersededBy && (
            <Button type="button" variant="ghost" size="touch" aria-expanded onClick={() => setUnfolded(false)}>
              {t('chat.cardCollapse')}
              <ChevronUp data-icon="inline-end" aria-hidden />
            </Button>
          )}
        </div>
        {note && (
          <p title={note} className="line-clamp-2 min-w-0 text-[15px] leading-snug text-foreground [overflow-wrap:anywhere]">
            {note}
          </p>
        )}
      </ChatCardText>

      {(preview || shots.length > 0) && (
        <ChatCardInset className="px-4 pb-3 lg:gap-2">
          {preview && (
            <button type="button" onClick={preview} className={cn(cardRowClass, 'border border-primary/10 bg-primary/5 hover:bg-primary/10 gap-3 text-[15px] font-medium text-foreground')}>
              <MousePointerClick className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">{t('design.openPreview')}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
            </button>
          )}

          {shots.length > 0 && !showAll && (
            <div className="flex min-w-0 items-stretch gap-1.5">
              {picks.map((idx) => {
                const s = shots[idx]
                const wide = s.viewport > 600
                const label = `${wide ? t('design.desktopShot') : t('design.phoneShot')} · ${s.name} · ${s.viewport}px`
                return (
                  <button
                    key={`${s.artifactId}-${idx}`}
                    type="button"
                    onClick={() => setPreviewIdx(idx)}
                    aria-label={t('design.viewScreenshot', { label })}
                    title={label}
                    className={cn(tileClass, wide ? 'flex-[0_1_11rem]' : 'flex-none')}
                  >
                    {/* 10px tile − 6px padding = 4px (U-05) */}
                    <span className={cn('block h-[5.5rem] overflow-hidden rounded-[4px] bg-background', wide ? 'w-full' : 'w-[3.125rem]')}>
                      <img src={api.artifactUrl(s.artifactId!)} alt={label} loading="lazy" className="h-full w-full object-cover object-top" />
                    </span>
                  </button>
                )
              })}
              {shots.length > picks.length && (
                <button
                  ref={toggleRef}
                  type="button"
                  aria-expanded={false}
                  aria-controls={allId}
                  onClick={() => setShowAll(true)}
                  className="flex min-h-11 min-w-0 flex-none flex-col items-center justify-center gap-1 rounded-lg bg-muted px-2 @sm:px-5 text-center text-[13px] font-medium text-foreground tabular-nums outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
                >
                  <span className="text-lg font-semibold">+{shots.length - picks.length}</span>
                  <span className="inline-flex items-center gap-1">{t('design.viewAll', { n: shots.length })}<ChevronDown className="size-3.5" aria-hidden /></span>
                </button>
              )}
            </div>
          )}

          {showAll && (
            <div id={allId} className="flex min-w-0 flex-col gap-1.5">
              <button ref={toggleRef} type="button" aria-expanded aria-controls={allId} onClick={collapseAll} className={cn(cardRowClass, 'justify-between font-medium text-foreground')}>
                <span className="tabular-nums">{t('design.viewAll', { n: shots.length })}</span>
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  {t('design.collapseShots')}
                  <ChevronUp className="size-3.5" aria-hidden />
                </span>
              </button>
              <div className="grid grid-cols-2 items-start gap-1.5 @md:grid-cols-4">
                {shots.map((s, idx) => {
                  const label = `${s.name} · ${s.viewport}px`
                  return (
                    <button
                      key={`${s.artifactId}-${idx}`}
                      type="button"
                      onClick={() => setPreviewIdx(idx)}
                      aria-label={t('design.viewScreenshot', { label })}
                      className={cn(tileClass, 'flex-col gap-1.5')}
                    >
                      <span className={cn('block w-full overflow-hidden rounded-[4px] bg-background', s.viewport > 600 ? 'aspect-video' : 'aspect-[9/16] max-h-56')}>
                        <img src={api.artifactUrl(s.artifactId!)} alt={label} loading="lazy" className="h-full w-full object-cover object-top" />
                      </span>
                      <span className="block w-full min-w-0 truncate px-0.5 text-xs text-muted-foreground tabular-nums">{label}</span>
                    </button>
                  )
                })}
              </div>
              <button type="button" onClick={collapseAll} className={cn(cardRowClass, 'justify-center gap-1 font-medium')}>
                {t('design.collapseShots')}
                <ChevronUp className="size-3.5" aria-hidden />
              </button>
            </div>
          )}
        </ChatCardInset>
      )}

      {(showActions || delivery) && (
        <footer className="flex flex-wrap items-center justify-end gap-x-3 border-t bg-card px-4 py-2 text-xs text-muted-foreground">
          {showActions && (
            <div className="flex w-full gap-2 *:flex-1 *:px-2 @sm:*:px-4 @sm:ms-auto @sm:w-auto @sm:*:flex-none">
              <Button type="button" variant="outline" size="touch" disabled={act.isPending} onClick={() => setFeedbackOpen(true)}>
                {t('proto.changes')}
              </Button>
              <Button
                type="button"
                size="touch"
                disabled={act.isPending}
                aria-busy={act.isPending || undefined}
                onClick={() =>
                  act.mutate(
                    { taskId, action: 'approve' },
                    {
                      onSuccess: () => toast.success(t('toast.approvedDesign', { task: taskId })),
                      onError: (err) => toast.error(err.message),
                    },
                  )
                }
              >
                {act.isPending && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden />}
                {t('design.approve')}
              </Button>
            </div>
          )}
          {delivery && (
            <>
              <div className="me-auto min-w-0 [overflow-wrap:anywhere]">
                <span className="inline-flex items-center gap-1 align-middle text-success"><CornerDownRight className="size-4" aria-hidden />已通过</span>
                {recipient && branch && <> · 任务已移交给 {recipient} 基于 {branch} 开始开发</>}
              </div>
              <Button variant="ghost" size="touch" aria-expanded={review ? showReview : undefined} onClick={review ? () => setShowReview(!showReview) : onReview}>查看评审记录</Button>
              {review && showReview && <p className="w-full border-t py-3 text-sm text-foreground [overflow-wrap:anywhere]">{versionLabel} · {review}</p>}
            </>
          )}
        </footer>
      )}

      <FeedbackSheet version={version} open={feedbackOpen} onOpenChange={setFeedbackOpen} taskId={taskId} hint={t('design.feedbackHint')} />
      <ScreenshotLightbox shots={shots} index={previewIdx} onChangeIndex={setPreviewIdx} active={previewIdx !== null ? shots[previewIdx] : undefined} />
    </ChatCard>
  )
}
