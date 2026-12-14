import { create } from 'zustand'
import { AttachNoticeBar, AttachTray, BubbleImages } from '@/components/chat/images'
import { EMPTY_PENDING, useAttachments } from '@/store/attachments'
import { addImageFiles } from '@/lib/attach'
import { IMAGE_ACCEPT, MAX_IMAGES } from '@/lib/images'
import type { ChatImage } from '@/lib/types'
import { useDraft } from '@/store/ui'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Link2,
  MousePointerClick,
  X,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Pill } from '@/components/common'
import { api } from '@/lib/backend'
import { useFeedback, useTask, useTaskAction } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { ChatCard, ChatCardActions, ChatCardBody, ChatCardInset, ChatCardMeta, ChatCardText, ChatCardTitle, cardRowClass } from '@/components/chat/card'
import type { PrototypeScreenshot } from '@/lib/types'

/** Whether a prototype record or chat card represents code-mode design (branch/commit instead of HTML). */
export function isCodeDesign(p: { htmlArtifact?: string; branch?: string; commitSha?: string } | null | undefined): boolean {
  if (!p) return false
  return !p.htmlArtifact && Boolean(p.branch || p.commitSha)
}

export function shortSha(sha?: string): string {
  if (!sha) return ''
  return sha.length > 7 ? sha.slice(0, 7) : sha
}

/** U-18 middle truncation for branch names, keeping the last 7 characters visible. */
export function MiddleTruncate({ value, className }: { value: string; className?: string }) {
  if (value.length < 12) {
    return (
      <span title={value} className={cn('min-w-0 truncate select-text', className)}>
        {value}
      </span>
    )
  }
  const head = value.slice(0, -7)
  const tail = value.slice(-7)
  return (
    <span title={value} className={cn('flex min-w-0 max-w-full select-text', className)}>
      <span className="min-w-[3ch] flex-[0_1_auto] truncate">{head}</span>
      <span className="flex-none whitespace-nowrap">{tail}</span>
    </span>
  )
}

export interface CodeDesignCardProps {
  taskId: string
  version: number
  state: 'draft' | 'approved' | 'rejected' | 'skipped'
  note: string
  notes?: string
  feedback?: string
  feedbackImages?: ChatImage[]
  branch?: string
  commitSha?: string
  commitUrl?: string
  screenshots?: PrototypeScreenshot[]
  fallbackScreenshot?: string
  /** Optional leading task badge (used in chat cards). */
  headerStart?: ReactNode
  /** Whether approve / request-changes actions are available on this card. */
  canAct?: boolean
  /** Layout context: compact in chat stream, roomier on task page. */
  variant?: 'chat' | 'task' | 'delivery'
  /** Optional callback after approval or feedback succeeds. */
  onActionDone?: () => void
  /** Opens the clickable preview (shown as a row above the screenshots). */
  onOpenPreview?: () => void
  className?: string
}

export function CodeDesignCard({
  taskId,
  version,
  state,
  note,
  notes,
  feedback: earlierFeedback,
  feedbackImages,
  branch,
  commitSha,
  commitUrl,
  screenshots,
  fallbackScreenshot,
  headerStart,
  canAct = state === 'draft',
  variant = 'chat',
  onActionDone,
  onOpenPreview,
  className,
}: CodeDesignCardProps) {
  const { t } = useTranslation()
  const act = useTaskAction()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)

  const shots: PrototypeScreenshot[] =
    screenshots && screenshots.some((s) => s.artifactId)
      ? screenshots.filter((s) => s.artifactId)
      : fallbackScreenshot
        ? [{ name: '预览', viewport: 375, artifactId: fallbackScreenshot }]
        : []

  const delivery = variant === 'delivery'
  const preview = onOpenPreview ?? (delivery && shots.length ? () => setPreviewIdx(0) : undefined)
  const commitShort = shortSha(commitSha)
  const showActions = canAct && state === 'draft'
  const pillTone = state === 'approved' ? 'success' : state === 'draft' ? 'warning' : 'neutral'
  const pillLabel =
    state === 'approved'
      ? t('chat.approved')
      : state === 'rejected'
        ? t('design.versionRejected', { v: version })
        : state === 'skipped'
          ? t('task.design.skipped')
          : t('chat.version', { v: version })

  const activeShot = previewIdx !== null ? shots[previewIdx] : undefined

  return (
    <ChatCard className={className} busy={act.isPending}>
      <ChatCardText>
        <ChatCardMeta>
          {delivery ? <ChatCardTitle className="font-semibold text-foreground">{headerStart} · 交互与视觉设计已交付</ChatCardTitle> : headerStart}
          <Pill tone={pillTone} icon={state === 'rejected' ? XCircle : state === 'skipped' ? ImageIcon : undefined} className="tabular-nums">
            {pillLabel}{delivery && ` · ${t('chat.version', { v: version })}`}
          </Pill>
          {!delivery && state === 'approved' && <span className="tabular-nums">{t('chat.version', { v: version })}</span>}
        </ChatCardMeta>
        {note &&
          (variant !== 'task' ? (
            <ChatCardBody className={delivery ? 'text-foreground' : 'max-w-[65ch] text-[15px] leading-[1.6] text-foreground'}>{note}</ChatCardBody>
          ) : (
            <p className="max-w-[65ch] text-[15px] leading-[1.6] text-pretty text-foreground [overflow-wrap:anywhere]">{note}</p>
          ))}
        {earlierFeedback && variant === 'task' && (
          <div className="space-y-2">
            <p className="break-words text-[13px] text-muted-foreground">{t('proto.earlier', { text: earlierFeedback })}</p>
            {!!feedbackImages?.length && <BubbleImages images={feedbackImages} tone="card" />}
          </div>
        )}
      </ChatCardText>

      {(onOpenPreview || shots.length > 0 || (notes && notes.trim() !== note.trim() && variant === 'task') || branch || commitShort || showActions) && (
        <ChatCardInset>
          {preview && (
            <button
              type="button"
              onClick={preview}
              className={cn(cardRowClass, 'font-medium text-foreground', !delivery && 'gap-3 text-[15px]')}
            >
              <MousePointerClick className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">{delivery ? '打开可预览（Figma 标注）' : t('design.openPreview')}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
            </button>
          )}
          {shots.length > 0 && (
            <div
              className={cn(
                'grid items-start gap-1.5',
                delivery ? 'max-w-[32rem] grid-cols-1 @sm:grid-cols-2' : variant === 'task' ? 'grid-cols-2 sm:grid-cols-3' : shots.length === 1 ? 'max-w-52 grid-cols-1' : 'grid-cols-2',
              )}
            >
              {shots.map((s, idx) => {
                const url = api.artifactUrl(s.artifactId!)
                const label = `${s.name} · ${s.viewport}px`
                const wide = s.viewport > 600
                return (
                  <button
                    key={`${s.artifactId}-${idx}`}
                    type="button"
                    onClick={() => setPreviewIdx(idx)}
                    aria-label={t('design.viewScreenshot', { label })}
                    className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-muted p-1.5 text-start outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-accent"
                  >
                    {/* 10px tile − 6px padding = 4px (U-05) */}
                    <span className={cn('block w-full overflow-hidden rounded-[4px] bg-background', delivery || wide ? 'aspect-video' : 'aspect-[9/16] max-h-56')}>
                      <img src={url} alt={label} loading="lazy" className={cn('h-full w-full object-top', delivery ? 'object-contain' : 'object-cover')} />
                    </span>
                    <span className="block w-full min-w-0 truncate px-0.5 text-xs text-muted-foreground tabular-nums">{label}</span>
                  </button>
                )
              })}
            </div>
          )}

          {notes && notes.trim() !== note.trim() && variant === 'task' && (
            <details className="rounded-lg bg-muted px-3 py-1 text-[13px]">
              <summary className="flex min-h-11 cursor-pointer items-center font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                {t('design.notes')}
              </summary>
              <p className="max-w-[65ch] pb-2 leading-[1.6] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{notes}</p>
            </details>
          )}

          {delivery && commitShort && commitUrl ? (
            <a href={commitUrl} target="_blank" rel="noopener noreferrer" title={commitSha} className={cn(cardRowClass, 'gap-1.5 text-xs')}>
              <Link2 className="size-3.5 shrink-0" aria-hidden />
              {branch && <><MiddleTruncate value={branch} /><span aria-hidden>·</span></>}
              <span className="shrink-0 tabular-nums">{t('design.commit', { sha: commitShort })}</span>
            </a>
          ) : (branch || commitShort) && (
            <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted px-3 py-1.5 text-xs text-muted-foreground">
              {branch && (
                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-mono">
                  <GitBranch className="size-3.5 shrink-0" aria-hidden />
                  <MiddleTruncate value={branch} />
                </span>
              )}
              {delivery && branch && commitShort && <span aria-hidden>·</span>}
              {commitShort &&
                (commitUrl ? (
                  <a
                    href={commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={commitSha}
                    className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-sm font-mono text-foreground underline decoration-muted-foreground/60 underline-offset-3 outline-none hover:text-primary hover:decoration-primary focus-visible:ring-3 focus-visible:ring-ring/50 [@media(pointer:coarse)]:min-h-11"
                  >
                    <GitCommitHorizontal className="size-3.5 shrink-0" aria-hidden />
                    <span className="tabular-nums select-text">{t('design.commit', { sha: commitShort })}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden />
                  </a>
                ) : (
                  <span title={commitSha} className="inline-flex shrink-0 items-center gap-1 font-mono text-foreground">
                    <GitCommitHorizontal className="size-3.5 shrink-0" aria-hidden />
                    <span className="tabular-nums select-text">{t('design.commit', { sha: commitShort })}</span>
                  </span>
                ))}
            </div>
          )}

          {showActions && (
            <ChatCardActions>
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
                      onSuccess: () => {
                        toast.success(t('toast.approvedDesign', { task: taskId }))
                        onActionDone?.()
                      },
                      onError: (err) => toast.error(err.message),
                    },
                  )
                }
              >
                {act.isPending && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden />}
                {t('design.approve')}
              </Button>
            </ChatCardActions>
          )}
        </ChatCardInset>
      )}

      <FeedbackSheet
        version={version}
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
        taskId={taskId}
        hint={t('design.feedbackHint')}
        onSuccess={onActionDone}
      />

      <ScreenshotLightbox
        shots={shots}
        index={previewIdx}
        onChangeIndex={setPreviewIdx}
        active={activeShot}
      />
    </ChatCard>
  )
}

export function ScreenshotLightbox({
  shots,
  index,
  onChangeIndex,
  active,
}: {
  shots: PrototypeScreenshot[]
  index: number | null
  onChangeIndex: (i: number | null) => void
  active?: PrototypeScreenshot
}) {
  const { t } = useTranslation()
  const open = index !== null && Boolean(active?.artifactId)
  const total = shots.length

  useEffect(() => {
    if (!open || total <= 1 || index === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        onChangeIndex((index - 1 + total) % total)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        onChangeIndex((index + 1) % total)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, index, total, onChangeIndex])

  if (!active?.artifactId || index === null) {
    return null
  }
  const url = api.artifactUrl(active.artifactId)
  const label = `${active.name} · ${active.viewport}px`

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onChangeIndex(null)}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-3 p-4 sm:max-w-4xl"
      >
        <div className="flex items-center gap-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-[15px] font-medium tabular-nums">
            {label}
          </DialogTitle>
          {total > 1 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {index + 1} / {total}
            </span>
          )}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t('design.openOriginal')}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
          <DialogClose
            render={<Button type="button" variant="ghost" size="icon-touch" aria-label={t('design.closePreview')} />}
          >
            <X className="size-4" aria-hidden />
          </DialogClose>
        </div>

        <div className="min-h-60 flex-1 overflow-auto overscroll-contain rounded-lg bg-muted p-2">
          <img
            src={url}
            alt={label}
            width={active.viewport}
            height={active.viewport > 600 ? 900 : 812}
            className="mx-auto h-auto max-w-full rounded-md"
          />
        </div>

        {total > 1 && (
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="touch"
              onClick={() => onChangeIndex((index - 1 + total) % total)}
            >
              <ChevronLeft data-icon="inline-start" aria-hidden />
              {t('design.prevScreenshot')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="touch"
              onClick={() => onChangeIndex((index + 1) % total)}
            >
              {t('design.nextScreenshot')}
              <ChevronRight data-icon="inline-end" aria-hidden />
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// Share submitted image feedback between the task and chat cards for this session.
const useImageFeedback = create<Record<string, { text: string; images: ChatImage[] }>>(() => ({}))

export function FeedbackSheet({
  version,
  open,
  onOpenChange,
  taskId,
  hint,
  onSuccess,
}: {
  version: number
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  hint?: string
  onSuccess?: () => void
}) {
  const { t } = useTranslation()
  const feedback = useFeedback()
  const draftId = `feedback:${taskId}:${version}`
  const pending = useAttachments(s => s.byConv[draftId] ?? EMPTY_PENDING)
  const sent = useImageFeedback(s => s[draftId])
  const [dragging, setDragging] = useState(false)
  const busy = feedback.isPending || pending.some(item => item.status !== 'done')
  const fieldId = useId()
  const pickerId = useId()
  const task = useTask(taskId, open)
  const focusInput = () => document.getElementById(fieldId)?.focus()
  const limitMessage = `最多添加 ${MAX_IMAGES} 张图片，请先移除一张再添加`
  const full = pending.length >= MAX_IMAGES
  useEffect(() => {
    const store = useAttachments.getState()
    if (!full && store.notice[draftId]?.title === limitMessage) store.setNotice(draftId, null)
  }, [draftId, full, limitMessage])
  const checkLimit = () => {
    if (full) useAttachments.getState().setNotice(draftId, { title: limitMessage })
    return full
  }
  const add = (files: FileList) => {
    if (feedback.isPending || !files.length || checkLimit()) return
    // Feedback images are stored under the project's group conversation (T-321), so the task must be loaded first.
    if (!task.data) {
      useAttachments.getState().setNotice(draftId, {
        title: task.isError ? '任务信息加载失败，暂时无法添加图片' : '正在加载任务信息，请稍后再添加图片',
      })
      return
    }
    addImageFiles(draftId, Array.from(files), 'group:' + task.data.projectId)
    focusInput()
  }
  const hintId = useId()
  const errorId = useId()
  const [text, setText] = useDraft(`feedback:${taskId}`)
  const [touched, setTouched] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const trimmed = text.trim()
  const validationError = touched && !trimmed ? t('design.feedbackEmpty') : null
  const errorMsg = submitError ?? validationError

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!trimmed || busy) return
    setSubmitError(null)
    feedback.mutate(
      { taskId, text: trimmed, images: pending.length ? pending.map(p => p.image!.id) : undefined },
      {
        onSuccess: () => {
          const images = pending.flatMap(item => item.image ?? [])
          if (images.length) useImageFeedback.setState({ [draftId]: { text: trimmed, images } })
          useAttachments.getState().clear(draftId)
          useAttachments.getState().setNotice(draftId, null)
          toast.success(t('proto.sent'))
          setText('')
          setTouched(false)
          setSubmitError(null)
          onOpenChange(false)
          onSuccess?.()
        },
        onError: (err) => {
          setSubmitError(t('design.feedbackFailed', { reason: err.message }))
        },
      },
    )
  }

  return (
    <>
      {sent && (
        <section className="w-full min-w-0 space-y-2 px-4 py-3 text-sm" aria-label="修改意见">
          <h4 className="font-medium">我的修改意见</h4>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{sent.text}</p>
          <BubbleImages images={sent.images} tone="card" />
        </section>
      )}
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <form className="space-y-4 px-4 pt-5" onSubmit={handleSubmit} noValidate>
            <div className="space-y-1">
              <SheetTitle className="text-[17px] font-semibold">{t('proto.feedbackTitle')}</SheetTitle>
              <SheetDescription id={hintId} className="text-[13px]">
                {hint ?? t('proto.feedbackHint')}
              </SheetDescription>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor={fieldId}>{t('design.feedbackLabel')}</Label>
                <input hidden id={pickerId} type="file" multiple accept={IMAGE_ACCEPT}
                  onChange={e => {
                    if (e.target.files) add(e.target.files)
                    e.target.value = ''
                  }} />
                <Button type="button" variant="ghost" size="touch" className="-me-3 text-[13px]" disabled={feedback.isPending}
                  onClick={() => {
                    if (!checkLimit()) document.getElementById(pickerId)?.click()
                  }}>
                  <ImagePlus aria-hidden />添加图片
                  <span className="text-muted-foreground tabular-nums">{pending.length}/{MAX_IMAGES}</span>
                </Button>
              </div>
              <AttachNoticeBar conversationId={draftId} onFocusInput={focusInput} />
              <fieldset disabled={feedback.isPending}
                className={cn('min-w-0 border bg-card focus-within:ring-3 focus-within:ring-ring/50',
                  pending.length ? 'rounded-2xl p-2' : 'rounded-lg px-3 py-2.5',
                  errorMsg && 'border-destructive', dragging && 'border-dashed border-primary bg-muted')}
                onDragOver={e => {
                  if (!e.dataTransfer.types.includes('Files')) return
                  e.preventDefault()
                  e.stopPropagation()
                  setDragging(true)
                }}
                onDragEnter={e => e.stopPropagation()}
                onDragLeave={e => {
                  e.stopPropagation()
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
                }}
                onDrop={e => {
                  setDragging(false)
                  if (!e.dataTransfer.files.length) return
                  e.preventDefault()
                  e.stopPropagation()
                  add(e.dataTransfer.files)
                }}>
                <AttachTray conversationId={draftId} onFocusInput={focusInput} />
                <textarea
                  id={fieldId}
                  rows={4}
                  autoFocus
                  value={text}
                  placeholder={t('design.feedbackPlaceholder')}
                  aria-invalid={Boolean(errorMsg) || undefined}
                  aria-describedby={errorMsg ? `${hintId} ${errorId}` : hintId}
                  onBlur={e => {
                    if (!e.relatedTarget?.closest('button, input') && !pending.length) setTouched(true)
                  }}
                  onPaste={e => {
                    if (!e.clipboardData.files.length) return
                    e.preventDefault()
                    add(e.clipboardData.files)
                  }}
                  onChange={(e) => {
                    setText(e.target.value)
                    if (submitError) setSubmitError(null)
                  }}
                  className="block w-full resize-none bg-transparent text-[15px] leading-[1.55] outline-none [field-sizing:content] placeholder:text-muted-foreground"
                />
              </fieldset>
              {errorMsg && (
                <p id={errorId} role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>{errorMsg}</span>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                size="touch"
                className="order-2 sm:order-1"
                onClick={() => onOpenChange(false)}
              >
                {t('design.cancel')}
              </Button>
              <Button
                type="submit"
                size="touch"
                className="order-1 sm:order-2"
                disabled={busy}
                aria-busy={feedback.isPending || undefined}
              >
                <span className="inline-grid place-items-center">
                  <span className={cn('inline-flex items-center gap-1.5 [grid-area:1/1]', feedback.isPending && 'invisible opacity-0')}>
                    {submitError ? t('design.retrySend') : t('proto.send')}
                  </span>
                  <span
                    aria-hidden={!feedback.isPending}
                    className={cn('inline-flex items-center gap-1.5 [grid-area:1/1]', !feedback.isPending && 'invisible opacity-0')}
                  >
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    {t('design.sending')}
                  </span>
                </span>
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
