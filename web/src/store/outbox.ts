import { create } from 'zustand'
import type { QueryClient } from '@tanstack/react-query'
import type { ChatImage, LocalSendStatus, Message, TextMessage } from '@/lib/types'

export interface OutboxEntry {
  /** Temporary client-side id (e.g. "local-1-1700000000000"). */
  id: string
  conversationId: string
  text: string
  to?: string
  intent?: 'mention'
  replyToMessageId?: string
  /** Already-uploaded image objects the message refers to. */
  images?: ChatImage[]
  at: number
  taskId?: string
  status: LocalSendStatus
  error?: string
  /** Server error code of the last failure (IMAGES_UNSUPPORTED keeps text and images for "send text only"). */
  errorCode?: string
  /**
   * Server message IDs that already existed when this send attempt began.
   * Prevents falsely deduping a newly sent message against an older identical message,
   * while still deduping if an SSE-driven refetch returns the new message before POST resolves.
   */
  baseServerIds: ReadonlySet<string>
}

export const EMPTY_OUTBOX: OutboxEntry[] = []

let seq = 0
export function nextLocalId(): string {
  return `local-${++seq}-${Date.now()}`
}

interface OutboxState {
  byConv: Record<string, OutboxEntry[]>
  add: (entry: OutboxEntry) => void
  accept: (conversationId: string, localId: string) => void
  markSending: (conversationId: string, localId: string, baseServerIds: ReadonlySet<string>) => void
  markFailed: (conversationId: string, localId: string, error?: string, errorCode?: string) => void
  dropImages: (conversationId: string, localId: string) => void
  remove: (conversationId: string, localId: string) => void
}

export const useOutbox = create<OutboxState>((set) => ({
  byConv: {},
  add: (entry) =>
    set((s) => ({
      byConv: {
        ...s.byConv,
        [entry.conversationId]: [...(s.byConv[entry.conversationId] ?? []), entry],
      },
    })),
  accept: (conversationId, localId) =>
    set((s) => {
      const list = s.byConv[conversationId]
      if (!list) return s
      return { byConv: { ...s.byConv, [conversationId]: list.map(m => m.id === localId ? { ...m, status: 'accepted' } : m) } }
    }),
  markSending: (conversationId, localId, baseServerIds) =>
    set((s) => {
      const list = s.byConv[conversationId]
      if (!list) return s
      return {
        byConv: {
          ...s.byConv,
          [conversationId]: list.map((m) =>
            m.id === localId ? { ...m, status: 'sending', error: undefined, errorCode: undefined, baseServerIds } : m,
          ),
        },
      }
    }),
  markFailed: (conversationId, localId, error, errorCode) =>
    set((s) => {
      const list = s.byConv[conversationId]
      if (!list) return s
      return {
        byConv: {
          ...s.byConv,
          [conversationId]: list.map((m) =>
            m.id === localId ? { ...m, status: 'failed', error, errorCode } : m,
          ),
        },
      }
    }),
  dropImages: (conversationId, localId) =>
    set((s) => {
      const list = s.byConv[conversationId]
      if (!list) return s
      return { byConv: { ...s.byConv, [conversationId]: list.map((m) => (m.id === localId ? { ...m, images: undefined } : m)) } }
    }),
  remove: (conversationId, localId) =>
    set((s) => {
      const list = s.byConv[conversationId]
      if (!list) return s
      const next = list.filter((m) => m.id !== localId)
      const byConv = { ...s.byConv }
      if (next.length === 0) delete byConv[conversationId]
      else byConv[conversationId] = next
      return { byConv }
    }),
}))

/**
 * Merges server-persisted messages with local pending/failed optimistic entries for a conversation.
 * In-flight entries that already appeared via an SSE refetch are suppressed 1-to-1 so no duplicate renders.
 */
export function mergeMessages(serverMessages: Message[], outbox?: OutboxEntry[]): Message[] {
  if (!outbox || outbox.length === 0) return serverMessages

  const claimedServerIds = new Set<string>()
  const extra: TextMessage[] = []

  for (const entry of outbox) {
    if (entry.status !== 'failed') {
      const match = serverMessages.find(
        (m) =>
          (m.kind === 'text' || (entry.taskId && m.kind === 'event')) &&
          m.author === 'user' &&
          m.text === entry.text &&
          (!entry.taskId || (m.taskId === entry.taskId && (entry.baseServerIds.size > 0 || m.at >= entry.at))) &&
          (m.kind === 'text'
            ? (m.to ?? '') === (entry.to ?? '') && (m.intent ?? '') === (entry.intent ?? '') && sameImages(m.images, entry.images) && m.replyToMessageId === entry.replyToMessageId
            : !entry.replyToMessageId) &&
          !entry.baseServerIds.has(m.id) &&
          !claimedServerIds.has(m.id),
      )
      if (match) {
        claimedServerIds.add(match.id)
        continue
      }
    }
    extra.push({
      id: entry.id,
      conversationId: entry.conversationId,
      author: 'user',
      kind: 'text',
      at: entry.at,
      text: entry.text,
      to: entry.to,
      ...(entry.intent && { intent: entry.intent }),
      ...(entry.replyToMessageId && { replyToMessageId: entry.replyToMessageId }),
      ...(entry.images?.length ? { images: entry.images } : {}),
      taskId: entry.taskId,
      localStatus: entry.status,
      ...(entry.taskId && entry.error && /[\r\n]|.{49}/.test(entry.error)
        ? { detail: entry.error, localError: '原因见上方消息' }
        : { localError: entry.error }),
      localErrorCode: entry.errorCode,
    })
  }

  return extra.length === 0 ? serverMessages : [...serverMessages, ...extra]
}

function sameImages(a?: ChatImage[], b?: ChatImage[]): boolean {
  const x = (a ?? []).map((i) => i.id).join(',')
  const y = (b ?? []).map((i) => i.id).join(',')
  return x === y
}

export interface SendTransport {
  send: (conversationId: string, text: string, to?: string, images?: string[], replyToMessageId?: string, intent?: 'mention') => Promise<TextMessage>
  formatError?: (err: unknown) => string | undefined
  errorCode?: (err: unknown) => string | undefined
  onError?: (err: unknown) => void
}

async function deliver(
  qc: QueryClient,
  entry: OutboxEntry,
  transport: SendTransport,
) {
  const { conversationId, id: localId, text, to, images, replyToMessageId, intent } = entry
  try {
    const imageIds = images?.map((i) => i.id)
    const saved = intent
      ? await transport.send(conversationId, text, to, imageIds, replyToMessageId, intent)
      : replyToMessageId
        ? await transport.send(conversationId, text, to, imageIds, replyToMessageId)
        : imageIds?.length ? await transport.send(conversationId, text, to, imageIds) : await transport.send(conversationId, text, to)
    await qc.cancelQueries({ queryKey: ['messages', conversationId] })
    if (saved?.id) {
      let updated = false
      qc.setQueryData<Message[]>(['messages', conversationId], (prev) => {
        if (!prev) return prev
        updated = true
        return prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]
      })
      if (updated) {
        useOutbox.getState().remove(conversationId, localId)
        void qc.invalidateQueries()
        return
      }
    }
    await qc.invalidateQueries({ queryKey: ['messages', conversationId] })
    useOutbox.getState().remove(conversationId, localId)
    void qc.invalidateQueries()
  } catch (err) {
    transport.onError?.(err)
    useOutbox.getState().markFailed(conversationId, localId, transport.formatError?.(err), transport.errorCode?.(err))
  }
}

/** Inserts an optimistic message immediately and delivers it in the background without blocking the composer. */
export function sendOptimistic(
  qc: QueryClient,
  params: { conversationId: string; text: string; to?: string; images?: ChatImage[]; replyToMessageId?: string; intent?: 'mention' },
  transport: SendTransport,
): { localId: string; done: Promise<void> } {
  const { conversationId } = params
  const images = params.images?.length ? params.images : undefined
  const existing = qc.getQueryData<Message[]>(['messages', conversationId]) ?? []
  const baseServerIds = new Set(existing.map((m) => m.id))
  const lastServerAt = existing[existing.length - 1]?.at ?? 0
  const pending = useOutbox.getState().byConv[conversationId] ?? EMPTY_OUTBOX
  const lastPendingAt = pending[pending.length - 1]?.at ?? 0
  const localId = nextLocalId()
  const entry: OutboxEntry = {
    ...params,
    id: localId,
    images,
    at: Math.max(Date.now(), lastServerAt, lastPendingAt),
    status: 'sending',
    baseServerIds,
  }
  useOutbox.getState().add(entry)
  const done = deliver(qc, entry, transport)
  return { localId, done }
}

/**
 * Retries a failed optimistic message in place without creating a duplicate entry.
 * `textOnly` sends the text without its images (the model cannot read them); the caller keeps the images.
 */
export function retryOptimistic(
  qc: QueryClient,
  conversationId: string,
  localId: string,
  transport: SendTransport,
  opts?: { textOnly?: boolean },
): Promise<void> | undefined {
  let entry = useOutbox.getState().byConv[conversationId]?.find((m) => m.id === localId)
  if (!entry || entry.taskId || entry.status !== 'failed') return undefined
  if (opts?.textOnly) {
    if (!entry.text.trim()) return undefined
    useOutbox.getState().dropImages(conversationId, localId)
    entry = { ...entry, images: undefined }
  }
  const existing = qc.getQueryData<Message[]>(['messages', conversationId]) ?? []
  const baseServerIds = new Set(existing.map((m) => m.id))
  useOutbox.getState().markSending(conversationId, localId, baseServerIds)
  return deliver(qc, entry, transport)
}
