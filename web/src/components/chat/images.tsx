// Chat images (design t-13, ui-spec C-17): the composer tray, the inline notice, images in bubbles, the viewer
// and the drop zone. Paste, drop and the picker all feed lib/attach.ts, so they share one check and one upload.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { presenceMotion, triggerDirection } from '@/lib/motion'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { AlertCircle, ChevronLeft, ChevronRight, Download, ImageOff, ImagePlus, Loader2, Maximize2, RotateCw, Scan, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { api } from '@/lib/backend'
import { Button } from '@/components/ui/button'
import { addImageFiles, retryUpload } from '@/lib/attach'
import { formatBytes, formatLabel, MAX_IMAGE_MB, singleImageBox, splitName } from '@/lib/images'
import type { ChatImage } from '@/lib/types'
import { EMPTY_PENDING, useAttachments, type PendingImage } from '@/store/attachments'

// ---------- file names (U-18: middle truncation, full name in title) ----------

export function MiddleName({ name, className }: { name: string; className?: string }) {
  const [head, tail] = splitName(name)
  return (
    <span className={cn('inline-flex max-w-full min-w-0 align-bottom', className)} title={name}>
      <span className="min-w-[3ch] flex-[0_1_auto] truncate">{head}</span>
      {tail && <span className="flex-none whitespace-nowrap">{tail}</span>}
    </span>
  )
}

// ---------- viewer ----------

export interface ViewerImage {
  src: string
  name: string
  mime?: string
  size?: number
  width?: number
  height?: number
  downloadUrl?: string
}

/**
 * Full-screen viewer in a modal Dialog: plain dark scrim without backdrop-filter (U-76), file name, index,
 * format / size / bytes, original size ↔ fit, download, close; ←/→ and Esc; focus returns to the thumbnail (U-74).
 */
export function ImageLightbox({
  images,
  index,
  onIndex,
  returnFocus,
}: {
  images: ViewerImage[]
  index: number | null
  onIndex: (i: number | null) => void
  returnFocus?: React.RefObject<HTMLElement | null>
}) {
  const open = index !== null && index < images.length
  const total = images.length
  // The last image and the thumbnail it opened from stay put while the viewer plays its exit.
  const [shown, setShown] = useState<{ index: number; open: boolean; direction?: CSSProperties } | null>(null)
  if (open && (!shown?.open || index !== shown.index)) {
    setShown({ index, open: true, direction: shown?.open ? shown.direction : triggerDirection(returnFocus?.current ?? undefined) })
  }
  if (!open && shown?.open) setShown({ ...shown, open: false })
  const shownIndex = open ? index : shown && shown.index < total ? shown.index : null
  const cur = shownIndex !== null ? images[shownIndex] : undefined
  // View state belongs to one image: switching images starts again from "loading, fit to screen".
  const [view, setView] = useState<{ src: string; state: 'loading' | 'ready' | 'error'; actual: boolean; retry: number }>({
    src: '',
    state: 'loading',
    actual: false,
    retry: 0,
  })
  const stageRef = useRef<HTMLDivElement>(null)
  const mine = view.src === cur?.src
  const state = mine ? view.state : 'loading'
  const actual = mine && view.actual
  const retry = mine ? view.retry : 0
  const setState = (st: 'ready' | 'error') =>
    cur && setView((v) => ({ src: cur.src, state: st, actual: v.src === cur.src && v.actual, retry: v.src === cur.src ? v.retry : 0 }))
  const setActual = (f: (v: boolean) => boolean) =>
    cur && setView((v) => ({ src: cur.src, state: v.src === cur.src ? v.state : 'ready', actual: f(v.src === cur.src && v.actual), retry: v.src === cur.src ? v.retry : 0 }))
  const retryLoad = () => cur && setView((v) => ({ src: cur.src, state: 'loading', actual: false, retry: (v.src === cur.src ? v.retry : 0) + 1 }))

  useEffect(() => {
    stageRef.current?.scrollTo(0, 0)
  }, [index, actual])

  // ←/→ on the popup itself: the dialog keeps key events inside, so a window listener never sees them.
  const onKey = (e: React.KeyboardEvent) => {
    if (total <= 1 || index === null) return
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      onIndex((index - 1 + total) % total)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      onIndex((index + 1) % total)
    }
  }

  const meta = cur && [cur.mime && formatLabel(cur.mime), cur.width && cur.height ? `${cur.width} × ${cur.height}` : '', cur.size ? formatBytes(cur.size) : ''].filter(Boolean).join(' · ')

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onIndex(null)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop {...presenceMotion('fade')} className="fixed inset-0 z-50 bg-(--ui-scrim)/85" />
        <DialogPrimitive.Popup
          {...presenceMotion('dialog')}
          style={shown?.direction}
          finalFocus={returnFocus}
          onKeyDown={onKey}
          data-testid="image-viewer"
          className="dark fixed inset-0 z-50 flex flex-col text-(--ui-white) outline-none [contain:layout_style_paint] [color-scheme:dark]"
        >
          {cur && shownIndex !== null && (
            <>
              <div className="flex min-h-14 flex-wrap items-center gap-1 bg-(--ui-scrim)/60 pt-[max(8px,env(safe-area-inset-top))] pb-2 pe-1.5 ps-3">
                <div className="min-w-[min(140px,100%)] flex-1">
                  <DialogPrimitive.Title className="flex min-w-0 items-baseline gap-2 text-sm font-medium">
                    <MiddleName name={cur.name} className="min-w-0 select-text" />
                    {total > 1 && (
                      <span className="shrink-0 text-xs font-normal text-(--ui-white)/75 tabular-nums">
                        {shownIndex + 1} / {total}
                      </span>
                    )}
                  </DialogPrimitive.Title>
                  {meta && <p className="text-xs text-(--ui-white)/75 tabular-nums">{meta}</p>}
                </div>
                <Button type="button" variant="ghost" size="sm" iconOnly aria-pressed={actual} aria-label={actual ? '适应屏幕' : '原始尺寸'} title={actual ? '适应屏幕' : '原始尺寸'} onClick={() => setActual((v) => !v)} disabled={state !== 'ready'}>
                  {actual ? <Scan /> : <Maximize2 />}
                </Button>
                <Button type="button" variant="ghost" size="sm" iconOnly aria-label="下载" title="下载" nativeButton={false} render={<a href={cur.downloadUrl ?? cur.src} download={cur.name} />}>
                  <Download />
                </Button>
                <DialogPrimitive.Close render={<Button type="button" variant="ghost" size="sm" iconOnly aria-label="关闭" title="关闭" />}>
                  <X />
                </DialogPrimitive.Close>
              </div>

              <div className="relative flex min-h-0 flex-1">
                <div
                  ref={stageRef}
                  className={cn(
                    'flex min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain',
                    actual ? 'items-start justify-start p-0' : total > 1 ? 'items-center justify-center px-14 py-3 sm:px-16 sm:py-4' : 'items-center justify-center p-2 sm:p-4',
                  )}
                  onClick={(e) => e.target === e.currentTarget && onIndex(null)}
                >
                  {state === 'loading' && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px] text-(--ui-white)/80" role="status">
                      <Loader2 className="size-6 animate-spin" aria-hidden />
                      原图加载中
                    </div>
                  )}
                  {state === 'error' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center text-[13px] text-(--ui-white)/85" role="alert">
                      <ImageOff className="size-6" aria-hidden />
                      <p>原图没加载出来，检查网络后再试一次</p>
                      <Button type="button" variant="secondary" size="sm" onClick={retryLoad}>
                        <RotateCw data-icon="inline-start" className="size-4" aria-hidden />
                        重试加载
                      </Button>
                    </div>
                  )}
                  <img
                    key={`${cur.src}#${retry}`}
                    src={cur.src}
                    alt={cur.name}
                    width={cur.width || undefined}
                    height={cur.height || undefined}
                    draggable={false}
                    onLoad={() => setState('ready')}
                    onError={() => setState('error')}
                    onClick={() => state === 'ready' && setActual((v) => !v)}
                    className={cn(
                      'select-none',
                      actual ? 'max-w-none cursor-zoom-out' : 'h-auto max-h-full w-auto max-w-full cursor-zoom-in object-contain',
                      state !== 'ready' && 'invisible',
                    )}
                  />
                </div>
                {total > 1 && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      iconOnly
                      aria-label="上一张"
                      onClick={() => onIndex((shownIndex - 1 + total) % total)}
                      className="absolute start-2 top-1/2 -translate-y-1/2"
                    >
                      <ChevronLeft aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      iconOnly
                      aria-label="下一张"
                      onClick={() => onIndex((shownIndex + 1) % total)}
                      className="absolute end-2 top-1/2 -translate-y-1/2"
                    >
                      <ChevronRight aria-hidden />
                    </Button>
                  </>
                )}
              </div>

              {total > 1 && (
                <ul className="flex flex-wrap justify-center gap-2 bg-(--ui-scrim)/60 px-3 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))]" aria-label="切换图片">
                  {images.map((im, i) => (
                    <li key={im.src + i}>
                      <button
                        type="button"
                        aria-label={`第 ${i + 1} 张：${im.name}`}
                        aria-current={i === shownIndex || undefined}
                        onClick={() => onIndex(i)}
                        className={cn('block size-11 overflow-hidden rounded-md bg-(--ui-white)/10 outline-none focus-visible:ring-3 focus-visible:ring-(--ui-white)/60', i === shownIndex ? 'ring-2 ring-(--ui-white)' : 'opacity-65 hover:opacity-100')}
                      >
                        <img src={im.src} alt="" className="size-full object-cover" draggable={false} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// ---------- images in a bubble ----------

function Thumb({
  im,
  onOpen,
  tone = 'primary',
  className,
  style,
}: {
  im: ChatImage
  onOpen: (el: HTMLButtonElement) => void
  tone?: 'primary' | 'card'
  className?: string
  style?: React.CSSProperties
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  return (
    <button
      type="button"
      aria-label={`查看大图：${im.name}`}
      title={im.name}
      onClick={(e) => onOpen(e.currentTarget)}
      style={style}
      className={cn(
        'relative block overflow-hidden rounded-[10px] bg-muted outline-none cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2',
        tone === 'primary' ? 'focus-visible:outline-primary-foreground' : 'focus-visible:outline-ring',
        className,
      )}
    >
      <img
        src={api.imageUrl(im.id)}
        alt={im.name}
        width={im.width || undefined}
        height={im.height || undefined}
        loading="lazy"
        draggable={false}
        onLoad={() => setState('ready')}
        onError={() => setState('error')}
        className={cn('size-full object-cover transition-opacity hover:opacity-90', state === 'error' && 'invisible')}
      />
      {state === 'error' && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-2 text-center text-[11px] text-muted-foreground">
          <ImageOff className="size-4" aria-hidden />
          图片没加载出来
        </span>
      )}
    </button>
  )
}

/**
 * Image area at the top of a bubble (p-1.5, inner radius 10px = 16 − 6, U-05). One image keeps its aspect ratio
 * inside a reserved box (U-13); 2 → 2×1, 3 → 3×1, 4 → 2×2 squares.
 */
export function BubbleImages({ images, tone = 'primary' }: { images: ChatImage[]; tone?: 'primary' | 'card' }) {
  const [open, setOpen] = useState<number | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const viewer = images.map((im): ViewerImage => ({ src: api.imageUrl(im.id), name: im.name, mime: im.mime, size: im.size, width: im.width, height: im.height, downloadUrl: api.imageUrl(im.id, true) || api.imageUrl(im.id) }))
  const show = (i: number) => (el: HTMLButtonElement) => {
    opener.current = el
    setOpen(i)
  }
  let grid: ReactNode
  if (images.length === 1) {
    const box = singleImageBox(images[0].width, images[0].height, 240)
    grid = (
      <Thumb
        im={images[0]}
        tone={tone}
        onOpen={show(0)}
        style={{ width: box.width, aspectRatio: box.ratio }}
        className="max-h-[240px] max-w-[min(100%,220px)] sm:max-w-[min(100%,240px)]"
      />
    )
  } else {
    const cols = images.length === 3 ? 3 : 2
    grid = (
      <div className={cn('grid max-w-full gap-1', cols === 3 ? 'w-[216px] grid-cols-3 sm:w-[240px]' : 'w-[200px] grid-cols-2 sm:w-[232px]')}>
        {images.map((im, i) => (
          <Thumb key={im.id} im={im} tone={tone} onOpen={show(i)} className="aspect-square w-full" />
        ))}
      </div>
    )
  }
  return (
    <>
      <div className="p-1.5" data-testid="bubble-images">
        {grid}
      </div>
      <ImageLightbox images={viewer} index={open} onIndex={setOpen} returnFocus={opener} />
    </>
  )
}

// ---------- composer tray ----------

/**
 * Images waiting to be sent: 64×64 thumbnails above the textarea, each with an always-visible remove button
 * (extended hit area, U-39). After removing, focus moves to the neighbour's remove button or the textarea (U-73).
 */
export function AttachTray({ conversationId, onFocusInput }: { conversationId: string; onFocusInput: () => void }) {
  const items = useAttachments((s) => s.byConv[conversationId] ?? EMPTY_PENDING)
  const remove = useAttachments((s) => s.remove)
  const listRef = useRef<HTMLUListElement>(null)
  const refocus = useRef<number | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    if (refocus.current === null) return
    const i = refocus.current
    refocus.current = null
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-remove]') ?? []
    const next = buttons[i] ?? buttons[buttons.length - 1]
    if (next) next.focus({ preventScroll: true })
    else onFocusInput()
  }, [items, onFocusInput])

  if (items.length === 0) return null
  const drop = (p: PendingImage, i: number) => {
    if (listRef.current?.contains(document.activeElement)) refocus.current = i
    remove(conversationId, p.key)
  }
  return (
    <>
      <ul ref={listRef} aria-label="待发送的图片" data-testid="attach-tray" className="flex flex-wrap gap-2 px-1 pt-1 pb-1">
        {items.map((p, i) => (
          <li key={p.key} data-state={p.status} className={cn('relative size-16 flex-none rounded-lg bg-muted', p.status === 'failed' && 'ring-[1.5px] ring-destructive')}>
            <button
              type="button"
              aria-label={`预览 ${p.name}`}
              title={p.name}
              onClick={(e) => {
                opener.current = e.currentTarget
                setPreview(i)
              }}
              className="block size-16 overflow-hidden rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 cursor-zoom-in"
            >
              <img src={p.previewUrl} alt={p.name} draggable={false} className="aspect-square size-full object-cover" />
            </button>
            {p.status === 'uploading' && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-(--ui-scrim)/45 text-(--ui-white)" aria-label="上传中" role="status">
                <Loader2 className="size-5 animate-spin" aria-hidden />
              </span>
            )}
            {p.status === 'failed' && (
              <button
                type="button"
                aria-label={`重新上传 ${p.name}`}
                title={p.error}
                onClick={() => retryUpload(conversationId, p.key)}
                className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 rounded-lg bg-(--ui-scrim)/55 text-[11px] text-(--ui-white) outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <RotateCw className="size-4" aria-hidden />
                重试
              </button>
            )}
            <button
              type="button"
              data-remove
              aria-label={`移除 ${p.name}`}
              title={`移除 ${p.name}`}
              onClick={() => drop(p, i)}
              className="absolute end-[3px] top-[3px] z-10 flex size-5 items-center justify-center rounded-full bg-foreground text-background shadow-xs outline-none after:absolute after:-inset-3 focus-visible:ring-2 focus-visible:ring-ring lg:pointer-fine:after:-inset-2"
            >
              <X className="size-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <ImageLightbox
        images={items.map((p) => ({ src: p.previewUrl, name: p.name, size: p.size, mime: p.image?.mime ?? p.file?.type, width: p.image?.width, height: p.image?.height }))}
        index={preview}
        onIndex={setPreview}
        returnFocus={opener}
      />
    </>
  )
}

/** Inline notice right above the textarea: role="alert", icon + file names + reason + next step; no toast, no side bar. */
export function AttachNoticeBar({ conversationId, onFocusInput }: { conversationId: string; onFocusInput?: () => void }) {
  const notice = useAttachments((s) => s.notice[conversationId] ?? null)
  const setNotice = useAttachments((s) => s.setNotice)
  if (!notice) return null
  const shown = notice.items?.slice(0, 3) ?? []
  const more = (notice.items?.length ?? 0) - shown.length
  return (
    <div
      id={`attach-notice-${conversationId}`}
      role="alert"
      data-testid="attach-notice"
      className="mx-1 mt-1 flex items-start gap-2 rounded-[10px] bg-muted py-2.5 pe-1 ps-3 text-[13px] leading-normal"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{notice.title}</p>
        {notice.detail && <p className="text-muted-foreground">{notice.detail}</p>}
        {shown.length > 0 && (
          <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
            {shown.map((r, i) => (
              <li key={r.name + i} className="flex min-w-0 flex-wrap items-baseline gap-x-1">
                <MiddleName name={r.name} className="max-w-[16ch] select-text text-foreground" />
                <span>{r.reason}</span>
              </li>
            ))}
            {more > 0 && <li>另外 {more} 个同样没有添加</li>}
          </ul>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        className="-my-1.5"
        aria-label="关闭提示"
        onClick={() => {
          setNotice(conversationId, null)
          onFocusInput?.()
        }}
      >
        <X />
      </Button>
    </div>
  )
}

// ---------- drop zone ----------

function hasFiles(e: React.DragEvent | DragEvent) {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files')
}

/**
 * The chat area accepts dropped files: a dashed highlight inside the container (not a heavy full-screen scrim,
 * U-76) and the same check / upload / preview path as paste and the picker (C5).
 */
export function ChatDropZone({ conversationId, children, className }: { conversationId: string; children: ReactNode; className?: string }) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  // Files dropped next to the chat must not make the browser navigate away to the image.
  useEffect(() => {
    const stop = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const reset = () => {
      depth.current = 0
      setOver(false)
    }
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    window.addEventListener('dragend', reset)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
      window.removeEventListener('dragend', reset)
    }
  }, [])
  return (
    <div
      className={cn('relative', className)}
      data-testid="chat-drop-zone"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current++
        setOver(true)
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length === 0) return
        addImageFiles(conversationId, files)
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-testid=composer-frame] textarea')?.focus({ preventScroll: true }))
      }}
    >
      {children}
      {over && (
        <div aria-hidden data-testid="drop-overlay" className="pointer-events-none absolute inset-2 z-30 rounded-2xl border-2 border-dashed border-primary-border bg-[color-mix(in_oklab,var(--background)_88%,var(--primary))]">
          <div className="sticky top-[calc(50dvh-3rem)] flex flex-col items-center gap-1 px-4 py-6 text-center">
            <ImagePlus className="size-8 text-primary-ink" />
            <b className="text-base font-semibold">松手添加到消息</b>
            <span className="text-[13px] text-muted-foreground">支持 PNG、JPG、WebP、GIF，单张不超过 {MAX_IMAGE_MB} MB</span>
          </div>
        </div>
      )}
    </div>
  )
}
