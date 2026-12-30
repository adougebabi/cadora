import { groupRecords, compactCards } from '@/components/chat/presentation'
import { Action } from '@/components/patterns'
import { EvidenceImage } from '@/components/common/evidence-image'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, ChevronDown, ChevronRight, ChevronUp, ClipboardList, CornerDownRight, GitBranch, Loader2, MousePointerClick, TriangleAlert } from 'lucide-react'
import { CardLabels } from '@/components/task/labels'
import { useTaskAction } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardEyebrow, ChatCardInset, ChatCardText, ChatCardTitle, cardRowClass, useGroupChatLayout } from '@/components/chat/card'
import { FeedbackSheet, MiddleTruncate, ScreenshotLightbox, shortSha } from '@/components/design/card'
import type { PrototypeScreenshot } from '@/lib/types'
import { RunningCard, RunTimer } from '@/components/chat/running-card'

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

/** 设计中 (16 对话卡片 · 设计中): the design in progress and 看进度 to its task. */
export function DesignProgress({ at, eyebrow, title, description, onProgress }: {
  at: number
  eyebrow: ReactNode
  title: ReactNode
  description?: ReactNode
  onProgress?: () => void
}) {
  const group = useGroupChatLayout()
  if (!group) return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted px-4 py-3 text-sm">
      <span className="min-w-0 flex-1 basis-72 [overflow-wrap:anywhere]">
        <span aria-hidden className="me-2 inline-block size-2 rounded-full bg-primary" />
        正在设计 {eyebrow} · {title}{description && <> · {description}</>}
      </span>
      <RunTimer start={at} className="ms-auto" />
    </div>
  )
  return (
    <RunningCard icon={ClipboardList} startedAt={at} eyebrow={eyebrow} title={title} description={description}
      action={onProgress && <Action variant="secondary" className="iris-running-action" onClick={onProgress}>看进度</Action>} />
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

  // Cadora Iris 原型与评审 (05): settled versions are short cards; only the draft keeps previews and actions.
  const short = (tone: 'success' | 'warning' | 'neutral', status: string, title: ReactNode, body: ReactNode, action?: ReactNode, extra?: ReactNode) => (
    <ChatCard data-design-card={state}>
      <div className="flex min-w-0 items-center gap-(--ui-space-8)">
        <ChatCardEyebrow icon={tone === 'success' ? Check : tone === 'warning' ? TriangleAlert : ClipboardList} tone={tone}>{headerStart} · {status}</ChatCardEyebrow>
        <CardLabels labels={labels} variant="chat" />
      </div>
      <ChatCardTitle>{title}</ChatCardTitle>
      {body && <ChatCardBody className="line-clamp-2">{body}</ChatCardBody>}
      {extra}
      {action && <div className="flex justify-end">{action}</div>}
    </ChatCard>
  )
  if (groupRecords && supersededBy && !unfolded)
    return <div className="chat-archive">{headerStart} · {versionLabel} · 已由第 {supersededBy} 版替代
      <Action variant="ghost" size="compact" onClick={() => setUnfolded(true)}>回看</Action></div>
  if (supersededBy && !unfolded) return short('neutral', versionLabel, '旧版原型仅供回看', `当前版本是第 ${supersededBy} 版。`,
    <Action variant="ghost" size="compact" aria-expanded={false} aria-label={`${t('design.expandOld', { v: version })}：${note}`} onClick={() => setUnfolded(true)}>
      展开<ChevronDown data-icon="inline-end" aria-hidden />
    </Action>)
  if (!supersededBy && state === 'rejected') return short('warning', '需修改', note?.split('\n')[0] || '原型需修改', '修改意见已发给设计 Bot，更新后再通知你。')
  if (!supersededBy && state === 'skipped') return short('success', '已转开发', '已跳过原型环节', note || '开发按现有样式继续。')
  if (!supersededBy && state === 'approved') {
    const reviewAction = (review || onReview) && (
      <Action variant="secondary" className="iris-running-action" aria-expanded={review ? showReview : undefined} onClick={review ? () => setShowReview(!showReview) : onReview}>看评审</Action>
    )
    return short('success', `${versionLabel} · 已通过`, delivery ? '原型已交给开发' : '原型已通过',
      recipient ? <>已移交给 {recipient}{branch ? `，基于 ${branch} 开始开发` : ''}。</> : note,
      reviewAction,
      review && showReview ? <p className="border-t pt-(--ui-space-8) text-(length:--ui-text-3) text-(--ui-ink-2) [overflow-wrap:anywhere]">{versionLabel} · {review}</p> : undefined)
  }

  return (
    <ChatCard busy={act.isPending} className={compactCards ? "lc-prototype" : undefined} data-chat-pending={showActions || undefined}>
      <ChatCardText>
        <div className="flex min-w-0 items-start gap-3">
          <ChatCardEyebrow icon={ClipboardList} tone={state === 'rejected' ? 'danger' : state === 'approved' ? 'success' : 'primary'}>
            {headerStart} · {versionLabel} · {pillLabel}{supersededBy ? ` · ${t('design.superseded', { v: supersededBy })}` : ''}
          </ChatCardEyebrow>
          <CardLabels labels={labels} variant="chat" />
          {supersededBy && (
            <Action variant="ghost" className="ms-auto" aria-expanded onClick={() => setUnfolded(false)}>
              {t('chat.cardCollapse')}
              <ChevronUp data-icon="inline-end" aria-hidden />
            </Action>
          )}
        </div>
        <ChatCardTitle>{delivery || state === 'draft' ? t('design.delivered') : pillLabel}</ChatCardTitle>
        {note && <ChatCardBody className="line-clamp-2">{note}</ChatCardBody>}
        <p className="flex min-w-0 items-center gap-1 text-(length:--ui-text-3) text-(--iris-muted)">
          <GitBranch className="size-(--ui-icon-sm) shrink-0" aria-hidden />
          <MiddleTruncate value={branch || '分支未知'} /> ·
          {commitUrl && commitShort ? (
            <a href={commitUrl} target="_blank" rel="noopener noreferrer" title={commitSha} className="shrink-0 hover:text-primary-ink hover:underline">{commitShort}</a>
          ) : (
            <button type="button" className="shrink-0 enabled:hover:underline" title={commitSha} disabled={!onReview} onClick={onReview}>{commitShort || '提交未知'}</button>
          )}
        </p>
      </ChatCardText>

      {(preview || shots.length > 0) && (
        <ChatCardInset>
          {preview && (
            <button type="button" onClick={preview} className={cn(cardRowClass, 'border border-primary-border/10 bg-primary/5 hover:bg-primary/10 gap-3 text-[15px] font-medium text-foreground')}>
              <MousePointerClick className="size-4 shrink-0 text-primary-ink" aria-hidden />
              <span className="min-w-0 flex-1">{t('design.openPreview')}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
            </button>
          )}

          {shots.length > 0 && !showAll && (
            <div className={compactCards ? "lc-shots" : "flex min-w-0 items-stretch gap-1.5"}>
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
                      <EvidenceImage artifactId={s.artifactId!} alt={label} className="h-full w-full object-cover object-top" />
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
                        <EvidenceImage artifactId={s.artifactId!} alt={label} className="h-full w-full object-cover object-top" />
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
        <footer className="flex flex-wrap items-center justify-end gap-2">
          {showActions && (
            <ChatCardActions
              others={[{
                disabled: act.isPending,
                onClick: () => setFeedbackOpen(true),
                children: t('proto.changes'),
              }]}
              primary={{
                busy: act.isPending,
                onClick: () => act.mutate(
                  { taskId, action: 'approve' },
                  {
                    onSuccess: () => toast.success(t('toast.approvedDesign', { task: taskId })),
                    onError: (err) => toast.error(err.message),
                  },
                ),
                children: <>
                  {act.isPending && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
                  {t('design.approve')}
                </>,
              }}
            />
          )}
          {delivery && (
            <>
              <div className="me-auto min-w-0 [overflow-wrap:anywhere]">
                <span className="inline-flex items-center gap-1 align-middle text-success-ink"><CornerDownRight className="size-4" aria-hidden />已通过</span>
                {recipient && branch && <> · 任务已移交给 {recipient} 基于 {branch} 开始开发</>}
              </div>
              <Action variant="ghost" aria-expanded={review ? showReview : undefined} onClick={review ? () => setShowReview(!showReview) : onReview}>查看评审记录</Action>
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
