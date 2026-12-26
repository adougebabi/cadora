// Group-chat @ panel (T-683): typing @ at the start of the text or after a space lists the bots that can be
// @mentioned right now (useMentionCandidates). One message carries at most one @; the choice shows as a
// removable capsule in the composer and is sent as `to` with intent 'mention'.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { BotAvatar } from '@/components/bot/avatar'
import { useAllBots, useMentionCandidates } from '@/lib/queries'
import type { Bot, MentionCandidate } from '@/lib/types'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useIsDesktop } from '@/lib/use-desktop'

const TRIGGER = /(^|\s)@([^\s@]*)$/

/** Status as words, never color alone: 空闲 / 在做 T-xxx / 未知 (web-data-unknown-not-zero). */
export function mentionStatusText(c: Pick<MentionCandidate, 'busy' | 'taskId'>): string {
  if (c.busy === false) return '空闲'
  if (c.busy === true && c.taskId) return `在做 ${c.taskId}`
  return '未知'
}

function candidateBot(c: MentionCandidate, bots: Bot[] | undefined): Bot {
  return bots?.find((b) => b.id === c.botId) ?? ({ id: c.botId, name: c.name, role: c.role, avatar: c.avatar } as Bot)
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message.trim() : ''
  return msg ? `没拿到可 @ 的 bot 列表：${msg}` : '没拿到可 @ 的 bot 列表，可能是网络或服务暂时不可用'
}

type Trigger = { start: number; end: number; query: string }

/**
 * State and keyboard handling for the @ panel. `enabled` is false outside group chats, where nothing opens.
 * `onTextChange` is called after the picker rewrites the textarea so the composer can sync its draft.
 */
export function useMentionPicker({ projectId, enabled, inputRef, onTextChange, resetKey }: {
  projectId: string
  enabled: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
  onTextChange: (el: HTMLTextAreaElement) => void
  resetKey: string
}) {
  const candidates = useMentionCandidates(enabled ? projectId : '')
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [active, setActive] = useState(0)
  const [selected, setSelected] = useState<MentionCandidate | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const composingRef = useRef(false)

  // Switching conversations drops the panel and the chosen @ (state follows the conversation, not the component).
  const [stateKey, setStateKey] = useState(resetKey)
  if (stateKey !== resetKey) {
    setStateKey(resetKey)
    setTrigger(null)
    setSelected(null)
    setNotice(null)
  }

  const options = useMemo(() => {
    const list = candidates.data ?? []
    const q = trigger?.query.trim().toLowerCase() ?? ''
    if (!q) return list
    return list.filter((c) => c.name.toLowerCase().includes(q) || c.botId.toLowerCase().includes(q))
  }, [candidates.data, trigger?.query])

  const detect = useCallback((el: HTMLTextAreaElement | null) => {
    if (!enabled || !el || composingRef.current) return
    const caret = el.selectionStart ?? el.value.length
    if (caret !== (el.selectionEnd ?? caret)) return setTrigger(null)
    const match = TRIGGER.exec(el.value.slice(0, caret))
    if (!match) return setTrigger(null)
    const query = match[2]
    setTrigger((prev) => {
      if (prev?.query !== query) setActive(0)
      return { start: caret - query.length - 1, end: caret, query }
    })
  }, [enabled])

  const close = useCallback(() => setTrigger(null), [])

  const pick = useCallback((c: MentionCandidate) => {
    const el = inputRef.current
    if (el && trigger) {
      const before = el.value.slice(0, trigger.start)
      const after = el.value.slice(trigger.end).replace(/^ /, '')
      el.value = before + after
      el.setSelectionRange(before.length, before.length)
      onTextChange(el)
    }
    setNotice(selected && selected.botId !== c.botId ? `一条消息只能 @ 一个 bot，已改为 @${c.name}` : null)
    setSelected(c)
    setTrigger(null)
    el?.focus({ preventScroll: true })
  }, [inputRef, onTextChange, selected, trigger])

  const remove = useCallback(() => {
    setSelected(null)
    setNotice(null)
    inputRef.current?.focus({ preventScroll: true })
  }, [inputRef])

  /** Clears the capsule after a send. */
  const reset = useCallback(() => {
    setSelected(null)
    setNotice(null)
    setTrigger(null)
  }, [])

  /** Returns true when the key was consumed by the panel. */
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!enabled || composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return false
    if (!trigger) {
      const el = e.currentTarget
      if (e.key === 'Backspace' && selected && el.selectionStart === 0 && el.selectionEnd === 0) {
        e.preventDefault()
        remove()
        return true
      }
      return false
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return true
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return false
      e.preventDefault()
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
      const c = options[Math.min(active, options.length - 1)]
      if (!c) {
        if (e.key === 'Tab') return false
        // Panel open with nothing to pick: Enter closes it instead of sending half-typed @text.
        e.preventDefault()
        close()
        return true
      }
      e.preventDefault()
      pick(c)
      return true
    }
    return false
  }, [active, close, enabled, options, pick, remove, selected, trigger])

  const compositionProps = {
    onCompositionStart: () => {
      composingRef.current = true
    },
    onCompositionEnd: (e: { currentTarget: HTMLTextAreaElement }) => {
      composingRef.current = false
      detect(e.currentTarget)
    },
  }

  return {
    enabled,
    open: enabled && !!trigger,
    query: trigger?.query ?? '',
    active: Math.min(active, Math.max(0, options.length - 1)),
    setActive,
    options,
    candidates,
    selected,
    notice,
    detect,
    close,
    pick,
    remove,
    reset,
    onKeyDown,
    compositionProps,
  }
}

export type MentionPickerState = ReturnType<typeof useMentionPicker>

type Place = { left: number; width: number; top: number }

/** Tracks the composer's box so the panel can sit right above it (it is portaled: the composer clips overflow). */
function useAnchorPlace(anchor: () => HTMLElement | null, open: boolean): Place | null {
  const [place, setPlace] = useState<Place | null>(null)
  useLayoutEffect(() => {
    const el = anchor()
    if (!open || !el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setPlace((p) => (p && p.left === r.left && p.width === r.width && p.top === r.top ? p : { left: r.left, width: r.width, top: r.top }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    window.visualViewport?.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      window.visualViewport?.removeEventListener('resize', measure)
    }
  }, [anchor, open])
  return open ? place : null
}

/**
 * The panel that floats right above the composer frame, as wide as the frame. It ends above the frame,
 * so it never covers the text or the send button.
 */
export function MentionPanel({ picker, listId, anchor }: { picker: MentionPickerState; listId: string; anchor: () => HTMLElement | null }) {
  const { t } = useTranslation()
  const bots = useAllBots().data
  const listRef = useRef<HTMLUListElement>(null)
  const { candidates, options, active, query } = picker
  const place = useAnchorPlace(anchor, picker.open)
  const phone = useIsDesktop('(max-width: 768px)')
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  if (!picker.open || (!place && !phone)) return null
  const keep = (e: { preventDefault: () => void }) => e.preventDefault()
  let body
  if (candidates.isPending || (candidates.isError && candidates.isFetching)) {
    body = (
      <p role="status" className="flex min-h-(--ui-control-h-touch) items-center gap-(--ui-space-8) px-(--ui-space-12) text-(length:--ui-text-2) text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />正在加载可 @ 的 bot…
      </p>
    )
  } else if (candidates.isError) {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-(--ui-space-8) px-(--ui-space-12) py-(--ui-space-8)">
        <p className="flex min-w-0 flex-1 items-start gap-(--ui-space-8) text-(length:--ui-text-2) text-destructive [overflow-wrap:anywhere]">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{errorText(candidates.error)}
        </p>
        <Button type="button" variant="secondary" size="sm" onMouseDown={keep} onClick={() => void candidates.refetch()}>
          重新加载
        </Button>
      </div>
    )
  } else if (!candidates.data?.length) {
    body = <p role="status" className="flex min-h-(--ui-control-h-touch) items-center px-(--ui-space-12) text-(length:--ui-text-2) text-muted-foreground">这个群聊里现在没有可 @ 的 bot</p>
  } else if (!options.length) {
    body = <p role="status" className="flex min-h-(--ui-control-h-touch) items-center px-(--ui-space-12) text-(length:--ui-text-2) text-muted-foreground [overflow-wrap:anywhere]">没有名字包含「{query}」的 bot</p>
  } else {
    body = (
      <ul ref={listRef} id={listId} role="listbox" aria-label="可 @ 的 bot" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {options.map((c, i) => {
          const status = mentionStatusText(c)
          return (
            <li
              key={c.botId}
              id={`${listId}-${c.botId}`}
              role="option"
              aria-selected={i === active}
              data-mention-option={c.botId}
              onMouseDown={keep}
              onMouseMove={() => i !== active && picker.setActive(i)}
              onClick={() => picker.pick(c)}
              className={cn(
                'flex min-h-(--ui-control-h-touch) cursor-pointer items-center gap-(--ui-space-8) rounded-(--ui-radius-control) px-(--ui-space-8) select-none lg:min-h-(--ui-control-h)',
                i === active && 'bg-accent',
              )}
            >
              <BotAvatar role={c.role} bot={candidateBot(c, bots)} size={28} still />
              <span className="min-w-0 flex-1 truncate text-(length:--ui-text-2) text-foreground">
                {c.name}
                <span data-mention-role className="ms-(--ui-space-8) text-(length:--ui-text-3) text-muted-foreground">{t(`role.${c.role}`)}{phone && candidateBot(c, bots)?.engine ? ` · ${candidateBot(c, bots)?.engine}` : ''}</span>
              </span>
              <span data-mention-status className="shrink-0 text-(length:--ui-text-3) text-muted-foreground tabular-nums">{status}</span>
            </li>
          )
        })}
      </ul>
    )
  }
  // Cadora Iris 提及成员 (F 12): on phones the members open as a bottom sheet of rows.
  if (phone) return (
    <Sheet open={picker.open} onOpenChange={next => { if (!next) picker.close() }}>
      <SheetContent side="bottom" data-mention-sheet initialFocus={false} className="max-h-[80dvh]">
        <SheetHeader><SheetTitle>提及成员</SheetTitle></SheetHeader>
        <div className="min-h-0 overflow-y-auto px-(--ui-space-20) pb-(--ui-space-24)">{body}</div>
      </SheetContent>
    </Sheet>
  )
  return createPortal(
    <div
      className="fixed z-50 flex -translate-y-full flex-col pb-(--ui-space-8)"
      style={{ left: place!.left, width: place!.width, top: place!.top, maxHeight: Math.max(place!.top, 0) }}
    >
      <div
        data-testid="mention-panel"
        className="flex max-h-80 min-h-0 flex-col rounded-(--ui-radius-card) border bg-popover p-(--ui-space-4) text-popover-foreground shadow-sm"
      >
        <p className="shrink-0 px-(--ui-space-8) py-(--ui-space-4) text-(length:--ui-text-3) text-muted-foreground">@ 一个 bot · 一条消息只能 @ 一个</p>
        {body}
      </div>
    </div>,
    document.body,
  )
}

/** The chosen @ inside the composer frame: a removable capsule plus the one-bot notice. */
export function MentionCapsule({ picker }: { picker: MentionPickerState }) {
  const bots = useAllBots().data
  const c = picker.selected
  if (!c) return null
  return (
    <div data-testid="mention-selected" className="flex min-w-0 flex-wrap items-center gap-x-(--ui-space-8) px-(--ui-space-4)">
      <span className="inline-flex min-w-0 max-w-full items-center gap-(--ui-space-4) rounded-(--ui-radius-pill) bg-muted ps-(--ui-space-4) text-(length:--ui-text-2) font-medium text-foreground">
        <BotAvatar role={c.role} bot={candidateBot(c, bots)} size={20} still />
        <span className="min-w-0 truncate">@{c.name}</span>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label={`移除 @${c.name}`} title={`移除 @${c.name}`} onClick={picker.remove} className="rounded-full">
          <X aria-hidden />
        </Button>
      </span>
      {picker.notice && (
        <span role="status" className="min-w-0 text-(length:--ui-text-3) text-warning-ink [overflow-wrap:anywhere]">{picker.notice}</span>
      )}
    </div>
  )
}

export function useMentionListId() {
  return `mention-list-${useId().replace(/:/g, '')}`
}
